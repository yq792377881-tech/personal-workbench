from apps.tracker.models import Task, TaskDependency
from apps.tracker.testing import ApiTestCase, at, frozen_now

from .models import Change, Estimate, Slot, TimeEntry, WorkDay


class FlowTests(ApiTestCase):
    day = "2026-12-16"
    tomorrow = "2026-12-17"
    url = "/api/planning/"

    def setUp(self):
        super().setUp()
        self.enterContext(frozen_now(at("2026-12-16T08:35:30+08:00")))
        WorkDay.objects.create(date=self.day, start=540, end=660)
        WorkDay.objects.create(date=self.tomorrow, start=540, end=660)
        self.task = Task.objects.create(title="急事", due_date=self.tomorrow)
        Estimate.objects.create(task=self.task, minutes=30)
        self.old = Task.objects.create(title="准备文档", due_date=self.tomorrow)
        Estimate.objects.create(task=self.old, minutes=45)
        self.slot = Slot.objects.create(task=self.old, date=self.day, start=540, end=600)

    def plan(self):
        return self.client.get(self.url).json()

    def action(self, action="preview", code=200, **params):
        body = dict(action=action, insertAt="09:20", day=self.day, ids=[self.task.pk], revision=self.plan()["revision"])
        result = self.client.post(self.url, {**body, **params})
        self.assertEqual(result.status_code, code, result.content)
        return result.json()

    def replay(self):
        result = self.client.get(self.url + "replay/", {"date": self.day})
        self.assertEqual(result.status_code, 200, result.content)
        return result.json()

    def test_insert_preview_confirm_undo(self):
        before = self.plan()
        proposal = self.action()
        self.assertEqual(before, self.plan())
        first, second = proposal["moves"]
        self.assertEqual((first["start"], first["end"]), ("09:20", "09:50"))
        self.assertEqual((second["start"], second["end"]), ("09:50", "10:50"))
        self.action("apply", 400, moves=proposal["moves"])
        self.action("apply", 409, moves=proposal["moves"], forecastRevision="0"*64)
        self.action("apply", 400, moves=[first], forecastRevision=proposal["forecastRevision"])
        self.assertFalse(Change.objects.exists())
        applied = self.action("apply", moves=proposal["moves"], forecastRevision=proposal["forecastRevision"])
        self.assertTrue(applied["canUndo"])
        self.assertEqual(Slot.objects.count(), 2)
        undo = self.client.post(self.url, dict(action="undo", revision=applied["revision"]))
        self.assertEqual(undo.status_code, 200)
        self.assertEqual(Slot.objects.get().task, self.old)
        self.assertEqual(Slot.objects.get().start, 540)
        history = [e for e in self.replay()["events"] if e["kind"] in ("moved", "placed")]
        self.assertEqual(len(history), 2)
        self.assertTrue(all("已撤销" in e["detail"] for e in history))

    def test_no_implicit_loss_of_displaced_work(self):
        self.old.due_date = self.day
        self.old.save()
        failed = self.action(insertAt="09:55")
        self.assertEqual(failed["missed"][0]["title"], self.old.title)
        self.action("apply", 400, insertAt="09:55", moves=failed["moves"], forecastRevision="0"*64)
        self.assertEqual(Slot.objects.get().task, self.old)
        alternative = self.action(insertAt="10:00")
        self.assertEqual(len(alternative["moves"]), 1)

    def test_fixed_and_locked_and_completed(self):
        self.slot.locked = True
        self.slot.save()
        self.action(code=400)
        self.slot.locked = False
        self.slot.save()
        self.old.status = "done"
        self.old.save()
        self.action(code=400)
        self.slot.task = None
        self.slot.save()
        self.action(code=400)
        self.assertFalse(Change.objects.exists())

    def test_invalid_or_stale_drop(self):
        for params in [dict(insertAt="08:55"), dict(insertAt="10:31"), dict(order=[self.task.pk]),
                       dict(ids=[self.old.pk, self.task.pk]), dict(insertAt="25:00")]:
            self.action(code=400, **params)
        snapshot = self.plan()["revision"]
        TaskDependency.objects.create(task=self.old, prerequisite=self.task)
        self.action(code=400)
        self.action("apply", 409, revision=snapshot, moves=[], forecastRevision="0"*64)
        self.action(code=400, ids=[self.old.pk])
        self.assertFalse(Change.objects.exists())

    def test_current_booking_protected_and_time_rechecked(self):
        preview = self.action()
        with frozen_now(at("2026-12-16T09:05:10+08:00")):
            self.action("apply", 400, moves=preview["moves"], forecastRevision=preview["forecastRevision"])
            self.action(code=400, insertAt="09:00")
            self.action(code=400, insertAt="10:00", ids=[self.old.pk])
        self.assertFalse(Change.objects.exists())

    def test_replay_preserves_unknown_and_excludes_notes(self):
        initial = self.replay()
        self.assertIsNone(initial["actual"])
        self.assertEqual(initial["planned"], 60)
        self.assertEqual(len(initial["pending"]), 1)
        self.assertEqual([e["kind"] for e in initial["events"]], ["created", "created", "plan"])
        TimeEntry.objects.create(day=self.day, title="登记工时", start=481, end=512, note="测试私有备注")
        Slot.objects.create(date=self.day, start=600, end=620, title="固定")
        self.old.status = "done"
        self.old.done_at = at("2026-12-16T00:20:01+00:00")
        self.old.save()
        replay = self.replay()
        self.assertEqual(replay["actual"], 31)
        self.assertEqual(replay["planned"], 60)
        self.assertEqual(replay["pending"], [])
        self.assertNotIn("测试私有备注", str(replay))
        self.assertEqual([e["time"] for e in replay["events"]][:2], ["08:01", "08:20"])
        self.assertEqual(self.client.get(self.url + "replay/", {"date": self.tomorrow}).status_code, 400)
        self.assertEqual(self.client.post(self.url + "replay/", {}).status_code, 405)
