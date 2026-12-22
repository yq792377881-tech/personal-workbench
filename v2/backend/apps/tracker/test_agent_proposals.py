from unittest.mock import patch

from django.db import IntegrityError, OperationalError
from rest_framework.exceptions import NotFound, ValidationError

from . import services
from .agent_proposals import receipt, submit
from .models import AgentProposal, ChangeRecord, Matter, Task, WeeklyReport, WorkLog
from .testing import ApiTestCase, at, frozen_now


class AgentProposalTests(ApiTestCase):
    url = "/api/agent/proposals/"
    origin = {"HTTP_ORIGIN": "http://testserver"}
    text = "测试周报\n一、本周完成\n已整理\n二、进行中\n核对\n三、问题与风险\n无\n四、下周计划\n交接"
    report = {"kind": "report", "text": text, "week": "2026-W51", "revision": 0}
    task = {"kind": "task", "title": "交接", "plannedDate": "2026-12-17", "notes": "待办备注"}
    log = {"kind": "log", "content": "记录原句"}
    matter = {"kind": "matter", "title": "新事项", "priority": "high", "nextStep": "复核"}

    def payload(self, *actions, key="sample-001"):
        return {"requestId": key, "source": "个人测试", "actions": list(actions)}

    def post(self, data, status=201):
        res = self.client.post(self.url, data)
        self.assertEqual(res.status_code, status, res.content[:300])
        self.assertNotIn("token", res.json())
        return res.json()

    def read(self, row):
        res = self.client.get(f"{self.url}{row['id']}/")
        self.assertEqual(res.status_code, 200, res.content)
        self.assertEqual(res["Cache-Control"], "no-store")
        return res.json()

    def decide(self, row, decision="approve", status=200, **fields):
        data = {"token": row["token"], "decision": decision, **fields}
        res = self.client.post(f"{self.url}{row['id']}/", data, **self.origin)
        self.assertEqual(res.status_code, status, res.content[:300])
        self.assertNotIn("token", res.json())
        return res.json()

    def assert_no_writes(self):
        for model in (Task, Matter, ChangeRecord, WorkLog, WeeklyReport):
            self.assertFalse(model.objects.exists(), model.__name__)

    def test_pending_preview_receipt_and_approved_results(self):
        source = self.payload(self.task, self.log, self.matter, self.report)
        with frozen_now(at("2026-12-16T16:30:00Z")):
            row = self.post(source)
        self.assertEqual(row["status"], "pending")
        self.assertIsNone(row["handledAt"])
        self.assertEqual(row["results"], [])
        self.assertEqual(row["actions"][1]["date"], "2026-12-17")
        self.assertEqual(self.client.get(self.url + "?summary=1").json(), {"pending": 1})
        self.assertEqual(self.client.get(self.url).json(), {"results": [row]})
        self.assertEqual(set(receipt(row["requestId"])), {"id", "requestId", "status", "createdAt", "handledAt", "results"})
        self.assert_no_writes()
        detail = self.read(row)
        self.assertTrue(detail["token"])
        result = self.decide(detail)
        self.assertEqual(result["status"], "approved")
        self.assertTrue(result["handledAt"])
        self.assertEqual(self.client.get(self.url + "?summary=1").json(), {"pending": 0})
        self.assertIsNone(self.read(result)["token"])
        task, log, matter, report = result["results"]
        self.assertTrue(all(r["created"] for r in result["results"]))
        self.assertEqual(str(Task.objects.get(pk=task["id"]).planned_date), self.task["plannedDate"])
        self.assertEqual(str(WorkLog.objects.get(pk=log["id"]).date), "2026-12-17")
        self.assertEqual(Matter.objects.get(pk=matter["id"]).next_step, "复核")
        self.assertEqual(ChangeRecord.objects.get().field, "created")
        self.assertEqual(WeeklyReport.objects.get(pk=report["id"]).sections["done"], "已整理")
        self.assertEqual((report["week"], report["revision"]), ("2026-W51", 1))
        self.assertEqual(receipt(row["requestId"])["results"], result["results"])
        self.decide(detail, status=409)
        self.assertEqual(self.post(source, 200), result)
        self.assertEqual(WorkLog.objects.count(), 1)

    def test_request_id_replay_retains_original_date_and_rejects_payload_changes(self):
        body = self.payload(self.log)
        with frozen_now(at("2026-12-16T15:59:59Z")):
            first, created = submit(body)
        self.assertTrue(created)
        with frozen_now(at("2026-12-16T16:01:00Z")):
            self.assertEqual(submit(dict(reversed(list(body.items())))), (first, False))
        self.assertEqual(first["actions"][0]["date"], "2026-12-16")
        self.post({**body, "source": "不同来源"}, 409)
        self.post(self.payload(self.task), 409)
        self.assertEqual(AgentProposal.objects.count(), 1)
        self.assert_no_writes()
        with self.assertRaises(NotFound):
            receipt("absent-01")
        with self.assertRaises(ValidationError):
            receipt(True)

    def test_reject_preserves_history_without_business_changes(self):
        source = self.payload(self.task, self.log, self.matter, self.report)
        row = self.read(self.post(source))
        rejected = self.decide(row, "reject")
        self.assertEqual((rejected["status"], rejected["results"]), ("rejected", []))
        self.assertTrue(rejected["handledAt"])
        self.decide(row, status=409)
        self.assertEqual(self.post(source, 200), rejected)
        self.assert_no_writes()

    def test_approval_requires_same_origin_fresh_bound_token_and_explicit_choice(self):
        with patch("django.core.signing.time.time", return_value=100000):
            row = self.read(self.post(self.payload(self.log)))
            other = self.read(self.post(self.payload(self.log, key="different-id")))
            target = f"{self.url}{row['id']}/"
            body = {"decision": "approve", "token": row["token"]}
            for headers in ({}, {"HTTP_ORIGIN": "https://testserver"}, {"HTTP_ORIGIN": "http://other.invalid"}):
                self.assertEqual(self.client.post(target, body, **headers).status_code, 403)
            self.decide(other, token=row["token"], status=403)
            self.decide(row, token="not-valid", status=403)
            self.decide(row, decision="maybe", status=400)
            self.decide(row, status=400, actions=[])
            res = self.client.post(target, {"decision": "approve"}, **self.origin)
            self.assertEqual(res.status_code, 400)
        with patch("django.core.signing.time.time", return_value=100901):
            self.decide(row, status=403)
        self.assert_no_writes()
        self.assertEqual(AgentProposal.objects.filter(status="pending").count(), 2)
        self.decide(self.read(row))
        self.assertEqual(WorkLog.objects.count(), 1)

    def test_unknown_fields_wrong_types_invalid_dates_limits_and_unsupported_writes(self):
        body = self.payload(self.log)
        for value in ({**body, "token": "x"}, {**body, "source": " "}, {**body, "requestId": "a"},
                      {**body, "requestId": "a" * 81}, {**body, "requestId": "demo 问题 1"},
                      self.payload(), self.payload(*([self.log] * 21)), self.payload(self.task, self.task),
                      self.payload(self.report, self.report)):
            self.post(value, 400)
        for action in (None, [], {}, {"kind": "delete"}, {"kind": []}, {"kind": "task"},
                       {**self.task, "extra": "x"}, {**self.task, "priority": True},
                       {**self.task, "status": "done"}, {**self.task, "existingId": 1},
                       {**self.task, "title": "a" * 301}, {**self.task, "notes": 123},
                       {**self.task, "plannedDate": "20261218"}, {**self.task, "dueDate": "2026-02-31"},
                       {**self.task, "matterId": True}, {**self.task, "matterId": 1000},
                       {**self.log, "date": None}, {**self.log, "content": " "}, {**self.log, "matterId": "1"},
                       {**self.matter, "nextStep": None}, {**self.matter, "notes": "多余"},
                       {**self.report, "week": "2025-W53"}, {**self.report, "week": "2026-W1"},
                       {**self.report, "revision": "0"}, {**self.report, "revision": False},
                       {**self.report, "text": "非四段周报"}, {**self.report, "text": self.text + "\n一、本周完成"},
                       {**self.report, "text": self.text.replace("已整理", "二、进行中（正文）")}):
            with self.subTest(action=action):
                self.assertIn("detail", self.post(self.payload(action), 400))
        self.assertFalse(AgentProposal.objects.exists())
        self.assert_no_writes()

    def test_duplicate_preview_reuses_instead_of_overwriting_and_preserves_links(self):
        matter = Matter.objects.create(title="持续事项")
        existing = Task.objects.create(matter=matter, title=self.task["title"], notes="已有备注")
        data = self.payload({**self.task, "matterId": matter.pk}, {**self.log, "matterId": matter.pk})
        row = self.read(self.post(data))
        self.assertEqual(row["actions"][0]["existingId"], existing.pk)
        self.assertTrue(row["warnings"])
        self.assertEqual(row["actions"][1]["matterTitle"], matter.title)
        result = self.decide(row)
        self.assertEqual(result["results"][0], {"kind": "task", "id": existing.pk, "created": False})
        self.assertEqual(Task.objects.get().notes, "已有备注")
        self.assertIsNone(Task.objects.get().planned_date)
        self.assertEqual(WorkLog.objects.get().matter_id, matter.pk)

    def test_new_or_modified_duplicate_blocks_approval(self):
        body = self.payload(self.log, self.task)
        first = self.read(self.post(body))
        task = Task.objects.create(title=self.task["title"])
        self.decide(first, status=409)
        second = self.read(self.post({**body, "requestId": "sample-002"}))
        Task.objects.filter(pk=task.pk).update(status="done")
        self.decide(second, status=409)
        self.assertFalse(WorkLog.objects.exists())

    def test_matter_changed_or_removed_can_be_rejected_but_not_approved(self):
        matter = Matter.objects.create(title="旧标题")
        row = self.read(self.post(self.payload(self.matter, {**self.log, "matterId": matter.pk})))
        Matter.objects.filter(pk=matter.pk).update(title="敏感新标题")
        error = self.decide(row, status=409)
        self.assertNotIn("敏感", str(error))
        self.assertEqual(Matter.objects.count(), 1)
        matter.delete()
        self.decide(row, status=409)
        self.decide(row, "reject")
        self.assert_no_writes()

    def test_overwrite_checks_report_before_submit_and_at_approval(self):
        report = WeeklyReport.objects.create(year=2026, week=51, title="旧标题", sections={"done": "私密原文"})
        self.post(self.payload(self.report), 409)
        replacement = {**self.report, "revision": 1}
        row = self.read(self.post(self.payload(self.log, replacement)))
        self.assertNotIn("私密原文", str(row))
        self.assertTrue(row["warnings"])
        report.revision = 2
        report.save()
        self.decide(row, status=409)
        self.decide(row, "reject")
        self.assertFalse(WorkLog.objects.exists())
        current = self.read(self.post(self.payload({**self.report, "revision": 2}, key="updated-report")))
        result, = self.decide(current)["results"]
        self.assertEqual((result["created"], result["revision"]), (False, 3))
        report.refresh_from_db()
        self.assertEqual(report.title, "测试周报")

    def test_partial_writes_and_history_rollback_as_one_transaction(self):
        row = self.read(self.post(self.payload(self.task, self.log, self.matter, self.report)))
        for exc in (IntegrityError("敏感信息"), OperationalError("database is locked"), services.StaleReport()):
            with patch.object(services, "save_report", side_effect=exc):
                self.assertNotIn("敏感", str(self.decide(row, status=409)))
            self.assert_no_writes()
            self.assertEqual(receipt(row["requestId"])["status"], "pending")
        self.decide(row)
        self.assertEqual(Task.objects.count(), 1)
