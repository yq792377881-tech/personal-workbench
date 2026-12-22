"""Windows 单用户入口。仅由随包的嵌入式 Python 启动。"""
from contextlib import closing
import ctypes
import http.client
import json
import os
from pathlib import Path
import socket
import sys
import tempfile
import threading
import time
import traceback

ROOT = Path(__file__).resolve().parent
HOST, PORT = "127.0.0.1", 58112
URL = f"http://{HOST}:{PORT}/#/today"
TITLE = "个人工作台"
PREFIX = r"Local\PersonalWorkbench.3."
WEB = ROOT / "frontend" / "dist"


def alert(text):
    ctypes.windll.user32.MessageBoxW(None, text, TITLE, 0x10010)


def configure(data):
    os.chdir(ROOT)
    os.environ.pop("DJANGO_SECRET_KEY", None)
    os.environ.update(
        DJANGO_SETTINGS_MODULE="config.settings", DJANGO_DEBUG="false",
        WORKBENCH_DATA_DIR=str(data), WORKBENCH_DEMO="0",
        WORKBENCH_FRONTEND_DIST=str(WEB), WORKBENCH_AUTO_BACKUP="0",
    )
    if not (WEB / "index.html").is_file():
        raise FileNotFoundError("工作台页面缺失，请重新安装。")


def migrate():
    import django
    from django.core.management import call_command
    django.setup()
    call_command("migrate", interactive=False, verbosity=0)


def check_install():
    # 在切换新程序之前，实际运行依赖并在空目录中建库，不接触使用者的数据库。
    with tempfile.TemporaryDirectory(prefix="workbench-check-") as temp:
        configure(Path(temp))
        import win32api, win32event, win32gui, win32security
        from mcp.server.fastmcp import FastMCP
        from waitress import create_server
        from django.db import connections
        try:
            migrate()
            from config.wsgi import application
            from django.test import Client
            from backup_before_upgrade import has_records
            response = Client(HTTP_HOST=HOST).get("/api/health/")
            if (response.status_code != 200 or response.json() != {"ok": True, "demo": False}
                    or has_records(connections["default"].connection)):
                raise RuntimeError("工作台初始化检查失败。")
        finally:
            connections.close_all()


def open_home():
    try:
        os.startfile(URL)
    except OSError:
        alert(f"未能打开默认浏览器，请在浏览器中访问\n{URL}")


def serve(stop, show):
    import win32event as events
    from config.paths import default_data_dir
    from waitress import create_server
    from backup_before_upgrade import main as backup

    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
        # Windows 的 SO_REUSEADDR 可能允许重叠监听，先独占绑定再交给 Waitress。
        sock.setsockopt(socket.SOL_SOCKET, socket.SO_EXCLUSIVEADDRUSE, 1)
        try:
            sock.bind((HOST, PORT))
        except OSError as exc:
            raise RuntimeError(f"无法使用本机端口 {PORT}。请关闭占用该端口的程序后重试。") from exc
        configure(default_data_dir(ROOT))
        backup()
        migrate()
        os.environ["WORKBENCH_AUTO_BACKUP"] = "1"
        from config.wsgi import application
        from django.db import connections
        connections.close_all()
        channels = {}
        server = create_server(application, sockets=[sock], map=channels)
        worker = threading.Thread(target=server.run, daemon=True)
        worker.start()
        try:
            with closing(http.client.HTTPConnection(HOST, PORT, timeout=12)) as connection:
                connection.request("GET", "/api/health/")
                response = connection.getresponse()
                if response.status != 200 or json.loads(response.read()) != {"ok": True, "demo": False}:
                    raise RuntimeError("本机服务健康检查未通过。")
            tray = Tray(stop, show)
            try:
                while worker.is_alive():
                    action = events.WaitForMultipleObjects([stop, show], False, 250)
                    if action == events.WAIT_OBJECT_0:
                        break
                    if action == events.WAIT_OBJECT_0 + 1:
                        open_home()
                    tray.pump()
                else:
                    raise RuntimeError("本机服务意外停止。")
            finally:
                tray.close()
        finally:
            server.accepting = False
            # 等已接收的请求落库，再结束服务。退出不影响其他 Python 进程。
            while any(channel.requests for channel in list(server.active_channels.values())) and worker.is_alive():
                time.sleep(0.1)
            server.task_dispatcher.shutdown()
            server.close()
            server.asyncore.close_all(channels)
            worker.join(2)


class Tray:
    def __init__(self, stop, show):
        import win32api, win32con as wm, win32event, win32gui as gui
        self.window = None
        self.gui = gui
        self.icon = None

        def menu(hwnd, msg, wp, lp):
            if lp == wm.WM_LBUTTONDBLCLK:
                win32event.SetEvent(show)
            elif lp == wm.WM_RBUTTONUP:
                popup = gui.CreatePopupMenu()
                try:
                    gui.AppendMenu(popup, wm.MF_STRING, 1, "打开个人工作台")
                    gui.AppendMenu(popup, wm.MF_STRING, 2, "退出工作台")
                    x, y = gui.GetCursorPos()
                    gui.SetForegroundWindow(hwnd)
                    result = gui.TrackPopupMenu(popup, wm.TPM_RETURNCMD | wm.TPM_RIGHTBUTTON, x, y, 0, hwnd, None)
                    if result in (1, 2):
                        win32event.SetEvent(show if result == 1 else stop)
                    gui.PostMessage(hwnd, wm.WM_NULL, 0, 0)
                finally:
                    gui.DestroyMenu(popup)
            return 0

        try:
            window = gui.WNDCLASS()
            window.hInstance = win32api.GetModuleHandle(None)
            window.lpszClassName = "PersonalWorkbenchTray"
            window.lpfnWndProc = {wm.WM_USER + 1: menu}
            name = gui.RegisterClass(window)
            self.window = gui.CreateWindow(name, TITLE, 0, 0, 0, 0, 0, 0, 0, window.hInstance, None)
            self.icon = gui.LoadImage(0, str(ROOT / "workbench.ico"), wm.IMAGE_ICON, 0, 0,
                                      wm.LR_LOADFROMFILE | wm.LR_DEFAULTSIZE)
            flags = gui.NIF_ICON | gui.NIF_MESSAGE | gui.NIF_TIP
            gui.Shell_NotifyIcon(gui.NIM_ADD, (self.window, 0, flags, wm.WM_USER + 1, self.icon, TITLE))
        except gui.error:
            # 尚无通知区域时，开始菜单中的打开和退出仍可使用。
            self.close()

    def pump(self):
        if self.window:
            self.gui.PumpWaitingMessages()

    def close(self):
        if self.window:
            try:
                self.gui.Shell_NotifyIcon(self.gui.NIM_DELETE, (self.window, 0))
            except self.gui.error:
                pass
            self.gui.DestroyWindow(self.window)
            self.window = None
        if self.icon:
            self.gui.DestroyIcon(self.icon)
            self.icon = None


def main(option):
    if option == "--check":
        check_install()
        return 0
    import win32event as events
    if option not in ("", "--background", "--stop"):
        return 2
    stop = events.CreateEvent(None, True, False, PREFIX + "stop")
    show = events.CreateEvent(None, False, False, PREFIX + "open")
    mutex = events.CreateMutex(None, False, PREFIX + "running")
    if events.WaitForSingleObject(mutex, 0) == events.WAIT_TIMEOUT:
        if option == "--stop":
            events.SetEvent(stop)
            if events.WaitForSingleObject(mutex, 45000) == events.WAIT_TIMEOUT:
                return 3
        elif not option:
            events.SetEvent(show)
        return 0
    if option != "--stop":
        if not option:
            events.SetEvent(show)
        serve(stop, show)
    return 0


if __name__ == "__main__":
    option = sys.argv[1] if len(sys.argv) > 1 else ""
    if sys.stdout is None:
        sys.stdout = open(os.devnull, "w", encoding="utf-8")
    if sys.stderr is None:
        sys.stderr = sys.stdout
    try:
        sys.exit(main(option))
    except Exception as exc:
        traceback.print_exc()
        reason = str(exc) if isinstance(exc, RuntimeError) else type(exc).__name__
        if option in ("--check", "--stop") or Path(sys.executable).name.lower() == "python.exe":
            sys.exit(1)
        alert(f"工作台未能启动。{reason}\n请检查磁盘空间和本机数据目录权限，或重新运行安装包。\n"
              r"个人数据保留在 %LOCALAPPDATA%\PersonalWorkbench\data。")
        sys.exit(1)
