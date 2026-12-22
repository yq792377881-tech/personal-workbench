import io
import json
from contextlib import redirect_stderr, redirect_stdout

from . import wb
from .models import ChangeRecord, Task, TaskDependency
from .testing import ApiTestCase


class DependencyTests(ApiTestCase):
    def setUp(self):
        super().setUp()
        self.a = self.create_task("查收材料", dueDate="2026-12-17", notes="仅待办详情可见")[0]["id"]
        self.b = self.create_task("校对版本")[0]["id"]
        self.c = self.create_task("提交报告")[0]["id"]

    def read(self, task):
        response = self.client.get(f"/api/tasks/{task}/dependencies/")
        self.assertEqual(response.status_code, 200, response.content)
        return response.json()

    def save(self, task, ids, *, status=200, revision=None):
        revision = revision or self.read(task)["revision"]
        response = self.client.put(f"/api/tasks/{task}/dependencies/", {"revision": revision, "ids": ids})
        self.assertEqual(response.status_code, status, response.content)
        return response.json()

    def change(self, task, value, *, status=200):
        response = self.client.patch(f"/api/tasks/{task}/", {"status": value})
        self.assertEqual(response.status_code, status, response.content)
        return response.json()

    def test_direct_links_only_and_no_private_notes(self):
        self.save(self.b, [self.a])
        self.save(self.c, [self.b])
        state = self.read(self.b)
        self.assertEqual(state["prerequisites"], [{
            "id": self.a, "title": "查收材料", "status": "todo", "dueDate": "2026-12-17",
        }])
        self.assertEqual(state["options"], state["prerequisites"])
        self.assertEqual([t["id"] for t in state["dependents"]], [self.c])
        self.assertEqual(self.read(self.a)["options"], [])
        with self.assertNumQueries(3):
            result = self.client.get("/api/tasks/").json()["results"]
        row = next(t for t in result if t["id"] == self.b)
        self.assertEqual(row["prerequisites"], state["prerequisites"])
        self.assertEqual(row["dependents"], state["dependents"])

    def test_self_and_indirect_cycle_cannot_replace_existing_links(self):
        self.save(self.b, [self.a])
        self.save(self.c, [self.b])
        self.save(self.b, [self.b], status=400)
        self.save(self.b, [self.c], status=400)
        self.save(self.a, [self.c], status=400)
        self.assertEqual(TaskDependency.objects.count(), 2)
        self.assertEqual(self.read(self.b)["prerequisites"][0]["id"], self.a)

    def test_long_chains_checked_without_recursion(self):
        rows = Task.objects.bulk_create(Task(title=str(i)) for i in range(1100))
        TaskDependency.objects.bulk_create(
            TaskDependency(task=task, prerequisite=prev) for prev, task in zip(rows, rows[1:])
        )
        self.save(rows[0].id, [rows[-1].id], status=400)

    def test_invalid_input_and_cross_origin_never_replace_links(self):
        url = f"/api/tasks/{self.c}/dependencies/"
        state = self.save(self.c, [self.a])
        for ids in (None, {}, "1", [None], [True], [1.5], ["1"], [0], [-1], [2**63],
                    [self.b, 999], [self.b, self.b]):
            with self.subTest(ids=ids):
                self.save(self.c, ids, status=400, revision=state["revision"])
        self.assertEqual(self.client.put(url, {"ids": []}).status_code, 400)
        body = {"ids": [], "revision": state["revision"]}
        self.assertEqual(self.client.put(url, body, HTTP_ORIGIN="https://other.test").status_code, 403)
        self.assertEqual(self.read(self.c), state)
        self.assertEqual(self.client.get("/api/tasks/999/dependencies/").status_code, 404)

    def test_reject_stale_relation_or_prerequisite_state(self):
        old = self.read(self.c)
        saved = self.save(self.c, [self.a])
        self.save(self.c, [self.b], status=409, revision=old["revision"])
        self.change(self.a, "done")
        self.save(self.c, [], status=409, revision=saved["revision"])
        self.assertEqual(self.read(self.c)["prerequisites"][0]["status"], "done")

    def test_only_real_changes_recorded_and_visible_in_timeline(self):
        matter = self.create_matter()["id"]
        self.client.patch(f"/api/tasks/{self.c}/", {"matterId": matter})
        state = self.save(self.c, [self.a, self.b])
        self.assertEqual(self.save(self.c, [self.b, self.a]), state)
        changes = ChangeRecord.objects.filter(task_id=self.c, field="prerequisites")
        self.assertEqual(changes.count(), 1)
        self.save(self.c, [])
        self.assertEqual(changes.count(), 2)
        timeline = self.client.get(f"/api/matters/{matter}/timeline/").json()["results"]
        edits = [t for t in timeline if t.get("field") == "prerequisites"]
        self.assertIn(f"前置待办：#{self.a}、#{self.b} → 无", edits[0]["text"])

    def test_must_complete_all_prerequisites_then_reopen_in_reverse_order(self):
        self.save(self.c, [self.a, self.b])
        self.change(self.a, "done")
        for status in ("doing", "done"):
            self.assertIn(f"#{self.b}", self.change(self.c, status, status=409)["detail"])
        updated = self.client.patch(f"/api/tasks/{self.c}/", {"notes": "已收到一份材料"}).json()
        self.assertEqual(updated["status"], "todo")
        self.assertIsNone(updated["doneAt"])
        self.change(self.b, "done")
        self.change(self.c, "doing")
        self.change(self.c, "done")
        self.save(self.c, [], status=400)
        self.assertIn(f"#{self.c}", self.change(self.a, "todo", status=409)["detail"])
        self.change(self.c, "todo")
        self.change(self.a, "todo")
        self.change(self.c, "done", status=409)

    def test_cannot_delete_referenced_task_until_detached_or_dependent_deleted(self):
        self.save(self.b, [self.a])
        self.save(self.c, [self.a])
        self.save(self.b, [])
        self.assertEqual(self.client.delete(f"/api/tasks/{self.a}/").status_code, 409)
        self.assertEqual(self.client.delete(f"/api/tasks/{self.c}/").status_code, 204)
        self.assertEqual(self.client.delete(f"/api/tasks/{self.a}/").status_code, 204)

    def test_blocked_task_can_save_progress_but_not_resume_until_all_ready(self):
        self.save(self.c, [self.a, self.b])
        url = f"/api/tasks/{self.c}/checkpoint/"
        body = {
            "progress": "已整理提纲", "location": "第一节", "nextStep": "补充材料",
            "filename": "", "fingerprint": "", "paused": True, "revision": 0,
        }
        self.assertEqual(self.client.put(url, body).json(), {"revision": 1})
        body.update(revision=1, progress="已完成第一节")
        self.assertEqual(self.client.put(url, body).json(), {"revision": 2})
        saved = self.client.get(url).json()["checkpoint"]
        self.change(self.a, "done")
        resume = {**saved, "paused": False, "location": "第二节"}
        response = self.client.put(url, resume)
        self.assertEqual(response.status_code, 409)
        self.assertIn(f"前置待办 #{self.b}", response.json()["detail"])
        self.assertEqual(self.client.get(url).json()["checkpoint"], saved)
        self.change(self.b, "done")
        self.assertEqual(self.client.put(url, resume).json(), {"revision": 3})
        self.assertFalse(self.client.get(url).json()["checkpoint"]["paused"])

    def test_next_occurrence_does_not_inherit_dependencies(self):
        self.client.patch(f"/api/tasks/{self.b}/", {"dueDate": "2026-12-17", "repeat": "weekly"})
        self.save(self.b, [self.a])
        self.save(self.c, [self.b])
        self.change(self.b, "done", status=409)
        self.assertFalse(Task.objects.filter(previous_occurrence_id=self.b).exists())
        self.change(self.a, "done")
        self.change(self.b, "done")
        state = self.read(Task.objects.get(previous_occurrence_id=self.b).pk)
        self.assertEqual((state["prerequisites"], state["dependents"]), ([], []))

    def test_cli_reports_links_and_refuses_blocked_completion(self):
        self.save(self.b, [self.a])
        out, err = io.StringIO(), io.StringIO()
        with redirect_stdout(out), redirect_stderr(err):
            self.assertEqual(wb.main(["task", "list", "--filter", "all"]), 0)
            self.assertEqual(wb.main(["task", "update", str(self.b), "--done"]), 1)
        task = next(t for t in json.loads(out.getvalue())["tasks"] if t["id"] == self.b)
        self.assertEqual(task["prerequisites"][0]["dueDate"], "2026-12-17")
        self.assertIn("task-conflict", err.getvalue())
        self.assertEqual(Task.objects.get(pk=self.b).status, "todo")
