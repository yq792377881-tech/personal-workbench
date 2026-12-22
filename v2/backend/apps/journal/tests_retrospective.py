from unittest.mock import patch

from django.db import OperationalError, connection
from django.test import override_settings
from django.test.utils import CaptureQueriesContext

from apps.attention.models import Attention, Meeting
from apps.planning.models import Change, Estimate, Goal, Slot, WorkDay
from apps.tracker.models import Task, TaskCheckpoint, TaskDependency, WeeklyReport, WorkLog
from apps.tracker.testing import ApiTestCase, at, frozen_now
from .models import Comparison, ExplanationVersion, Review


class RetrospectiveTests(ApiTestCase):
    day = "2026-12-16"
    url = "/api/retrospective/"
    daily = url + "?date=2026-12-16&span=day"
    weekly = url + "?date=2026-12-16&span=week"
    monthly = url + "?date=2026-12-16&span=month"

    def setUp(self):
        super().setUp()
        self.enterContext(frozen_now(at("2026-12-16T08:30:00+08:00")))

    def read(self, path=daily):
        result = self.client.get(path)
        self.assertEqual(result.status_code, 200, result.content)
        self.assertEqual(result["Cache-Control"], "no-store")
        return result.json()

    def save(self, view, keys, status=201, path=daily, **values):
        payload = dict(revision=view["revision"], selected=keys, **values)
        result = self.client.post(path, payload)
        self.assertEqual(result.status_code, status, result.content)
        if status in (200, 201):
            self.assertEqual(result.json()["created"], status == 201)
            return result.json()["id"]

    def plan(self, action, **params):
        url = "/api/planning/"
        revision = self.client.get(url).json()["revision"]
        response = self.client.post(url, dict(action=action, revision=revision, **params))
        self.assertEqual(response.status_code, 200, response.content)
        return response.json()

    def test_shanghai_day_is_half_open_for_done_and_resolution_times(self):
        for title, stamp in (
            ("昨天", "2026-12-14T15:59:59.999999Z"),
            ("零点", "2026-12-14T16:00:00Z"),
            ("最后一刻", "2026-12-15T15:59:59.999999Z"),
            ("次日零点", "2026-12-15T16:00:00Z"),
        ):
            Task.objects.create(title=title, status="done", done_at=at(stamp))
            Attention.objects.create(title=title, kind="waiting", resolved=at(stamp), conclusion="有结果")
        view = self.read(self.url + "?date=2026-12-15&span=day")
        self.assertEqual((view["start"], view["end"]), ("2026-12-15", "2026-12-15"))
        for group in ("done", "decisions"):
            rows = [r for r in view["rows"] if r["group"] == group]
            self.assertEqual([r["title"] for r in rows], ["零点", "最后一刻"])
            self.assertIn("12/15 00:00", rows[0]["detail"])
            self.assertIn("12/15 23:59", rows[1]["detail"])

    def test_week_crosses_calendar_year_and_current_week_stops_today(self):
        for date in ("2025-12-28", "2025-12-29", "2026-01-04", "2026-01-05",
                     "2026-12-13", "2026-12-14", "2026-12-16", "2026-12-17"):
            WorkLog.objects.create(date=date, content=date)
        historical = self.read(self.url + "?date=2026-01-01&span=week")
        current = self.read(self.weekly)
        for view, dates in ((historical, ["2025-12-29", "2026-01-04"]), (current, ["2026-12-14", self.day])):
            self.assertEqual([view["start"], view["end"]], dates)
            self.assertEqual([r["detail"] for r in view["rows"]], dates)
        self.assertEqual(self.read(self.url), self.read())
        self.assertFalse(Review.objects.exists())

    def test_invalid_period_never_creates_a_review(self):
        for query in ("date=1899-12-31", "date=2026-12-17", "date=2026-02-29", "span=year"):
            url = self.url + "?" + query
            self.assertEqual(self.client.get(url).status_code, 400)
            self.assertEqual(self.client.post(url, {}).status_code, 400)
        self.assertFalse(Review.objects.exists())

    def test_month_crosses_leap_day_and_shanghai_midnight_and_stops_today(self):
        for stamp in ("2024-01-31T15:59:59Z", "2024-01-31T16:00:00Z",
                      "2024-02-29T15:59:59Z", "2024-02-29T16:00:00Z"):
            Task.objects.create(title=stamp, status="done", done_at=at(stamp))
        leap = self.read(self.url + "?span=month&date=2024-02-04")
        self.assertEqual((leap["start"], leap["end"]), ("2024-02-01", "2024-02-29"))
        self.assertEqual([r["title"] for r in leap["rows"]], ["2024-01-31T16:00:00Z", "2024-02-29T15:59:59Z"])
        for day in ("2026-11-30", "2026-12-01", self.day, "2026-12-17", "2027-01-01"):
            WorkLog.objects.create(date=day, content=day)
        current = self.read(self.monthly)
        self.assertEqual([r["detail"] for r in current["rows"]], ["2026-12-01", self.day])
        self.assertEqual(current["title"], "2026-12-01 至 2026-12-16 月复盘")
        self.assertEqual(self.read(self.url + "?span=month&date=2026-12-01"), current)

    def test_goal_progress_distinguishes_period_and_current_counts_and_requires_recheck(self):
        month = Goal.objects.create(span="month", title="核对月结", outcome="口径清单",
                                    start="2026-12-01", end="2026-12-31", status="paused", revision=2)
        week = Goal.objects.create(span="week", title="拆分明细", outcome="核清范围",
                                   start="2026-12-14", end="2026-12-20", parent=month)
        Goal.objects.create(span="week", title="下周", outcome="待核", start="2026-12-21", end="2026-12-27")
        old = Task.objects.create(title="上月", status="done", done_at=at("2026-11-30T08:00:00+08:00"))
        done = Task.objects.create(title="月初", status="done", done_at=at("2026-12-01T08:00:00+08:00"))
        undated = Task.objects.create(title="未留日期", status="done")
        todo = Task.objects.create(title="待处理")
        month.tasks.add(old, done, todo, undated)
        self.assertEqual(self.read()["rows"], [])
        weekly, = self.read(self.weekly)["rows"]
        self.assertEqual(weekly["goal"], week.pk)
        self.assertIn("当前未关联待办", weekly["detail"])
        current = self.read(self.monthly)
        goal, = [r for r in current["rows"] if r["group"] == "goals"]
        self.assertEqual(goal["goal"], month.pk)
        self.assertIn("版本 2", goal["source"])
        self.assertIn("当前关联 4 项待办，本期完成 1 项，目前未完成 1 项", goal["detail"])
        self.assertIn("期外完成 1 项，已完成但时间未知 1 项", goal["detail"])
        self.assertIn("已暂停", goal["detail"])
        self.assertIn(month.outcome, goal["detail"])
        Goal.objects.filter(pk=month.pk).update(status="done", result="本人确认", revision=3)
        self.save(current, [goal["key"]], 409, self.monthly)
        updated = self.read(self.monthly)
        pk = self.save(updated, [goal["key"]], path=self.monthly)
        self.assertIn("本人确认", Review.objects.get(pk=pk).fact)

    def comparison(self, **kwargs):
        data = dict(name="核对费用", metric="cost", period="2026-12", base="2026-11",
                    previous="100000", current="112000", adjustment="-10000", source="表 A1、B1",
                    confirmed=True, scope="剔除新科目")
        return Comparison.objects.create(**{**data, **kwargs})

    @override_settings(BUSINESS_ENABLED=True)
    def test_monthly_comparison_keeps_versions_separate_and_uses_report_period(self):
        old = self.comparison(period="2026-11", base="2026-10")
        pending = self.comparison(confirmed=False, scope="尚未核实")
        final = self.comparison()
        self.assertFalse(self.read(self.weekly)["rows"])
        self.assertFalse(self.read()["rows"])
        view = self.read(self.monthly)
        result, draft = view["rows"]
        self.assertEqual([r["comparison"] for r in view["rows"]], [final.pk, pending.pk])
        self.assertIn("原表差额 12,000.00 元", draft["detail"])
        self.assertIn("口径待核", draft["detail"])
        for text in ("可比", "调整", "尚未核实", "%"):
            self.assertNotIn(text, draft["detail"])
        for text in ("可比差额 2,000.00 元", "相对变化 2.00%", "可比金额 102,000.00 元",
                     "本期调整 -10,000.00 元", final.scope, final.source, final.base, final.period):
            self.assertIn(text, result["detail"])
        self.save(view, [f"comparison-{old.pk}"], 400, path=self.monthly)
        pk = self.save(view, [result["key"]], path=self.monthly)
        self.assertEqual(self.save(view, [result["key"]], 200, path=self.monthly), pk)
        review = Review.objects.get(pk=pk)
        self.assertEqual(review.reference, result["source"])
        self.assertNotIn("口径待核", review.fact)
        self.assertFalse(self.read(self.weekly)["saved"])
        november = self.read(self.url + "?date=2026-11-16&span=month")
        self.assertEqual(november["rows"][0]["comparison"], old.pk)
        self.assertNotIn(final.source, self.client.get("/api/reports/2026/51/").json()["text"])

    @override_settings(BUSINESS_ENABLED=True)
    def test_link_only_an_explicitly_selected_monthly_comparison_for_reuse(self):
        old = self.comparison(period="2026-11", base="2026-10")
        newer = self.comparison()
        path = self.url + "?date=2026-11-16&span=month"
        view = self.read(path)
        keys = [f"comparison-{old.pk}"]
        for invalid in (True, "1", newer.pk):
            self.save(view, keys, 400, path=path, comparison=invalid)
        self.save(view, [], 400, path=path, extra="自行补充", comparison=old.pk)
        pk = self.save(view, keys, path=path, method="先核对范围", comparison=old.pk)
        self.assertEqual(Review.objects.get(pk=pk).comparison_id, old.pk)
        methods = self.client.get(f"/api/comparisons/{newer.pk}/methods/").json()
        self.assertEqual([r["id"] for r in methods], [pk])

    @override_settings(BUSINESS_ENABLED=True)
    def test_month_reason_keeps_its_version_and_invalidates_stale_preview(self):
        case = self.comparison()
        item = dict(title="业务量", status="pending", category="business", amount=None,
                    support="", counter="", decision="未取得依据", check="")
        ExplanationVersion.objects.create(comparison=case, revision=1, items=[item])
        view = self.read(self.monthly)
        key = f"reasons-{case.pk}-1"
        pk = self.save(view, [key], path=self.monthly)
        ExplanationVersion.objects.create(comparison=case, revision=2, items=[])
        self.save(view, [key], 409, path=self.monthly)
        review = Review.objects.get(pk=pk)
        self.assertIn("未取得依据", review.fact)
        self.assertIn("核查第 1 版", review.reference)
        self.assertNotIn(key, [row["key"] for row in self.read(self.monthly)["rows"]])

    @override_settings(BUSINESS_ENABLED=True)
    def test_comparison_never_assumes_positive_baseline_and_uses_decimal_rounding(self):
        self.comparison(previous="-1", current="0", adjustment="0")
        self.comparison(previous="0", current="0", adjustment="0")
        self.comparison(previous="200", current="200.01", adjustment="0", metric="income")
        rounded, zero, negative = self.read(self.monthly)["rows"]
        self.assertIn("收入", rounded["title"])
        self.assertIn("相对变化 0.01%", rounded["detail"])
        for row in (zero, negative):
            self.assertNotIn("%", row["detail"])
            self.assertIn("不计算相对变化", row["detail"])

    @override_settings(BUSINESS_ENABLED=True)
    def test_improvement_can_be_checked_after_reporting_month_without_duplicating_decision(self):
        comparison = self.comparison(period="2026-11", base="2026-10")
        pending = Attention.objects.create(title="核定清单", kind="decision", comparison=comparison,
                                           date="2026-12-17", criterion="每项有依据")
        resolved = Attention.objects.create(title="复核凭证", kind="decision", comparison=comparison,
                                            date=self.day, conclusion="齐备", improvement="统一模板",
                                            criterion="附原表", resolved=at("2026-12-16T08:00:00+08:00"))
        review = Attention.objects.create(title="复查", kind="decision", comparison=comparison,
                                         review_date=self.day, resolved=at("2026-11-30T17:00:00+08:00"))
        november = self.read(self.url + "?date=2026-11-10&span=month")
        opened, checked, _ = [r for r in november["rows"] if r["group"] == "improvements"]
        self.assertEqual(opened["focus"], pending.pk)
        self.assertIn("当前待核实", opened["detail"])
        self.assertIn("期后记录结果", checked["detail"])
        self.assertIn("当前结论 · 齐备", checked["detail"])
        current = self.read(self.monthly)
        now, previous = current["rows"]
        self.assertEqual([now["focus"], previous["focus"]], [resolved.pk, review.pk])
        for text in ("本期记录结果", "2026-11", resolved.conclusion, resolved.improvement, resolved.criterion):
            self.assertIn(text, now["detail"])
        self.assertIn("期前记录结果", previous["detail"])
        self.assertTrue(now["history"])
        self.assertEqual(len(self.read(self.weekly)["rows"]), 1)
        Attention.objects.filter(pk=resolved.pk).update(criterion="改为复核三份")
        self.save(current, [now["key"]], 409, path=self.monthly)

    def test_current_slots_completion_and_paused_work_are_distinct(self):
        item = Task.objects.create(title="待办", due_date=self.day)
        TaskCheckpoint.objects.create(task=item, progress="私人进度", next_step="比对原表", location="私人路径")
        Slot.objects.create(task=item, date="2026-12-17", start=540, end=570, locked=True)
        in_slot = Task.objects.create(title="排期")
        Slot.objects.create(task=in_slot, date=self.day, start=600, end=630)
        Slot.objects.create(title="私人固定时段", date=self.day, start=660, end=690, locked=True)
        Task.objects.create(title="非本期完成", due_date=self.day, status="done", done_at=at("2026-12-15T17:00:00+08:00"))
        Task.objects.create(title="无完成日期", due_date=self.day, status="done")
        Task.objects.create(title="无现存排期", status="done", done_at=at("2026-12-16T08:00:00+08:00"))
        data = self.read()
        rows = {row["title"]: row for row in data["rows"]}
        self.assertEqual(len(rows), 5)
        self.assertIn("比对原表", rows["待办"]["detail"])
        self.assertIn("2026-12-17", rows["待办"]["detail"])
        self.assertNotIn("私人", str(data))
        self.assertFalse(rows["待办"]["canPlan"])
        self.assertFalse(rows["待办"]["planned"])
        self.assertTrue(rows["排期"]["canPlan"])
        self.assertTrue(rows["排期"]["planned"])
        self.assertEqual(rows["排期"]["group"], "open")
        self.assertEqual(rows["无现存排期"]["group"], "done")
        self.assertFalse(rows["无现存排期"]["planned"])
        for title in ("非本期完成", "无完成日期"):
            self.assertNotEqual(rows[title]["group"], "done")
            self.assertFalse(rows[title]["canPlan"])

    def test_replan_waits_for_all_prerequisites_even_outside_review_period(self):
        first = Task.objects.create(title="期外资料", status="doing")
        second = Task.objects.create(title="期外核对")
        ready = Task.objects.create(title="已核实", status="done")
        task = Task.objects.create(title="整理结论", due_date=self.day)
        locked = Task.objects.create(title="提交汇总")
        Slot.objects.create(task=locked, date=self.day, start=540, end=570, locked=True)
        for source in (second, ready, first):
            TaskDependency.objects.create(task=task, prerequisite=source)
        TaskDependency.objects.create(task=locked, prerequisite=second)
        view = self.read()
        waiting, fixed = view["rows"]
        self.assertFalse(waiting["canPlan"])
        self.assertIn(f"等待前置待办 #{first.pk}、#{second.pk}", waiting["detail"])
        self.assertNotIn(f"#{ready.pk}", waiting["detail"])
        self.assertNotIn("期外", str(view))
        self.assertFalse(fixed["canPlan"])
        self.assertIn("已锁定", fixed["detail"])
        self.assertIn(f"等待前置待办 #{second.pk}", fixed["detail"])

        Task.objects.filter(pk=first.pk).update(status="done")
        self.save(view, [waiting["key"]], 409)
        waiting = self.read()["rows"][0]
        self.assertFalse(waiting["canPlan"])
        self.assertIn(f"等待前置待办 #{second.pk}", waiting["detail"])
        Task.objects.filter(pk=second.pk).update(status="done")
        waiting, fixed = self.read()["rows"]
        self.assertTrue(waiting["canPlan"])
        self.assertFalse(fixed["canPlan"])
        self.assertNotIn("等待前置", waiting["detail"] + fixed["detail"])

    def test_prerequisite_checks_do_not_query_per_task(self):
        source = Task.objects.create(title="核对")
        task = Task.objects.create(title="首项", due_date=self.day)
        TaskDependency.objects.create(task=task, prerequisite=source)
        with CaptureQueriesContext(connection) as queries:
            self.read()
        for index in range(10):
            task = Task.objects.create(title=f"准备 {index}", due_date=self.day)
            TaskDependency.objects.create(task=task, prerequisite=source)
        with self.assertNumQueries(len(queries)):
            rows = self.read()["rows"]
        self.assertEqual(len(rows), 11)
        self.assertFalse(any(row["canPlan"] for row in rows))

    def test_current_decisions_and_meeting_resolutions_exclude_unrelated_material(self):
        pending = Attention.objects.create(title="等待", kind="decision", date=self.day, reason="私人原因")
        Attention.objects.create(title="以后", kind="decision", date="2026-12-17")
        Meeting.objects.create(series="空白决议", day=self.day, minutes="私人纪要")
        meeting = Meeting.objects.create(series="月结", day=self.day, decisions="先验口径", minutes="私人纪要")
        view = self.read()
        self.assertEqual([r["title"] for r in view["rows"]], [pending.title, meeting.series])
        self.assertNotIn("私人", str(view))
        self.assertFalse(view["rows"][0]["history"])
        self.assertIn(meeting.decisions, view["rows"][1]["detail"])

    def test_only_selected_facts_and_sources_enter_private_review(self):
        first = WorkLog.objects.create(date=self.day, content="已选事实")
        WorkLog.objects.create(date=self.day, content="未选记录")
        Task.objects.create(title="已完成公开工作", status="done", done_at=at("2026-12-16T08:00:00+08:00"))
        view = self.read(self.weekly)
        self.assertFalse(Review.objects.exists())
        pk = self.save(view, [f"log-{first.pk}"], path=self.weekly, extra="私人补充",
                       decision="私人判断", method="私人方法")
        item = Review.objects.get(pk=pk)
        self.assertEqual(item.reference, f"日志 #{first.pk}")
        self.assertIn(first.content, item.fact)
        self.assertIn("私人补充", item.fact)
        self.assertNotIn("未选记录", item.fact)
        self.assertNotIn("公开工作", item.fact)
        self.assertEqual((item.decision, item.method), ("私人判断", "私人方法"))
        self.assertEqual(str(item.date), self.day)
        self.assertFalse(WeeklyReport.objects.exists())
        url = "/api/reports/2026/51/"
        for report in (self.client.get(url), self.client.post(url + "generate/", {}), self.client.get(url)):
            self.assertEqual(report.status_code, 200)
            self.assertIn("已完成公开工作", report.json()["text"])
            for private in ("私人", first.content, "未选记录", item.reference, item.title):
                self.assertNotIn(private, str(report.json()))

    def test_stale_changed_deleted_and_wrong_period_requests_are_rejected(self):
        log = WorkLog.objects.create(date=self.day, content="待核实")
        key = f"log-{log.pk}"
        old = self.read()
        self.save(old, [key], 409, path=self.weekly)
        log.content = "已核实"
        log.save()
        self.save(old, [key], 409)
        current = self.read()
        log.delete()
        self.save(current, [key], 409)
        self.assertFalse(Review.objects.exists())

    def test_invalid_selection_limit_and_manual_fact_only(self):
        log = WorkLog.objects.create(date=self.day, content="本期")
        outside = WorkLog.objects.create(date="2026-12-15", content="昨天")
        key = f"log-{log.pk}"
        view = self.read()
        for keys in ([], [key, key], ["unknown"], [f"log-{outside.pk}"], [key] * 301):
            self.save(view, keys, 400, method="仅方法")
        self.save(view, [], 400, extra=" " * 5)
        self.save(view, [key], 400, method="字" * 8001)
        WorkLog.objects.create(date=self.day, content="文" * 100000)
        large = self.read()
        self.save(large, [r["key"] for r in large["rows"]], 400)
        self.assertFalse(Review.objects.exists())
        self.save(large, [], extra="手动事实")
        item = Review.objects.get()
        self.assertEqual((item.reference, item.fact), ("", "手动事实"))

    def test_retry_reordered_selection_and_later_edit_never_duplicate_or_overwrite(self):
        for content in ("第一条", "第二条"):
            WorkLog.objects.create(date=self.day, content=content)
        view = self.read()
        keys = [r["key"] for r in view["rows"]]
        original = self.save(view, keys, method="旧步骤")
        self.assertEqual(self.save(view, keys[::-1], 200, method="旧步骤"), original)
        patched = self.client.patch(f"/api/reviews/{original}/", {"revision": 1, "method": "修订步骤"})
        self.assertEqual(patched.status_code, 200, patched.content)
        self.assertEqual(self.save(view, keys, 200, method="旧步骤"), original)
        self.assertEqual(Review.objects.get().method, "修订步骤")
        alternate = self.save(view, keys, method="另一种方法")
        self.assertNotEqual(original, alternate)
        self.assertEqual([r["id"] for r in self.read()["saved"]], [alternate, original])
        self.assertEqual(self.read(self.weekly)["saved"], [])

    def test_replanning_undo_keeps_audit_and_invalidates_preview(self):
        task = Task.objects.create(title="核对")
        WorkDay.objects.create(date=self.day, start=540, end=720)
        Estimate.objects.create(task=task, minutes=30)
        Slot.objects.create(task=task, date=self.day, start=600, end=630)
        params = dict(day=self.day, ids=[task.pk])
        proposal = self.plan("preview", **params)
        self.assertFalse(Change.objects.exists())
        self.plan("apply", **params, moves=proposal["moves"])
        view = self.read()
        move, = [r for r in view["rows"] if r["group"] == "moves"]
        self.assertIn("10:00–10:30", move["detail"])
        self.assertIn("09:00–09:30", move["detail"])
        self.assertNotIn("已撤销", move["detail"])
        self.plan("undo")
        self.assertEqual(Slot.objects.get(task=task).start, 600)
        self.save(view, [move["key"]], 409)
        fresh = self.read()
        self.save(fresh, [move["key"]])
        self.assertIn("已撤销", Review.objects.get().fact)

    def test_unchanged_confirmation_does_not_create_spurious_move(self):
        task = Task.objects.create(title="原时段")
        WorkDay.objects.create(date=self.day, start=540, end=720)
        Estimate.objects.create(task=task, minutes=30)
        Slot.objects.create(task=task, date=self.day, start=540, end=570)
        params = dict(day=self.day, ids=[task.pk])
        self.plan("apply", **params, moves=self.plan("preview", **params)["moves"])
        self.assertEqual([r["group"] for r in self.read()["rows"]], ["open"])

    def test_write_lock_is_retryable_and_retry_creates_only_once(self):
        view = self.read()
        with patch.object(Review.objects, "get_or_create", side_effect=OperationalError("database is locked")):
            self.save(view, [], 409, extra="独立事实")
        self.assertFalse(Review.objects.exists())
        first = self.save(view, [], extra="独立事实")
        self.assertEqual(self.save(view, [], 200, extra="独立事实"), first)
        self.assertEqual(Review.objects.count(), 1)
