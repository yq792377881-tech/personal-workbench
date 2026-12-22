from unittest.mock import patch

from django.test import override_settings
from django.db import OperationalError

from apps.tracker.testing import ApiTestCase
from .explanations import current_explanation
from .models import Comparison, ExplanationVersion


@override_settings(BUSINESS_ENABLED=True)
class ExplanationTests(ApiTestCase):
    known = dict(title="试剂单价", category="business", status="confirmed", amount="1200",
                 support="采购汇总 D12，按同一批次复算。", decision="按相同数量只计单价差。")
    pending = dict(title="检验量", category="unknown", status="pending", check="核对检验量汇总。")

    def setUp(self):
        super().setUp()
        self.case = self.compare()
        self.url = self.endpoint(self.case)

    @staticmethod
    def endpoint(case):
        return f"/api/comparisons/{case.pk}/explanations/"

    def compare(self, **extra):
        data = dict(name="差异核查", metric="cost", base="2026-10", period="2026-11",
                    current="112000", previous="100000", adjustment="-10000", source="费用表 F18",
                    confirmed=True, scope="共同范围剔除新增项")
        return Comparison.objects.create(**{**data, **extra})

    def submit(self, *items, revision=0, status=201, path=None, preview=False):
        url = (path or self.url) + ("preview/" if preview else "")
        response = self.client.post(url, dict(revision=revision, items=items))
        self.assertEqual(response.status_code, status, response.content)
        if status >= 400:
            self.assertIsInstance(response.json()["detail"], str)
        return response.json()

    def test_preview_read_only_and_unknown_not_valued(self):
        response = self.client.get(self.url)
        self.assertEqual(response["Cache-Control"], "no-store")
        data = response.json()
        self.assertEqual((data["revision"], data["residual"], data["history"]), (0, "2000.00", []))
        draft = self.submit(self.known, self.pending, status=200, preview=True)
        self.assertEqual((draft["revision"], draft["confirmedAmount"], draft["residual"]),
                         (0, "1200.00", "800.00"))
        self.assertEqual(draft["items"][0]["amount"], "1200.00")
        self.assertIsNone(draft["items"][1]["amount"])
        self.assertEqual(draft["items"][1]["check"], self.pending["check"])
        self.assertFalse(ExplanationVersion.objects.exists())
        self.assertEqual(self.client.get(self.url).json(), data)

    def test_uncertain_scope_allows_inquiry_but_no_quantification(self):
        path = self.endpoint(self.compare(confirmed=False, scope=""))
        self.submit(self.known, path=path, status=400)
        self.submit({**self.known, "amount": None}, path=path, status=400, preview=True)
        result = self.submit(self.pending, path=path)
        self.assertIsNone(result["confirmedAmount"])
        self.assertIsNone(result["residual"])
        self.assertTrue(result["warnings"])

    def test_requires_sources_and_decision_before_adjudication(self):
        for change in (dict(support="  "), dict(decision=None), dict(category="unknown"),
                       dict(status="rejected", amount=None), dict(status="pending")):
            self.submit({**self.known, **change}, status=400)
        excluded = {**self.pending, "status": "rejected", "counter": "同期检验量 D11 一致"}
        self.submit(excluded, status=400)
        decision = {**excluded, "decision": "数量没有差异"}
        self.submit({**decision, "amount": "0"}, status=400)
        result = self.submit(decision)
        self.assertEqual(result["residual"], "2000.00")
        self.assertEqual(result["items"][0]["counter"], excluded["counter"])

    def test_amount_format_precision_and_zero(self):
        for amount in (True, 0, 0.1, "", "1e1", "1.234", "9,500", " 1", "NaN", "1200000000000", "1.2\n"):
            self.submit({**self.known, "amount": amount}, status=400)
        data = self.submit({**self.known, "amount": "-0"}, {**self.known, "title": "人员构成", "amount": None})
        self.assertEqual([i["amount"] for i in data["items"]], ["0.00", None])
        self.assertEqual(data["residual"], "2000.00")
        self.assertIn("未量化", "".join(data["warnings"]))

    def test_offset_overrun_and_negative_income(self):
        path = self.endpoint(self.compare(metric="income", current=0, previous="0.30", adjustment=0))
        result = self.submit({**self.known, "amount": "-0.4"}, {**self.known, "title": "冲减", "amount": "+0.1"},
                             self.pending, path=path)
        self.assertEqual((result["confirmedAmount"], result["residual"]), ("-0.30", "0.00"))
        self.assertIn("抵消", "".join(result["warnings"]))
        self.assertIn("待核", "".join(result["warnings"]))
        result = self.submit(self.known, revision=1, path=path)
        self.assertEqual(result["residual"], "-1200.30")
        self.assertIn("超过", "".join(result["warnings"]))
        self.assertIn("相反", "".join(result["warnings"]))

    def test_structure_and_near_duplicate_titles(self):
        for bad in [None, {}, [self.pending] * 31, ["原因"], [dict(self.pending, category=[])],
                    [dict(self.pending, status="other")], [dict(self.pending, title=" ")],
                    [dict(self.pending, title="部" * 161)], [dict(self.pending, support="字" * 2001)],
                    [dict(self.pending, check="字" * 1001)], [self.pending, dict(self.pending, title="检 验 量。")],
                    [dict(self.pending, title="人力Ａ"), dict(self.pending, title="人力a")]]:
            response = self.client.post(self.url, dict(revision=0, items=bad))
            self.assertEqual(response.status_code, 400, response.content)
        for revision in (True, "0", -1, None):
            self.submit(self.pending, revision=revision, status=400)
        self.assertFalse(ExplanationVersion.objects.exists())

    def test_snapshot_history_retry_and_stale_version(self):
        first = self.submit(self.pending)
        self.assertEqual(first["revision"], 1)
        self.assertEqual(self.submit(self.pending, status=200), first)
        self.assertEqual(self.submit(self.pending, revision=1, status=200), first)
        self.submit(self.known, status=409)
        self.submit(self.pending, preview=True, status=409)
        second = self.submit(self.known, revision=1)
        self.assertEqual(second["history"], [{k: v for k, v in first.items() if k != "history"}])
        self.submit(self.pending, status=409)
        self.submit(self.known, status=409)
        third = self.submit(revision=2)
        self.assertEqual([entry["revision"] for entry in third["history"]], [2, 1])
        self.assertEqual((third["items"], third["residual"]), ([], "2000.00"))
        self.assertEqual(third, self.client.get(self.url).json())
        self.assertEqual(ExplanationVersion.objects.count(), 3)
        self.case.refresh_from_db()
        self.assertEqual(current_explanation(self.case)["revision"], 3)

    def test_comparison_isolation_and_busy_retry(self):
        with patch("apps.journal.explanations.ExplanationVersion.objects.create",
                   side_effect=OperationalError("database is locked")):
            self.submit(self.known, status=409)
        self.assertFalse(ExplanationVersion.objects.exists())
        self.submit(self.known)
        other = self.compare()
        self.assertEqual(self.client.get(self.endpoint(other)).json()["revision"], 0)
        self.assertEqual(self.client.get("/api/comparisons/999/explanations/").status_code, 404)
        self.assertEqual(self.client.delete(self.url).status_code, 405)
        self.assertEqual(self.client.get("/api/reviews/").json(), [])
