from unittest.mock import patch

from django.db import OperationalError

from apps.planning.models import Slot
from .models import ChangeRecord, Task, TaskDependency
from .services import update_task
from .testing import ApiTestCase, at, frozen_now


def edit(task, **changes):
    return {"id": task["id"], "updatedAt": task["updatedAt"], "changes": changes}


class QuickEditTests(ApiTestCase):
    url = "/api/tasks/quick-edit/"

    def setUp(self):
        super().setUp()
        self.a, _ = self.create_task("交接清单", notes="保留原文")
        self.b, _ = self.create_task("资料复核", dueDate="2027-01-31", repeat="monthly")

    def submit(self, *items, status=200, **options):
        response = self.client.post(self.url, {"items": list(items), **options})
        self.assertEqual(response.status_code, status, response.content)
        if status != 200:
            self.assertTrue(response.json()["detail"])
        return response.json()

    def test_edit_and_undo_keep_slots_status_notes_dependencies_and_record_each_field(self):
        matter = self.create_matter()
        Slot.objects.create(task_id=self.a["id"], date="2027-01-10", start=540, end=600, locked=True)
        TaskDependency.objects.create(task_id=self.b["id"], prerequisite_id=self.a["id"])
        initial = list(Slot.objects.values())
        result = self.submit(edit(self.b, priority="high"), edit(self.a, matterId=matter["id"], dueDate="2027-01-21"))
        b, a = result["results"]
        self.assertEqual(b["priority"], "high")
        self.assertEqual(b["prerequisites"][0]["dueDate"], "2027-01-21")
        self.assertEqual((a["id"], a["notes"], a["status"]), (self.a["id"], "保留原文", "todo"))
        self.assertEqual(a["matter"]["title"], matter["title"])
        self.assertNotEqual(a["updatedAt"], self.a["updatedAt"])
        self.assertCountEqual(ChangeRecord.objects.filter(task__isnull=False).values_list("field", flat=True),
                              ["priority", "matter", "due_date"])
        restored = self.submit(edit(a, dueDate=None, matterId=None), edit(b, priority="medium"),
                               undoToken=result["undoToken"])
        first, second = restored["results"]
        self.assertEqual((first["dueDate"], first["matter"], second["priority"]), (None, None, "medium"))
        self.assertEqual(list(Slot.objects.values()), initial)
        self.assertEqual(ChangeRecord.objects.filter(task__isnull=False).count(), 6)
        self.assertEqual(Task.objects.count(), 2)

    def test_repeating_due_date_cannot_be_removed_even_in_mixed_batch(self):
        self.submit(edit(self.a, priority="low"), edit(self.b, dueDate=None), status=400)
        self.assertEqual(Task.objects.get(pk=self.a["id"]).priority, "medium")
        self.assertFalse(ChangeRecord.objects.exists())

    def test_undo_recovers_month_end_anchor(self):
        def finish(task, day):
            with frozen_now(at(day + "T08:00:00+08:00")):
                result = self.client.patch(f"/api/tasks/{task['id']}/", {"status": "done"})
                self.assertEqual(result.status_code, 200)
            return self.client.get("/api/tasks/").json()["results"][0]

        feb = finish(self.b, "2027-01-31")
        self.assertEqual(feb["dueDate"], "2027-02-28")
        result = self.submit(edit(feb, dueDate="2027-02-20"))
        updated = result["results"][0]
        original = self.submit(edit(updated, dueDate=feb["dueDate"]), undoToken=result["undoToken"])
        march = finish(original["results"][0], "2027-02-28")
        self.assertEqual(march["dueDate"], "2027-03-31")

    def test_stale_changed_deleted_or_completed_task_cancels_entire_batch(self):
        self.client.patch(f"/api/tasks/{self.b['id']}/", {"notes": "其他页面的新内容"})
        self.submit(edit(self.a, priority="high"), edit(self.b, priority="high"), status=409)
        completed = self.client.patch(f"/api/tasks/{self.b['id']}/", {"status": "done"}).json()
        self.submit(edit(self.a, priority="high"), edit(completed, priority="high"), status=409)
        self.client.delete(f"/api/tasks/{self.b['id']}/")
        self.submit(edit(self.a, priority="high"), edit(self.b, priority="high"), status=409)
        self.assertEqual(Task.objects.get(pk=self.a["id"]).priority, "medium")
        self.assertFalse(ChangeRecord.objects.filter(task_id=self.a["id"]).exists())

    def test_invalid_shapes_and_values_are_rejected(self):
        row = edit(self.a, priority="high")
        for items in [[], [row] * 101, [row, row], [None], [{**row, "notes": "越界"}], [{**row, "id": True}],
                      [{**row, "id": 2**63}], [{**row, "updatedAt": ""}], [{**row, "changes": []}]]:
            with self.subTest(rows=len(items)):
                self.submit(*items, status=400)
        self.submit(row, status=400, unknown=0)
        for changes in [{}, {"title": "越界"}, {"status": "done"}, {"priority": None}, {"priority": "urgent"},
                        {"dueDate": "2026-02-29"}, {"dueDate": "20261220"}, {"matterId": "1"},
                        {"matterId": True}, {"matterId": -1}, {"matterId": 1.0}]:
            with self.subTest(changes=changes):
                self.submit(edit(self.a, **changes), status=400)
        self.submit(edit(self.a, matterId=9999), status=409)
        self.assertFalse(ChangeRecord.objects.exists())

    def test_checks_final_duplicate_keys_and_permits_swaps(self):
        another, _ = self.create_task(self.a["title"], dueDate="2026-12-20")
        self.submit(edit(self.a, dueDate=another["dueDate"]), status=409)
        self.submit(edit(another, dueDate=None), edit(self.a, priority="low"), status=409)
        self.submit(edit(another, dueDate="2026-12-21"), edit(self.a, dueDate="2026-12-21"), status=409)
        result = self.submit(edit(another, dueDate=None), edit(self.a, dueDate=another["dueDate"]))
        self.assertEqual([item["dueDate"] for item in result["results"]], [None, another["dueDate"]])

    def test_stale_or_tampered_undo_cannot_overwrite_later_updates(self):
        result = self.submit(edit(self.a, priority="high"), edit(self.b, priority="low"))
        a, b = result["results"]
        token = result["undoToken"]
        self.submit(edit(a, priority="medium"), status=409, undoToken=token)
        self.submit(edit(a, priority="low"), edit(b, priority="medium"), status=409, undoToken=token)
        self.submit(edit(a, priority="medium"), edit(b, priority="medium"), status=409, undoToken=token + "x")
        self.submit(edit(b, priority="high"))
        self.submit(edit(a, priority="medium"), edit(b, priority="medium"), status=409, undoToken=token)
        self.assertEqual(Task.objects.filter(priority="high").count(), 2)

    def test_noop_keeps_version_and_audit(self):
        result = self.submit(edit(self.a, priority="medium", matterId=None))
        self.assertEqual(result["results"], [self.a])
        self.assertFalse(ChangeRecord.objects.exists())

    def test_conflict_during_second_update_rolls_back_first_and_its_audit(self):
        def locked(task, changes):
            if task.id == self.b["id"]:
                raise OperationalError("database is locked")
            return update_task(task, changes)

        with patch("apps.tracker.quick_edit.update_task", side_effect=locked):
            self.submit(edit(self.a, priority="low"), edit(self.b, priority="low"), status=409)
        self.assertFalse(ChangeRecord.objects.exists())
        self.assertEqual(Task.objects.filter(priority="medium").count(), 2)

    def test_cross_site_and_read_requests_never_write(self):
        body = {"items": [edit(self.a, priority="high")]}
        response = self.client.post(self.url, body, HTTP_ORIGIN="https://example.com")
        self.assertEqual(response.status_code, 403)
        self.assertEqual(self.client.get(self.url).status_code, 405)
        self.assertFalse(ChangeRecord.objects.exists())
