from apps.planning.models import Change, Goal, Slot, TimeEntry
from apps.tracker.models import Matter, Task
from apps.tracker.testing import ApiTestCase, at, frozen_now
from .models import Review


class EffortTests(ApiTestCase):
    day = "2026-12-16"
    week = "/api/effort/?span=week"
    reflect = "/api/retrospective/?span=week"

    def setUp(self):
        super().setUp()
        self.enterContext(frozen_now(at("2026-12-16T18:30:00+08:00")))

    def read(self, url="/api/effort/"):
        response = self.client.get(url)
        self.assertEqual(response.status_code, 200, response.content)
        self.assertEqual(response["Cache-Control"], "no-store")
        return response.json()

    def entry(self, task, start=600, end=620, day=day):
        return TimeEntry.objects.create(task=task, day=day, start=start, end=end,
                                        title=task.title, note="私人备注")

    def change(self, task, start, day=day, old=day, reversed=False):
        before = [dict(task_id=task.pk, start=600, end=620, date=old)] if old else []
        after = [dict(taskId=task.pk, title=task.title, start=start, end="12:00", date=day)]
        return Change.objects.create(before=before, after=after, reversed=reversed)

    def test_empty_period_unknown_actual_and_bad_requests(self):
        self.assertEqual(self.read(self.week), dict(start="2026-12-14", end=self.day, today=self.day,
                                                    planned=0, actual=None, missing=0, tasks=[], groups=[]))
        for query in ("goal=0", "goal=broken", "goal=99999999999999999999", "span=year", "date=2027-01-01"):
            self.assertEqual(self.client.get("/api/effort/?" + query).status_code, 400)
        self.assertEqual(self.client.get("/api/effort/?goal=999").status_code, 404)
        self.assertEqual(self.client.post(self.week, {}).status_code, 405)

    def test_totals_distinguish_planned_logged_and_unknown(self):
        matter = Matter.objects.create(title="月度分析")
        first = Task.objects.create(title="实际核对", matter=matter)
        second = Task.objects.create(title="补证", matter=matter, status="done", done_at=at("2026-12-16T08:00Z"))
        third = Task.objects.create(title="本期完成", status="done", done_at=at("2026-12-15T16:00Z"))
        Task.objects.create(title="上期完成", status="done", done_at=at("2026-12-15T15:59:59Z"))
        Task.objects.create(title="仅到期", due_date=self.day)
        Slot.objects.create(title="私人固定占用", date=self.day, start=420, end=480, locked=True)
        Slot.objects.create(task=first, date=self.day, start=600, end=660, locked=True)
        Slot.objects.create(task=second, date=self.day, start=720, end=750)
        self.entry(first)
        self.entry(first, 670, 685)
        result = self.read()
        self.assertEqual((result["planned"], result["actual"], result["missing"]), (90, 35, 2))
        self.assertEqual(result["groups"], [
            dict(matter=matter.pk, title=matter.title, planned=90, actual=35, missing=1),
            dict(matter=None, title="未归属事项", planned=0, actual=None, missing=1),
        ])
        self.assertNotIn("私人", str(result))
        tasks = {r["task"]: r for r in result["tasks"]}
        self.assertEqual(list(tasks), [first.pk, second.pk, third.pk])
        self.assertFalse(tasks[first.pk]["missing"])
        self.assertIsNone(tasks[second.pk]["actual"])

    def test_period_uses_current_matter_and_deleted_tasks_keep_distinct_totals(self):
        a = Task.objects.create(title="同名")
        b = Task.objects.create(title="同名")
        self.entry(a, 1430, 1440, "2026-12-13")
        self.entry(a, 0, 10, "2026-12-14")
        self.entry(a)
        self.entry(b, 640, 648)
        a.matter = Matter.objects.create(title="新归属")
        a.save()
        self.assertEqual(self.read(self.week)["groups"][0]["matter"], a.matter_id)
        a.delete()
        b.delete()
        result = self.read(self.week)
        self.assertEqual(result["groups"], [
            dict(matter=-1, title="待办已删除", planned=0, actual=38, missing=0)
        ])
        self.assertEqual(sorted(t["actual"] for t in result["tasks"]), [8, 30])
        self.assertTrue(all(t["task"] is None for t in result["tasks"]))
        self.assertEqual(self.read("/api/effort/?span=month")["actual"], 48)
        self.assertEqual(len(self.read(self.reflect)["rows"]), 2)

    def test_only_confirmed_later_starts_are_delays(self):
        task = Task.objects.create(title="推迟核对")
        self.change(task, "11:00", old=None)
        self.change(task, "10:00")
        self.change(task, "09:00")
        self.change(task, "11:00", reversed=True)
        self.change(task, "11:00")
        self.assertFalse(any(r["group"] == "effort" for r in self.read(self.reflect)["rows"]))
        change = self.change(task, "09:00", day="2026-12-17")
        old = self.change(task, "11:30")
        Change.objects.filter(pk=old.pk).update(created=at("2026-12-13T15:59:59Z"))
        item, = self.read(self.week)["tasks"]
        self.assertEqual(item["delays"], 2)
        self.assertIsNone(item["actual"])
        self.assertFalse(item["missing"])
        self.assertEqual(len(item["dates"]), 2)
        self.assertIn("2026-12-17 09:00", item["dates"][1])
        view = self.read(self.reflect)
        self.assertEqual(sum(r["group"] == "moves" for r in view["rows"]), 6)
        row, = [r for r in view["rows"] if r["group"] == "effort"]
        self.assertIn("推迟 2 次", row["detail"])
        self.assertIn(f"排程 #{change.pk}", row["source"])
        self.assertNotIn("planned", row)
        self.assertNotIn("canPlan", row)

    def test_goal_period_uses_direct_links_and_omits_unrelated_work(self):
        active = Goal.objects.create(title="改进", outcome="核对", start="2026-12-14", end="2026-12-20", span="week")
        other = Goal.objects.create(title="下周", outcome="核对", start="2026-12-21", end="2026-12-27", span="week")
        item = Task.objects.create(title="计划")
        other_item = Task.objects.create(title="其他")
        done = Task.objects.create(title="完成", status="done", done_at=at("2026-12-15T11:45Z"))
        old = Task.objects.create(title="过往", status="done", done_at=at("2026-12-09T18:45Z"))
        active.tasks.add(item, old, done)
        other.tasks.add(item)
        self.entry(item)
        self.entry(item, 640, 660, "2026-12-12")
        self.entry(other_item, 670, 695)
        Slot.objects.create(task=item, date="2026-12-18", start=710, end=810)
        self.change(item, "10:15")
        self.change(other_item, "10:20")
        result = self.read(f"/api/effort/?goal={active.pk}")
        self.assertEqual((result["start"], result["end"]), ("2026-12-14", self.day))
        self.assertEqual((result["planned"], result["actual"], result["missing"]), (0, 20, 1))
        self.assertEqual([r["task"] for r in result["tasks"]], [item.pk, done.pk])
        self.assertEqual(self.client.get(f"/api/effort/?goal={other.pk}").status_code, 400)
        progress, = [r for r in self.read(self.reflect)["rows"] if r["group"] == "goals"]
        for value in ("已登记 20 分钟", "1 项未登记工时", "确认推迟 1 次"):
            self.assertIn(value, progress["detail"])

    def test_review_revalidates_time_entries_and_does_not_share_notes(self):
        task = Task.objects.create(title="分析材料")
        first = self.entry(task)
        view = self.read(self.reflect)
        row, = view["rows"]
        self.assertEqual(row["group"], "effort")
        self.assertEqual(row["task"], task.pk)
        self.assertNotIn("私人备注", str(view))
        payload = dict(revision=view["revision"], selected=[row["key"]])
        TimeEntry.objects.filter(pk=first.pk).update(end=630, revision=2)
        self.assertEqual(self.client.post(self.reflect, payload).status_code, 409)
        payload["revision"] = self.read(self.reflect)["revision"]
        self.assertEqual(self.client.post(self.reflect, payload).status_code, 201)
        item = Review.objects.get()
        self.assertIn("已登记 30 分钟", item.fact)
        self.assertNotIn("私人备注", item.fact)
        self.assertIn(f"工时 #{first.pk} · 版本 2", item.reference)
        report = self.client.post("/api/reports/2026/51/generate/", {})
        self.assertEqual(report.status_code, 200)
        for text in ("私人备注", item.reference, item.fact):
            self.assertNotIn(text, str(report.json()))
