from apps.tracker.models import Task, TaskDependency
from apps.tracker.testing import ApiTestCase, at, frozen_now

from .models import Slot, WorkDay


class PlanningTests(ApiTestCase):
    url = "/api/planning/"
    today = "2026-12-16"
    thu = "2026-12-17"
    fri = "2026-12-18"

    def setUp(self):
        super().setUp()
        context = frozen_now(at("2026-12-16T08:30:00+08:00"))
        context.__enter__()
        self.addCleanup(context.__exit__, None, None, None)

    def state(self):
        return self.client.get(self.url).json()

    def action(self, action, expect=200, **params):
        params.setdefault("revision", self.state()["revision"])
        result = self.client.post(self.url, {"action": action, **params})
        self.assertEqual(result.status_code, expect, result.content)
        return result.json()

    def task(self, title="核对", minutes=90, **kwargs):
        task, _ = self.create_task(title, **kwargs)
        self.action("estimate", taskId=task["id"], minutes=minutes)
        return task["id"]

    def test_latest_start_and_gap(self):
        self.task(dueDate=self.fri)
        self.assertEqual(self.state()["tasks"][0]["risk"], "日程不全")
        self.action("hours", days=[self.today], start="00:00", end="00:00")
        self.action("hours", days=[self.thu], start="14:00", end="16:00")
        self.action("hours", days=[self.fri], start="16:00", end="17:00")
        self.assertEqual(self.state()["tasks"][0]["latest"], "12/17 14:30")
        self.action("busy", day=self.thu, start="14:00", end="16:00", title="固定会议")
        self.assertEqual(self.state()["tasks"][0]["risk"], "连续时段缺 30 分钟")

    def test_batch_preview_persist_and_undo(self):
        ids = [self.task("准备"), self.task("提交", priority="high", dueDate=self.today)]
        self.action("hours", days=[self.today], start="09:00", end="12:00")
        preview = self.action("preview", day=self.today, ids=ids)
        self.assertEqual(preview["moves"][0]["taskId"], ids[1])
        self.assertFalse(Slot.objects.exists())
        result = self.action("apply", day=self.today, ids=ids, moves=preview["moves"])
        self.assertTrue(result["canUndo"])
        self.assertEqual(result["days"][2]["free"], 0)
        self.assertEqual(self.state()["tasks"][1]["slot"]["start"], "10:30")
        self.action("undo")
        self.assertFalse(Slot.objects.exists())
        self.action("undo", expect=400)
        self.assertEqual(str(Task.objects.get(pk=ids[1]).due_date), self.today)

    def test_overlap_and_continuity(self):
        i = self.task(minutes=60)
        self.action("hours", days=[self.today], start="09:00", end="11:00")
        self.action("busy", day=self.today, start="09:30", end="10:20", title="会议")
        self.action("busy", day=self.today, start="10:00", end="10:30", title="汇报")
        self.assertEqual(self.state()["days"][2]["capacity"], 60)
        self.assertEqual(len(self.action("preview", ids=[i], day=self.today)["missed"]), 1)
        self.action("apply", 400, ids=[i], day=self.today, moves=[])
        self.action("hours", 400, days=[self.today, self.fri], start="10:30", end="12:00")
        self.assertFalse(WorkDay.objects.filter(pk=self.fri).exists())

    def test_reject_stale_or_edited_proposal(self):
        ids = [self.task()]
        self.action("hours", days=[self.today], start="09:00", end="11:00")
        stale = self.state()["revision"]
        moves = self.action("preview", ids=ids, day=self.today)["moves"]
        moves[0]["end"] = "09:50"
        self.action("apply", 400, ids=ids, day=self.today, moves=moves)
        self.action("estimate", taskId=ids[0], minutes=None)
        self.action("apply", 409, revision=stale, ids=ids, day=self.today, moves=moves)
        self.assertFalse(Slot.objects.exists())
        self.assertEqual(self.state()["tasks"][0]["risk"], "待估时")

    def test_pick_exact_time_and_edit_agent_preview(self):
        a = self.task("整理笔记", 30)
        b = self.task("复盘", 20)
        self.action("hours", days=[self.today, self.thu], start="09:00", end="12:00")
        params = dict(ids=[a, b], day=self.today)
        suggested = self.action("preview", **params, order=[b, a])
        self.assertEqual(suggested["moves"][0]["start"], "09:00")
        manual = [dict(taskId=a, date=self.thu, start="11:15"), dict(taskId=b, date=self.today, start="11:20")]
        preview = self.action("preview", **params, placements=manual)
        self.assertFalse(Slot.objects.exists())
        self.action("apply", 400, **params, placements=manual, moves=preview["moves"])
        self.action("apply", 400, **params, placements=manual, moves=suggested["moves"],
                    forecastRevision=preview["forecastRevision"])
        result = self.action("apply", **params, placements=manual, moves=preview["moves"],
                             forecastRevision=preview["forecastRevision"])
        self.assertEqual([(s["start"], s["end"]) for s in result["days"][3]["slots"]], [("11:15", "11:45")])
        self.assertTrue(result["canUndo"])
        self.action("undo")
        self.assertFalse(Slot.objects.exists())

    def test_exact_time_rejects_conflicts_and_past(self):
        key = self.task("验证", 40, dueDate=self.today)
        self.action("hours", days=[self.today, self.thu], start="08:00", end="12:00")
        self.action("busy", day=self.today, start="10:00", end="11:00", title="固定会议")
        for day, start in [(self.today, "08:20"), (self.today, "09:50"), (self.today, "11:50"),
                           (self.thu, "09:00")]:
            self.action("preview", 400, day=self.today, ids=[key],
                        placements=[dict(taskId=key, date=day, start=start)])
        self.assertFalse(Slot.objects.filter(task_id=key).exists())

    def test_lock_and_replan(self):
        ids = [self.task()]
        self.action("hours", days=[self.today, self.thu], start="09:00", end="12:00")
        for day in [self.today, self.thu]:
            preview = self.action("preview", day=day, ids=ids)
            self.action("apply", day=day, ids=ids, moves=preview["moves"])
        self.action("undo")
        slot = Slot.objects.get()
        self.assertEqual(str(slot.date), self.today)
        state = self.action("lock", slotId=slot.id)
        self.assertEqual(state["days"][2]["capacity"], 90)
        self.assertEqual(state["days"][2]["free"], 90)
        self.action("preview", 400, ids=ids, day=self.thu)
        self.action("release", 400, slotId=slot.id)
        self.action("busy", 400, day=self.today, start="09:00", end="10:00", title="插单")

    def test_order_is_a_permutation_of_all_selected_tasks(self):
        a, b, c = self.task("第一"), self.task("第二"), self.task("未选中")
        for invalid in [[], [a], [a, a], [a, c], [b, a, b], [str(a), b], [True, b], [None, a]]:
            for action in ("preview", "apply"):
                with self.subTest(action=action, order=invalid):
                    self.action(action, 400, ids=[a, b], day=self.today, order=invalid)
        self.assertFalse(Slot.objects.exists())

    def test_manual_reorder_respects_time_order_and_preserves_fixed_slots(self):
        small = self.task("短任务", 30)
        long = self.task("长任务", 60)
        outside = self.task("其他安排", 30)
        self.action("hours", days=[self.today], start="09:00", end="13:00")
        self.action("busy", day=self.today, start="09:30", end="10:00", title="固定会议")
        Slot.objects.create(task_id=small, date=self.today, start=540, end=570)
        Slot.objects.create(task_id=long, date=self.today, start=600, end=660)
        fixed_task = Slot.objects.create(task_id=outside, date=self.today, start=750, end=780, locked=True)
        initial = self.state()
        self.action("reorder", 400, day=self.today, order=[outside, long])
        self.action("reorder", 409, revision="stale", day=self.today, order=[long, small])
        result = self.action("reorder", day=self.today, order=[long, small])
        self.assertTrue(result["canUndo"])
        slots = result["days"][2]["slots"]
        self.assertEqual([(s["taskId"], s["start"], s["end"]) for s in slots], [
            (None, "09:30", "10:00"),
            (long, "10:00", "11:00"),
            (small, "11:00", "11:30"),
            (outside, "12:30", "13:00"),
        ])
        self.assertTrue(Slot.objects.get(pk=fixed_task.pk).locked)
        undone = self.action("undo")
        self.assertEqual([(s["taskId"], s["start"], s["end"]) for s in undone["days"][2]["slots"]],
                         [(s["taskId"], s["start"], s["end"]) for s in initial["days"][2]["slots"]])

    def test_manual_reorder_rejects_missing_same_day_space_and_past_slots(self):
        small = self.task("短任务", 30)
        long = self.task("长任务", 60)
        self.action("hours", days=[self.today, self.thu], start="09:00", end="11:00")
        self.action("busy", day=self.today, start="09:30", end="10:00", title="固定会议")
        Slot.objects.create(task_id=small, date=self.today, start=540, end=570)
        Slot.objects.create(task_id=long, date=self.today, start=600, end=660)
        self.assertIn("当天没有足够的连续空档",
                      self.action("reorder", 400, day=self.today, order=[long, small])["detail"])
        self.assertEqual(self.state()["days"][3]["slots"], [])
        with frozen_now(at("2026-12-16T09:05:00+08:00")):
            self.assertIn("尚未开始",
                          self.action("reorder", 400, day=self.today, order=[long, small])["detail"])
        self.assertEqual(Slot.objects.get(task_id=small).start, 540)

    def test_manual_move_validates_duration_conflicts_and_records_undo(self):
        task = self.task("调整时段", 30)
        self.action("hours", days=[self.today], start="09:00", end="12:00")
        self.action("busy", day=self.today, start="10:00", end="10:30", title="固定会议")
        slot = Slot.objects.create(task_id=task, date=self.today, start=540, end=570)
        command = dict(slotId=slot.pk, taskId=task, day=self.today)
        self.action("move", 400, start="09:30", end="09:50", **command)
        self.action("move", 400, start="09:45", end="10:15", **command)
        moved = self.action("move", start="10:30", end="11:00", **command)
        self.assertTrue(moved["canUndo"])
        self.assertEqual(Slot.objects.get(pk=slot.pk).start, 630)
        self.action("undo")
        self.assertEqual(Slot.objects.get(task_id=task).start, 540)

    def test_manual_reorder_leaves_completed_and_blocked_tasks_as_booked(self):
        first = self.task("首项", 60)
        last = self.task("末项", 30)
        done = self.task("已结束", 30)
        blocked = self.task("等前置", 30)
        prerequisite = self.task("前置", 30)
        Task.objects.filter(pk=done).update(status=Task.Status.DONE)
        TaskDependency.objects.create(task_id=blocked, prerequisite_id=prerequisite)
        self.action("hours", days=[self.today], start="09:00", end="13:00")
        for task_id, start, end in [(first, 540, 600), (done, 600, 630), (blocked, 630, 660), (last, 660, 690)]:
            Slot.objects.create(task_id=task_id, date=self.today, start=start, end=end)
        for task_id in [done, blocked]:
            self.action("reorder", 400, day=self.today, order=[task_id, first])
        result = self.action("reorder", day=self.today, order=[last, first])
        self.assertEqual([(s["taskId"], s["start"]) for s in result["days"][2]["slots"]],
                         [(last, "09:00"), (done, "10:00"), (blocked, "10:30"), (first, "11:00")])

    def test_agent_order_only_changes_placement_priority(self):
        first = self.task("先到期", 45, dueDate=self.today)
        second = self.task("后到期", 30, dueDate=self.thu)
        self.action("hours", days=[self.today], start="09:00", end="11:00")
        params = dict(ids=[first, second], day=self.today)
        default = self.action("preview", **params)
        self.assertEqual(default["moves"][0]["taskId"], first)
        params["order"] = [second, first]
        reordered = self.action("preview", **params)
        self.assertFalse(Slot.objects.exists())
        self.assertEqual([m["taskId"] for m in reordered["moves"]], [second, first])
        self.assertEqual(reordered["moves"][1]["start"], "09:30")
        self.action("apply", 400, moves=default["moves"], **params)
        self.action("apply", moves=reordered["moves"], **params)
        self.assertEqual(Slot.objects.get(task_id=first).start, 570)
        self.assertEqual(str(Task.objects.get(pk=first).due_date), self.today)

    def test_repreview_does_not_move_deselected_or_missed_tasks(self):
        old = self.task("原安排", 120)
        new = self.task("插单", 45)
        today_only = self.task("当日截止", 45, dueDate=self.today)
        self.action("hours", days=[self.today, self.thu], start="09:00", end="10:00")
        original = Slot.objects.create(task_id=old, date=self.today, start=540, end=600)
        # 首次提案可以在释放出的 09:00 排入插单，原安排估时更长，无法连续排入。
        initial = self.action("preview", ids=[old, new], day=self.today, order=[new, old])
        self.assertEqual(initial["moves"][0]["date"], self.today)
        self.assertEqual(len(initial["missed"]), 1)
        self.action("apply", 400, ids=[old, new], day=self.today, order=[new, old], moves=initial["moves"])
        # 重选后需恢复原有占用，插单只能顺延到周四，不能擅自顺延今天硬截止的工作。
        retained = self.action("preview", ids=[new, today_only], day=self.today, order=[new, today_only])
        self.assertEqual(retained["missed"][0]["title"], "当日截止")
        final = self.action("preview", ids=[new], day=self.today)
        self.assertEqual(final["moves"][0]["date"], self.thu)
        self.action("apply", 400, ids=[new], day=self.today, moves=initial["moves"])
        self.action("apply", ids=[new], day=self.today, moves=final["moves"])
        self.assertTrue(Slot.objects.filter(pk=original.pk, task_id=old, date=self.today, start=540).exists())
        self.assertFalse(Slot.objects.filter(task_id=today_only).exists())

    def test_order_cannot_override_lock_or_stale_schedule(self):
        i = self.task(minutes=60)
        self.action("hours", days=[self.today, self.thu], start="09:00", end="10:00")
        slot = Slot.objects.create(task_id=i, date=self.today, start=540, end=600)
        params = dict(ids=[i], day=self.thu, order=[i])
        revision = self.state()["revision"]
        moves = self.action("preview", **params)["moves"]
        self.action("lock", slotId=slot.pk)
        self.action("apply", 409, revision=revision, moves=moves, **params)
        self.action("preview", 400, **params)
        self.action("apply", 400, moves=moves, **params)
        slot.refresh_from_db()
        self.assertTrue(slot.locked)
        self.assertEqual(str(slot.date), self.today)

    def test_import_busy_only_stores_times_and_deduplicates(self):
        self.action("hours", days=[self.today], start="09:00", end="11:00")
        first = dict(day=self.today, start="09:00", end="09:30", title="不应保存")
        second = dict(day=self.today, start="09:30", end="10:00")
        previous = self.state()["revision"]
        result = self.action("importBusy", intervals=[first, second, first])
        self.assertEqual(result["days"][2]["remaining"], 60)
        self.action("importBusy", 409, revision=previous, intervals=[first, second])
        self.action("importBusy", intervals=[first, second])
        self.assertEqual(Slot.objects.count(), 2)
        self.assertEqual(Slot.objects.filter(title="日历忙碌", locked=True, task=None).count(), 2)
        self.assertNotIn("不应保存", str(result))

    def test_busy_conflict_keeps_originals_and_rolls_back_entire_batch(self):
        task = self.task(minutes=30)
        self.action("hours", days=[self.today], start="09:00", end="12:00")
        self.action("busy", day=self.today, start="10:00", end="10:30", title="已有占用")
        Slot.objects.create(task_id=task, date=self.today, start=660, end=690)
        before = self.state()
        first = dict(day=self.today, start="09:00", end="09:30")
        for other in [
            dict(first, start="09:15"), dict(first, start="10:15", end="10:45"),
            dict(first, start="11:00", end="11:30"), dict(first, day=self.thu),
            dict(first, day="2026-12-21"), dict(first, end="09:00"),
            dict(first, start="08:59"), dict(first, end="25:00"),
        ]:
            with self.subTest(other=other):
                self.action("importBusy", 400, intervals=[first, other])
                self.assertEqual(self.state(), before)
        self.action("importBusy", 400, intervals=[])
        self.action("importBusy", 400)
        self.action("importBusy", 400, intervals=[first] * 101)


class WorkflowTemplateTests(ApiTestCase):
    url = "/api/planning/templates/"

    def setUp(self):
        from apps.journal.models import Review
        super().setUp()
        self.review = Review.objects.create(title="月结", fact="成本变化 12%", method="先比较范围", decision="私密信息")
        self.form = dict(title="月度复核", review=self.review.id, revision=1, verified=True, steps=[
            dict(title="核对范围", condition="口径一致", ahead=2),
            dict(title="汇总", condition="复核完成", ahead=0, depends=1),
        ])

    def test_generate_once(self):
        result = self.client.post(self.url, self.form)
        self.assertEqual(result.status_code, 201, result.content)
        path = self.url + str(result.json()["id"]) + "/generate/"
        data = dict(due="2027-01-01")
        steps = self.client.post(path, data).json()["steps"]
        self.assertEqual(steps[0]["due"], "2026-12-30")
        self.assertFalse(Task.objects.exists())
        data.update(confirm=True, preview=steps)
        self.assertEqual(self.client.post(path, data).status_code, 201)
        self.assertTrue(self.client.post(path, data).json()["existing"])
        self.assertEqual(Task.objects.count(), 2)
        self.assertIn("前置待办", Task.objects.last().notes)
        for task in Task.objects.all():
            self.assertNotIn("12%", task.notes)
            self.assertNotIn("私密", task.notes)

    def test_reject_bad_dependency_and_stale_review(self):
        self.assertEqual(self.client.post(self.url, dict(self.form, verified=False)).status_code, 400)
        self.assertEqual(self.client.post(self.url, dict(self.form, revision=2)).status_code, 400)
        self.form["steps"][1]["ahead"] = 3
        self.assertEqual(self.client.post(self.url, self.form).status_code, 400)
