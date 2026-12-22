"""验收个人工作台的默认范围和原有记录兼容性。"""
from unittest.mock import patch

from django.conf import settings
from django.test import override_settings
from django.utils import timezone

from apps.attention.models import Attention
from apps.tracker.testing import ApiTestCase
from .models import Comparison, ExplanationVersion, Review


class PersonalWorkspaceTests(ApiTestCase):
    def setUp(self):
        super().setUp()
        self.today = timezone.localdate()
        self.case = Comparison.objects.create(
            name="原有专题", metric="cost", period=self.today.strftime("%Y-%m"),
            base="2020-01", current="100.00", previous="90.00", source="旧资料",
        )
        self.review = Review.objects.create(comparison=self.case, title="私人复盘", fact="保留当时结果")
        self.followup = Attention.objects.create(
            kind="waiting", title="回看交付进度", date=self.today, comparison=self.case, criterion="原判据",
        )
        self.record = ExplanationVersion.objects.create(comparison=self.case, revision=1, items=[])

    def test_default_blocks_specialized_routes_and_preserves_data(self):
        self.assertFalse(settings.BUSINESS_ENABLED)
        root = "/api/comparisons/"
        path = f"{root}{self.case.pk}/"
        for url in [root, path + "methods/", path + "explanations/", path + "explanations/preview/"]:
            with self.subTest(url=url):
                self.assertEqual(self.client.get(url).status_code, 404)
                self.assertEqual(self.client.post(url, {}).status_code, 404)
        self.assertEqual(Comparison.objects.count(), 1)
        self.record.refresh_from_db()
        self.assertEqual(self.record.comparison_id, self.case.pk)

    def test_legacy_personal_records_can_be_read_and_updated_without_changing_links(self):
        reviews = "/api/reviews/"
        self.assertEqual(self.client.get(reviews).json()[0]["fact"], self.review.fact)
        path = f"{reviews}{self.review.pk}/"
        self.assertEqual(self.client.patch(path, {"comparison": None, "revision": 1}).status_code, 400)
        self.assertEqual(self.client.patch(path, {"method": "复用办法", "revision": 1}).status_code, 200)
        self.review.refresh_from_db()
        self.assertEqual(self.review.comparison_id, self.case.pk)
        self.assertEqual(self.review.method, "复用办法")
        items = "/api/attention/items/"
        item = self.client.get(items).json()["items"][0]
        saved = self.client.put(f"{items}{item['id']}/", {**item, "conclusion": "已跟进"})
        self.assertEqual(saved.status_code, 200)
        self.followup.refresh_from_db()
        self.assertIsNotNone(self.followup.resolved)
        self.assertEqual(self.followup.comparison_id, self.case.pk)
        self.assertEqual(self.followup.criterion, "原判据")

    def test_stale_clients_cannot_add_links_to_new_or_existing_records(self):
        for url, payload in [
            ("/api/attention/items/", {"title": "普通跟进", "kind": "decision"}),
            ("/api/reviews/", {"title": "普通复盘", "fact": "整理个人记录"}),
        ]:
            self.assertEqual(self.client.post(url, {**payload, "comparison": self.case.pk}).status_code, 400)
            response = self.client.post(url, payload)
            self.assertEqual(response.status_code, 201)
            entry = response.json()
            update = self.client.patch if url == "/api/reviews/" else self.client.put
            result = update(f"{url}{entry['id']}/", {**entry, "comparison": self.case.pk})
            self.assertEqual(result.status_code, 400)

    def test_personal_month_has_ordinary_followups_without_specialized_source_material(self):
        url = "/api/retrospective/?span=month"
        with override_settings(BUSINESS_ENABLED=True):
            old_view = self.client.get(url).json()
            self.assertIn("business", {row["group"] for row in old_view["rows"]})
        view = self.client.get(url).json()
        self.assertEqual([r["group"] for r in view["rows"]], ["decisions"])
        self.assertEqual(view["rows"][0]["title"], self.followup.title)
        self.assertNotIn("旧资料", str(view))
        self.assertNotIn("原判据", str(view))
        payload = {"revision": old_view["revision"], "selected": [f"comparison-{self.case.pk}"]}
        self.assertEqual(self.client.post(url, payload).status_code, 409)
        personal = {"revision": view["revision"], "selected": [view["rows"][0]["key"]]}
        self.assertEqual(self.client.post(url, {**personal, "comparison": self.case.pk}).status_code, 400)
        self.assertEqual(self.client.post(url, personal).status_code, 201)

    def test_cause_tickets_cannot_be_issued_replayed_or_sent(self):
        root = "/api/advisor/"
        selection = {"kind": "cause", "comparisonId": self.case.pk}
        with override_settings(BUSINESS_ENABLED=True):
            ticket = self.client.post(root + "prepare/", selection).json()
        self.assertEqual(self.client.post(root + "prepare/", selection).status_code, 400)
        with patch("apps.advisor.bridge.execute") as execute:
            run = self.client.post(root + "run/", {**ticket, "consent": True}, HTTP_ORIGIN="http://testserver")
            self.assertEqual(run.status_code, 400)
            execute.assert_not_called()
        reply = self.client.post(root + "receive/", {**ticket, "answer": "{}"})
        self.assertEqual(reply.status_code, 400)
        self.assertIn("已停用", str(reply.json()))
