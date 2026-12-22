from django.db import connection
from django.test.utils import CaptureQueriesContext
from django.utils import timezone

from apps.attention.models import Attention, Clue, Meeting, SignalResolution, Source
from apps.journal.models import Comparison, Review
from apps.planning.models import Slot

from .models import Delivery, DeliveryGroup, Matter, Party, Task, TaskDependency
from .testing import ApiTestCase, at, frozen_now


class TriageTests(ApiTestCase):
    url = "/api/triage/"

    def setUp(self):
        super().setUp()
        self.enterContext(frozen_now(at("2026-12-16T16:00:00Z")))

    def read(self, kind=None):
        response = self.client.get(self.url)
        self.assertEqual(response.status_code, 200, response.content)
        self.assertEqual(response["Cache-Control"], "no-store")
        data = response.json()
        self.assertEqual(data["today"], "2026-12-17")
        results = data["results"]
        self.assertEqual(len({r["key"] for r in results}), len(results))
        for row in results:
            self.assertRegex(row["stamp"], r"^[0-9a-f]{16}$")
            self.assertIn(row["kind"], ("blocker", "missed", "overdue", "meeting", "followup", "review", "delivery"))
            self.assertIn(row["level"], ("risk", "suggestion"))
            self.assertEqual(set(row), {"key", "kind", "stamp", "title", "detail", "date", "task", "matter",
                                        "meeting", "matterTitle", "dueDate", "level", "missing", "affected",
                                        "attention", "delivery"})
        return [r for r in results if not kind or r["kind"] == kind]

    def edge(self, parent, child):
        return TaskDependency.objects.create(prerequisite=parent, task=child)

    def test_cross_matter_blockers_only_and_fingerprint_changes_on_real_changes(self):
        a, b = [Matter.objects.create(title=title) for title in ("核对", "交接")]
        parent = Task.objects.create(title="核对清单", matter=a)
        first = Task.objects.create(title="最晚交接", due_date="2026-12-18", matter=b)
        second = Task.objects.create(title="还等确认", matter=b)
        extra = Task.objects.create(title="独立步骤")
        predecessor = Task.objects.create(title="前一件")
        finished = Task.objects.create(title="已完成", status="done", matter=b)
        self.edge(predecessor, parent)
        self.edge(parent, first)
        self.edge(parent, second)
        self.edge(parent, Task.objects.create(title="同事项", matter=a))
        self.edge(parent, Task.objects.create(title="无归属"))
        self.edge(parent, Task.objects.create(title="已交付", status="done", matter=b))
        self.edge(finished, first)
        self.edge(extra, second)
        row, = self.read()
        self.assertEqual((row["kind"], row["task"], row["matter"], row["missing"]),
                         ("blocker", parent.pk, a.pk, [predecessor.pk]))
        ready, blocked = row["affected"]
        self.assertEqual((ready["id"], ready["ready"], ready["missing"]), (first.pk, True, []))
        self.assertEqual((blocked["id"], blocked["ready"], blocked["missing"]), (second.pk, False, [extra.pk]))
        self.assertEqual((blocked["matter"], blocked["matterTitle"]), (b.pk, b.title))
        Task.objects.filter(pk=parent.pk).update(notes="无关的个人笔记")
        self.assertEqual(self.read(), [row])
        Task.objects.filter(pk=extra.pk).update(status="done")
        refreshed, = self.read()
        self.assertEqual(refreshed["key"], row["key"])
        self.assertNotEqual(refreshed["stamp"], row["stamp"])
        self.assertTrue(all(child["ready"] for child in refreshed["affected"]))
        Task.objects.filter(pk=parent.pk).update(status="done")
        self.assertEqual(self.read(), [])

    def test_indirect_cycle_does_not_claim_automatic_unlock(self):
        a, b, c = [Matter.objects.create(title=title) for title in "甲乙丙"]
        x, y, z = [Task.objects.create(title=m.title, matter=m) for m in (a, b, c)]
        self.edge(x, y)
        self.edge(y, z)
        self.edge(z, x)
        self.edge(x, Task.objects.create(title="无环", matter=b))
        rows = self.read("blocker")
        self.assertEqual(len(rows), 3)
        for row in rows:
            for child in row["affected"]:
                cycle = child["title"] != "无环"
                self.assertEqual((child["cycle"], child["ready"]), (cycle, not cycle))

    def test_blocker_only_counts_as_risk_when_affected_task_due_within_three_days(self):
        a, b = [Matter.objects.create(title=title) for title in "甲乙"]
        parent = Task.objects.create(title="准备", matter=a, due_date="2026-12-17")
        child = Task.objects.create(title="汇总", matter=b)
        self.edge(parent, child)
        for day, expected in [(None, "suggestion"), ("2026-12-21", "suggestion"), ("2026-12-20", "risk")]:
            Task.objects.filter(pk=child.pk).update(due_date=day)
            row, = self.read()
            self.assertEqual((row["kind"], row["level"]), ("blocker", expected))

    def test_missed_schedules_exclude_rescheduled_completed_and_overdue(self):
        def make(title, planned="2026-12-15", slot=None, **kwargs):
            task = Task.objects.create(title=title, planned_date=planned, **kwargs)
            if slot:
                Slot.objects.create(task=task, date=slot, start=480, end=510)
            return task

        make("两者落空", slot="2026-12-16")
        make("仅执行日", due_date="2026-12-19")
        make("仅排期", planned=None, slot="2026-12-16")
        make("今天排期", slot="2026-12-17")
        make("未来排期", slot="2026-12-18")
        make("今天执行", planned="2026-12-17", slot="2026-12-16")
        make("未来执行", planned="2026-12-18", slot="2026-12-16")
        make("今天截止", planned=None, due_date="2026-12-17")
        make("今天截止但昨天已错过", due_date="2026-12-17")
        make("已经逾期", due_date="2026-12-16")
        make("已经完成", status="done")
        make("从未排期", planned=None)
        all_rows = self.read()
        self.assertEqual([r["title"] for r in all_rows if r["kind"] == "overdue"], ["已经逾期"])
        self.assertTrue(all(r["level"] == "risk" for r in all_rows))
        rows = {r["title"]: r for r in all_rows if r["kind"] == "missed"}
        self.assertEqual(set(rows), {"两者落空", "仅执行日", "仅排期", "今天截止但昨天已错过"})
        self.assertEqual(rows["两者落空"]["date"], "2026-12-16")
        self.assertIn("2026-12-15", rows["两者落空"]["detail"])
        self.assertEqual(rows["仅执行日"]["dueDate"], "2026-12-19")

    def test_today_slot_only_alerts_after_its_end_and_clears_on_replanning_or_completion(self):
        task = Task.objects.create(title="核对", planned_date="2026-12-17")
        slot = Slot.objects.create(task=task, date="2026-12-17", start=540, end=600)
        self.assertEqual(self.read(), [])
        with frozen_now(at("2026-12-17T10:00:00+08:00")):
            row, = self.read()
            self.assertEqual((row["kind"], row["level"]), ("missed", "risk"))
            self.assertIn("09:00–10:00", row["detail"])
            Slot.objects.filter(pk=slot.pk).update(start=630, end=700)
            self.assertEqual(self.read(), [])
            Slot.objects.filter(pk=slot.pk).update(start=540, end=600)
            Task.objects.filter(pk=task.pk).update(status="done")
            self.assertEqual(self.read(), [])

    def meeting(self, series, day="2026-12-17", decisions="有决议"):
        return Meeting.objects.create(series=series, day=day, decisions=decisions, minutes="私人纪要")

    def test_latest_meeting_in_last_fourteen_shanghai_days_and_decision_changes(self):
        older = self.meeting("甲", "2026-12-04")
        self.meeting("甲", "2026-12-18")
        self.meeting("乙", "2026-12-03")
        self.meeting("丙", "2026-12-16")
        self.meeting("丙", decisions=" ")
        self.meeting("丁", decisions="暂无决议。")
        current = self.meeting("戊", decisions="需跟进的讨论结果")
        self.meeting("戊", "2026-12-15")
        first, second = self.read()
        self.assertEqual((first["meeting"], second["meeting"]), (current.pk, older.pk))
        self.assertNotIn(current.decisions, str(first))
        self.assertEqual(first["date"], "2026-12-17")
        Meeting.objects.filter(pk=current.pk).update(decisions="调整后的讨论结果")
        changed = self.read()[0]
        self.assertEqual(first["key"], changed["key"])
        self.assertNotEqual(first["stamp"], changed["stamp"])

    def test_only_explicit_personal_commitment_is_a_meeting_risk(self):
        own = self.meeting("甲", decisions="我负责整理本次数据。")
        other = self.meeting("乙", decisions="周五改为线上例会")
        self.meeting("丙", decisions="无需跟进")
        self.meeting("丁", decisions="我已完成整理工作。")
        first, second = self.read()
        self.assertEqual((first["meeting"], first["level"]), (own.pk, "risk"))
        self.assertEqual((second["meeting"], second["level"]), (other.pk, "suggestion"))
        self.assertNotIn("整理本次数据", str(first))

    def test_direct_or_source_actions_and_followups_suppress_meeting_suggestions(self):
        task = Task.objects.create(title="历史待办", status="done")
        item = Attention.objects.create(title="跟进", kind="waiting", resolved=timezone.now())
        self.meeting("甲").tasks.add(task)
        self.meeting("乙").items.add(item)
        a = Source.objects.create(name="纪要甲", fingerprint="a", content="原文")
        b = Source.objects.create(name="纪要乙", fingerprint="b", content="原文")
        self.meeting("丙").sources.add(a)
        self.meeting("丁").sources.add(b)
        Clue.objects.create(source=a, task=task, title="历史待办", line=1, quote="原文")
        SignalResolution.objects.create(source=b, key="signal", action="link", item=item, request_hash="test")
        self.assertEqual(self.read(), [])
        Clue.objects.update(task=None)
        row, = self.read()
        self.assertEqual(row["title"], "丙")

    def test_finished_today_and_long_lived_categories_never_create_risks_or_suggestions(self):
        for i, state in enumerate(["active"] * 4 + ["waiting", "done", "parked", "not_started"]):
            area = Matter.objects.create(title=f"领域{i}", status=state)
            Task.objects.create(title="已收工", status="done", matter=area, due_date="2026-12-16")
        wait = Matter.objects.create(title="等待", status="waiting", target_date="2026-12-16")
        Attention.objects.create(matter=wait, title="个人跟进", kind="decision")
        Matter.objects.create(title="尚无待办", status="active")
        self.assertEqual(self.read(), [])

    def test_only_personal_followups_and_resolved_reviews_whose_dates_have_arrived(self):
        waiting = Attention.objects.create(title="等待", kind="waiting", date="2026-12-17", due_date="2026-12-19")
        decision = Attention.objects.create(title="决定", kind="decision", due_date="2026-12-16")
        review = Attention.objects.create(title="复查", kind="waiting", resolved=timezone.now(),
                                          review_date="2026-12-17", due_date="2026-12-12")
        Attention.objects.create(title="已结", kind="waiting", date="2026-12-15", resolved=timezone.now())
        Attention.objects.create(title="下周", kind="waiting", date="2026-12-21")
        Attention.objects.create(title="未来复查", kind="waiting", resolved=timezone.now(), review_date="2026-12-18")
        old = Comparison.objects.create(name="旧专题", period="2026-11", base="2026-10",
                                        metric="cost", current=1, previous=1, source="原件")
        Attention.objects.create(title="历史专题", kind="waiting", comparison=old, date="2026-12-16")
        rows = self.read()
        self.assertEqual([(r["kind"], r["attention"]) for r in rows],
                         [("followup", decision.pk), ("followup", waiting.pk), ("review", review.pk)])
        self.assertTrue(all(r["level"] == "risk" for r in rows))
        self.assertIsNone(rows[2]["dueDate"])

    def test_delivery_distinguishes_waiting_tentative_and_closed_from_due_followup_and_overdue(self):
        party = Party.objects.create(name="一组", kind="unit")
        group = DeliveryGroup.objects.create(title="交接")

        def make(title, status="waiting", due="2026-12-16", **kwargs):
            return Delivery.objects.create(group=group, party=party, title=title, status=status, due_date=due, **kwargs)

        now = "2026-12-17"
        late = make("逾期", due=now, due_time="09:59", follow_up_date=now)
        returned = make("补交", "returned")
        follow = make("该跟进", "review", follow_up_date=now)
        make("等待", due=now)
        make("刚到", due=now, due_time="10:00")
        make("未来", due="2026-12-18", follow_up_date="2026-12-18")
        make("暂定", due_tentative=True)
        for status in ("accepted", "cancelled"):
            make(status, status, follow_up_date=now)
        for status in ("draft", "review"):
            make(status, status)
        with frozen_now(at("2026-12-17T10:00:00+08:00")):
            results = self.read()
        self.assertEqual(len(results), 3)
        rows = {r["delivery"]: r for r in results}
        self.assertEqual(set(rows), {late.pk, returned.pk, follow.pk})
        self.assertTrue(all(r["level"] == "risk" and r["kind"] == "delivery" for r in results))
        self.assertIn("一组", rows[late.pk]["title"])
        self.assertIn("逾期未交", rows[late.pk]["detail"])
        self.assertIn("跟进日", rows[late.pk]["detail"])
        self.assertIn("逾期待补交", rows[returned.pk]["detail"])
        self.assertNotIn("逾期", rows[follow.pk]["detail"])

    def test_order_uses_affected_deadlines_and_scans_remain_read_only(self):
        a = Matter.objects.create(title="事项甲", notes="私密备注")
        b = Matter.objects.create(title="事项乙")
        parent = Task.objects.create(title="前置", matter=a, notes="私密待办")
        child = Task.objects.create(title="要交付", matter=b, due_date="2026-12-18")
        self.edge(parent, child)
        self.meeting("例会", decisions="私密决议")
        Matter.objects.create(title="等待", status="waiting", target_date="2026-12-19")
        Review.objects.create(title="私密标题", fact="私密复盘", matter=a)
        for i in range(20):
            Task.objects.create(title=f"落空{i}", matter=b, planned_date="2026-12-16")
        with CaptureQueriesContext(connection) as captured:
            rows = self.read()
        self.assertEqual([r["kind"] for r in rows[:2]], ["blocker", "missed"])
        self.assertNotIn("私密", str(rows))
        sql = "\n".join(q["sql"] for q in captured.captured_queries).lower()
        for text in ("insert into", "update ", "delete from", "journal_review", '"notes"', '"reason"', '"minutes"'):
            self.assertNotIn(text, sql)
        self.assertLessEqual(sum(q["sql"].startswith("SELECT") for q in captured.captured_queries), 6)
        self.assertEqual(self.client.post(self.url, {}).status_code, 405)
