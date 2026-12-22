from .models import ChangeRecord, Task
from .testing import ApiTestCase, at, frozen_now


class ReportProtectionTests(ApiTestCase):
    url = "/api/reports/2026/51/"

    def test_missing_or_invalid_revision_cannot_replace_saved_text(self):
        self.client.put(self.url, {"title": "手改", "sections": {"done": "不能丢"}, "revision": 0})
        for body in ({}, {"revision": None}, {"revision": True}, {"revision": "1"}, {"revision": -1}):
            with self.subTest(body=body):
                self.assertEqual(self.client.post(self.url + "generate/", body).status_code, 400)
                self.assertEqual(self.client.put(self.url, body).status_code, 400)
        saved = self.client.get(self.url).json()
        self.assertEqual((saved["revision"], saved["sections"]["done"]), (1, "不能丢"))

    def test_a_nonzero_revision_does_not_create_a_new_report(self):
        self.assertEqual(self.client.post(self.url + "generate/", {"revision": 3}).status_code, 409)
        self.assertFalse(self.client.get(self.url).json()["exists"])


class TaskReliabilityTests(ApiTestCase):
    def change(self, task, **changes):
        result = self.client.patch(f"/api/tasks/{task['id']}/", changes)
        self.assertEqual(result.status_code, 200, result.content)

    def finish(self, task, day):
        with frozen_now(at(f"{day}T12:00:00+08:00")):
            self.change(task, status="done")

    def test_new_tasks_deduplicate_within_the_same_matter_and_repeat_rule_only(self):
        a = self.create_matter("甲")
        b = self.create_matter("乙")
        for matter, repeat in ((a, "daily"), (b, "daily"), (b, "none")):
            args = dict(dueDate="2026-12-16", matterId=matter["id"], repeat=repeat)
            self.assertEqual(self.create_task("汇总", **args)[1], 201)
            self.assertEqual(self.create_task("汇总", **args)[1], 200)

    def test_an_unrelated_task_does_not_absorb_the_next_occurrence(self):
        a = self.create_matter("甲")
        b = self.create_matter("乙")
        task, _ = self.create_task("汇总", dueDate="2026-12-16", repeat="daily", matterId=a["id"])
        self.create_task("汇总", dueDate="2026-12-17", matterId=b["id"])
        self.finish(task, "2026-12-16")
        self.assertEqual(Task.objects.filter(due_date="2026-12-17", matter_id=a["id"], repeat="daily").count(), 1)

    def test_reopen_and_recomplete_does_not_duplicate_even_if_successor_was_edited(self):
        task, _ = self.create_task("月结", dueDate="2027-01-31", repeat="monthly")
        self.finish(task, "2027-01-31")
        following = self.client.get("/api/tasks/").json()["results"][0]
        self.change(following, title="新标题")
        self.change(task, status="todo")
        self.finish(task, "2027-02-01")
        self.assertEqual(Task.objects.count(), 2)
        self.assertEqual(Task.objects.get(pk=following["id"]).title, "新标题")

    def test_end_of_month_and_leap_day_survive_several_generations(self):
        for repeat, dates in (
            ("monthly", ["2027-01-31", "2027-02-28", "2027-03-31"]),
            ("quarterly", ["2027-05-31", "2027-08-31", "2027-11-30", "2028-02-29", "2028-05-31"]),
            ("yearly", ["2028-02-29", "2029-02-28", "2030-02-28", "2031-02-28", "2032-02-29"]),
        ):
            with self.subTest(repeat=repeat):
                Task.objects.all().delete()
                task, _ = self.create_task("周期复核", dueDate=dates[0], repeat=repeat)
                for current, following in zip(dates, dates[1:]):
                    self.finish(task, current)
                    [task] = self.client.get("/api/tasks/").json()["results"]
                    self.assertEqual(task["dueDate"], following)

    def test_user_changed_due_date_starts_a_new_anchor(self):
        task, _ = self.create_task("复核", dueDate="2027-01-31", repeat="monthly")
        self.finish(task, "2027-01-31")
        [following] = self.client.get("/api/tasks/").json()["results"]
        self.change(following, dueDate="2027-02-16")
        self.finish(following, "2027-02-16")
        self.assertTrue(Task.objects.filter(due_date="2027-03-16").exists())

    def test_reassign_and_legacy_timeline_values(self):
        a, b = self.create_matter("甲"), self.create_matter("乙")
        task, _ = self.create_task("复核", matterId=a["id"])
        self.change(task, matterId=b["id"])
        url = f"/api/matters/{b['id']}/timeline/"
        record = ChangeRecord.objects.get(task_id=task["id"], field="matter")
        expected = f"#{a['id']} 甲 → #{b['id']} 乙"
        for old, new in [(record.old_value, record.new_value), (f"#{a['id']} 甲", f"#{b['id']} 乙")]:
            record.old_value, record.new_value = old, new
            record.save()
            timeline = self.client.get(url).json()["results"]
            self.assertTrue(any(expected in entry.get("text", "") for entry in timeline))


class CheckpointTests(ApiTestCase):
    def setUp(self):
        super().setUp()
        self.task, _ = self.create_task("复核", dueDate="2026-12-18")
        self.url = f"/api/tasks/{self.task['id']}/checkpoint/"
        self.body = {
            "progress": "已核对到第 24 行", "location": "明细表 A24", "nextStep": "核实新增项",
            "filename": "账单.csv", "fingerprint": "a" * 64, "paused": True, "revision": 0,
        }

    def test_pause_resume_and_relocate_do_not_alter_deadline_or_completion(self):
        self.assertIsNone(self.client.get(self.url).json()["checkpoint"])
        self.assertEqual(self.client.put(self.url, self.body).json()["revision"], 1)
        saved = self.client.get(self.url).json()["checkpoint"]
        self.assertEqual((saved["progress"], saved["paused"]), ("已核对到第 24 行", True))
        result = self.client.put(self.url, {**saved, "paused": False, "location": "新明细 B31"})
        self.assertEqual(result.json()["revision"], 2)
        recovered = self.client.get(self.url).json()["checkpoint"]
        self.assertEqual((recovered["location"], recovered["paused"]), ("新明细 B31", False))
        task = self.client.get(f"/api/tasks/{self.task['id']}/").json()
        self.assertEqual((task["status"], task["dueDate"]), ("todo", "2026-12-18"))

    def test_invalid_or_stale_checkpoint_is_rejected(self):
        for partial in ({"fingerprint": "invalid"}, {"filename": ""}, {"nextStep": "  "}, {"paused": False}):
            self.assertEqual(self.client.put(self.url, {**self.body, **partial}).status_code, 400)
        self.assertEqual(self.client.put(self.url, self.body).status_code, 200)
        self.assertEqual(self.client.put(self.url, {**self.body, "progress": "旧版"}).status_code, 409)
        self.assertEqual(self.client.get(self.url).json()["checkpoint"]["progress"], self.body["progress"])
