from unittest.mock import patch

from django.db import IntegrityError, OperationalError

from apps.journal.models import Review

from .models import RecycleEntry, Task, TaskOutcome, TaskReminder, WeeklyReport
from .testing import ApiTestCase, at, frozen_now


class TaskActivityTests(ApiTestCase):
    listing = "/api/reminders/"
    daily = "/api/retrospective/?span=day&date=2026-12-17"
    stamp = "2026-12-17T00:00:00+08:00"
    later = "2026-12-17T09:00:00+08:00"
    private = {"result": "私人成果说明", "evidence": "私人依据位置"}

    def setUp(self):
        super().setUp()
        self.enterContext(frozen_now(at(self.stamp)))
        self.task = self.create_task("整理记录", dueDate="2026-12-17")[0]
        self.pk = self.task["id"]
        self.url = f"/api/tasks/{self.pk}/"
        self.reminder = self.url + "reminder/"
        self.outcome = self.url + "outcome/"

    def read(self, url, status=200):
        response = self.client.get(url)
        self.assertEqual(response.status_code, status, response.content)
        self.assertEqual(response["Cache-Control"], "no-store")
        return response.json()

    def save(self, url, form, status=200, **fields):
        body = {"revision": form["revision"], "updatedAt": form["updatedAt"], **fields}
        response = self.client.put(url, body)
        self.assertEqual(response.status_code, status, response.content)
        return response.json()

    def update(self, **fields):
        response = self.client.patch(self.url, fields)
        self.assertEqual(response.status_code, 200, response.content)
        return response.json()

    def remove(self):
        self.assertEqual(self.client.delete(self.url).status_code, 204)
        entry, = self.read("/api/recycle/")["results"]
        for text in self.private.values():
            self.assertNotIn(text, str(entry))
        self.assertFalse(TaskReminder.objects.exists())
        self.assertFalse(TaskOutcome.objects.exists())
        return entry["id"]

    def recover(self, number):
        response = self.client.post(f"/api/recycle/{number}/restore/", {})
        self.assertEqual(response.status_code, 200, response.content)
        self.assertEqual(response.json(), {"kind": "task", "number": self.pk, "warnings": []})

    def test_reminders_order_crosses_shanghai_midnight_and_preserves_due_date(self):
        blank = self.read(self.reminder)
        self.assertEqual((blank["taskId"], blank["title"], blank["revision"], blank["at"]),
                         (self.pk, self.task["title"], 0, None))
        self.assertFalse(TaskReminder.objects.exists())
        self.assertEqual(at(blank["updatedAt"]), at(self.task["updatedAt"]))
        created = self.save(self.reminder, blank, at="2026-12-17T09:00:00")
        self.assertEqual(at(created["at"]), at(self.later))
        first = self.read(self.reminder)
        self.assertEqual(first, created)
        self.assertEqual(first["at"], self.later)
        self.assertEqual(self.read(self.url), self.task)
        other = self.create_task("先核对")[0]["id"]
        other_url = f"/api/tasks/{other}/reminder/"
        self.save(other_url, self.read(other_url), at="2026-12-16T16:01:00Z")
        early = self.read(other_url)
        with frozen_now(at("2026-12-17T00:02:00+08:00")):
            listing = self.read(self.listing)
            self.assertEqual(at(listing["now"]), at("2026-12-16T16:02:00Z"))
            self.assertEqual(listing["results"], [early, first])
        cancelled = self.save(self.reminder, created, at=None)
        self.assertEqual((cancelled["revision"], cancelled["at"]), (2, None))
        self.assertEqual(self.read(self.listing)["results"], [early])
        self.save(self.reminder, created, 409, at=self.later)
        self.assertEqual(self.read(self.reminder), cancelled)

    def test_invalid_times_versions_and_identifiers_do_not_create_rows(self):
        form = self.read(self.reminder)
        for value in ("2026-12-16T23:59:59+08:00", "2026-12-16T16:00:00Z", self.stamp,
                      "2026-12-17T00:00:00", "2026-12-32T08:00:00", False, []):
            with self.subTest(at=value):
                self.save(self.reminder, form, 400, at=value)
        for revision in (True, False, "0", 0.0, -1, 10**50, None):
            with self.subTest(revision=revision):
                self.save(self.reminder, form, 400, at=self.later, revision=revision)
        self.assertEqual(self.client.put(self.reminder, {"at": self.later}).status_code, 400)
        self.assertEqual(self.client.put(self.reminder, form, HTTP_ORIGIN="https://outside.invalid").status_code, 403)
        self.read("/api/tasks/0/reminder/", 400)
        self.read(f"/api/tasks/{10**80}/outcome/", 400)
        self.read("/api/tasks/999/reminder/", 404)
        self.assertFalse(TaskReminder.objects.exists())

    def test_stale_task_and_stale_activity_are_independent_conflicts(self):
        original = self.read(self.reminder)
        with frozen_now(at("2026-12-17T00:00:01+08:00")):
            self.update(title="更新标题")
        self.save(self.reminder, original, 409, at=self.later)
        current = self.read(self.reminder)
        self.save(self.reminder, current, at=self.later)
        saved = self.read(self.reminder)
        self.save(self.reminder, current, 409, at=None)
        self.assertEqual(self.read(self.reminder), saved)
        self.update(status="done")
        first = self.read(self.outcome)
        self.assertEqual((first["result"], first["evidence"], first["revision"], first["previous"]),
                         ("", "", 0, False))
        self.assertFalse(TaskOutcome.objects.exists())
        saved = self.save(self.outcome, first, **self.private)
        self.save(self.outcome, first, 409, result="覆盖尝试", evidence="")
        with frozen_now(at("2026-12-17T00:00:02+08:00")):
            self.update(priority="high")
        self.save(self.outcome, saved, 409, result="覆盖尝试", evidence="")
        self.assertEqual(self.read(self.outcome)["result"], self.private["result"])

    def test_done_reopen_and_recomplete_require_reconfirming_old_outcome(self):
        self.read(self.outcome, 409)
        self.save(self.outcome, self.read(self.reminder), 409, **self.private)
        self.save(self.reminder, self.read(self.reminder), at=self.later)
        self.update(status="done")
        self.read(self.reminder, 409)
        self.assertEqual(self.read(self.listing)["results"], [])
        outcome = self.save(self.outcome, self.read(self.outcome), **self.private)
        self.assertFalse(outcome["previous"])
        self.assertIn(self.private["result"], str(self.read(self.daily)))
        self.update(status="todo")
        self.read(self.outcome, 409)
        self.assertNotIn(self.private["result"], str(self.read(self.daily)))
        cleared = self.read(self.reminder)
        self.assertEqual((cleared["at"], cleared["revision"]), (None, 2))
        with frozen_now(at("2026-12-17T00:10:00+08:00")):
            self.update(status="done")
            old = self.read(self.outcome)
            self.assertTrue(old["previous"])
            self.assertEqual(old["result"], self.private["result"])
            self.assertNotIn(self.private["result"], str(self.read(self.daily)))
            self.save(self.outcome, outcome, 409, **self.private)
            new = self.save(self.outcome, old, result="重新确认", evidence="")
            self.assertFalse(new["previous"])
            self.assertEqual(new["revision"], old["revision"] + 1)
            self.assertIn("重新确认", str(self.read(self.daily)))
            self.assertNotIn(self.private["evidence"], str(self.read(self.daily)))

    def test_next_occurrence_inherits_neither_reminder_nor_private_result(self):
        self.update(repeat="weekly")
        self.save(self.reminder, self.read(self.reminder), at=self.later)
        self.update(status="done")
        self.save(self.outcome, self.read(self.outcome), **self.private)
        child = Task.objects.get(previous_occurrence_id=self.pk)
        self.assertEqual(str(child.due_date), "2026-12-24")
        next_url = f"/api/tasks/{child.pk}/"
        reminder = self.read(next_url + "reminder/")
        self.assertEqual((reminder["at"], reminder["revision"]), (None, 0))
        self.assertFalse(TaskOutcome.objects.filter(task=child).exists())
        self.assertEqual(Task.objects.count(), 2)
        self.assertEqual(self.client.patch(next_url, {"status": "done"}).status_code, 200)
        next_outcome = self.read(next_url + "outcome/")
        self.assertEqual((next_outcome["result"], next_outcome["evidence"], next_outcome["revision"]), ("", "", 0))
        self.assertEqual(Task.objects.count(), 3)

    def test_restored_fields_keep_values_and_reject_pre_delete_edits(self):
        saved = self.save(self.reminder, self.read(self.reminder), at=self.later)
        self.recover(self.remove())
        restored = self.read(self.reminder)
        self.assertEqual((at(restored["at"]), restored["revision"]), (at(saved["at"]), saved["revision"] + 1))
        self.save(self.reminder, saved, 409, at=None)
        self.update(status="done")
        old = self.save(self.outcome, self.read(self.outcome), **self.private)
        self.recover(self.remove())
        current = self.read(self.outcome)
        self.assertEqual(current["revision"], old["revision"] + 1)
        self.assertEqual(current["result"], old["result"])
        self.assertEqual(current["evidence"], old["evidence"])
        self.assertFalse(current["previous"])
        self.save(self.outcome, old, 409, result="过期编辑", evidence="")
        self.assertIn(self.private["result"], str(self.read(self.daily)))
        self.update(status="todo")
        self.assertIsNone(self.read(self.reminder)["at"])

    def test_recycle_entry_from_before_activity_migration_still_restores(self):
        number = self.remove()
        entry = RecycleEntry.objects.get(pk=number)
        entry.snapshot.pop("reminders")
        entry.snapshot.pop("outcomes")
        entry.save(update_fields=["snapshot"])
        self.recover(number)
        self.assertEqual(self.read(self.url), self.task)
        self.assertEqual(self.read(self.reminder)["revision"], 0)
        self.assertFalse(TaskOutcome.objects.exists())

    def test_only_selected_private_review_gets_results_and_report_never_does(self):
        self.update(status="done")
        initial = self.read(self.daily)
        self.save(self.outcome, self.read(self.outcome), **self.private)
        current = self.read(self.daily)
        row, = [r for r in current["rows"] if r["group"] == "done"]
        selection = {"selected": [row["key"]], "revision": initial["revision"]}
        self.assertEqual(self.client.post(self.daily, selection).status_code, 409)
        self.assertFalse(Review.objects.exists())
        selection["revision"] = current["revision"]
        self.assertEqual(self.client.post(self.daily, selection).status_code, 201)
        review = Review.objects.get()
        report = self.client.post("/api/reports/2026/51/generate/", {"revision": 0})
        self.assertEqual(report.status_code, 200, report.content)
        self.assertIn(self.task["title"], report.json()["text"])
        for text in self.private.values():
            self.assertIn(text, row["detail"])
            self.assertIn(text, review.fact)
            self.assertNotIn(text, str(report.json()))
            self.assertNotIn(text, str(WeeklyReport.objects.get().sections))
            for url in (self.url, "/api/tasks/?filter=all", "/api/today/", "/api/reports/2026/51/"):
                self.assertNotIn(text, str(self.read(url)))

    def test_previous_day_does_not_show_an_outcome_completed_at_shanghai_midnight(self):
        self.update(dueDate="2026-12-16")
        self.update(status="done")
        self.save(self.outcome, self.read(self.outcome), **self.private)
        previous, = self.read("/api/retrospective/?span=day&date=2026-12-16")["rows"]
        current, = self.read(self.daily)["rows"]
        self.assertEqual((previous["group"], current["group"]), ("later", "done"))
        for text in self.private.values():
            self.assertNotIn(text, previous["detail"])
            self.assertIn(text, current["detail"])

    def test_invalid_outcomes_and_concurrent_writes_never_replace_saved_content(self):
        self.update(status="done")
        first = self.read(self.outcome)
        for result, evidence in ((" ", ""), ("结果" * 501, ""), ("已完成", "据" * 501)):
            self.save(self.outcome, first, 400, result=result, evidence=evidence)
        self.assertFalse(TaskOutcome.objects.exists())
        saved = self.save(self.outcome, first, result="成" * 1000, evidence="据" * 500)
        for error in (IntegrityError("unique"), OperationalError("database is locked")):
            with patch.object(TaskOutcome.objects, "update_or_create", side_effect=error):
                self.save(self.outcome, saved, 409, **self.private)
        self.assertEqual(self.read(self.outcome), saved)
