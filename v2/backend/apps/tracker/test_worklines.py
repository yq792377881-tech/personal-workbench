from apps.attention.models import Attention
from apps.journal.models import Comparison, Review
from apps.planning.models import Goal
from .models import ChangeRecord, Matter, Task, WorkLog
from .testing import ApiTestCase, at, frozen_now


class WorklineTests(ApiTestCase):
    url = "/api/worklines/"

    def read(self):
        # 上海已经是周一，UTC 仍是周日。
        with frozen_now(at("2027-01-03T16:01:00+00:00")):
            response = self.client.get(self.url)
        self.assertEqual(response.status_code, 200, response.content)
        self.assertEqual(response["Cache-Control"], "no-store")
        return response.json()

    def test_empty_and_unassigned_are_read_only(self):
        self.assertEqual(self.read(), {
            "today": "2027-01-04", "staleDays": 7, "lines": [], "unassigned": {"tasks": 0, "followUps": 0},
        })
        Task.objects.create(title="未归属")
        Task.objects.create(title="已完成", status="done")
        Attention.objects.create(kind="decision", title="等待决定")
        Attention.objects.create(kind="waiting", title="下周回看", date="2027-01-15")
        Attention.objects.create(kind="waiting", title="已结", resolved=at("2026-12-26T01:00:00+08:00"))
        payload = self.read()
        self.assertEqual(payload["unassigned"], {"tasks": 1, "followUps": 2})
        self.assertEqual(self.client.post(self.url, {}).status_code, 405)
        self.assertEqual(payload, self.read())

    def test_one_row_per_matter_and_only_direct_active_goals_this_week(self):
        active, waiting, parked, done, draft = [
            Matter.objects.create(status=status, title="同名", next_step="核对", next_week_plan="整理")
            for status in ("active", "waiting", "parked", "done", "not_started")
        ]
        Task.objects.create(title="未设日期", matter=active, notes="私人备注")
        due = Task.objects.create(title="今天", priority="high", matter=active, due_date="2027-01-04", status="doing")
        Task.objects.create(title="不再计入", status="done", matter=active)
        Task.objects.create(title="后续", matter=done)

        def create_goal(title, **fields):
            defaults = dict(title=title, outcome="可核实", span="week", start="2027-01-04", end="2027-01-10")
            return Goal.objects.create(**{**defaults, **fields})

        goal = create_goal("本周交接")
        goal.matters.add(active, waiting)
        goal.tasks.add(due)
        create_goal("只挂待办").tasks.add(due)
        create_goal("上周", start="2026-12-28", end="2027-01-03").matters.add(active)
        create_goal("暂停", status="paused").matters.add(active)
        create_goal("本月", span="month", start="2027-01-01", end="2027-01-31").matters.add(waiting)
        for i in range(5):
            Attention.objects.create(kind="waiting", title="反馈", matter=active)
            WorkLog.objects.create(content="私人日志", matter=active)
            ChangeRecord.objects.create(target_type="matter", field="risk", new_value="私人变更", matter=active)
        with self.assertNumQueries(4):
            data = self.read()
        self.assertNotIn("私人", str(data))
        self.assertEqual(len(data["lines"]), 5)
        lines = {row["matter"]["id"]: row for row in data["lines"]}
        self.assertEqual(set(lines), {active.pk, waiting.pk, parked.pk, done.pk, draft.pk})
        row = lines[active.pk]
        self.assertTrue(row["hasDueWork"])
        self.assertFalse(lines[waiting.pk]["hasDueWork"])
        self.assertEqual(row["matter"], self.client.get(f"/api/matters/{active.pk}/").json())
        self.assertEqual(row["goals"], [{"id": goal.id, "title": goal.title, "outcome": goal.outcome}])
        self.assertEqual(lines[waiting.pk]["goals"], row["goals"])
        self.assertEqual(len(row["followUps"]), 5)
        self.assertEqual([task["title"] for task in row["tasks"]], ["今天", "未设日期"])
        self.assertEqual(row["tasks"][0], {
            "id": due.pk, "title": "今天", "dueDate": "2027-01-04", "status": "doing", "priority": "high",
        })
        self.assertEqual(lines[done.pk]["tasks"][0]["title"], "后续")
        self.assertFalse(lines[waiting.pk]["tasks"])

    def test_reminder_scope_and_deletion_do_not_expose_private_or_business_details(self):
        m = Matter.objects.create(title="交接")
        resolved = at("2026-12-30T05:00:00+08:00")

        def reminder(title, **fields):
            return Attention.objects.create(title=title, kind="waiting", matter=m, reason="私人说明", **fields)

        reminder("未来", date="2027-01-06")
        reminder("未约")
        due = reminder("先交付", date="2027-01-08", due_date="2027-01-03")
        reminder("到期复查", resolved=resolved, review_date="2027-01-04", conclusion="私人结论")
        reminder("复查未到", resolved=resolved, review_date="2027-01-05")
        reminder("无需复查", resolved=resolved)
        legacy = Comparison.objects.create(name="私人", metric="cost", period="2026-11", base="2026-10",
                                           current=1, previous=1, source="私人")
        reminder("私人旧记录", comparison=legacy)
        Review.objects.create(title="私人记录", fact="私人事实", matter=m)
        data = self.read()
        self.assertNotIn("私人", str(data))
        items = data["lines"][0]["followUps"]
        self.assertEqual([r["title"] for r in items], ["先交付", "到期复查", "未来", "未约"])
        self.assertEqual(items[0], {"id": due.pk, "title": "先交付", "kind": "waiting", "date": "2027-01-08",
                                    "dueDate": "2027-01-03", "reviewDate": None, "resolved": False})
        self.assertTrue(items[1]["resolved"])
        m.delete()
        self.assertEqual(self.read()["unassigned"]["followUps"], 4)

    def test_recent_activity_matches_brief_and_ignores_new_followups(self):
        with frozen_now(at("2026-12-27T23:59:00+08:00")):
            rows = [self.create_matter(title=t, status="active") for t in ("创建", "日志", "变更", "新建", "完成")]
            orig, logged, changed, added, done = [m["id"] for m in rows]
            self.create_task("今天到期", matterId=orig, dueDate="2027-01-04")
            task, _ = self.create_task("上周待办", matterId=done)
        with frozen_now(at("2026-12-28T00:00:00+08:00")):
            self.create_log("补记", date="2026-12-24", matterId=logged)
            self.client.patch(f"/api/matters/{changed}/", {"nextStep": "确认"})
            self.create_task("新增待办", matterId=added)
            self.client.patch(f"/api/tasks/{task['id']}/", {"status": "done"})
        Attention.objects.create(title="新跟进", kind="waiting", matter_id=orig)
        data = self.read()
        by_id = {row["matter"]["id"]: row for row in data["lines"]}
        self.assertEqual(by_id[orig]["lastDate"], "2026-12-27")
        self.assertEqual(by_id[orig]["inactiveDays"], 8)
        self.assertEqual([by_id[m["id"]]["lastKind"] for m in rows],
                         ["创建领域", "新增日志", "领域或待办变更", "新建待办", "完成待办"])
        for pk in (logged, changed, added, done):
            self.assertEqual(by_id[pk]["inactiveDays"], 7)
        with frozen_now(at("2027-01-04T00:01:00+08:00")):
            brief = self.client.get("/api/brief/").json()
        self.assertEqual([m["id"] for m in brief["stale"]], [orig])
