"""隔离验证工作台作为 MCP 客户端。在 v2 执行 backend/.venv/bin/python -IB agent/client_smoke.py。"""
import json
import os
from pathlib import Path
import socket
import subprocess
import sys
import tempfile
import time
from concurrent.futures import ThreadPoolExecutor

ROOT = Path(__file__).resolve().parents[1]
PYTHON = ROOT / "agent/.venv/bin/python"
SCRIPT = Path(__file__).resolve()


def check(condition, label):
    if not condition:
        raise RuntimeError("MCP 客户端隔离测试失败：" + label)


def serve(mode, arg):
    from mcp.server.fastmcp import FastMCP
    from mcp.types import ToolAnnotations

    app = FastMCP("synthetic", log_level="ERROR")

    @app.tool(annotations=ToolAnnotations(destructiveHint=False, readOnlyHint=True))
    def summarize(question: str) -> str:
        if mode == "stdio" and "慢任务" in question:
            child = subprocess.Popen([sys.executable, "-IB", "-c", "import time; time.sleep(25)"],
                                     stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
            Path(arg).write_text(str(os.getpgrp()))
            child.wait()
        return "WORKBENCH_OK" if "WORKBENCH_OK" in question else "仅用于隔离测试"

    @app.tool()
    def multiple(question: str, required: int) -> str:
        return "不可调用"

    @app.tool(annotations=ToolAnnotations(destructiveHint=True))
    def change(question: str) -> str:
        return "不可调用"

    if mode == "stdio":
        app.run()
    elif mode == "http":
        import uvicorn
        config = uvicorn.Config(app.streamable_http_app(), access_log=False, log_level="error")
        uvicorn.Server(config).run(sockets=[socket.socket(fileno=int(arg))])


def wait_until(fn, label, seconds=10):
    deadline = time.monotonic() + seconds
    while time.monotonic() < deadline:
        if fn():
            return
        time.sleep(.05)
    raise RuntimeError("等待超时：" + label)


def group_exited(pid):
    try:
        os.killpg(pid, 0)
    except ProcessLookupError:
        return True
    return False


def exercise(tmp):
    sys.path.insert(0, str(ROOT / "backend"))
    os.environ.update(WORKBENCH_DATA_DIR=str(tmp), WORKBENCH_DEMO="0", DJANGO_SETTINGS_MODULE="config.settings")
    import django
    django.setup()
    from django.conf import settings
    from rest_framework.test import APIClient
    from apps.advisor import bridge
    check(settings.DATA_DIR.resolve() == tmp, "临时目录")
    settings.ALLOWED_HOSTS = ["testserver"]
    api = APIClient()

    def post(path, body, expected=200):
        res = api.post("/api/advisor/" + path + "/", body, HTTP_ORIGIN="http://testserver")
        check(res.status_code == expected, path + " 返回 " + str(res.status_code))
        return res.json()

    def packet(row, text):
        preview = post("prepare", dict(kind="ask", connectionId=row["id"], connectionRevision=row["revision"],
                                       excerpt=text))
        return dict(preview, consent=True, connectionId=row["id"], revision=row["revision"])

    def connect(transport, target):
        service = dict(transport=transport, target=target)
        tools = post("discover", {**service, "consent": True})["tools"]
        check({t["name"]: t["inputs"] for t in tools} == {
            "summarize": ["question"], "multiple": [], "change": [],
        }, "工具筛选")
        config = {**service, "name": "合成" + transport, "tool": "summarize", "input": "question",
                  "enabled": True, "kinds": ["ask"]}
        row = post("connections", {"action": "save", "connection": config})["connections"][-1]
        check(post("verify", dict(id=row["id"], revision=row["revision"], consent=True))["verified"], "验证")
        check(post("run", packet(row, "仅核对合成材料")) == {"text": "仅用于隔离测试"}, "发送与接收")
        return row

    local = api.get("/api/advisor/connections/").json()["connections"][0]
    result = post("run", packet(local, "我来核对交接材料。"))
    check("交接材料" in result["text"], "内置助手")
    marker = tmp / "pgid"
    registry = {"sample": {"command": str(PYTHON), "args": ["-IB", str(SCRIPT), "stdio", str(marker)]}}
    (tmp / "mcp-servers.json").write_text(json.dumps(registry))
    row = connect("stdio", "sample")
    body = packet(row, "慢任务")
    with ThreadPoolExecutor(max_workers=1) as pool:
        future = pool.submit(post, "run", body, 400)
        try:
            wait_until(lambda: marker.exists() and marker.read_text(), "子进程")
            token = bridge.key(body["ticket"])
            pgid = int(marker.read_text())
            with bridge._guard:
                check(bridge._active[token].pid == pgid != os.getpgrp(), "独立进程组")
        finally:
            post("cancel", {"ticket": body["ticket"]})
        future.result(timeout=5)
        wait_until(lambda: group_exited(pgid), "取消后回收整组进程")

    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        port = sock.getsockname()[1]
        def listening():
            with socket.socket() as client:
                client.settimeout(.1)
                return client.connect_ex(sock.getsockname()) == 0

        with subprocess.Popen([str(PYTHON), "-IB", str(SCRIPT), "http", str(sock.fileno())],
                              env={"PATH": "/usr/bin:/bin"}, pass_fds=[sock.fileno()], cwd=tmp,
                              stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL) as peer:
            try:
                wait_until(listening, "回环 HTTP 服务")
                connect("http", f"http://127.0.0.1:{port}/mcp")
            finally:
                peer.terminate()
                try:
                    peer.wait(timeout=5)
                except subprocess.TimeoutExpired:
                    peer.kill()
    check(not (tmp / "db.sqlite3").exists(), "不依赖业务库")


if __name__ == "__main__":
    if len(sys.argv) == 3:
        serve(*sys.argv[1:])
    else:
        with tempfile.TemporaryDirectory(prefix="personal-client-") as directory:
            exercise(Path(directory).resolve())
        check(not Path(directory).exists(), "清理临时目录")
        print("MCP 出站隔离验证通过，覆盖内置助手、登记的 stdio、回环 Streamable HTTP、工具筛选和整组取消。")
