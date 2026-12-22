from apps.attention.models import Attention
from apps.journal.models import Comparison, Review
from apps.planning.models import Slot
from .models import ChangeRecord, Matter, Task, TaskCheckpoint, WorkLog
from .testing import ApiTestCase, at, frozen_now


class BriefApiTests(ApiTestCase):
    def brief(self):
        with frozen_now(at("2026-12-16T00:01:00+08:00")):
            response = self.client.get("/api/brief/")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response["Cache-Control"], "no-store")
        return response.json()

    def test_morning_summary_keeps_decision_options_in_detail(self):
        raw = "核对交接日期\n\n【个人方案比较 · v1】\n当前倾向　方案 2\n判断理由　附件尚待核对\n【个人方案比较结束 · v1】"
        item = Attention.objects.create(kind="decision", title="选择方案", date="2026-12-16", reason=raw)
        pending, = self.brief()["followUps"]
        self.assertEqual(pending["reason"], "已比较方案，查看决策详情 · 核对交接日期")
        item.refresh_from_db()
        self.assertEqual(item.reason, raw)

    def test_yesterday_uses_shanghai_time_and_combines_slot_with_deadline(self):
        due = Task.objects.create(title="到期", due_date="2026-12-15", priority="high")
        both = Task.objects.create(title="暂停", status="doing", due_date="2026-12-15")
        planned = Task.objects.create(title="已恢复")
        done = Task.objects.create(title="已完成", status="done", due_date="2026-12-15")
        Task.objects.create(title="更早逾期", due_date="2026-12-14")
        Task.objects.create(title="今天到期", due_date="2026-12-16")
        for i, task in enumerate((both, planned, done, None)):
            Slot.objects.create(task=task, date="2026-12-15", start=540 + i * 60, end=600 + i * 60)
        TaskCheckpoint.objects.create(task=both, progress="原始进度", next_step="接着核对")
        TaskCheckpoint.objects.create(task=planned, progress="原始进度", next_step="过时内容", paused=False)
        data = self.brief()
        self.assertEqual((data["today"], data["yesterday"]), ("2026-12-16", "2026-12-15"))
        self.assertEqual(data["carry"], [
            {"task": due.pk, "reason": "昨日到期", "next": ""},
            {"task": both.pk, "reason": "昨日到期，昨日安排在 09:00", "next": "接着核对"},
            {"task": planned.pk, "reason": "昨日安排在 10:00", "next": ""},
        ])
        self.assertEqual(data["paused"], [{"task": both.pk, "next": "接着核对"}])

    def test_paused_includes_unscheduled_tasks_in_checkpoint_order_without_private_details(self):
        unscheduled = Task.objects.create(title="未排期")
        later = Task.objects.create(title="稍后交付", due_date="2026-12-18")
        earlier = Task.objects.create(title="较早暂停", due_date="2026-12-14")
        done = Task.objects.create(title="已完成", status="done")
        with frozen_now(at("2026-12-14T11:00:00+08:00")):
            TaskCheckpoint.objects.create(task=earlier, progress="隐私", next_step="查收结果")
        with frozen_now(at("2026-12-16T00:00:00+08:00")):
            for task in (done, later, unscheduled):
                TaskCheckpoint.objects.create(
                    task=task, progress="隐私", next_step="继续" + task.title,
                    location="隐私", filename="隐私", fingerprint="a" * 64,
                )
        with self.assertNumQueries(4):
            data = self.brief()
        self.assertEqual(data["carry"], [])
        self.assertEqual(data["paused"], [
            {"task": later.pk, "next": "继续稍后交付"},
            {"task": unscheduled.pk, "next": "继续未排期"},
            {"task": earlier.pk, "next": "查收结果"},
        ])
        self.assertNotIn("隐私", str(data))

    def test_next_contact_deadline_and_resolved_review_use_separate_triggers(self):
        def waiting(title, **fields):
            return Attention.objects.create(title=title, kind="waiting", **fields)

        waiting("无日期")
        waiting("以后联系", date="2026-12-17")
        waiting("今天联系", date="2026-12-16", reason="核对\n  记录 ")
        waiting("到期长文本", date="2026-12-16", reason="提" * 140)
        waiting("未约联系", due_date="2026-12-20")
        Attention.objects.create(title="先到截止日", kind="decision", date="2026-12-20", due_date="2026-12-14")
        resolved = at("2026-12-10T09:00:00+08:00")
        waiting("已结", date="2026-12-08", resolved=resolved)
        waiting("以后复查", resolved=resolved, review_date="2026-12-17")
        review = waiting("需复查", resolved=resolved, review_date="2026-12-15", conclusion="复核结果", reason="原问题")
        rows = self.brief()["followUps"]
        self.assertEqual([row["title"] for row in rows], ["先到截止日", "需复查", "今天联系", "到期长文本"])
        self.assertEqual(rows[0]["kind"], "decision")
        self.assertEqual(rows[1], {
            "id": review.pk, "title": "需复查", "kind": "waiting", "date": None,
            "dueDate": None, "reviewDate": "2026-12-15", "resolved": True, "reason": "复核结果",
        })
        self.assertFalse(rows[2]["resolved"])
        self.assertEqual(rows[2]["reason"], "核对 记录")
        self.assertEqual(rows[-1]["reason"], "提" * 119 + "…")

    def test_only_active_matters_with_more_than_seven_calendar_days_without_activity(self):
        def active(title):
            matter = Matter.objects.create(title=title, status="active", next_step="检查进度")
            Task.objects.create(matter=matter, title="应执行", planned_date="2026-12-16")
            return matter

        with frozen_now(at("2026-12-08T23:59:00+08:00")):
            stale = active("已过八个自然日")
            for status in ("waiting", "not_started", "parked", "done"):
                Matter.objects.create(title=status, status=status)
            changed, logged, added, completed = [active(title) for title in ("变更", "日志", "新建", "完成")]
            task = Task.objects.create(title="已完成", matter=completed)
        with frozen_now(at("2026-12-09T00:00:00+08:00")):
            active("七天整")
            ChangeRecord.objects.create(matter=changed, target_type="matter", field="status")
            WorkLog.objects.create(matter=logged, date="2026-12-01", content="补记旧日志")
            Task.objects.create(matter=added, title="新建待办")
            Task.objects.filter(pk=task.pk).update(status="done", done_at=at("2026-12-09T00:00:00+08:00"))
        with self.assertNumQueries(4):
            data = self.brief()
        self.assertEqual(data["staleDays"], 7)
        self.assertEqual(data["stale"], [{"id": stale.pk, "title": stale.title, "days": 8, "next": "检查进度"}])

    def test_read_only_and_excludes_private_reviews_and_legacy_business_details(self):
        Review.objects.create(title="隐私", fact="隐私")
        legacy = Comparison.objects.create(
            name="隐私", metric="cost", period="2026-11", base="2026-10", current=1, previous=1, source="隐私"
        )
        Attention.objects.create(title="旧提醒", kind="waiting", comparison=legacy, date="2026-12-16", reason="隐私", criterion="隐私")
        data = self.brief()
        self.assertEqual(data["followUps"][0]["title"], "旧提醒")
        self.assertNotIn("隐私", str(data))
        self.assertEqual(self.client.post("/api/brief/", {}).status_code, 405)
        self.assertEqual(self.brief(), data)

    def test_empty_completed_future_and_replanned_work_do_not_trigger_stale_or_carry(self):
        with frozen_now(at("2026-12-05T09:00:00+08:00")):
            def task(name, **fields):
                area = Matter.objects.create(title=name, status="active")
                return Task.objects.create(matter=area, title=name, **fields)

            for n in range(4):
                Matter.objects.create(title=f"长期分类 {n}", status="active")
            task("已完成", due_date="2026-12-15", status="done")
            task("未定", planned_date=None)
            task("以后", due_date="2026-12-17")
            moved = task("新时段", planned_date="2026-12-15")
            Slot.objects.create(task=moved, date="2026-12-17", start=540, end=600)
            moved = task("新执行日", planned_date="2026-12-17")
            Slot.objects.create(task=moved, date="2026-12-15", start=540, end=600)
            Slot.objects.create(task=task("今日排期"), date="2026-12-16", start=540, end=600)
            task("仍有硬截止", planned_date="2026-12-20", due_date="2026-12-16")
        data = self.brief()
        self.assertEqual({r["title"] for r in data["stale"]}, {"今日排期", "仍有硬截止"})
        self.assertEqual(data["carry"], [])
        self.assertEqual(data["completedToday"], 0)
        self.assertTrue(data["hasCompletedTasks"])

    def test_today_uses_actual_completion_even_without_slot_and_undo_removes_it(self):
        self.assertFalse(self.brief()["hasCompletedTasks"])
        Task.objects.create(title="昨天", status="done", done_at=at("2026-12-15T15:59:59+00:00"))
        Task.objects.create(title="明天", status="done", done_at=at("2026-12-16T16:00:00+00:00"))
        task = Task.objects.create(title="今天", status="done", done_at=at("2026-12-15T16:00:00+00:00"))
        self.assertEqual(self.brief()["completedToday"], 1)
        self.client.patch(f"/api/tasks/{task.id}/", {"status": "todo"})
        self.assertEqual(self.brief()["completedToday"], 0)
