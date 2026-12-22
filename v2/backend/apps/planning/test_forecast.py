from datetime import date, timedelta

from apps.tracker.models import Task
from apps.tracker.testing import ApiTestCase, at, frozen_now

from .models import Change, Estimate, Goal, Slot, WorkDay


class WeeklyForecastTests(ApiTestCase):
    url = "/api/planning/"
    today = date(2026, 12, 16)
    tomorrow = today + timedelta(days=1)
    friday = today + timedelta(days=2)
    monday = today + timedelta(days=5)

    def setUp(self):
        super().setUp()
        # 上海周三上午 9:15，今天的工作时段已有一部分过去。
        self.enterContext(frozen_now(at("2026-12-16T01:15:00+00:00")))

    def task(self, minutes=30, due=today, **fields):
        task = Task.objects.create(title="核对", due_date=due, **fields)
        if minutes is not None:
            Estimate.objects.create(task=task, minutes=minutes)
        return task.id

    def state(self, day=today):
        response = self.client.get(self.url, {"date": day})
        self.assertEqual(response.status_code, 200, response.content)
        return response.json()

    def command(self, action, ids=None, expected=200, **data):
        data.setdefault("revision", self.state()["revision"])
        if ids:
            data.update(ids=ids, day=self.today)
        response = self.client.post(self.url, dict(action=action, **data))
        self.assertEqual(response.status_code, expected, response.content)
        return response.json()

    def test_competing_for_one_slot_order_and_no_writes(self):
        WorkDay.objects.create(date=self.today, start=540, end=615)
        last = self.task(45)
        focus = self.task(30)
        first = self.task(20, priority="high")
        week = Goal.objects.create(title="目标", outcome="结果", span="week", start=self.today - timedelta(days=2),
                                   end=self.today + timedelta(days=4))
        week.tasks.add(focus)
        data = self.state()
        forecast = data["forecast"]
        self.assertEqual([i["id"] for i in forecast["items"]], [first, focus, last])
        a, b, c = forecast["items"]
        self.assertEqual((a["start"], a["end"], b["start"], b["end"]), ("09:15", "09:35", "09:35", "10:05"))
        self.assertEqual((c["status"], c["longest"], c["competing"]), ("capacity", 10, [first, focus]))
        self.assertIsNone(c["day"])
        self.assertEqual(forecast["days"][0], dict(date="2026-12-16", available=60, demand=95,
                                                   allocated=50, shortfall=35))
        self.assertEqual(data["tasks"][-1]["latest"], "12/16 09:30")
        self.assertFalse(Slot.objects.exists())
        self.assertFalse(Change.objects.exists())

    def test_gap_fragments_not_added_together_and_overlap_is_counted_once(self):
        WorkDay.objects.create(date=self.today, start=555, end=645)
        Slot.objects.create(date=self.today, start=585, end=605, locked=True)
        Slot.objects.create(date=self.today, start=600, end=615, locked=True)
        self.task(60)
        self.task(30)
        data = self.state()["forecast"]
        a, b = data["items"]
        self.assertEqual((a["status"], a["longest"], a["competing"]), ("fragmented", 30, []))
        self.assertEqual((b["status"], b["start"]), ("fits", "09:15"))
        self.assertEqual((data["days"][0]["available"], data["days"][0]["allocated"]), (60, 30))

    def test_unknown_day_rest_and_known_later_time(self):
        WorkDay.objects.create(date=self.tomorrow, start=0, end=0)
        WorkDay.objects.create(date=self.friday, start=540, end=600)
        self.task(30)
        self.task(30, self.tomorrow)
        self.task(45, self.friday)
        data = self.state()["forecast"]
        self.assertEqual([(i["status"], i["longest"]) for i in data["items"]],
                         [("uncertain", None), ("uncertain", 0), ("fits", 60)])
        self.assertEqual([i["available"] for i in data["days"][:3]], [None, 0, 60])
        self.assertEqual([i["demand"] for i in data["days"][:3]], [30, 60, 105])
        self.assertTrue(all(i["shortfall"] is None for i in data["days"]))
        WorkDay.objects.create(date=self.today, start=0, end=0)
        self.assertEqual([i["shortfall"] for i in self.state()["forecast"]["days"][:3]], [30, 60, 45])

    def test_active_locked_late_short_unknown_and_done(self):
        WorkDay.objects.create(date=self.today, start=480, end=840)
        for start, minutes, fields in [(480, 30, dict(locked=True)), (510, 30, {}), (540, 30, {}),
                                       (570, 45, {}), (600, None, {}), (630, 30, {})]:
            task = self.task(minutes, status="done" if start == 630 else "todo")
            Slot.objects.create(task_id=task, date=self.today, start=start, end=start + 30, **fields)
        Slot.objects.create(task_id=self.task(), date=self.tomorrow, start=570, end=600)
        self.task(None)
        self.task(due=None)
        self.task(due=self.monday)
        data = self.state()["forecast"]
        self.assertEqual([i["status"] for i in data["items"]],
                         ["locked", "fits", "scheduled", "short", "estimate", "late", "estimate"])
        self.assertEqual(data["items"][1]["start"], "11:00")
        self.assertEqual((data["days"][0]["demand"], data["days"][0]["available"]), (30, 180))

    def test_overdue_uses_sunday_limit_and_future_week_respects_prior_deadlines(self):
        WorkDay.objects.create(date=self.tomorrow, start=540, end=600)
        WorkDay.objects.create(date=self.monday, start=540, end=600)
        overdue = self.task(45, self.today - timedelta(days=2))
        self.task()
        Slot.objects.create(task_id=self.task(30, self.tomorrow), date=self.tomorrow, start=585, end=615)
        data = self.state()["forecast"]
        self.assertEqual((data["items"][0]["id"], data["items"][0]["day"]), (overdue, "2026-12-17"))
        self.assertEqual([i["demand"] for i in data["days"]], [30, 30, 30, 30, 75])
        later = self.state(self.monday)["forecast"]
        self.assertEqual([i["status"] for i in later["items"]], ["fits", "prior", "scheduled"])
        self.assertEqual(later["days"][-1]["demand"], 45)
        self.assertEqual(self.state(self.today - timedelta(days=7))["forecast"], dict(days=[], items=[]))

    def test_full_preview_replaces_prior_slots_and_predicts_other_work(self):
        WorkDay.objects.create(date=self.today, start=555, end=675)
        due = self.task(90)
        selected = self.task(60, None)
        Slot.objects.create(task_id=selected, date=self.today, start=645, end=675)
        initial = self.state()["forecast"]
        self.assertEqual(initial["items"][0]["status"], "fits")
        preview = self.command("preview", [selected])
        self.assertEqual(preview["beforeForecast"], initial)
        self.assertEqual(preview["forecast"]["items"][0]["status"], "capacity")
        self.assertEqual(preview["forecast"]["days"][0]["available"], 60)
        self.assertEqual(self.state()["forecast"], initial)
        confirmed = self.command("apply", [selected], moves=preview["moves"])
        self.assertEqual(confirmed["forecast"], preview["forecast"])
        self.assertEqual(self.command("undo")["forecast"], initial)
        partial = self.command("preview", [due, selected])
        self.assertEqual(len(partial["missed"]), 1)
        self.assertNotIn("forecast", partial)
        self.assertNotIn("beforeForecast", partial)

    def test_contention_attribution_only_names_relevant_first_three(self):
        WorkDay.objects.create(date=self.today, start=555, end=710)
        Slot.objects.create(date=self.today, start=565, end=590, locked=True)
        self.task(10)
        owners = [self.task(15) for _ in range(4)]
        self.task(80)
        row = self.state()["forecast"]["items"][-1]
        self.assertEqual(row["competing"], owners[:3])
        self.assertEqual(row["longest"], 60)

    def test_unselected_work_no_longer_fits_even_though_selected_moves_did_not_change(self):
        WorkDay.objects.create(date=self.today, start=555, end=615)
        WorkDay.objects.create(date=self.tomorrow, start=540, end=660)
        self.task(60, self.tomorrow)
        selected = self.task(120, self.tomorrow)
        state = self.state()
        preview = self.command("preview", [selected])
        self.assertEqual(preview["forecast"]["items"][0]["status"], "fits")
        with frozen_now(at("2026-12-16T09:16:00+08:00")):
            updated = self.command("preview", [selected])
            self.assertEqual(updated["moves"], preview["moves"])
            self.assertEqual(updated["forecast"]["items"][0]["status"], "capacity")
            self.assertNotEqual(updated["forecastRevision"], preview["forecastRevision"])
            self.assertEqual(self.state()["revision"], state["revision"])
            self.command("apply", [selected], expected=409, revision=state["revision"],
                         moves=preview["moves"], forecastRevision=preview["forecastRevision"])
            self.assertFalse(Slot.objects.exists())
            self.assertFalse(Change.objects.exists())
            result = self.command("apply", [selected], moves=updated["moves"],
                                  forecastRevision=updated["forecastRevision"])
            self.assertEqual(result["forecast"], updated["forecast"])

    def test_clock_tick_alone_does_not_invalidate_preview_and_malformed_revisions_are_rejected(self):
        WorkDay.objects.create(date=self.today, start=555, end=615)
        WorkDay.objects.create(date=self.tomorrow, start=540, end=660)
        selected = self.task(120, self.tomorrow)
        preview = self.command("preview", [selected])
        for invalid in [None, "", " " + preview["forecastRevision"], "abcdef", []]:
            self.command("apply", [selected], expected=400, moves=preview["moves"], forecastRevision=invalid)
        with frozen_now(at("2026-12-16T09:16:00+08:00")):
            updated = self.command("preview", [selected])
            self.assertNotEqual(preview["forecast"]["days"][0]["available"],
                                updated["forecast"]["days"][0]["available"])
            self.assertEqual(preview["forecastRevision"], updated["forecastRevision"])
            self.command("apply", [selected], moves=preview["moves"], forecastRevision=preview["forecastRevision"])
