from apps.journal.models import Review
from . import agent_tools
from .models import Matter, Task, WorkLog
from .testing import ApiTestCase, at, frozen_now


class AgentMethodTests(ApiTestCase):
    path = "/api/agent/proposals/"
    key = {"requestId": "note-review-0001"}
    action = dict(kind="method", title="私人判断", fact="实际签收事实", decision="私人决策",
                  method="先对照两次签收记录", applicability="跨班交接", reference="[[交接]] · 第 3 行")

    def submit(self, *actions):
        self.body = {**self.key, "source": "合成片段", "actions": list(actions)}
        data = agent_tools.invoke("wb_propose", self.body)
        self.url = self.path + str(data["id"]) + "/"
        self.detail = self.client.get(self.url).json()
        self.assertNotIn(self.action["fact"], str(data))

    def decide(self, decision, status=200, **options):
        body = dict(decision=decision, token=self.detail["token"], **options)
        result = self.client.post(self.url, body, HTTP_ORIGIN="http://testserver")
        self.assertEqual(result.status_code, status, result.content[:250])
        return result.json()

    def test_pending_until_personally_verified_then_recommended_no_private_fields_in_tools(self):
        matter = Matter.objects.create(title="日常事项")
        task = Task.objects.create(title="确认编号", matter=matter)
        methods = f"/api/tasks/{task.id}/methods/"
        self.submit({**self.action, "matterId": matter.pk})
        self.assertNotIn(self.action["title"], str(self.client.get(self.path).json()))
        self.assertEqual(self.detail["actions"][0]["fact"], self.action["fact"])
        self.decide("approve", 400)
        selection = [{"index": 0, "changes": {"method": "本人修订的方法"}}]
        plan = self.decide("preview", selection=selection)
        self.assertFalse(Review.objects.exists())
        with frozen_now(at("2026-12-17T16:30:00Z")):
            saved = self.decide("approve", selection=selection, previewToken=plan["previewToken"])
        review = Review.objects.get()
        self.assertEqual(saved["results"], [dict(kind="method", id=review.pk, created=True)])
        self.assertEqual(str(review.date), "2026-12-18")
        self.assertEqual(review.reference, self.action["reference"])
        self.assertEqual(review.method, "本人修订的方法")
        self.assertEqual(review.validity, "pending")
        self.assertIsNone(review.validated_on)
        self.assertFalse(WorkLog.objects.exists())
        self.assertEqual(self.client.get(methods).json()["items"], [])
        self.assertNotIn(review.method, str(self.client.get(self.path).json()))
        result = self.client.patch(f"/api/reviews/{review.pk}/", dict(
            revision=review.revision, validity="valid", revalidate=True, validation="合成核验", applicability="跨班交接"))
        self.assertEqual(result.status_code, 200)
        self.assertEqual(self.client.get(methods).json()["items"][0]["id"], review.pk)
        for name, args in (("wb_receipt", self.key), ("wb_propose", self.body), ("wb_find", {"query":"私人判断"}),
                           ("wb_weekly", {"week":"2026-W51"}), ("wb_trace", {"taskId":task.pk}),
                           ("wb_summary", {"start":"2026-12-01", "end":"2026-12-31"})):
            data = str(agent_tools.invoke(name, args))
            for field in ("title", "fact", "decision", "reference", "method"):
                self.assertNotIn(self.action[field], data)
            self.assertNotIn(review.method, data)
        self.assertEqual(Review.objects.count(), 1)

    def test_cannot_forge_verification_or_skip_attribution(self):
        for field, value in (("validity", "valid"), ("validation", "已核对"), ("id", 1), ("comparison", 1),
                             ("date", "2026-12-10"), ("matterId", True), ("reference", " "),
                             ("decision", "文" * 2001), ("applicability", ""), ("fact", ""), ("method", "")):
            body = dict(**self.key, source="测试", actions=[{**self.action, field: value}])
            self.assertEqual(self.client.post(self.path, body).status_code, 400)
        self.submit(self.action)
        for change in ({"validity": "valid"}, {"reference": ""}, {"method": ""}):
            self.decide("preview", 400, selection=[{"index": 0, "changes": change}])
        self.decide("reject")
        self.assertFalse(Review.objects.exists())

    def test_matter_changed_after_preview_skip_method_and_keep_log(self):
        matter = Matter.objects.create(title="交接")
        self.submit(dict(kind="log", content="例会"), {**self.action, "matterId": matter.pk})
        selection = [{"index": 0}, {"index": 1}]
        plan = self.decide("preview", selection=selection)
        matter.delete()
        self.decide("approve", 409, selection=selection, previewToken=plan["previewToken"])
        self.assertFalse(WorkLog.objects.exists() or Review.objects.exists())
        plan = self.decide("preview", selection=selection[:1])
        self.decide("approve", selection=selection[:1], previewToken=plan["previewToken"])
        self.assertEqual(WorkLog.objects.count(), 1)
        self.assertFalse(Review.objects.exists())

    def test_same_method_in_batch_rejected(self):
        payload = {**self.key, "source": "测试", "actions": [self.action, self.action]}
        self.assertEqual(self.client.post(self.path, payload).status_code, 400)
        self.assertFalse(Review.objects.exists())
