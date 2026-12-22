"""仅在 Django 隔离测试库中运行。"""
from datetime import date
import json

from django.db import connection
from django.test import TestCase
from django.test.utils import CaptureQueriesContext

from apps.attention.models import Attention, Clue, Meeting, Source
from apps.journal.models import Comparison, Review
from apps.planning.models import Goal, Slot
from . import services
from .agent_reads import TOOLS, call
from .models import Matter, Milestone, Project, Task, TaskDependency, TaskOutcome, WeeklyReport, WorkLog
from .testing import at, frozen_now


class AgentReadTests(TestCase):
    period = dict(start="2026-12-01", end="2026-12-31")

    @classmethod
    def setUpTestData(cls):
        private = "不应外显"
        cls.matter = Matter.objects.create(title="交接事项", status="active", notes=private, next_step="核对安排",
                                           risk="待确认", risk_open=True, next_week_plan="安排下一场")
        cls.project = Project.objects.create(title="交接项目", deliverable=private)
        cls.project.matters.add(cls.matter)
        Milestone.objects.create(title="核对会议", project=cls.project, date="2026-12-24", result=private)
        cls.task = Task.objects.create(title="交接待办", matter=cls.matter, notes=private, due_date="2026-12-18",
                                       planned_date="2026-12-17")
        cls.before = Task.objects.create(title="前置", due_date="2026-12-01")
        cls.after = Task.objects.create(title="后续", due_date="2026-12-25")
        TaskDependency.objects.create(task=cls.task, prerequisite=cls.before)
        TaskDependency.objects.create(task=cls.after, prerequisite=cls.task)
        Slot.objects.create(task=cls.task, date="2026-12-17", start=600, end=620, title=private)
        cls.done = Task.objects.create(title="完成清单", status="done", done_at=at("2026-11-30T16:00:00Z"),
                                       matter=cls.matter, notes=private)
        TaskOutcome.objects.create(task=cls.done, result=private, evidence=private, completed=cls.done.done_at)
        TaskOutcome.objects.create(task=cls.task, result=private, evidence=private)
        Review.objects.create(title=private, fact=private, method=private, matter=cls.matter)
        WorkLog.objects.create(content=private, matter=cls.matter)
        WeeklyReport.objects.create(year=2026, week=51, revision=7, title=private, sections={"next": private})
        cls.goal = Goal.objects.create(title="交接目标", outcome=private, result=private,
                                       span="month", start="2026-12-01", end="2026-12-31")
        cls.goal.tasks.add(cls.task)
        cls.goal.matters.add(cls.matter)
        meeting = Meeting.objects.create(series="交接会议", day="2026-12-17", minutes=private, decisions=private)
        source = Source.objects.create(name=private, content=private, fingerprint="a")
        meeting.sources.add(source)
        Clue.objects.create(source=source, line=1, task=cls.task, quote=private, title=private)
        Attention.objects.create(title="交接决策", kind="decision", matter=cls.matter, reason=private,
                                 conclusion=private, date="2026-12-17")
        old = Comparison.objects.create(name=private, metric="income", period="2026-12", base="2026-11",
                                        current=1, previous=1, source=private)
        Attention.objects.create(title="交接决策" + private, kind="decision", matter=cls.matter, comparison=old)

    def test_all_tools_are_serializable_read_only_and_do_not_load_private_rows(self):
        cases = dict(wb_today={}, wb_trace={"taskId": self.task.id}, wb_find={"query": "交接"},
                     wb_weekly={"week": "2026-W51"}, wb_summary=self.period)
        self.assertEqual(set(cases), set(TOOLS))
        json.dumps(TOOLS)
        with CaptureQueriesContext(connection) as capture, frozen_now(at("2026-12-17T08:00:00Z")):
            for name, args in cases.items():
                result = json.dumps(call(name, args), ensure_ascii=False)
                self.assertNotIn("不应外显", result, name)
                self.assertLess(len(result), 30000)
                self.assertFalse(TOOLS[name]["inputSchema"]["additionalProperties"])
        for entry in capture:
            sql = entry["sql"].lower()
            self.assertNotRegex(sql, r"\b(insert|update|delete|replace)\b")
            self.assertNotRegex(sql, r'tracker_taskoutcome|tracker_worklog|journal_review|journal_comparison')
            self.assertNotRegex(sql, r'\."(notes|minutes|content|quote|decisions|evidence|sections|result|reason)"')

    def test_invalid_inputs_fail_closed(self):
        for name, args in [
            ("wb_delete", {}), ("wb_today", None), ("wb_today", {"private": True}),
            ("wb_find", {}), ("wb_find", {"query": " "}), ("wb_find", {"query": "\x00"}),
            ("wb_find", {"query": "x"*81}), ("wb_find", {"query": "x", "kind": "log"}),
            ("wb_find", {"query": "x", "limit": True}), ("wb_find", {"query": "x", "offset": -1}),
            ("wb_trace", {"taskId": False}), ("wb_trace", {"taskId": 99999}), ("wb_trace", {"taskId": 10**50}),
            ("wb_weekly", {"week": "2026-51"}), ("wb_weekly", {"week": "2025-W53"}),
            ("wb_summary", dict(start="2026-13-06", end="2026-12-13")),
            ("wb_summary", dict(start="2026-01-01", end="2027-02-01")),
            ("wb_summary", {**self.period, "matterId": "3"}), ("wb_summary", {**self.period, "projectId": 99999}),
        ]:
            with self.subTest(name=name, args=args), self.assertRaises(ValueError):
                call(name, args)

    def test_today_shanghai_and_blocked_status(self):
        with frozen_now(at("2026-12-16T16:10:00Z")):
            result = call("wb_today", {})
        self.assertEqual(result["today"], "2026-12-17")
        self.assertEqual(result["counts"]["attention"], 1)
        self.assertEqual(result["counts"]["overdue"], 1)
        self.assertEqual(result["counts"]["pending"], 1)
        self.assertEqual(result["counts"]["plannedToday"], 1)
        self.assertTrue(next(t for t in result["tasks"] if t["id"] == self.task.id)["blocked"])

    def test_find_across_categories_and_paginate(self):
        first = call("wb_find", {"query": "交接", "limit": 3})
        second = call("wb_find", {"query": "交接", "offset": first["nextOffset"], "limit": 3})
        self.assertTrue(first["truncated"])
        self.assertFalse(second["truncated"])
        self.assertEqual([r["kind"] for r in first["results"] + second["results"]],
                         ["task", "matter", "project", "goal", "meeting", "attention"])
        self.assertEqual(call("wb_find", {"query": "不应外显"})["results"], [])
        self.assertEqual(call("wb_find", {"query": "会议", "kind": "meeting"})["results"][0]["day"], "2026-12-17")

    def test_trace_preserves_prerequisites_and_indirect_meeting(self):
        data = call("wb_trace", {"taskId": self.task.id})
        self.assertEqual(data["impact"]["ready"], [self.after.id])
        self.assertEqual(data["impact"]["missing"], [self.before.id])
        groups = {g["key"]: g["items"] for g in data["groups"]}
        self.assertEqual([r["kind"] for r in groups["direct"]], ["matter", "goal", "meeting"])
        self.assertEqual([r["kind"] for r in groups["context"]], ["project", "attention"])

    def test_summary_period_scope_and_citations(self):
        wrong = Matter.objects.create(title="其他项目")
        Task.objects.create(title="越界", matter=self.matter, status="done", done_at=at("2026-12-31T16:00:00Z"))
        Task.objects.create(title="未来安排", matter=self.matter, due_date="2027-01-31")
        with frozen_now(at("2027-01-05T05:00:00Z")):
            data = call("wb_summary", {**self.period, "projectId": self.project.id})
            narrowed = call("wb_summary", {**self.period, "matterId": self.matter.id})
        self.assertEqual((data["nextStart"], data["nextEnd"]), ("2027-01-01", "2027-01-31"))
        rows = {r["key"]: r for r in data["facts"]}
        self.assertEqual(rows[f"task-{self.done.id}"]["date"], "2026-12-01")
        self.assertEqual(rows[f"task-{self.task.id}"]["dateKind"], "排期")
        self.assertIn(f"待办 #{self.task.id}", data["markdown"])
        self.assertNotIn("越界", data["markdown"])
        self.assertIn("未来安排", data["markdown"])
        self.assertNotIn("后续", data["markdown"])
        self.assertIn("核对会议", data["markdown"])
        self.assertNotIn("核对会议", narrowed["markdown"])
        with self.assertRaises(ValueError):
            call("wb_summary", {**self.period, "matterId": wrong.id, "projectId": self.project.id})

    def test_weekly_draft_matches_report_rules_and_never_overwrites(self):
        data = call("wb_weekly", {"week": "2026-W51"})
        self.assertEqual(data["revision"], 7)
        self.assertEqual(data["sections"], services.generate_sections(2026, 51))
        self.assertEqual(WeeklyReport.objects.get().revision, 7)
        self.assertEqual(WeeklyReport.objects.get().sections["next"], "不应外显")
        self.assertEqual(call("wb_weekly", {"week": "2026-W50"})["revision"], 0)
        self.assertEqual(WeeklyReport.objects.count(), 1)

    def test_large_outputs_are_labeled(self):
        Task.objects.bulk_create([Task(title="待办"*125, status="doing", due_date=date(2026, 12, 21))
                                  for _ in range(50)])
        for name, args in [("wb_today", {}), ("wb_summary", self.period), ("wb_weekly", {"week": "2026-W51"})]:
            result = call(name, args)
            self.assertTrue(result["truncated"])
            self.assertLess(len(json.dumps(result, ensure_ascii=False)), 30000)
