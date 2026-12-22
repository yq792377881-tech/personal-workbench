"""启动脚本在升级前调用。只为已有业务记录的日常库保存一致性快照。"""
from contextlib import closing
import os
from pathlib import Path
import sqlite3
import sys
from tempfile import NamedTemporaryFile

import django
from django.db import connection, transaction
from django.db.migrations.executor import MigrationExecutor
from django.utils import timezone

from config.paths import default_data_dir, is_redirected


def has_records(db):
    # 首次建库自动生成的迁移记录、权限和模型目录不算个人数据。
    tables = db.execute("SELECT name FROM sqlite_master WHERE type = 'table'")
    for (name,) in tables:
        if name.startswith("sqlite_") or name in {"django_migrations", "django_content_type", "auth_permission"}:
            continue
        quoted = name.replace('"', '""')
        if db.execute(f'SELECT 1 FROM "{quoted}" LIMIT 1').fetchone():
            return True
    return False


def verify_snapshot(path):
    with closing(sqlite3.connect(path.as_uri() + "?mode=ro&immutable=1", uri=True)) as check:
        if check.execute("PRAGMA integrity_check").fetchall() != [("ok",)]:
            raise RuntimeError("备份未通过 SQLite 完整性校验。")
        tables = {name for name, in check.execute("SELECT name FROM sqlite_master WHERE type='table'")}
        # 早期升级快照可能只有事项。以当时已应用的迁移为准，避免阻断旧库升级。
        if not {"django_migrations", "tracker_matter"} <= tables:
            raise RuntimeError("文件不是工作台备份。")
        migrations = {name for name, in check.execute("SELECT name FROM django_migrations WHERE app='tracker'")}
        expected = {
            "0001_initial": "tracker_matter", "0003_task_changerecord_task": "tracker_task",
            "0004_worklog": "tracker_worklog", "0009_recycle_entry": "tracker_recycleentry",
        }
        if "0001_initial" not in migrations or any(
            table not in tables for version, table in expected.items() if version in migrations
        ):
            raise RuntimeError("文件不是完整的工作台备份。")
        if "0015_collaboration" in migrations and not {
            "tracker_party", "tracker_deliverygroup", "tracker_delivery", "tracker_deliveryevent"
        } <= tables:
            raise RuntimeError("工作台备份缺少协作交付数据表。")
        if "0016_party_groups" in migrations:
            if not {"tracker_party", "tracker_partygroup", "tracker_partygroupmember"} <= tables:
                raise RuntimeError("工作台备份缺少责任方、群组或成员数据表。")
            for table in ("tracker_party", "tracker_partygroup"):
                if "deleted" not in {row[1] for row in check.execute(f"PRAGMA table_info({table})")}:
                    raise RuntimeError("工作台备份缺少名录删除状态。")
        if check.execute(
            "SELECT 1 FROM django_migrations WHERE app='planning' AND name='0005_goal_deliveries'"
        ).fetchone() and "planning_goal_deliveries" not in tables:
            raise RuntimeError("工作台备份缺少周期目标与交付的关联表。")
        if check.execute("PRAGMA foreign_key_check").fetchone() or not has_records(check):
            raise RuntimeError("备份未通过数据和关联校验。")


def snapshot(db, folder, kind="before-upgrade"):
    if is_redirected(folder):
        raise RuntimeError("备份目录指向其他位置，请核查 data/backups。")
    folder.mkdir(mode=0o700, exist_ok=True)
    prefix = kind + timezone.localtime().strftime("-%Y%m%d-%H%M%S-")
    with NamedTemporaryFile(dir=folder, prefix=prefix, suffix=".partial", delete_on_close=False) as temp:
        temp.close()
        path = Path(temp.name)
        with closing(sqlite3.connect(path)) as target:
            db.backup(target)
            # 即使原库使用 WAL，最终备份也应是可以单独恢复的一个文件。
            target.execute("PRAGMA journal_mode=DELETE")
        verify_snapshot(path)
        # 只在校验通过后发布，重名时失败，绝不替换已有快照。
        final = path.with_suffix(".sqlite3")
        if sys.platform == "win32":
            # Windows 上 rename 不会覆盖同名文件，也适用于不支持硬链接的卷。
            path.rename(final)
        else:
            os.link(path, final)
    return final


def main():
    if os.environ.get("WORKBENCH_DEMO") == "1":
        return
    data = default_data_dir(Path(__file__).resolve().parent.parent)
    database = data / "db.sqlite3"
    if is_redirected(data) or is_redirected(database) or Path(os.environ["WORKBENCH_DATA_DIR"]).resolve() != data.resolve():
        raise RuntimeError("请核查工作台日常数据目录。")
    if not database.exists() or not database.stat().st_size:
        return
    os.environ["DJANGO_SETTINGS_MODULE"] = "config.settings"
    django.setup()
    with closing(connection), transaction.atomic():
        executor = MigrationExecutor(connection)
        if not executor.migration_plan(executor.loader.graph.leaf_nodes()):
            return
        db = connection.connection
        if has_records(db):
            backup = snapshot(db, data / "backups")
            print(f"升级前已备份并通过校验，保存在 {backup}")


if __name__ == "__main__":
    try:
        main()
    except Exception as exc:
        sys.exit(f"升级前检查或备份失败，已停止升级。请检查数据库、磁盘空间和备份目录权限。\n{exc}")
