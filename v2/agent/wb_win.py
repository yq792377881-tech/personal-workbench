"""Windows 受限命令入口，支持工具清单、调用和 MCP stdio。"""
import os
from pathlib import Path
import runpy
import secrets
import sys


def run(args):
    if args[:2] == ["agent", "mcp"]:
        sys.argv = ["server.py", *args[2:]]
        runpy.run_path(str(Path(__file__).with_name("server.py")), run_name="__main__")
        return 0
    if args[:1] != ["agent"]:
        print("用法：wb.cmd agent list | call <工具名> | mcp [--read-only]", file=sys.stderr)
        return 2

    root = Path(__file__).resolve().parents[1]
    sys.path.insert(0, str(root / "backend"))
    from config.paths import default_data_dir, is_redirected

    data = default_data_dir(root)
    db = data / "db.sqlite3"
    if any(is_redirected(p) for p in (data.parent, data, db)) or not db.is_file() or not db.stat().st_size:
        print("请先启动个人工作台完成初始化，并确认数据目录没有被重定向。", file=sys.stderr)
        return 2
    # 只访问当前 Windows 用户的日常库，不接受外部工作区指定的库或签名密钥。
    os.environ.update(DJANGO_SETTINGS_MODULE="config.settings", DJANGO_DEBUG="false",
                      WORKBENCH_DATA_DIR=str(data), WORKBENCH_DEMO="0", DJANGO_SECRET_KEY=secrets.token_urlsafe(48))
    import django
    django.setup()
    from apps.tracker.agent_tools import main
    return main(args[1:], sys.stdin.buffer)


if __name__ == "__main__":
    raise SystemExit(run(sys.argv[1:]))
