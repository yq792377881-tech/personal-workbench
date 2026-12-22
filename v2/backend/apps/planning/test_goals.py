from datetime import date
from unittest.mock import patch

from django.db import OperationalError

from apps.tracker.models import Delivery, DeliveryGroup, Matter, Party, Task
from apps.tracker.testing import ApiTestCase, at, frozen_now
from .models import Estimate, Goal, Slot


class GoalTests(ApiTestCase):
    url = "/api/planning/goals/"
    fields = dict(title="核实费用范围", outcome="列出差异及来源", span="week", anchor="2026-12-16",
                  parent=None, status="active", result="", matters=[], tasks=[])
    action = dict(title="复核费用表", priority="high", minutes=40, dueDate="2026-12-18", matterId=None)

    def create(self, expect=201, **fields):
        res = self.client.post(self.url, {**self.fields, **fields})
        self.assertEqual(res.status_code, expect, res.content)
        return res.json()

    def update(self, goal, expect=200, **changes):
        data = {k: goal[k] for k in self.fields if k != "anchor"}
        data.update(anchor=goal["start"], revision=goal["revision"])
        res = self.client.put(f'{self.url}{goal["id"]}/', {**data, **changes})
        self.assertEqual(res.status_code, expect, res.content)
        return res.json()

    def carry(self, goal, tasks, expect=201, **extra):
        res = self.client.post(f'{self.url}{goal["id"]}/carry/',
                               {"revision": goal["revision"], "tasks": tasks, **extra})
        self.assertEqual(res.status_code, expect, res.content)
        return res.json()

    def add_task(self, goal, expect=201, **changes):
        res = self.client.post(f'{self.url}{goal["id"]}/tasks/',
                               {**self.action, "revision": goal["revision"], **changes})
        self.assertEqual(res.status_code, expect, res.content)
        return res.json()

    def test_natural_periods_and_shanghai_date(self):
        for span, anchor, start, end in [
            ("year", "2024-12-31", "2024-01-01", "2024-12-31"),
            ("quarter", "2024-10-01", "2024-10-01", "2024-12-31"),
            ("quarter", "2024-09-30", "2024-07-01", "2024-09-30"),
            ("month", "2024-02-27", "2024-02-01", "2024-02-29"),
            ("week", "2027-01-03", "2026-12-28", "2027-01-03"),
        ]:
            goal = self.create(span=span, anchor=anchor)
            self.assertEqual((goal["start"], goal["end"]), (start, end))
        with frozen_now(at("2026-12-16T16:02:00+00:00")):
            state = self.client.get(self.url).json()
        self.assertEqual(state["today"], "2026-12-17")
        self.assertEqual(len(state["goals"]), 5)

    def test_reject_invalid_input_and_missing_links(self):
        for change in [
            dict(title="  "), dict(outcome=""), dict(anchor="2026-02-29"), dict(anchor="9999-12-31"),
            dict(anchor="1899-12-31"), dict(anchor="20261216"), dict(anchor="2026-W51-3"),
            dict(status="done", result=" "), dict(span="day"), dict(revision=1),
            dict(tasks=[0]), dict(tasks=[True]), dict(tasks=[1.0]), dict(tasks=["1"]), dict(matters=[2**64]),
            dict(tasks=[1, 1]), dict(tasks=[404]), dict(parent=-1), dict(parent=True), dict(parent=404),
            dict(tasks=list(range(1, 102))), dict(matters=[404]),
        ]:
            with self.subTest(change=change):
                self.create(400, **change)
        self.assertFalse(Goal.objects.exists())

    def test_parent_child_must_overlap_and_remain_ordered(self):
        year = self.create(span="year")
        quarter = self.create(span="quarter", parent=year["id"])
        month = self.create(span="month", parent=quarter["id"])
        week = self.create(parent=month["id"], anchor="2027-01-03")
        self.assertEqual(week["parent"], month["id"])
        self.create(400, title="其他", parent=week["id"])
        self.create(400, anchor="2027-01-04", parent=month["id"])
        self.update(year, 400, anchor="2027-01-01")
        self.update(year, 400, span="month", parent=quarter["id"])
        self.update(week, 400, parent=week["id"])
        self.assertEqual(self.update(week, parent=year["id"])["parent"], year["id"])

    def test_deduplicate_only_identical_creation(self):
        task = Task.objects.create(title="核对")
        saved = self.create(tasks=[task.pk])
        self.assertEqual(self.create(200, anchor="2026-12-20", tasks=[task.pk]), saved)
        self.create(409)
        self.create(409, tasks=[task.pk], outcome="更改")
        other = self.create(title="其他")
        self.update(other, 409, title=saved["title"])
        self.assertEqual(Goal.objects.count(), 2)

    def test_explicit_links_and_goal_status_are_independent(self):
        matter = Matter.objects.create(title="经营分析")
        first = Task.objects.create(matter=matter, title="复核")
        other = Task.objects.create(matter=matter, title="提交")
        goal = self.create(matters=[matter.pk], tasks=[first.pk])
        self.assertEqual(goal["tasks"], [first.pk])
        closed = self.update(goal, tasks=[other.pk], status="done", result="依据已归档")
        self.assertEqual(closed["tasks"], [other.pk])
        self.assertEqual(closed["revision"], 2)
        self.assertFalse(Task.objects.exclude(status="todo").exists())
        self.update(goal, 409, tasks=[], title="迟到的修改")
        res = self.client.put(f'{self.url}{goal["id"]}/', self.fields)
        self.assertEqual(res.status_code, 400)
        self.assertEqual(self.client.get(self.url).json()["goals"], [closed])

    def test_deleting_links_invalidates_stale_confirmations(self):
        matter = Matter.objects.create(title="经营分析")
        task = Task.objects.create(matter=matter, title="复核")
        goal = self.create(matters=[matter.pk], tasks=[task.pk])
        self.assertEqual(self.client.delete(f"/api/tasks/{task.pk}/").status_code, 204)
        self.carry(goal, [], 409)
        self.assertEqual(self.client.delete(f"/api/matters/{matter.pk}/").status_code, 204)
        self.update(goal, 409, tasks=[], matters=[])
        current = self.client.get(self.url).json()["goals"][0]
        self.assertEqual((current["revision"], current["matters"], current["tasks"]), (3, [], []))

    def test_carry_only_selected_unfinished_tasks_without_moving_them(self):
        parent = self.create(span="month")
        matter = Matter.objects.create(title="经营分析")
        first = Task.objects.create(title="核对", due_date="2026-12-18")
        second = Task.objects.create(title="提交")
        slot = Slot.objects.create(task=first, date="2026-12-17", start=600, end=660, locked=True)
        goal = self.create(parent=parent["id"], tasks=[first.pk, second.pk], matters=[matter.pk],
                           result="还有一项待核实", status="paused")
        new = self.carry(goal, [first.pk])
        self.assertEqual((new["start"], new["end"]), ("2026-12-21", "2026-12-27"))
        self.assertEqual((new["parent"], new["carriedFrom"]), (parent["id"], goal["id"]))
        self.assertEqual((new["tasks"], new["matters"]), ([first.pk], [matter.pk]))
        self.assertEqual((new["result"], new["status"]), ("", "active"))
        self.assertEqual(Task.objects.count(), 2)
        first.refresh_from_db()
        slot.refresh_from_db()
        self.assertEqual(first.due_date, date(2026, 12, 18))
        self.assertEqual((slot.task, slot.date, slot.locked), (first, date(2026, 12, 17), True))
        original = next(g for g in self.client.get(self.url).json()["goals"] if g["id"] == goal["id"])
        self.assertEqual(original["tasks"], [first.pk, second.pk])
        self.carry(goal, [first.pk], 409)
        self.carry(original, [second.pk], 409)
        self.update(original, 400, anchor="2026-12-01")
        self.update(new, 400, anchor="2026-12-30")
        self.assertEqual(Goal.objects.count(), 3)

    def test_carry_across_year_and_missing_parent(self):
        parent = self.create(span="year")
        goal = self.create(anchor="2026-12-31", parent=parent["id"])
        successor = self.carry(goal, [])
        self.assertEqual((successor["start"], successor["parent"]), ("2027-01-04", None))
        self.assertEqual(self.carry(successor, [])["start"], "2027-01-11")
        self.carry(self.create(anchor="9998-12-31"), [], 400)

    def test_carry_rejects_stale_task_state_and_conflicts(self):
        external = Task.objects.create(title="独立")
        task = Task.objects.create(title="记录")
        goal = self.create(tasks=[task.pk])
        self.carry(goal, [task.pk, task.pk], 400)
        self.carry(goal, [external.pk], 400)
        self.carry(goal, [True], 400)
        self.client.patch(f"/api/tasks/{task.pk}/", {"status": "done"})
        self.carry(goal, [task.pk], 400)
        self.carry(self.create(span="quarter"), [], 400)
        self.carry(self.create(status="done", title="已完成", result="已验收"), [], 400)
        self.create(anchor="2026-12-22")
        self.carry(goal, [], 409)
        self.assertEqual(Goal.objects.get(pk=goal["id"]).revision, 1)
        self.assertFalse(Goal.objects.filter(carried_from__isnull=False).exists())

    def test_create_action_and_its_estimate(self):
        matter = Matter.objects.create(title="经营分析")
        goal = self.create()
        updated = self.add_task(goal, matterId=matter.pk)
        task = Task.objects.get()
        self.assertEqual((updated["tasks"], updated["revision"]), ([task.pk], 2))
        self.assertEqual((task.matter, task.priority, task.due_date), (matter, "high", date(2026, 12, 18)))
        self.assertEqual(task.estimate.minutes, 40)
        self.add_task(goal, 409, title="迟到提交")
        updated = self.add_task(updated, title="独立核实", minutes=None, dueDate=None)
        self.assertEqual(len(updated["tasks"]), 2)
        self.assertEqual(Estimate.objects.count(), 1)

    def test_create_action_does_not_auto_merge(self):
        task = Task.objects.create(title=self.action["title"], due_date=self.action["dueDate"], priority="low")
        Estimate.objects.create(task=task, minutes=90)
        goal = self.create()
        msg = self.add_task(goal, 409)["detail"]
        self.assertIn("关联待办", msg)
        self.assertEqual(Task.objects.count(), 1)
        self.assertEqual(Task.objects.get().priority, "low")
        self.assertEqual(Estimate.objects.get().minutes, 90)
        self.assertEqual(self.client.get(self.url).json()["goals"], [goal])

    def test_create_action_validates_input_status_and_limit(self):
        goal = self.create()
        for change in [dict(matterId=True), dict(matterId=404), dict(dueDate="x"), dict(minutes=0),
                       dict(minutes=1441), dict(minutes=True), dict(priority="urgent"), dict(revision=False)]:
            self.add_task(goal, 400, **change)
        paused = self.update(goal, status="paused")
        self.add_task(paused, 400)
        self.assertFalse(Task.objects.exists())
        tasks = Task.objects.bulk_create(Task(title=f"任务{i}") for i in range(100))
        full = self.update(paused, status="active", tasks=[t.pk for t in tasks])
        self.add_task(full, 400)
        self.assertEqual(Task.objects.count(), 100)

    def test_create_action_rolls_back_if_database_busy(self):
        goal = self.create()
        with patch("apps.planning.goals.revise", side_effect=OperationalError("database is locked")):
            self.add_task(goal, 409)
        self.assertFalse(Task.objects.exists())
        self.assertFalse(Estimate.objects.exists())
        self.assertEqual(self.client.get(self.url).json()["goals"], [goal])

    def link_deliveries(self, goal, deliveries, expect=200):
        res = self.client.put(f'{self.url}{goal["id"]}/deliveries/',
                              {"revision": goal["revision"], "deliveries": deliveries})
        self.assertEqual(res.status_code, expect, res.content)
        return res.json()

    def test_shared_delivery_scope_is_explicit_and_live(self):
        group = DeliveryGroup.objects.create(title="核对设备台账")
        rows = [
            Delivery.objects.create(group=group, party=Party.objects.create(kind="unit", name=f"单元{i}"),
                                    title="回传台账", status=status, due_date="2026-12-15")
            for i, status in enumerate(("accepted", "review", "waiting", "draft", "returned"))
        ]
        ids = [row.pk for row in rows]
        with frozen_now(at("2026-12-16T09:00:00+08:00")):
            month = self.create(span="month", deliveries=ids)
            raw = self.create(parent=month["id"])
            week = self.link_deliveries(raw, ids[:3])
            self.assertEqual(week["collaboration"], dict(expected=3, accepted=1, received=2, overdue=1))
            self.assertEqual(month["collaboration"], dict(expected=5, accepted=1, received=2, overdue=2))
            self.link_deliveries(raw, [], 409)
            for invalid in [[ids[0], ids[0]], [False], [404], [str(ids[0])]]:
                self.link_deliveries(week, invalid, 400)
            self.assertEqual(self.link_deliveries(week, ids[:3]), week)
            edited = self.update(week, title="收齐三个单元")
            self.assertEqual(edited["deliveries"], ids[:3])
            Delivery.objects.create(group=group, party=rows[0].party, title="补充明细")
            Delivery.objects.filter(pk=ids[1]).update(status="accepted")
            current = {g["id"]: g for g in self.client.get(self.url).json()["goals"]}
            self.assertEqual(current[week["id"]]["collaboration"], dict(expected=3, accepted=2, received=2, overdue=1))
            self.assertEqual(current[month["id"]]["collaboration"], dict(expected=5, accepted=2, received=2, overdue=2))
            details = self.client.get(f'{self.url}{week["id"]}/deliveries/').json()["deliveries"]
            self.assertEqual([row["id"] for row in details], ids[:3])
            self.assertEqual([row["partyName"] for row in details], ["单元0", "单元1", "单元2"])
            self.assertTrue(details[-1]["isOverdue"])
            Delivery.objects.filter(pk__in=ids[:3]).update(status="cancelled")
            cancelled = self.link_deliveries(edited, ids[:3])
            self.assertEqual(cancelled["collaboration"], dict(expected=0, accepted=0, received=0, overdue=0))
            self.assertEqual(self.link_deliveries(cancelled, [])["deliveries"], [])
            self.assertEqual(group.deliveries.count(), 6)
            self.assertFalse(Task.objects.exists())
            self.assertFalse(Slot.objects.exists())

    def test_goal_checklist_and_carry_use_original_records(self):
        goal = self.create()
        party = Party.objects.create(kind="person", name="甲")
        items = [dict(title=title, partyId=party.pk, dispatched=True, dueDate="2026-12-22")
                 for title in ("设备明细", "补充变更", "确认签字")]
        response = self.client.post("/api/collaboration/groups/",
                                    dict(title="台账", deliveries=items, goalId=goal["id"]))
        self.assertEqual(response.status_code, 201, response.content)
        ids = [d["id"] for d in response.json()["deliveries"]]
        self.carry(goal, [], 409, deliveries=ids)
        current = self.client.get(self.url).json()["goals"][0]
        self.assertEqual(current["deliveries"], ids)
        Delivery.objects.filter(pk=ids[1]).update(status="accepted")
        Delivery.objects.filter(pk=ids[2]).update(status="cancelled")
        for invalid in [[ids[1]], [ids[2]], [404], [ids[0], ids[0]]]:
            self.carry(current, [], 400, deliveries=invalid)
        original = Delivery.objects.get(pk=ids[0])
        history = list(original.events.values())
        successor = self.carry(current, [], deliveries=[original.pk])
        self.assertEqual(successor["deliveries"], [original.pk])
        self.assertEqual(successor["status"], "active")
        self.assertEqual(Delivery.objects.count(), 3)
        original.refresh_from_db()
        self.assertEqual((original.party, original.due_date), (party, date(2026, 12, 22)))
        self.assertEqual(list(original.events.values()), history)
        self.assertEqual(set(original.goals.values_list("id", flat=True)), {goal["id"], successor["id"]})
        self.assertFalse(Task.objects.exists())
        self.assertFalse(Slot.objects.exists())
