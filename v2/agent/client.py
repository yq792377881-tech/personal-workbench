"""短生命周期的工作台 MCP 客户端。仅由 advisor 以独立进程组启动。"""
import asyncio
from contextlib import asynccontextmanager
import json
import os
import re
import subprocess
import sys

import anyio
import httpx
from mcp import ClientSession, types
from mcp.client.streamable_http import streamable_http_client
from mcp.shared.message import SessionMessage

IDENTIFIER = re.compile(r"[A-Za-z0-9_.-]{1,128}")
MAX_REPLY = 32768


@asynccontextmanager
async def local_transport(endpoint):
    # SDK 1.29 的 stdio_client 在 POSIX 会另起 session。这里仅接管按行 JSON 的 stdio
    # 帧，使模型进程和客户端同组，取消或超时不会留下脱离工作台的模型进程。
    env = {"PATH": "/usr/bin:/bin"}
    flags = 0
    if sys.platform == "win32":
        env = {key: os.environ[key] for key in ("SystemRoot", "PATH", "TEMP", "TMP") if key in os.environ}
        flags = subprocess.CREATE_NO_WINDOW
    proc = await asyncio.create_subprocess_exec(
        endpoint["command"], *endpoint["args"], env=env, creationflags=flags,
        stdin=asyncio.subprocess.PIPE, stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.DEVNULL,
        limit=1024 * 1024,
    )
    incoming, read_stream = anyio.create_memory_object_stream[SessionMessage](0)
    write_stream, outgoing = anyio.create_memory_object_stream[SessionMessage](0)

    async def read():
        async with incoming:
            while line := await proc.stdout.readline():
                await incoming.send(SessionMessage(types.JSONRPCMessage.model_validate_json(line)))

    async def write():
        async with outgoing:
            async for message in outgoing:
                frame = message.message.model_dump_json(by_alias=True, exclude_none=True)
                proc.stdin.write((frame + "\n").encode())
                await proc.stdin.drain()

    try:
        async with anyio.create_task_group() as tg:
            tg.start_soon(read)
            tg.start_soon(write)
            try:
                yield read_stream, write_stream
            finally:
                tg.cancel_scope.cancel()
    finally:
        proc.stdin.close()
        try:
            await asyncio.wait_for(proc.wait(), timeout=2)
        except TimeoutError:
            proc.kill()
            await proc.wait()


@asynccontextmanager
async def remote_transport(endpoint):
    # 不使用宿主代理、认证信息或重定向。只和本人预览的地址通信。
    async with httpx.AsyncClient(trust_env=False, follow_redirects=False, timeout=httpx.Timeout(110, connect=8)) as client:
        async with streamable_http_client(endpoint["url"], http_client=client) as (read, write, _):
            yield read, write


def local_schema(value):
    # 拒绝触发外部 JSON Schema 加载的引用。内部 $defs 不需要额外网络请求。
    if isinstance(value, list):
        return all(local_schema(v) for v in value)
    if isinstance(value, dict):
        for k, v in value.items():
            if k in ("$ref", "$dynamicRef", "$recursiveRef") and not (isinstance(v, str) and v.startswith("#")):
                return False
            if not local_schema(v):
                return False
    return True


def inputs(tool):
    schema = tool.inputSchema
    required = schema.get("required", [])
    attrs = schema.get("properties")
    if (schema.get("type") != "object" or not isinstance(attrs, dict) or not isinstance(required, list)
            or len(required) > 1 or not local_schema(tool.outputSchema) or not local_schema(schema)
            or (tool.annotations and tool.annotations.destructiveHint is True)):
        return []
    return [key for key, spec in attrs.items()
            if IDENTIFIER.fullmatch(key) and isinstance(spec, dict) and spec.get("type") == "string"
            and (not required or key == required[0]) and not ({"enum", "const"} & spec.keys())][:24]


def reply(result):
    if result.isError:
        return {"error": "rejected"}
    data = result.structuredContent
    if data is not None:
        # FastMCP 常见的字符串返回值被封装为 {"result": "..."}。
        if len(data) == 1 and next(iter(data)) in ("text", "answer", "result"):
            data = next(iter(data.values()))
        answer = data if isinstance(data, str) else json.dumps(data, ensure_ascii=False, allow_nan=False)
    else:
        answer = "\n".join(item.text for item in result.content if isinstance(item, types.TextContent))
    if not answer.strip() or len(answer.encode()) > MAX_REPLY or "\x00" in answer:
        return {"error": "output"}
    return {"answer": answer}


async def exchange(packet):
    endpoint = packet["endpoint"]
    transport = remote_transport if "url" in endpoint else local_transport
    async with transport(endpoint) as (read, write), ClientSession(read, write) as session:
        await session.initialize()
        tools, seen, page = [], set(), None
        for _ in range(16):
            batch = await session.list_tools(params=page)
            for tool in batch.tools:
                if not IDENTIFIER.fullmatch(tool.name):
                    continue
                if tool.name in seen or len(tools) >= 256:
                    return {"error": "catalog"}
                seen.add(tool.name)
                tools.append({"name": tool.name, "description": (tool.description or "")[:240], "inputs": inputs(tool)})
            if not batch.nextCursor:
                break
            page = types.PaginatedRequestParams(cursor=batch.nextCursor)
        else:
            return {"error": "catalog"}
        if "prompt" not in packet:
            return {"tools": tools}
        if not any(t["name"] == packet["tool"] and packet["input"] in t["inputs"] for t in tools):
            return {"error": "tool"}
        return reply(await session.call_tool(packet["tool"], {packet["input"]: packet["prompt"]}))


if __name__ == "__main__":
    try:
        payload = json.load(sys.stdin)
        output = asyncio.run(exchange(payload))
        print(json.dumps(output, ensure_ascii=False))
    except Exception:
        # MCP / HTTP 异常可能带有服务端原文、用户请求或本机路径。
        print('{"error":"connect"}')
