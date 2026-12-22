from apps.tracker.models import Task, TaskDependency
from apps.tracker.testing import ApiTestCase, at, frozen_now

from .models import Change, Estimate, Slot, TemplateBatch, WorkDay


class DependencyPlanningTests(ApiTestCase):
    today = "2026-12-16"
    url = "/api/planning/"

    def setUp(self):
        super().setUp()
        self.enterContext(frozen_now(at("2026-12-16T08:30:00+08:00")))
        WorkDay.objects.create(date=self.today, start=540, end=660)
        self.first = Task.objects.create(title="个人材料甲")
        self.next = Task.objects.create(title="提交", due_date=self.today)
        Estimate.objects.create(task=self.next, minutes=60)

    def state(self):
        return self.client.get(self.url).json()

    def action(self, action, expected=200, **kwargs):
        params = {"revision": self.state()["revision"], "action": action, **kwargs}
        response = self.client.post(self.url, params)
        self.assertEqual(response.status_code, expected, response.content)
        return response.json()

    def test_waits_for_every_prerequisite_and_does_not_consume_estimate(self):
        another = Task.objects.create(title="同名材料")
        TaskDependency.objects.create(task=self.next, prerequisite=another)
        TaskDependency.objects.create(task=self.next, prerequisite=self.first)
        data = self.state()
        work = data["tasks"][0]
        self.assertEqual(work["blockedBy"], [self.first.pk, another.pk])
        self.assertIn("前置", work["risk"])
        self.assertIsNone(work["latest"])
        forecast = data["forecast"]
        self.assertEqual(forecast["items"][0]["status"], "blocked")
        self.assertEqual((forecast["days"][0]["allocated"], forecast["days"][0]["demand"]), (0, 0))
        Task.objects.filter(pk=self.first.pk).update(status="done")
        self.assertEqual(self.state()["tasks"][0]["blockedBy"], [another.pk])
        Task.objects.filter(pk=another.pk).update(status="done")
        cleared = self.state()
        self.assertEqual(cleared["tasks"][0]["blockedBy"], [])
        self.assertEqual(cleared["forecast"]["items"][0]["status"], "fits")
        self.assertEqual(cleared["forecast"]["days"][0]["demand"], 60)
        self.assertEqual(cleared["tasks"][0]["latest"], "12/16 10:00")
        self.assertFalse(Slot.objects.exists())

    def test_reject_stale_or_blocked_batch_and_advisor_preparation(self):
        Estimate.objects.create(task=self.first, minutes=30)
        batch = dict(day=self.today, ids=[self.first.id, self.next.id])
        original = self.state()["revision"]
        proposal = self.action("preview", **batch)
        TaskDependency.objects.create(task=self.next, prerequisite=self.first)
        self.action("apply", 409, **batch, revision=original, moves=proposal["moves"])
        self.action("apply", 400, **batch, moves=proposal["moves"])
        self.action("preview", 400, **batch, order=batch["ids"])
        self.assertFalse(Change.objects.exists())
        self.assertFalse(Slot.objects.exists())
        params = {**batch, "kind": "plan", "revision": self.state()["revision"], "titles": True}
        response = self.client.post("/api/advisor/prepare/", params)
        self.assertEqual(response.status_code, 400)
        self.assertIn("前置", response.json()["detail"])
        self.assertNotIn(self.first.title, response.json()["detail"])
        self.assertNotIn("prompt", response.json())

    def test_even_completed_prerequisite_change_invalidates_preview_without_sending_titles(self):
        Task.objects.filter(pk=self.first.pk).update(status="done")
        before = self.state()["revision"]
        TaskDependency.objects.create(task=self.next, prerequisite=self.first)
        current = self.state()
        self.assertNotEqual(current["revision"], before)
        self.assertEqual(current["tasks"][0]["blockedBy"], [])
        response = self.client.post("/api/advisor/prepare/", dict(kind="plan", ids=[self.next.pk],
                                    revision=current["revision"], day=self.today, titles=True))
        self.assertEqual(response.status_code, 200, response.content)
        self.assertNotIn(self.first.title, response.json()["prompt"])
        self.assertIn(self.next.title, response.json()["prompt"])

    def test_blocker_after_scheduling_retains_occupancy_and_prevents_undo_until_released(self):
        params = dict(ids=[self.next.id], day=self.today)
        moves = self.action("preview", **params)["moves"]
        self.action("apply", moves=moves, **params)
        TaskDependency.objects.create(task=self.next, prerequisite=self.first)
        data = self.state()
        self.assertFalse(data["canUndo"])
        self.action("undo", 400)
        self.assertFalse(Change.objects.get().reversed)
        self.assertEqual(data["forecast"]["items"][0]["status"], "blocked")
        self.assertIn("保留原时段", data["forecast"]["items"][0]["reason"])
        self.assertEqual(data["forecast"]["days"][0]["available"], 60)
        slot = Slot.objects.get()
        self.action("lock", slotId=slot.id)
        self.action("release", 400, slotId=slot.id)
        self.action("lock", slotId=slot.id)
        result = self.action("release", slotId=slot.id)
        self.assertEqual(result["forecast"]["days"][0]["available"], 120)
        self.assertEqual(result["tasks"][0]["blockedBy"], [self.first.pk])

    def test_template_edges_stay_in_batch_and_retry_preserves_user_changes(self):
        path = self.url + "templates/"
        form = dict(title="交接", method="先准备后确认", verified=True, steps=[
            dict(title="准备", condition="齐全", ahead=1),
            dict(title="确认", condition="已核实", ahead=0, depends=1),
            dict(title="归档", condition="已保存", ahead=0, depends=2),
        ])
        template = self.client.post(path, form).json()
        path += str(template["id"]) + "/generate/"
        for due in (self.today, "2026-12-23"):
            before = TaskDependency.objects.count()
            steps = self.client.post(path, {"due": due}).json()["steps"]
            self.assertEqual(TaskDependency.objects.count(), before)
            params = dict(due=due, confirm=True, preview=steps)
            response = self.client.post(path, params)
            self.assertEqual(response.status_code, 201, response.content)
            one, two, three = response.json()["tasks"]
            self.assertIn(f"生成时前置待办 #{one}", Task.objects.get(pk=two).notes)
            edges = TaskDependency.objects.filter(task_id__in=[one, two, three])
            self.assertEqual(set(edges.values_list("task_id", "prerequisite_id")), {(three, two), (two, one)})
            # 旧批次只有文字备注或本人已解除关联时，再次请求不得偷偷补写依赖。
            edges.filter(task_id=two).delete()
            self.assertTrue(self.client.post(path, params).json()["existing"])
            self.assertEqual(TaskDependency.objects.count(), before + 1)
        self.assertEqual(TemplateBatch.objects.count(), 2)
