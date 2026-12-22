"""隔离验证真实 MCP stdio 通道。在 v2 运行 agent/.venv/bin/python -IB agent/smoke.py。"""
import asyncio
from contextlib import asynccontextmanager, closing
from datetime import timedelta
import json
from pathlib import Path
import shutil
import sqlite3
import subprocess
import tempfile

from mcp import ClientSession, StdioServerParameters
from mcp.client.stdio import stdio_client

SOURCE = Path(__file__).resolve().parent.parent
TOOLS = {"wb_today", "wb_find", "wb_trace", "wb_summary", "wb_weekly", "wb_propose", "wb_receipt"}
REQUEST = {"requestId": "smoke-proposal-001"}
PROPOSAL = {
    **REQUEST, "source": "合成验收",
    "actions": [{"kind": "task", "title": "待审的合成待办", "priority": "high"}],
}
SEED = """
import django, os
from pathlib import Path
os.environ["DJANGO_SETTINGS_MODULE"] = "config.settings"
django.setup()
from django.db import connection
from django.utils import timezone
from apps.tracker.models import Task, WorkLog
if Path(connection.settings_dict["NAME"]).resolve() != Path(os.environ["WORKBENCH_DATA_DIR"]) / "db.sqlite3":
    raise RuntimeError("数据库未隔离")
Task.objects.create(title="合成测试任务", priority="high", due_date=timezone.localdate(), notes="隐私标记")
WorkLog.objects.create(content="隐私标记")
"""


def check(value, step):
    if not value:
        raise AssertionError(f"隔离检查失败，{step}")


def prepare(root):
    # wb 从当前副本的 data 取库。独立 HOME 使已安装常驻服务的 source 标记不可见。
    for name in ("home", "agent", "data", "tmp"):
        (root / name).mkdir()
    for name in ("wb", "agent/server.py"):
        shutil.copy2(SOURCE / name, root / name)
    for name in ("backend", "agent/.venv"):
        (root / name).symlink_to(SOURCE / name, target_is_directory=True)
    env = dict(HOME=str(root / "home"), TMPDIR=str(root / "tmp"), PATH="/usr/bin:/bin",
               WORKBENCH_DATA_DIR=str(root / "data"), WORKBENCH_DEMO="0", PYTHONDONTWRITEBYTECODE="1")
    python = root / "backend/.venv/bin/python"
    for args in (["manage.py", "migrate", "--noinput", "--verbosity", "0"], ["-c", SEED]):
        subprocess.run([str(python), "-B", "-s", *args], cwd=root / "backend", env=env, check=True, timeout=60)
    return env


@asynccontextmanager
async def session(root, env, read_only=False):
    args = ["agent", "mcp"] + (["--read-only"] if read_only else [])
    params = StdioServerParameters(command=str(root / "wb"), args=args, env=env, cwd=root)
    async with stdio_client(params) as (reader, writer):
        async with ClientSession(reader, writer, read_timeout_seconds=timedelta(seconds=45)) as client:
            await client.initialize()
            catalog = (await client.list_tools()).tools
            names = TOOLS - {"wb_propose"} if read_only else TOOLS
            check({tool.name for tool in catalog} == names and len(catalog) == len(names), "工具清单")
            for tool in catalog:
                check(tool.annotations and tool.annotations.readOnlyHint == (tool.name != "wb_propose"),
                      f"{tool.name} 读写标志")
            yield client


async def invoke(client, tool, params, error=None):
    result = await client.call_tool(tool, params)
    payload = result.structuredContent
    check(isinstance(payload, dict) and result.isError == (error is not None), f"{tool} 调用结果")
    check(json.loads(result.content[0].text) == payload, f"{tool} 双通道结果")
    check("隐私标记" not in result.content[0].text, f"{tool} 隐私保护")
    if error is not None:
        check(payload.get("code") == error, f"{tool} 拒绝原因")
    return payload


async def exercise(root, env):
    async with session(root, env) as client:
        daily = await invoke(client, "wb_today", {})
        task = daily["tasks"][0]
        check(task["title"] == "合成测试任务", "临时库记录")
        found = await invoke(client, "wb_find", {"query": "合成测试任务", "kind": "task"})
        current = found["results"][0]
        check(current["id"] == task["id"] and current["priority"] == "high" and current["repeat"] == "none"
              and current["updatedAt"].endswith("+08:00"), "查找待办与版本")
        linked = await invoke(client, "wb_trace", {"taskId": task["id"]})
        check(linked["taskId"] == task["id"], "待办追溯")
        summary = await invoke(client, "wb_summary", {"start": task["dueDate"], "end": task["dueDate"]})
        check(task["title"] in summary["markdown"], "范围总结")
        draft = await invoke(client, "wb_weekly", {"week": "2026-W51"})
        check(draft["revision"] == 0 and len(draft["sections"]) == 4, "四段周报草稿")
        update = dict(kind="task_update", taskId=task["id"], expectedUpdatedAt=current["updatedAt"],
                      changes={"priority": "low"})
        for invalid, code in (({"changes": {"status": "done"}}, 400),
                              ({"expectedUpdatedAt": "2000-01-01T08:00:00+08:00"}, 409)):
            await invoke(client, "wb_propose", {**PROPOSAL, "actions": [{**update, **invalid}]}, error=code)
        method = dict(kind="method", title="交接复核", fact="隐私标记", method="按签收记录复查",
                      applicability="交接时", reference="合成笔记 · 第 2 行")
        await invoke(client, "wb_propose", {**PROPOSAL, "actions": [{**method, "validity": "valid"}]}, error=400)
        proposal = {**PROPOSAL, "actions": [*PROPOSAL["actions"], update, method]}
        first = await invoke(client, "wb_propose", proposal)
        check(first["newProposal"] and first["status"] == "pending", "提交待审批提案")
        replay = await invoke(client, "wb_propose", proposal)
        check(not replay["newProposal"] and first["id"] == replay["id"], "相同请求重放")
        await invoke(client, "wb_propose", {**proposal, "source": "改变请求内容"}, error=409)
        await invoke(client, "wb_approve", REQUEST, error=403)
        await invoke(client, "wb_propose", {**PROPOSAL, "approve": True}, error=400)
        receipt = await invoke(client, "wb_receipt", REQUEST)
        check(receipt["status"] == "pending" and not receipt["results"], "禁止代为审批")
        for data in (first, replay, receipt):
            check(not set(data).intersection({"actions", "token", "baseline", "requestHash"}), "回执字段")
    async with session(root, env, read_only=True) as client:
        await invoke(client, "wb_propose", {**PROPOSAL, "requestId": "readonly-002"}, error=403)
        await invoke(client, "wb_approve", REQUEST, error=403)
        receipt = await invoke(client, "wb_receipt", REQUEST)
        check(receipt["id"] == first["id"] and receipt["status"] == "pending", "只读模式查回执")


def main():
    with tempfile.TemporaryDirectory(prefix="lab-mcp-smoke-") as tmp:
        root = Path(tmp).resolve()
        env = prepare(root)
        asyncio.run(exercise(root, env))
        db = root / "data/db.sqlite3"
        with closing(sqlite3.connect(db.as_uri() + "?mode=ro", uri=True)) as conn:
            check(conn.execute("SELECT status FROM tracker_agentproposal").fetchall() == [("pending",)],
                  "只留下一个待审请求")
            check(conn.execute("SELECT title, priority FROM tracker_task").fetchall() == [("合成测试任务", "high")],
                  "未审批不新增或调整待办")
            check(not conn.execute("SELECT 1 FROM journal_review").fetchall(), "未审批不新增私人复盘")
            check(not conn.execute("SELECT 1 FROM tracker_weeklyreport").fetchall(), "草稿未保存")
    check(not root.exists(), "清理临时目录")
    print("MCP 隔离测试通过。7 个工具、方法提案、待办调整、只读模式、同号重放、冲突拦截及禁止审批均已验证。")


if __name__ == "__main__":
    main()
