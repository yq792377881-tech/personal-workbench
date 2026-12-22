"""本机 SQLite 快照。只校验工作台创建的文件，不提供覆盖当前数据库的网页接口。"""
from contextlib import closing
from datetime import datetime
import logging
from pathlib import Path
import re
import sqlite3
import threading
import time

from django.conf import settings
from django.utils import timezone
from rest_framework.decorators import api_view
from rest_framework.response import Response

from backup_before_upgrade import has_records, snapshot, verify_snapshot
from config.paths import is_redirected


NAMES = re.compile(r"(auto|manual|before-upgrade)-(\d{8})-\d{6}-[a-z0-9_]{8}\.sqlite3")
KEEP_DAILY = 14
INTERVAL = 15 * 60
_lock = threading.Lock()
_worker = None
_last_error = None
FAILURE = "备份失败，请检查本机存储空间和备份目录权限。"
ERRORS = (OSError, sqlite3.Error, RuntimeError)


def directory():
    root = settings.DATA_DIR
    folder = root / "backups"
    if not root.is_absolute() or root / "db.sqlite3" != Path(settings.DATABASES["default"]["NAME"]):
        raise RuntimeError("请核对工作台数据目录。")
    if is_redirected(root) or is_redirected(folder):
        raise RuntimeError("不能使用符号链接或目录联接作为备份目录。")
    return folder


def files():
    folder = directory()
    if not folder.exists():
        return []
    return sorted(
        (p for p in folder.iterdir() if NAMES.fullmatch(p.name) and not p.is_symlink() and p.is_file()),
        key=lambda p: p.name.split("-")[-3:], reverse=True,
    )


def metadata(path):
    stat = path.stat()
    return {
        "name": path.name,
        "kind": "upgrade" if path.name.startswith("before-upgrade") else path.name.split("-")[0],
        "createdAt": datetime.fromtimestamp(stat.st_mtime, timezone.get_current_timezone()),
        "size": stat.st_size,
    }


def create(*, automatic=False):
    if settings.WORKBENCH_DEMO:
        raise RuntimeError("演示库不提供本机备份。")
    with _lock:
        folder = directory()
        source = settings.DATA_DIR / "db.sqlite3"
        if source.is_symlink() or not source.is_file():
            raise RuntimeError("请核对数据库位置。")
        if automatic:
            daily = [p for p in files() if p.name.startswith("auto-")]
            prefix = timezone.localtime().strftime("auto-%Y%m%d-")
            if any(p.name.startswith(prefix) for p in daily):
                return None
        with closing(sqlite3.connect(source.as_uri() + "?mode=ro", uri=True, timeout=5)) as db:
            if not has_records(db):
                return None
            saved = snapshot(db, folder, "auto" if automatic else "manual")
        if automatic:
            # 新快照通过完整性和外键检查后才能轮换。手动快照、升级快照和其他文件不参与。
            for older in daily[KEEP_DAILY - 1:]:
                older.unlink(missing_ok=True)
        return saved.name


def check_daily():
    global _last_error
    try:
        create(automatic=True)
        _last_error = None
    except ERRORS:
        _last_error = FAILURE
        logging.getLogger(__name__).warning(FAILURE)


def start_worker():
    global _worker
    if settings.WORKBENCH_DEMO or (_worker and _worker.is_alive()):
        return

    def run():
        while True:
            check_daily()
            time.sleep(INTERVAL)

    _worker = threading.Thread(target=run, daemon=True, name="daily-backup")
    _worker.start()


@api_view(["GET", "POST"])
def index(request):
    if request.method == "GET":
        demo = settings.WORKBENCH_DEMO
        try:
            records = [] if demo else [metadata(p) for p in files()]
            error = None if demo else _last_error
        except ERRORS:
            records = []
            error = "无法列出本机备份，请检查备份目录。"
        return Response({
            "demo": demo, "automatic": not demo and bool(_worker and _worker.is_alive()),
            "error": error, "results": records,
        })
    if settings.WORKBENCH_DEMO:
        return Response({"detail": "演示库不提供本机备份。"}, status=403)
    try:
        name = create()
    except ERRORS:
        return Response({"detail": FAILURE}, status=503)
    if not name:
        return Response({"detail": "还没有工作记录，添加第一条记录后即可备份。"}, status=400)
    return Response({"name": name}, status=201)


@api_view(["POST"])
def verify(request):
    if settings.WORKBENCH_DEMO:
        return Response({"detail": "演示库不能校验日常备份。"}, status=403)
    name = request.data.get("name") if isinstance(request.data, dict) else None
    if not isinstance(name, str) or not NAMES.fullmatch(name):
        return Response({"detail": "请选择列表里的备份。"}, status=400)
    try:
        with _lock:
            path = directory() / name
            if path.is_symlink() or not path.is_file():
                return Response({"detail": "找不到这份备份，请刷新列表。"}, status=404)
            verify_snapshot(path)
    except ERRORS:
        return Response({"detail": "这份备份无法通过校验，请保留原件并核对其他快照。"}, status=409)
    return Response({"ok": True})
