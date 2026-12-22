from unittest.mock import patch

from django.db import OperationalError

from apps.journal.models import Comparison
from apps.tracker.testing import ApiTestCase
from .models import Attention


class ItemMatterTests(ApiTestCase):
    url = "/api/attention/items/"
    form = {"kind": "waiting", "title": "等交接清单", "date": "2026-12-18"}

    def setUp(self):
        super().setUp()
        self.first = self.create_matter("交接")["id"]
        self.second = self.create_matter("排班")["id"]

    def create(self, **fields):
        response = self.client.post(self.url, {**self.form, **fields})
        self.assertEqual(response.status_code, 201, response.content)
        return response.json()

    def save(self, item, *, status=200, **fields):
        response = self.client.put(f"{self.url}{item['id']}/", {**item, **fields})
        self.assertEqual(response.status_code, status, response.content)
        return response.json()

    def test_assign_reassign_clear_and_preserve_old_payload(self):
        first = self.create(matter=self.first)
        self.assertEqual(first["matter"], self.first)
        self.assertEqual(self.client.get("/api/attention/summary/").json()["items"], [first])
        self.assertEqual(self.client.get(self.url).json()["items"], [first])
        old_client = {k: v for k, v in first.items() if k != "matter"}
        updated = self.save(old_client, reason="补充依据")
        self.assertEqual(updated["matter"], self.first)
        moved = self.save(updated, matter=self.second)
        self.assertEqual(moved["matter"], self.second)
        cleared = self.save(moved, matter=None)
        self.assertIsNone(cleared["matter"])
        self.assertEqual(cleared["reason"], "补充依据")
        self.assertEqual(cleared["revision"], first["revision"] + 3)

    def test_removing_matter_keeps_decision_and_review(self):
        choice = self.create(kind="decision")
        self.assertIsNone(choice["matter"])
        closed = self.save(choice, matter=self.first, conclusion="先排班", reviewDate="2026-12-21")
        self.assertEqual(self.client.get(self.url).json()["resolved"], [closed])
        self.assertEqual(self.client.delete(f"/api/matters/{self.first}/").status_code, 204)
        self.assertEqual(self.client.get(self.url).json()["resolved"], [{**closed, "matter": None}])
        self.save(closed, status=400)

    def test_invalid_matter_does_not_create_or_overwrite(self):
        first = self.create(matter=self.first)
        for value in [True, False, "1", 1.0, 0, -1, 9999, 10**90, [], {}]:
            with self.subTest(value=value):
                response = self.client.post(self.url, {**self.form, "matter": value})
                self.assertEqual(response.status_code, 400)
                self.assertIn("matter", response.json())
                self.save(first, status=400, matter=value)
        self.assertEqual(self.client.get(self.url).json()["items"], [first])

    def test_original_comparison_cannot_gain_personal_link(self):
        source = Comparison.objects.create(name="旧专题", metric="cost", period="2026-12", base="2026-11",
                                           current=1, previous=1, source="原件")
        Attention.objects.create(**self.form, comparison=source)
        first = self.client.get(self.url).json()["items"][0]
        self.save(first, status=400, matter=self.first)
        self.save({k: v for k, v in first.items() if k != "comparison"}, status=400, matter=self.second)
        saved = self.save(first, conclusion="已核对")
        self.assertEqual(saved["comparison"], source.pk)
        self.assertIsNone(saved["matter"])

    def test_conflict_and_bad_version_cannot_undo_binding(self):
        first = self.create()
        self.save(first, status=400, revision=True, matter=self.second)
        self.save(first, status=400, revision=10**90)
        self.assertEqual(self.client.put(f"{self.url}{10**90}/", first).status_code, 400)
        saved = self.save(first, matter=self.first)
        self.save(first, status=409, matter=self.second)
        with patch("apps.attention.views.ItemSerializer.validate", side_effect=OperationalError("database is locked")):
            self.save(saved, status=409, matter=None)
            self.assertEqual(self.client.post(self.url, self.form).status_code, 409)
        self.assertEqual(self.client.get(self.url).json()["items"], [saved])
