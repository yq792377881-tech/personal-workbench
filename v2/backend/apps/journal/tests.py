from django.test import override_settings
from django.utils import timezone

from apps.tracker.testing import ApiTestCase


@override_settings(BUSINESS_ENABLED=True)
class JournalTests(ApiTestCase):
    example = {
        "name": "范围核对", "metric": "cost", "base": "2026-10", "period": "2026-11",
        "current": "112000", "previous": "100000", "adjustment": "-10000", "source": "费用表 F18",
        "scope": "剔除本期新增费用", "confirmed": True,
    }

    def compare(self, **extra):
        return self.client.post("/api/comparisons/", {**self.example, **extra})

    def test_private_data_is_not_cached_and_external_resources_are_blocked(self):
        response = self.client.get("/api/reviews/")
        self.assertEqual(response["Cache-Control"], "no-store")
        self.assertEqual(response["Referrer-Policy"], "no-referrer")
        page = self.client.get("/")
        self.assertIn("frame-ancestors 'none'", page["Content-Security-Policy"])
        self.assertIn("img-src 'self' data: blob:", page["Content-Security-Policy"])

    def test_original_and_adjusted_are_distinct(self):
        self.assertIsNone(self.compare(confirmed=False).json()["delta"])
        actual = self.compare().json()
        self.assertEqual([actual[k] for k in ("rawDelta","adjusted","delta","rate")],
                         ["12000.00","102000.00","2000.00","2.00"])
        self.assertEqual(self.client.get("/api/comparisons/").json()[0], actual)

    def test_unknown_is_not_zero(self):
        self.assertEqual(self.compare(previous=None).status_code,400)
        self.assertIsNone(self.compare(previous=0).json()["rate"])
        self.assertIsNone(self.compare(previous="-1.00").json()["rate"])
        self.assertEqual(self.compare(current="0.10", previous="0.20", adjustment="0.11").json()["delta"],"0.01")

    def test_prior_methods_only_same_metric_earlier_month_and_no_private_fields(self):
        current = self.compare().json()["id"]
        for idx, changes in enumerate([dict(metric="income"), dict(period="2026-11"),
                                       dict(period="2026-09"), dict(period="2026-10", name="其他")]):
            old = self.compare(**{"base":"2026-08","period":"2026-09", **changes}).json()["id"]
            created = self.client.post("/api/reviews/", {
                "title": "案例", "fact": "私人观察", "decision": "内部判断",
                "method": "方法" + str(idx), "comparison": old})
            self.assertEqual(created.status_code, 201)
        rows = self.client.get(f"/api/comparisons/{current}/methods/").json()
        self.assertEqual([r["method"] for r in rows], ["方法2", "方法3"])
        self.assertNotIn("私人观察", str(rows))
        self.assertNotIn("内部判断", str(rows))

    def test_provenance_and_scope(self):
        for bad in ({"base":"2026-11"}, {"period":"2026-13"}, {"scope":"  "}, {"source":""}, {"current":"0.001"}):
            self.assertEqual(self.compare(**bad).status_code,400)
        self.assertEqual(self.client.get("/api/comparisons/").json(),[])

    def test_review_private_and_versioned(self):
        pk = self.compare().json()["id"]
        review = self.client.post("/api/reviews/", {"title":"判断依据","fact":"复盘里的私人文字","comparison":pk}).json()
        path = "/api/reviews/%d/" % review["id"]
        self.assertEqual(self.client.patch(path, {"method":"校验表头"}).status_code,400)
        self.assertEqual(self.client.patch(path, {"method":"校验表头","revision":1}).json()["revision"],2)
        self.assertEqual(self.client.patch(path, {"method":"旧请求","revision":1}).status_code,409)
        self.assertEqual(self.client.get("/api/reviews/").json()[0]["method"], "校验表头")
        year, week, _ = timezone.localdate().isocalendar()
        self.assertNotIn("复盘里的私人文字", self.client.get(f"/api/reports/{year}/{week}/").json()["text"])
        self.assertEqual(self.client.get("/api/logs/").json()["results"],[])
