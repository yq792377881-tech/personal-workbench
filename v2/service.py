"""安装和管理当前用户的 macOS 工作台服务。只处理本项目生成的 LaunchAgent。"""
import argparse
import http.client
import json
import os
from pathlib import Path
import plistlib
import re
import shutil
import socket
import subprocess
import sys
import time

ROOT = Path(__file__).resolve().parent
APP = Path.home() / "Library/Application Support/LabWorkbench-v2"
LABEL = "local.lab-workbench.v2"
DOMAIN = f"gui/{os.getuid()}"
TARGET = f"{DOMAIN}/{LABEL}"
PLIST = Path.home() / "Library/LaunchAgents" / f"{LABEL}.plist"
LOG = Path.home() / "Library/Logs" / f"{LABEL}.log"
PORT = 58102
URL = f"http://127.0.0.1:{PORT}/"


def configuration():
    return {
        "Label": LABEL,
        "ProgramArguments": ["/bin/bash", str(APP / "start.sh"), "--background"],
        "EnvironmentVariables": {"LAB_V2_PORT": str(PORT), "LAB_V2_DEMO_PORT": "58103"},
        "KeepAlive": True,
        "RunAtLoad": True,
        "ThrottleInterval": 15,
        "Umask": 0o077,
        "StandardErrorPath": str(LOG),
    }


def launch(*args, check=True):
    return subprocess.run(["/bin/launchctl", *args], text=True, capture_output=True, check=check)


def job():
    info = launch("print", TARGET, check=False)
    if info.returncode:
        return None
    if f"path = {PLIST}\n" not in info.stdout:
        raise RuntimeError("同名服务来自其他配置，已停止操作。")
    return info.stdout


def check_owner():
    if PLIST.is_symlink() or (PLIST.exists() and plistlib.loads(PLIST.read_bytes()) != configuration()):
        raise RuntimeError("已有不同的服务配置，已保留原件。请核对项目路径。")


def healthy():
    info = job() or ""
    pid = re.search(r"^\s*pid = (\d+)$", info, re.MULTILINE)
    if not pid:
        return False
    listener = subprocess.run(
        ["/usr/sbin/lsof", "-nP", "-a", "-p", pid[1], f"-iTCP:{PORT}", "-sTCP:LISTEN", "-Fn"],
        capture_output=True, text=True,
    )
    if [line for line in listener.stdout.splitlines() if line.startswith("n")] != ["n127.0.0.1:" + str(PORT)]:
        return False
    connection = http.client.HTTPConnection("127.0.0.1", PORT, timeout=2)
    try:
        connection.request("GET", "/api/health/")
        response = connection.getresponse()
        return response.status == 200 and json.loads(response.read()) == {"ok": True, "demo": False}
    except (http.client.HTTPException, OSError, ValueError):
        return False
    finally:
        connection.close()


def wait_ready():
    until = time.monotonic() + 20
    while time.monotonic() < until:
        if healthy():
            print(f"工作台正在后台运行　{URL}")
            return
        time.sleep(0.4)
    raise RuntimeError(f"服务未通过检查。请核对 {LOG} 和本机端口 {PORT}。")


def check_location():
    if (ROOT / "data").exists() or (ROOT / "data").is_symlink():
        raise RuntimeError("源目录已有日常数据目录，未切换数据库。请先核对日常库位置。")
    marker = APP / "source"
    if APP.is_symlink() or (APP.exists() and (not marker.is_file() or marker.read_text() != str(ROOT))):
        raise RuntimeError("已有其他安装目录，请核对工作台位置。")


def update_web():
    # 保留旧页面所需资源，最后切换入口。
    source = ROOT / "frontend/dist"
    target = APP / "frontend/dist"
    (target / "assets").mkdir(parents=True, exist_ok=True)
    for file in (source / "assets").iterdir():
        output = target / "assets" / file.name
        if not output.exists() or output.read_bytes() != file.read_bytes():
            shutil.copyfile(file, output.with_suffix(".part"))
            output.with_suffix(".part").replace(output)
    shutil.copyfile(source / "index.html", target / "index.new")
    (target / "index.new").replace(target / "index.html")


def prepare():
    if not APP.exists():
        APP.mkdir(parents=True)
        (APP / "source").write_text(str(ROOT))
    shutil.copy2(ROOT / "start.sh", APP / "start.sh")
    backend = APP / "backend"
    backend.mkdir(exist_ok=True)
    for name in ["apps", "config"]:
        shutil.copytree(ROOT / "backend" / name, backend / name, dirs_exist_ok=True,
                        ignore=shutil.ignore_patterns("__pycache__", "*.pyc", "test_*.py"))
    for name in ["manage.py", "backup_before_upgrade.py", ".python-version", "pyproject.toml", "uv.lock"]:
        shutil.copy2(ROOT / "backend" / name, backend / name)
    subprocess.run(["uv", "sync", "--frozen", "--inexact"], cwd=backend, check=True)
    update_web()


def install():
    if job() is not None:
        if not PLIST.exists():
            raise RuntimeError("同名服务已加载，但配置文件已移走。")
        return wait_ready()
    if LOG.is_symlink():
        raise RuntimeError("请检查日志文件位置。")
    with socket.socket() as sock:
        if sock.connect_ex(("127.0.0.1", PORT)) == 0:
            raise RuntimeError(f"端口 {PORT} 已有其他进程，未改动。")
    prepare()
    PLIST.parent.mkdir(parents=True, exist_ok=True)
    LOG.parent.mkdir(parents=True, exist_ok=True)
    LOG.touch(mode=0o600, exist_ok=True)
    created = not PLIST.exists()
    if created:
        with PLIST.open("xb") as file:
            plistlib.dump(configuration(), file)
    loaded = False
    try:
        launch("bootstrap", DOMAIN, str(PLIST))
        loaded = True
        wait_ready()
    except (Exception, KeyboardInterrupt):
        if loaded and job() is not None:
            launch("bootout", TARGET)
        if created:
            check_owner()
            PLIST.unlink(missing_ok=True)
        raise


def main(action):
    if sys.platform != "darwin" or os.getuid() == 0:
        raise RuntimeError("请在登录的 Mac 用户下操作。")
    os.umask(0o077)
    check_owner()
    if action != "uninstall":
        check_location()
    if action == "web":
        if not APP.exists():
            raise RuntimeError("请先安装后台服务。")
        update_web()
        print("已更新后台服务的页面。")
    elif action == "uninstall":
        if PLIST.exists():
            if job() is not None:
                launch("bootout", TARGET)
            PLIST.unlink()
        print("已取消后台常驻，日常库保留。")
    elif action == "status":
        if not PLIST.exists() or not healthy():
            raise RuntimeError("未安装或后台服务未就绪。")
        print(f"后台服务正常，登录后自动启动　{URL}")
    elif action == "restart":
        if not PLIST.exists() or job() is None:
            raise RuntimeError("未安装或尚未启动。")
        launch("kickstart", "-k", TARGET)
        wait_ready()
    else:
        install()
        if action == "open":
            subprocess.run(["/usr/bin/open", URL], check=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action", choices=["install", "status", "restart", "uninstall", "open", "web"])
    try:
        main(parser.parse_args().action)
    except subprocess.CalledProcessError as exc:
        sys.exit(exc.stderr or str(exc))
    except (RuntimeError, OSError, ValueError) as exc:
        sys.exit(str(exc))
