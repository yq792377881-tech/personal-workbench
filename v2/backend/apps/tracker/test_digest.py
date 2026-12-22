from django.db import connection
from django.test.utils import CaptureQueriesContext

from apps.attention.models import Attention, Clue, Source
from apps.journal.models import Review
from apps.planning.models import Slot

from .models import Matter, Milestone, Project, Task, TaskCheckpoint, TaskOutcome, WeeklyReport, WorkLog
from .testing import ApiTestCase, at, frozen_now


class DigestTests(ApiTestCase):
    url = "/api/digest/"
    month = {"start": "2026-11-01", "end": "2026-11-30"}

    def setUp(self):
        super().setUp()
        self.enterContext(frozen_now(at("2026-12-17T00:00:00+08:00")))

    def read(self, **conditions):
        res = self.client.get(self.url, {**self.month, **conditions})
        self.assertEqual(res.status_code, 200, res.content)
        self.assertEqual(res["Cache-Control"], "no-store")
        data = res.json()
        self.assertEqual(len({r["key"] for r in data["results"]}), len(data["results"]))
        self.assertTrue(all(r["verified"] is False and r["warnings"] for r in data["results"]))
        return data

    def complete(self, title, stamp="2026-11-05T12:30:00+08:00", **kwargs):
        return Task.objects.create(title=title, status="done", done_at=at(stamp), **kwargs)

    def test_shanghai_completion_boundaries_exclude_unknown_times_and_future(self):
        for name, stamp in (("之前", "2026-10-31T15:59:59.999999Z"), ("零点", "2026-10-31T16:00:00Z"),
                            ("月末", "2026-11-30T15:59:59.999999Z"), ("次月", "2026-11-30T16:00:00Z"),
                            ("正好当前", "2026-12-16T16:00:00Z"), ("未来", "2026-12-16T16:00:00.000001Z")):
            self.complete(name, stamp)
        Task.objects.create(title="缺时间", status="done", due_date="2026-11-05")
        Matter.objects.create(title="本期事项", status="done", completed_at=at("2026-11-04T10:00:00Z"))
        data = self.read()
        self.assertEqual(data["today"], "2026-12-17")
        self.assertEqual([(r["title"], r["date"]) for r in data["results"]],
                         [("零点", "2026-11-01"), ("本期事项", "2026-11-04"), ("月末", "2026-11-30")])
        current = self.read(start="2026-12-01", end="2026-12-31")
        self.assertEqual([r["title"] for r in current["results"]], ["次月", "正好当前"])

    def test_calendar_periods_and_custom_windows(self):
        for start, end, following, last in (
            ("2024-01-01", "2024-01-31", "2024-02-01", "2024-02-29"),
            ("2026-10-01", "2026-12-31", "2027-01-01", "2027-03-31"),
            ("2024-01-01", "2024-12-31", "2025-01-01", "2025-12-31"),
            ("2026-11-27", "2026-12-02", "2026-12-03", "2026-12-08"),
            ("2026-12-17", "2026-12-17", "2026-12-18", "2026-12-18"),
        ):
            data = self.read(start=start, end=end)
            self.assertEqual((data["nextStart"], data["nextEnd"]), (following, last))

    def test_invalid_parameters_never_fall_back_to_all_materials(self):
        for params in ({}, {"start": "2026-11-01"}, {**self.month, "start": "20261101"},
                       {**self.month, "end": "2026-11-31"}, {**self.month, "end": "2026-10-31"},
                       {"start": "2024-01-01", "end": "2025-01-01"},
                       {**self.month, "matter": "0"}, {**self.month, "matter": "123"},
                       {**self.month, "project": 10**50}, {**self.month, "project": "1.0"},
                       {**self.month, "project": ""}, {**self.month, "project": [1, 2]},
                       {**self.month, "matters": "1"}):
            with self.subTest(params=params):
                res = self.client.get(self.url, params)
                self.assertEqual(res.status_code, 400, res.content)
                self.assertIn("detail", res.json())
        self.assertEqual(self.client.post(self.url, {}).status_code, 405)

    def test_evidence_is_private_separate_from_title_and_never_automatically_verified(self):
        task = self.complete("验证交付", due_date="2026-12-06")
        TaskOutcome.objects.create(task=task, completed=task.done_at, result="已补齐12份", evidence="核验表位置")
        other = self.complete("重新完成")
        TaskOutcome.objects.create(task=other, completed=at("2026-11-01T13:00:00Z"),
                                   result="已撤销的旧成果", evidence="过期依据")
        nothing = self.complete("没有记录")
        rows = {r["task"]: r for r in self.read()["results"]}
        result = rows[task.pk]
        self.assertEqual((result["title"], result["detail"], result["evidence"]),
                         ("验证交付", "已补齐12份", "核验表位置"))
        for flag in ("跨期", "期后", "数字", "私人"):
            self.assertIn(flag, str(result["warnings"]))
        for key in (other.pk, nothing.pk):
            self.assertEqual((rows[key]["detail"], rows[key]["evidence"]), ("", ""))
            self.assertIn("缺少", str(rows[key]["warnings"]))
        self.assertNotIn("已撤销的旧成果", str(rows))
        self.assertNotIn("过期依据", str(rows))

    def test_plans_do_not_duplicate_and_risk_is_labeled_as_current(self):
        matter = Matter.objects.create(title="交接", status="active", next_step="下批核对", risk_open=True, risk="缺2份")
        Matter.objects.create(title="关闭", status="parked", risk="关闭内容", risk_open=False)
        Matter.objects.create(title="下期事项", target_date="2026-12-31")
        current = Task.objects.create(title="以本期为准", planned_date="2026-11-30", due_date="2026-12-06")
        Task.objects.create(title="下期开始", planned_date="2026-12-01", matter=matter)
        Task.objects.create(title="无日期推进中", status="doing")
        Task.objects.create(title="范围外", planned_date="2027-01-01")
        booked = Task.objects.create(title="只有排期")
        Slot.objects.create(task=booked, start=480, end=500, date="2026-11-04")
        rows = self.read()["results"]
        self.assertEqual([r["task"] for r in rows].count(current.pk), 1)
        self.assertEqual({r["title"] for r in rows if r["group"] == "next"}, {"下期事项", "下期开始"})
        self.assertEqual({r["title"] for r in rows if r["group"] == "ongoing"},
                         {"以本期为准", "交接", "无日期推进中", "只有排期"})
        risk, = [r for r in rows if r["group"] == "risk"]
        self.assertIsNone(risk["date"])
        self.assertEqual((risk["matter"], risk["detail"]), (matter.pk, "缺2份"))
        self.assertIn("数字", str(risk["warnings"]))
        self.assertTrue(all("当前" in str(r["warnings"]) for r in rows))

    def test_number_in_evidence_alone_is_flagged_without_treating_dates_as_metrics(self):
        task = self.complete("清点交付")
        TaskOutcome.objects.create(task=task, completed=task.done_at, result="交付完成", evidence="清点单共12份")
        Task.objects.create(title="整理资料", planned_date="2026-11-12")
        rows = {r["title"]: r for r in self.read()["results"]}
        self.assertIn("含数字", str(rows["清点交付"]["warnings"]))
        self.assertNotIn("含数字", str(rows["整理资料"]["warnings"]))

    def test_date_kind_matches_selected_period_and_does_not_imply_work_started(self):
        Task.objects.create(title="本期待办", due_date="2026-11-20")
        Task.objects.create(title="下期截止", due_date="2026-12-08")
        Task.objects.create(title="下期计划", planned_date="2026-12-03", due_date="2026-12-10")
        Task.objects.create(title="跨期", planned_date="2026-12-04", due_date="2026-11-26")
        booked = Task.objects.create(title="下期排期", planned_date="2026-12-06")
        Slot.objects.create(task=booked, start=480, end=500, date="2026-12-09")
        Matter.objects.create(title="下期目标", target_date="2026-12-30")
        rows = {r["title"]: (r["group"], r["dateKind"], r["date"]) for r in self.read()["results"]}
        self.assertEqual(rows["本期待办"], ("ongoing", "截止", "2026-11-20"))
        self.assertEqual(rows["跨期"], ("ongoing", "截止", "2026-11-26"))
        self.assertEqual(rows["下期截止"], ("next", "截止", "2026-12-08"))
        self.assertEqual(rows["下期计划"], ("next", "计划", "2026-12-03"))
        self.assertEqual(rows["下期排期"], ("next", "排期", "2026-12-09"))
        self.assertEqual(rows["下期目标"], ("next", "目标", "2026-12-30"))
        self.assertNotIn("关闭内容", str(rows))

    def test_scope_and_shared_membership_never_duplicate_or_guess_project(self):
        a = Project.objects.create(title="新项目")
        b = Project.objects.create(title="旧项目", archived=True)
        empty = Project.objects.create(title="无关联")
        shared = Matter.objects.create(title="共享事项")
        exclusive = Matter.objects.create(title="另一事项")
        a.matters.add(shared)
        b.matters.add(shared, exclusive)
        self.complete("共享成果", matter=shared)
        self.complete("另一成果", matter=exclusive)
        self.complete("独立成果")
        all_rows = {r["title"]: r for r in self.read()["results"]}
        self.assertIsNone(all_rows["共享成果"]["project"])
        self.assertEqual(all_rows["另一成果"]["project"], b.pk)
        self.assertIsNone(all_rows["独立成果"]["matter"])
        selected = self.read(project=a.pk)
        row, = selected["results"]
        self.assertEqual((row["title"], row["project"], row["matter"]), ("共享成果", a.pk, shared.pk))
        self.assertEqual(len(selected["matters"]), 2)
        self.assertEqual(len(selected["projects"]), 3)
        self.assertEqual(self.read(project=b.pk, matter=shared.pk)["results"][0]["project"], b.pk)
        self.assertEqual(self.read(project=empty.pk)["results"], [])
        res = self.client.get(self.url, {**self.month, "project": a.pk, "matter": exclusive.pk})
        self.assertEqual(res.status_code, 400)

    def test_milestones_never_claim_historical_completion_from_target(self):
        project = Project.objects.create(title="盘点")
        matter = Matter.objects.create(title="相关事项")
        project.matters.add(matter)
        Milestone.objects.create(project=project, title="期内目标", date="2026-11-18", done=True,
                                 criterion="交接清单", result="已交付")
        Milestone.objects.create(project=project, title="缺日期", done=True)
        Milestone.objects.create(project=project, title="期外目标", date="2026-10-31")
        first, second = self.read(project=project.pk)["results"]
        self.assertEqual((first["group"], first["title"], first["date"]), ("milestone", "期内目标", "2026-11-18"))
        self.assertIn("目标日期", str(first["warnings"]))
        self.assertIn("交接清单", first["detail"])
        self.assertIn("已交付", first["detail"])
        self.assertIsNone(second["date"])
        self.assertIn("缺少结果", str(second["warnings"]))
        self.assertEqual(self.read(matter=matter.pk)["results"], [])

    def test_reads_do_not_access_journal_attention_logs_or_modify_report(self):
        matter = Matter.objects.create(title="事项", notes="机密事项")
        task = self.complete("普通标题", matter=matter, notes="机密待办")
        TaskCheckpoint.objects.create(task=task, progress="机密进展", next_step="机密下一步")
        WorkLog.objects.create(content="机密日志", matter=matter)
        Attention.objects.create(kind="waiting", title="机密跟进", reason="机密原因", matter=matter)
        Review.objects.create(title="机密复盘", fact="机密事实", matter=matter)
        source = Source.objects.create(name="机密来源", content="机密原文", fingerprint="x")
        Clue.objects.create(source=source, quote="机密片段", line=1, title="机密材料", task=task)
        report = WeeklyReport.objects.create(year=2026, week=47, sections={"done": "机密周报"})
        with CaptureQueriesContext(connection) as captured:
            data = self.read()
        self.assertNotIn("机密", str(data))
        sql = "\n".join(q["sql"] for q in captured.captured_queries).lower()
        for forbidden in ("attention_", "journal_", "worklog", "weeklyreport", "taskcheckpoint",
                          "insert into", "delete from", "update ", '"notes"'):
            self.assertNotIn(forbidden, sql)
        report.refresh_from_db()
        self.assertEqual(report.sections, {"done": "机密周报"})
