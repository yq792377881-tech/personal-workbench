from datetime import date, timedelta

from apps.tracker.models import Task
from apps.tracker.testing import ApiTestCase, at, frozen_now

from .models import Estimate, Goal, Slot, WorkDay


class GoalPlanningTests(ApiTestCase):
    url = "/api/planning/"
    today = date(2026, 12, 16)
    monday = date(2026, 12, 14)

    def setUp(self):
        super().setUp()
        self.enterContext(frozen_now(at("2026-12-16T08:30:00+08:00")))
        WorkDay.objects.create(date=self.today, start=540, end=720)
        self.other = self.task("日常工作")
        self.focus = self.task("本周重点")
        self.goal = self.link("月度经营说明", self.focus)

    def task(self, title, **kwargs):
        task = Task.objects.create(title=title, **kwargs)
        Estimate.objects.create(task=task, minutes=30)
        return task

    def link(self, title, task, start=monday, **kwargs):
        goal = Goal.objects.create(title=title, outcome="内部验收条件", span="week",
                                   start=start, end=start + timedelta(days=6), **kwargs)
        goal.tasks.add(task)
        return goal

    def state(self):
        return self.client.get(self.url).json()

    def command(self, action, expected=200, **data):
        data.setdefault("ids", [self.other.id, self.focus.id])
        data.setdefault("revision", self.state()["revision"])
        response = self.client.post(self.url, dict(action=action, day=self.today, **data))
        self.assertEqual(response.status_code, expected, response.content)
        return response.json()

    def test_only_active_explicit_links_for_selected_week(self):
        next_goal = self.link("下周", self.other, start=self.monday + timedelta(days=7))
        self.link("暂停", self.other, status="paused")
        self.link("已验收", self.other, status="done", result="已完成")
        self.goal.matters.add(self.create_matter()["id"])
        self.other.matter = self.goal.matters.get()
        self.other.save()
        month = Goal.objects.create(title="月目标", outcome="月报", span="month",
                                    start=date(2026, 12, 1), end=date(2026, 12, 31))
        month.tasks.add(self.other)
        second = self.link("补充", self.focus)
        current = self.state()["tasks"]
        self.assertEqual([t["id"] for t in current], [self.focus.id, self.other.id])
        self.assertEqual(current[0]["goals"], [{"id": g.pk, "title": g.title} for g in [self.goal, second]])
        self.assertEqual(current[1]["goals"], [])
        later = self.client.get(self.url + "?date=2026-12-24").json()["tasks"]
        self.assertEqual(later[0]["goals"], [{"id": next_goal.id, "title": next_goal.title}])
        self.assertEqual(later[1]["goals"], [])

    def test_tie_breaker_matches_preview_and_preserves_explicit_order(self):
        due = self.task("临时截止", due_date=self.today, priority="low")
        high = self.task("重要工作", priority="high")
        ids = [self.other.id, high.id, self.focus.id, due.id]
        expected = [due.id, high.id, self.focus.id, self.other.id]
        self.assertEqual([t["id"] for t in self.state()["tasks"]], expected)
        self.assertEqual([m["taskId"] for m in self.command("preview", ids=ids)["moves"]], expected)
        self.assertEqual([m["taskId"] for m in self.command("preview", ids=ids, order=ids)["moves"]], ids)
        self.command("apply", moves=self.command("preview")["moves"])
        self.assertEqual(Slot.objects.get(task=self.focus).start, 540)
        self.command("undo")
        self.assertFalse(Slot.objects.exists())

    def test_change_of_weekly_goals_invalidates_preview(self):
        revision = self.state()["revision"]
        moves = self.command("preview")["moves"]
        self.goal.tasks.clear()
        self.command("apply", expected=409, revision=revision, moves=moves)
        self.assertFalse(Slot.objects.exists())

    def test_week_goal_and_outcome_stay_out_of_agent_request(self):
        response = self.client.post("/api/advisor/prepare/", dict(
            kind="plan", day=self.today, ids=[self.focus.id], revision=self.state()["revision"], titles=True))
        self.assertEqual(response.status_code, 200)
        prompt = response.json()["prompt"]
        self.assertIn(self.focus.title, prompt)
        self.assertNotIn(self.goal.title, prompt)
        self.assertNotIn(self.goal.outcome, prompt)
