from unittest.mock import patch

from django.db import IntegrityError, OperationalError, connection
from django.test.utils import CaptureQueriesContext
from django.utils import timezone

from apps.journal.models import Comparison
from apps.tracker.models import Task
from apps.tracker.testing import ApiTestCase

from .models import Attention, Clue, SignalResolution, Source


class SignalTests(ApiTestCase):
    url = "/api/attention/signals/"
    inbox = "/api/attention/inbox/"
    follow = {"action": "follow", "kind": "waiting", "title": "核对反馈", "reason": "本人说明",
              "date": "2026-12-20", "dueDate": "2026-12-24", "matter": None}

    def scan(self, content, name="交接纪要"):
        res = self.client.post(self.inbox, {"content": content, "name": name})
        self.assertIn(res.status_code, [200, 201], res.content)
        return res.json()

    def results(self):
        response = self.client.get(self.url)
        self.assertEqual(response.status_code, 200, response.content)
        return response.json()["results"]

    def select(self):
        self.scan("\n等待供应商反馈交接时间。")
        row, = self.results()
        return {"key": row["key"], "sourceId": row["sourceId"]}

    def submit(self, data, status=200):
        response = self.client.post(self.url, data)
        self.assertEqual(response.status_code, status, response.content)
        return response.json()

    def test_old_materials_are_read_only_and_action_count_is_unchanged(self):
        body = ("\n[2026-12-16 09:08] 我：等待供应商反馈交接时间。"
                "待决定：是否调整排班。\n风险：试剂可能延期；进展：核对已完成。\n参考资料：试剂说明书。\n"
                "我负责等待供应商反馈后汇总。\n收到，谢谢。\n今天中午一起吃饭。")
        source = Source.objects.create(name="原始材料", fingerprint="a" * 64, content=body)
        clue = Clue.objects.create(source=source, quote="我负责等待供应商反馈后汇总", line=5, title="等待供应商反馈后汇总")
        original = Source.objects.values().get()
        with CaptureQueriesContext(connection) as captured:
            rows = self.results()
        self.assertTrue(all(q["sql"].lstrip().startswith("SELECT") for q in captured.captured_queries))
        self.assertEqual([r["category"] for r in rows], ["waiting", "decision", "risk", "progress", "reference"])
        self.assertEqual([r["line"] for r in rows], [2, 2, 3, 3, 4])
        self.assertEqual(rows[0]["title"], "等待供应商反馈交接时间")
        self.assertEqual(rows[0]["quote"], "[2026-12-16 09:08] 我：等待供应商反馈交接时间")
        self.assertTrue(all(r["handled"] is None and r["sourceId"] == source.pk for r in rows))
        self.assertEqual(self.results(), rows)
        self.assertEqual(Source.objects.values().get(), original)
        self.assertFalse(SignalResolution.objects.exists())
        self.assertFalse(Attention.objects.exists())
        self.assertFalse(Task.objects.exists())
        self.assertEqual(self.client.get("/api/attention/summary/").json()["pending"], 1)
        self.client.post(f"/api/attention/clues/{clue.pk}/", {"action": "ignore"})
        self.assertEqual(self.results(), rows)
        self.assertEqual(self.client.get("/api/attention/summary/").json()["pending"], 0)

    def test_only_explicit_signals_and_stable_import_counts(self):
        text = ("我负责等待回复后调整排班。\n【摘要】 等待客户确认交接单。\n"
                "需我拍板是否提前发出。\n交付可能延期。\n核对已完成。\n附件供参考。\n"
                "是否已完成交接？\n风险：暂无。\n不存在延期风险。\n无需等待客户确认。\n请问明天几点？\n"
                "待反馈：无。\n我刚到家。\n收到。")
        data = self.scan(text)
        self.assertEqual((data["count"], data["signalCount"]), (1, 5))
        before = self.results()
        self.assertEqual([row["category"] for row in before],
                         ["waiting", "decision", "risk", "progress", "reference"])
        self.assertEqual(self.scan(text), {**data, "created": False})
        self.assertEqual(self.results(), before)

    def test_same_sentence_twice_and_same_text_different_source_are_independent(self):
        text = "风险：可能延期。风险：可能延期。"
        self.scan(text)
        self.scan(text, "另一次会议")
        rows = self.results()
        self.assertEqual(len({r["key"] for r in rows}), 4)
        first = rows[0]
        data = {"action": "keep", "sourceId": first["sourceId"], "key": first["key"]}
        self.submit({**data, "sourceId": rows[-1]["sourceId"]}, 404)
        decision = {"action": "keep", "itemId": None}
        self.assertEqual(self.submit(data), decision)
        self.assertEqual(self.submit(data), decision)
        self.submit({**data, **self.follow}, 409)
        self.assertEqual(self.results(), [{**first, "handled": decision}, *rows[1:]])
        self.assertEqual(SignalResolution.objects.count(), 1)
        self.assertFalse(Attention.objects.exists())

    def test_confirm_follow_keeps_reason_and_actual_source_exactly_once(self):
        matter = self.create_matter()["id"]
        data = {**self.select(), **self.follow, "matter": matter}
        result = self.submit(data)
        self.assertEqual(self.submit(data), result)
        self.submit({**data, "title": "另一个标题"}, 409)
        item = Attention.objects.get()
        self.assertEqual(result, {"action": "follow", "itemId": item.pk})
        self.assertEqual(self.results()[0]["handled"], result)
        self.assertEqual((item.kind, item.matter_id, item.title), ("waiting", matter, "核对反馈"))
        self.assertEqual((str(item.date), str(item.due_date)), ("2026-12-20", "2026-12-24"))
        self.assertEqual(item.reason, f"本人说明\n\n来源《交接纪要》#{data['sourceId']} 第 2 行\n等待供应商反馈交接时间")
        self.assertFalse(Task.objects.exists())

    def test_link_checks_version_and_appends_without_replacing_user_edits(self):
        item = Attention.objects.create(kind="decision", title="决定交接", reason="原判断\n", revision=3)
        data = {**self.select(), "action": "link", "itemId": item.pk, "revision": 3}
        self.submit({**data, "revision": 2}, 409)
        self.submit({**data, "reason": "覆盖原文"}, 400)
        self.assertFalse(SignalResolution.objects.exists())
        result = self.submit(data)
        self.assertEqual(self.submit(data), result)
        self.assertEqual(result, {"action": "link", "itemId": item.pk})
        item.refresh_from_db()
        self.assertEqual((item.title, item.kind, item.revision), ("决定交接", "decision", 4))
        self.assertTrue(item.reason.startswith("原判断\n\n\n来源《交接纪要》"))
        self.assertEqual(item.reason.count("等待供应商反馈交接时间"), 1)
        self.assertEqual(self.results()[0]["handled"], result)

    def test_non_personal_and_closed_items_protected(self):
        comparison = Comparison.objects.create(name="原专题", period="2026-12", base="2026-11", metric="cost",
                                                current=1, previous=1, source="原件")
        data = {**self.select(), "action": "link", "revision": 1}
        for kwargs in ({"resolved": timezone.now()}, {"comparison": comparison}):
            item = Attention.objects.create(kind="waiting", title="等确认", reason="记录", **kwargs)
            self.submit({**data, "itemId": item.pk}, 409)
            item.refresh_from_db()
            self.assertEqual((item.reason, item.revision), ("记录", 1))
        self.assertFalse(SignalResolution.objects.exists())

    def test_invalid_request_never_writes(self):
        base = self.select()
        for changes in ({"sourceId": True}, {"sourceId": 10**40}, {"key": "bad"},
                        {"action": "fake"}, {"action": "link", "itemId": True, "revision": 1},
                        {"action": "link", "itemId": 1}, {"action": "link", "itemId": 1, "revision": "1"},
                        {"action": "follow"}, {**self.follow, "title": " "}, {**self.follow, "kind": "risk"},
                        {**self.follow, "matter": True}, {**self.follow, "matter": 1234},
                        {**self.follow, "dueDate": "2026-02-31"}, {**self.follow, "comparison": 1},
                        {**self.follow, "conclusion": "跳过确认"}, {**self.follow, "quote": "伪造"}):
            with self.subTest(changes=changes):
                self.submit({**base, "action": "keep", **changes}, 400)
        self.submit({**base, "action": "keep", "key": "a" * 64}, 404)
        self.submit({**base, "action": "keep", "sourceId": 4567}, 404)
        self.assertFalse(Attention.objects.exists())
        self.assertFalse(SignalResolution.objects.exists())

    def test_atomic_rollback_for_conflicting_save_and_database_lock(self):
        data = self.select()
        item = Attention.objects.create(kind="decision", title="决定交接", reason="原判断")
        with patch.object(SignalResolution.objects, "create", side_effect=IntegrityError("unique")):
            self.submit({**data, **self.follow}, 409)
            self.submit({**data, "action": "link", "itemId": item.pk, "revision": 1}, 409)
        with patch.object(SignalResolution.objects, "create", side_effect=OperationalError("database is locked")):
            self.submit({**data, **self.follow}, 409)
        item.refresh_from_db()
        self.assertEqual((item.reason, item.revision), ("原判断", 1))
        self.assertEqual(Attention.objects.count(), 1)
        self.assertFalse(SignalResolution.objects.exists())

    def test_meeting_and_log_count_with_legacy_compatibility(self):
        meetings = "/api/attention/meetings/"
        meeting = self.client.post(meetings, {"series": "例会", "day": "2026-12-16",
                                              "minutes": "风险：材料可能延期。\n我来发出清单。"}).json()
        check = f"{meetings}{meeting['id']}/check/"
        args = {"revision": meeting["revision"]}
        self.assertEqual(self.client.post(check, args).json(), {"created": True, "count": 1})
        data = self.client.post(check + "?includeSignals=1", args).json()
        self.assertEqual(data, {"created": False, "count": 1, "signalCount": 1, "id": Source.objects.get().pk})
        log = self.create_log("等待供应商反馈。")
        data = self.client.post(self.inbox, {"logId": log["id"]}).json()
        self.assertEqual((data["count"], data["signalCount"]), (0, 1))
        self.assertEqual([row["category"] for row in self.results()], ["waiting", "risk"])
