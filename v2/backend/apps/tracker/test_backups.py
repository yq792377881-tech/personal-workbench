"""不使用 Django 默认库。每个用例都在临时目录内创建实际 SQLite 文件。"""
from contextlib import closing
from datetime import datetime, timedelta, timezone
import os
from pathlib import Path
import sqlite3
from tempfile import TemporaryDirectory
from unittest.mock import patch

from django.conf import settings
from django.test import SimpleTestCase
from rest_framework.test import APIClient

import backup_before_upgrade
from config.paths import default_data_dir
from . import backups


class BackupTests(SimpleTestCase):
    def setUp(self):
        self.root = Path(self.enterContext(TemporaryDirectory()))
        self.source = self.root / "db.sqlite3"
        self.folder = self.root / "backups"
        self.enterContext(self.settings(DATA_DIR=self.root, WORKBENCH_DEMO=False))
        self.enterContext(patch.dict(settings.DATABASES["default"], NAME=self.source))
        self.enterContext(patch.object(backups, "_last_error", None))
        self.client = APIClient(HTTP_HOST="127.0.0.1:59822")
        self.db = self.enterContext(closing(sqlite3.connect(self.source, isolation_level=None)))
        self.db.executescript("""
            CREATE TABLE django_migrations (app, name);
            INSERT INTO django_migrations VALUES ('tracker', '0001_initial');
            CREATE TABLE tracker_matter (id INTEGER PRIMARY KEY, title TEXT);
            CREATE TABLE tracker_task (matter_id REFERENCES tracker_matter(id));
            CREATE TABLE tracker_worklog (id INTEGER PRIMARY KEY);
        """)

    def add(self):
        self.db.execute("INSERT INTO tracker_matter VALUES (1,'私人记录')")

    def listing(self):
        return self.client.get("/api/backups/").json()

    def manual(self):
        return self.client.post("/api/backups/", {}, format="json")

    def verify(self, name):
        return self.client.post("/api/backups/verify/", {"name": name}, format="json")

    def test_windows_data_stays_outside_install_tree_and_upgrade_rejects_other_database(self):
        install = self.root / "Programs" / "PersonalWorkbench" / "app"
        data = self.root / "PersonalWorkbench" / "data"
        with patch("config.paths.sys", platform="win32"), patch.dict(
            os.environ, LOCALAPPDATA=str(self.root), WORKBENCH_DATA_DIR=str(data), WORKBENCH_DEMO="0",
        ):
            self.assertEqual(default_data_dir(install), data)
            backup_before_upgrade.main()
            self.assertFalse(data.exists())
            os.environ["WORKBENCH_DATA_DIR"] = str(install / "data")
            with self.assertRaisesRegex(RuntimeError, "日常数据目录"):
                backup_before_upgrade.main()
            os.environ["LOCALAPPDATA"] = ""
            with self.assertRaisesRegex(RuntimeError, "LOCALAPPDATA"):
                default_data_dir(install)

    def test_windows_backup_publishes_one_verified_file_without_hard_links(self):
        self.add()
        with patch("backup_before_upgrade.sys", platform="win32"), patch("os.link", side_effect=OSError):
            name = backups.create()
        self.assertEqual(list(self.folder.iterdir()), [self.folder / name])
        self.assertEqual(self.verify(name).json(), {"ok": True})

    def test_directory_junction_does_not_redirect_backup(self):
        self.add()
        with patch.object(Path, "is_junction", lambda p: p == self.folder):
            self.assertEqual(self.manual().status_code, 503)
            self.assertTrue(self.listing()["error"])
        self.assertFalse(self.folder.exists())

    def test_skip_empty_and_demo(self):
        self.assertIsNone(backups.create(automatic=True))
        self.assertEqual(self.manual().status_code, 400)
        self.add()
        with self.settings(WORKBENCH_DEMO=True):
            self.assertEqual(self.manual().status_code, 403)
            self.assertEqual(self.verify("any").status_code, 403)
            self.assertEqual(self.listing(), dict(demo=True, automatic=False, error=None, results=[]))
        self.assertFalse(self.folder.exists())

    def test_manual_wal_snapshot_is_standalone_private_and_read_only(self):
        self.db.execute("PRAGMA journal_mode=WAL")
        self.add()
        response = self.manual()
        self.assertEqual(response.status_code, 201)
        name = response.json()["name"]
        file = self.folder / name
        self.db.execute("UPDATE tracker_matter SET title='已修改'")
        before = file.read_bytes()
        self.assertEqual(self.verify(name).json(), {"ok": True})
        self.assertEqual(file.read_bytes(), before)
        if os.name == "posix":  # Windows 用 ACL，st_mode 无法表示目录访问权限。
            self.assertEqual(file.stat().st_mode & 0o077, 0)
            self.assertEqual(self.folder.stat().st_mode & 0o077, 0)
        with closing(sqlite3.connect(file.as_uri() + "?immutable=1", uri=True)) as independent:
            self.assertEqual(independent.execute("SELECT title FROM tracker_matter").fetchone(), ("私人记录",))
            self.assertEqual(independent.execute("PRAGMA journal_mode").fetchone(), ("delete",))
        listing = self.listing()
        self.assertNotIn(str(self.root), str(listing))
        self.assertNotIn("私人记录", str(listing))
        row, = listing["results"]
        self.assertEqual((row["name"], row["kind"], row["size"]), (name, "manual", len(before)))
        self.assertEqual(self.client.get("/api/backups/")["Cache-Control"], "no-store")
        self.assertEqual(self.client.post("/api/backups/", {}, HTTP_ORIGIN="https://elsewhere.test").status_code, 403)

    def test_cross_midnight_shanghai_and_rotation(self):
        self.add()
        manual = backups.create()
        upgrade = backups.snapshot(self.db, self.folder)
        other = self.folder / "auto-personal.sqlite3"
        other.write_text("保留")
        start = datetime(2026, 11, 1, 15, 59, tzinfo=timezone.utc)
        names = []
        for i in range(16):
            instant = start if not i else start + timedelta(minutes=1, days=i-1)
            with patch("django.utils.timezone.now", return_value=instant):
                names.append(backups.create(automatic=True))
                self.assertIsNone(backups.create(automatic=True))
        self.assertTrue(names[0].startswith("auto-20261101-235900"))
        self.assertTrue(names[1].startswith("auto-20261102-000000"))
        self.assertEqual({p.name for p in backups.files()}, {manual, upgrade.name, *names[-14:]})
        self.assertEqual(other.read_text(), "保留")

    def test_invalid_source_and_failed_rotation_leave_no_partial(self):
        self.add()
        self.folder.mkdir()
        existing = self.folder / "auto-20260101-000000-aaaaaaaa.sqlite3"
        existing.write_text("旧副本")
        self.db.execute("INSERT INTO tracker_task VALUES (404)")
        with patch.object(backups, "KEEP_DAILY", 1), self.assertLogs(backups.__name__, "WARNING"):
            backups.check_daily()
        self.assertTrue(self.listing()["error"])
        self.assertEqual(self.manual().status_code, 503)
        self.assertEqual(list(self.folder.iterdir()), [existing])
        self.db.execute("DELETE FROM tracker_task")
        backups.check_daily()
        self.assertIsNone(self.listing()["error"])

    def test_upgraded_backup_requires_delivery_history_and_goal_links(self):
        self.add()
        self.db.execute("INSERT INTO django_migrations VALUES ('tracker','0015_collaboration')")
        with self.assertRaisesRegex(RuntimeError, "协作交付"):
            backups.snapshot(self.db, self.folder)
        for table in ("party", "deliverygroup", "delivery", "deliveryevent"):
            self.db.execute(f"CREATE TABLE tracker_{table} (id INTEGER PRIMARY KEY)")
        self.db.execute("INSERT INTO django_migrations VALUES ('planning','0005_goal_deliveries')")
        with self.assertRaisesRegex(RuntimeError, "周期目标"):
            backups.snapshot(self.db, self.folder)
        self.db.execute("CREATE TABLE planning_goal_deliveries (id INTEGER PRIMARY KEY)")
        backups.verify_snapshot(backups.snapshot(self.db, self.folder))

    def test_upgrade_allows_early_schema_and_rejects_missing_migrated_table(self):
        self.add()
        self.db.execute("DROP TABLE tracker_worklog")
        old = backups.snapshot(self.db, self.folder)
        self.assertEqual(self.verify(old.name).status_code, 200)
        self.db.execute("INSERT INTO django_migrations VALUES ('tracker','0004_worklog')")
        self.assertEqual(self.manual().status_code, 503)
        self.assertEqual(backups.files(), [old])

    def test_upgraded_backup_requires_directory_groups_and_members(self):
        self.add()
        self.db.execute("INSERT INTO django_migrations VALUES ('tracker','0016_party_groups')")
        self.db.execute("CREATE TABLE tracker_party (id INTEGER PRIMARY KEY)")
        for table in ("partygroup", "partygroupmember"):
            with self.assertRaisesRegex(RuntimeError, "群组"):
                backups.snapshot(self.db, self.folder)
            self.db.execute(f"CREATE TABLE tracker_{table} (id INTEGER PRIMARY KEY)")
        for table in ("party", "partygroup"):
            with self.assertRaisesRegex(RuntimeError, "删除状态"):
                backups.snapshot(self.db, self.folder)
            self.db.execute(f"ALTER TABLE tracker_{table} ADD COLUMN deleted BOOLEAN DEFAULT FALSE")
        backups.verify_snapshot(backups.snapshot(self.db, self.folder))

    def test_damage_and_path_traversal(self):
        self.add()
        name = backups.create()
        file = self.folder / name
        file.write_bytes(b"broken")
        self.assertEqual(self.verify(name).status_code, 409)
        for bad in ("../" + name, "/tmp/" + name, "db.sqlite3", name + "\n", {}, True):
            self.assertEqual(self.verify(bad).status_code, 400)
        file.unlink()
        file.symlink_to(self.source)
        self.assertEqual(self.verify(name).status_code, 404)
        self.assertEqual(self.listing()["results"], [])
        self.assertEqual(self.db.execute("SELECT count(*) FROM tracker_matter").fetchone(), (1,))

    def test_symlink_or_unrelated_database_never_backed_up(self):
        self.add()
        self.folder.symlink_to(self.root, target_is_directory=True)
        self.assertEqual(self.manual().status_code, 503)
        self.assertTrue(self.listing()["error"])
        self.folder.unlink()
        with patch.dict(settings.DATABASES["default"], NAME=":memory:"):
            self.assertEqual(self.manual().status_code, 503)
        alternate = self.source.rename(self.root / "personal.sqlite3")
        self.source.symlink_to(alternate)
        self.assertEqual(self.manual().status_code, 503)
        self.assertFalse(self.folder.exists())
