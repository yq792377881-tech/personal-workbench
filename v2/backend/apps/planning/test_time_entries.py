from unittest.mock import patch

from django.db import OperationalError

from apps.tracker.models import Task
from apps.tracker.testing import ApiTestCase, at, frozen_now
from .models import Estimate, Slot, TimeEntry


class TimeEntryTests(ApiTestCase):
    url = "/api/planning/time/"

    def setUp(self):
        super().setUp()
        self.enterContext(frozen_now(at("2026-12-15T16:20:47Z")))
        self.task = Task.objects.create(title="整理明细", due_date="2026-12-17")
        self.other = Task.objects.create(title="核对科目")
        self.fields = dict(task=self.task.id, day="2026-12-15", start=540, end=610, note="核对两期范围")

    def post(self, status=201, **changes):
        result = self.client.post(self.url, {**self.fields, **changes})
        self.assertEqual(result.status_code, status, result.content)
        return result.json()

    def test_shanghai_minutes_and_sorted_history(self):
        self.post(start=1439, end=1440)
        self.post(day="2026-12-16", start=0, end=20)
        self.post(day="2026-12-16", start=20, end=21, status=400)
        self.post(day="2026-12-17", status=400)
        self.post(day="1900-01-01", start=0, end=1440)
        result = self.client.get(self.url)
        self.assertEqual(result["Cache-Control"], "no-store")
        view = result.json()
        self.assertEqual((view["today"], view["now"]), ("2026-12-16", "00:20"))
        self.assertEqual([r["day"] for r in view["entries"]], ["2026-12-16", "2026-12-15", "1900-01-01"])

    def test_invalid_values_never_write(self):
        for fields in [
            dict(task=True), dict(task=None), dict(task="1"), dict(task=2**70), dict(task=100),
            dict(start=True), dict(start=1.5), dict(start=610), dict(start=-1), dict(end=1441),
            dict(end=510), dict(end="610"), dict(end=610.0), dict(day="2026-02-29"), dict(day="20261215"),
            dict(day="1899-12-31"), dict(note=True), dict(note=12), dict(note="长" * 501)
        ]:
            with self.subTest(fields=fields):
                self.post(status=400, **fields)
        self.assertFalse(TimeEntry.objects.exists())

    def test_overlap_applies_across_tasks_but_adjacent_allowed(self):
        original = self.post()
        for start, end in [(510, 541), (609, 612), (540, 610), (545, 560), (510, 611)]:
            msg = self.post(status=409, task=self.other.pk, start=start, end=end)["detail"]
            self.assertIn("09:00–10:10", msg)
            self.assertIn(f"#{original['id']}", msg)
        self.post(status=409, note="内容不同")
        self.post(start=500, end=540)
        self.post(task=self.other.pk, start=610, end=670)
        self.assertEqual(TimeEntry.objects.count(), 3)

    def test_recording_preserves_schedule_estimate_and_task(self):
        Estimate.objects.create(task=self.task, minutes=10)
        Slot.objects.create(task=self.task, date="2026-12-15", start=540, end=550)
        posted = self.post()
        self.assertEqual(posted, self.post(status=200))
        self.assertEqual(posted["title"], "整理明细")
        self.assertEqual(TimeEntry.objects.count(), 1)
        self.task.refresh_from_db()
        self.assertEqual(self.task.status, Task.Status.TODO)
        self.assertEqual(self.task.estimate.minutes, 10)
        self.assertEqual(self.task.slot.end, 550)
        self.assertEqual(self.task.due_date.isoformat(), "2026-12-17")

    def test_edit_rechecks_overlap_task_and_revision(self):
        item = self.post()
        other = self.post(start=620, end=710)
        path = self.url + str(item["id"]) + "/"
        data = dict(**self.fields, revision=1)
        self.assertEqual(self.client.put(path, dict(data, task=self.other.pk)).status_code, 400)
        self.assertEqual(self.client.put(path, dict(data, end=625)).status_code, 409)
        changed = self.client.put(path, dict(data, end=620))
        self.assertEqual(changed.status_code, 200)
        self.assertEqual(changed.json()["revision"], 2)
        self.assertEqual(self.client.put(path, data).status_code, 409)
        self.assertEqual(self.client.delete(path, {"revision": 1}).status_code, 409)
        for invalid in ({}, {"revision": True}, {"revision": "2"}):
            self.assertEqual(self.client.delete(path, invalid).status_code, 400)
        self.assertEqual(self.client.delete(path, {"revision": 2}).status_code, 204)
        self.assertEqual(self.client.delete(path, {"revision": 2}).status_code, 404)
        self.assertEqual(TimeEntry.objects.get().pk, other["id"])

    def test_completed_and_deleted_task_keeps_title_and_link_history(self):
        self.task.status = Task.Status.DONE
        self.task.save()
        item = self.post()
        task_id = self.task.id
        self.task.title = "改名"
        self.task.save()
        self.assertEqual(self.post(status=200), item)
        self.assertEqual(self.client.delete(f"/api/tasks/{task_id}/").status_code, 204)
        path = self.url + str(item["id"]) + "/"
        row = TimeEntry.objects.get()
        self.assertEqual((row.task_id, row.original_task_id, row.title), (None, task_id, "整理明细"))
        self.assertEqual(self.client.delete(path, {"revision": 1}).status_code, 409)
        updated = self.client.put(path, dict(self.fields, task=None, revision=2, start=500))
        self.assertEqual(updated.status_code, 200, updated.content)
        self.assertIsNone(updated.json()["task"])
        self.assertEqual(updated.json()["title"], "整理明细")

    def test_write_lock_reports_conflict(self):
        with patch.object(TimeEntry.objects, "create", side_effect=OperationalError("database is locked")):
            self.post(status=409)
        self.assertFalse(TimeEntry.objects.exists())
