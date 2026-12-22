from datetime import timedelta

from django.db import connection
from django.test.utils import CaptureQueriesContext
from django.utils import timezone

from apps.attention.models import Attention, Clue, Meeting, Source
from apps.journal.models import Comparison, Review
from apps.planning.models import Goal

from .models import Matter, Project, Task, TaskDependency, TaskOutcome, WorkLog
from .testing import ApiTestCase


class TraceTests(ApiTestCase):
    def trace(self, task):
        response = self.client.get(f"/api/tasks/{task.pk}/trace/")
        self.assertEqual(response.status_code, 200, response.content)
        self.assertEqual(response["Cache-Control"], "no-store")
        data = response.json()
        groups = {g["key"]: g["items"] for g in data["groups"]}
        self.assertEqual(list(groups), ["direct", "context", "upstream", "downstream", "evidence", "outcome"])
        pairs = [(item["kind"], item["id"]) for rows in groups.values() for item in rows]
        self.assertEqual(len(pairs), len(set(pairs)))
        return data, groups

    def depends(self, task, *prerequisites):
        TaskDependency.objects.bulk_create(
            [TaskDependency(task=task, prerequisite=source) for source in prerequisites]
        )

    def test_revision_status_repeat_and_empty_groups(self):
        original = self.create_task("复核", repeat="monthly", dueDate="2026-12-31", notes="内部")[0]
        task = Task.objects.get(pk=original["id"])
        data, groups = self.trace(task)
        self.assertEqual((data["taskId"], data["title"], data["revision"]),
                         (original["id"], original["title"], original["updatedAt"]))
        self.assertEqual((data["status"], data["repeat"]), ("todo", "monthly"))
        self.assertEqual(data["impact"], {"ready": [], "blocked": [], "downstream": [], "missing": []})
        self.assertTrue(all(not items for items in groups.values()))

    def test_direct_and_context_stay_distinct_without_private_content(self):
        day = timezone.localdate()
        matter = Matter.objects.create(title="交接", risk_open=True, risk="批次不足", notes="私密事项")
        other = Matter.objects.create(title="无关事项")
        task = Task.objects.create(matter=matter, title="范围", notes="私密待办")
        project = Project.objects.create(title="试行交接", stage="准备阶段")
        project.matters.add(matter)
        goals = [Goal.objects.create(title=title, span="week", start=day, end=day, outcome="私密目标")
                 for title in ("直接", "间接", "无关目标")]
        goals[0].tasks.add(task)
        goals[0].matters.add(matter)
        goals[1].matters.add(matter)
        goals[2].matters.add(other)
        watch = Attention.objects.create(kind="waiting", title="等反馈", reason="私密理由", matter=matter)
        Attention.objects.create(kind="decision", title="无关提醒", matter=other)
        case = Comparison.objects.create(name="旧专题", metric="cost", period="2026-12", base="2026-11",
                                         current=10, previous=10, source="私密比较")
        Attention.objects.create(kind="decision", title="私密专题", comparison=case, matter=matter)
        Review.objects.create(title="私密复盘", fact="私密依据", matter=matter)
        WorkLog.objects.create(content="私密日志", matter=matter)
        with CaptureQueriesContext(connection) as queries:
            data, groups = self.trace(task)
        direct = {(r["kind"], r["id"]) for r in groups["direct"]}
        related = {(r["kind"], r["id"]) for r in groups["context"]}
        self.assertEqual(direct, {("matter", matter.pk), ("goal", goals[0].pk)})
        self.assertEqual(related, {("risk", matter.pk), ("attention", watch.pk),
                                   ("project", project.pk), ("goal", goals[1].pk)})
        self.assertIn(matter.risk, str(data))
        self.assertNotIn("私密", str(data))
        self.assertNotIn("无关", str(data))
        sql = "\n".join(q["sql"] for q in queries.captured_queries).lower()
        for text in ("journal_review", "worklog", '"notes"', '"minutes"', '"reason"', "insert into", "update "):
            self.assertNotIn(text, sql)
        Matter.objects.filter(pk=matter.pk).update(risk_open=False)
        self.assertNotIn(matter.risk, str(self.trace(task)[0]))

    def test_clue_quotes_keep_lines_and_source_meetings_are_deduplicated(self):
        task = Task.objects.create(title="安排交接")
        direct = Meeting.objects.create(series="例会", day=timezone.localdate(), minutes="私密纪要")
        direct.tasks.add(task)
        linked = Meeting.objects.create(series="交接会", day=timezone.localdate(), decisions="私密决策")
        source = Source.objects.create(name="材料", fingerprint="x", content="私密原文")
        direct.sources.add(source)
        linked.sources.add(source)
        Clue.objects.create(task=task, source=source, title="交接", line=8, quote="我来安排交接")
        Clue.objects.create(task=task, source=source, title="交接", line=2, quote="我负责交接")
        Clue.objects.create(source=source, title="其他", line=1, quote="私密未选原句")
        data, groups = self.trace(task)
        self.assertNotIn("私密", str(data))
        self.assertEqual([(r["kind"], r["id"]) for r in groups["direct"]], [("meeting", direct.pk)])
        selected, meeting = groups["evidence"]
        self.assertEqual((selected["kind"], selected["id"]), ("source", source.pk))
        self.assertEqual(selected["detail"].splitlines(), ["第 2 行 · 我负责交接", "第 8 行 · 我来安排交接"])
        self.assertEqual((meeting["kind"], meeting["id"]), ("meeting", linked.pk))

    def test_multi_level_diamond_and_other_prerequisites(self):
        root = Task.objects.create(title="本条")
        a, b, c, d, e, f, additional = [Task.objects.create(title=name) for name in "abcdefg"]
        completed = Task.objects.create(title="已完成", status="done")
        self.depends(root, a, completed)
        self.depends(a, b)
        self.depends(c, root, completed)
        self.depends(d, root, additional)
        self.depends(e, c, d)
        self.depends(f, e)
        data, groups = self.trace(root)
        self.assertEqual(data["impact"], {"ready": [c.pk], "blocked": [d.pk],
                                          "downstream": [c.pk, d.pk, e.pk, f.pk], "missing": [a.pk]})
        via = {r["id"]: r["via"] for r in groups["upstream"] + groups["downstream"]}
        self.assertEqual(via, {a.pk: [], completed.pk: [], b.pk: [a.pk], c.pk: [], d.pk: [],
                               e.pk: [c.pk], f.pk: [c.pk, e.pk]})
        Task.objects.filter(pk=additional.pk).update(status="done")
        impact = self.trace(root)[0]["impact"]
        self.assertEqual((impact["ready"], impact["blocked"]), ([c.pk, d.pk], []))

    def test_completed_task_does_not_claim_to_unlock_open_successors(self):
        task = Task.objects.create(title="已做", status="done", done_at=timezone.now())
        open_task = Task.objects.create(title="已具备条件")
        blocked = Task.objects.create(title="仍需等待")
        done = Task.objects.create(title="已经完成", status="done")
        extra = Task.objects.create(title="另一前置")
        self.depends(open_task, task)
        self.depends(blocked, task, extra)
        self.depends(done, task)
        data, groups = self.trace(task)
        self.assertEqual(data["impact"], {"ready": [], "blocked": [blocked.pk],
                                          "downstream": [open_task.pk, blocked.pk], "missing": []})
        self.assertIn("前置已满足", str(groups["downstream"]))
        self.assertNotIn("完成本条后", str(groups["downstream"]))

    def test_no_reuse_of_an_outcome_after_reopening_or_completing_again(self):
        task = Task.objects.create(title="已做", status="done", done_at=timezone.now())
        TaskOutcome.objects.create(task=task, result="本期结果", evidence="交付文档", completed=task.done_at)
        item, = self.trace(task)[1]["outcome"]
        self.assertEqual((item["id"], item["title"], item["detail"]), (task.pk, "本期结果", "交付文档"))
        Task.objects.filter(pk=task.pk).update(status="todo", done_at=None)
        self.assertEqual(self.trace(task)[1]["outcome"], [])
        Task.objects.filter(pk=task.pk).update(status="done", done_at=timezone.now() + timedelta(minutes=3))
        self.assertEqual(self.trace(task)[1]["outcome"], [])

    def test_cycle_does_not_repeat_nodes_or_report_false_unlock(self):
        a, b, c = [Task.objects.create(title=name) for name in "abc"]
        self.depends(a, c)
        self.depends(b, a)
        self.depends(c, b)
        data, groups = self.trace(a)
        self.assertEqual(data["impact"]["ready"], [])
        self.assertEqual(data["impact"]["downstream"], [b.pk, c.pk])
        self.assertEqual({r["id"] for r in groups["downstream"]}, {b.pk, c.pk})
        self.assertIn("循环依赖", str(groups))

    def test_unknown_invalid_and_write_requests(self):
        for pk, status in ((0, 400), (10**90, 400), (42, 404)):
            self.assertEqual(self.client.get(f"/api/tasks/{pk}/trace/").status_code, status)
        self.assertEqual(self.client.post("/api/tasks/42/trace/", {}).status_code, 405)
