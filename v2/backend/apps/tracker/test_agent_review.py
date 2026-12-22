from unittest.mock import patch

from . import agent_proposals, agent_tools, services
from .models import AgentProposal, Matter, Task, WeeklyReport, WorkLog
from .testing import ApiTestCase


class ReviewTests(ApiTestCase):
    origin = {"HTTP_ORIGIN": "http://testserver"}
    base = "/api/agent/proposals/"
    task = {"kind": "task", "title": "核对签收日期"}
    log = {"kind": "log", "content": "日常记录"}
    matter = {"kind": "matter", "title": "交接"}
    report = {"kind": "report", "week": "2026-W51", "revision": 0,
              "text": "总览\n一、本周完成\n甲\n二、进行中\n乙\n三、问题与风险\n无\n四、下周计划\n补充"}
    key = {"requestId": "approval_0001"}

    def start(self, *actions):
        self.source = {**self.key, "source": "会议纪要", "actions": list(actions)}
        row, _ = agent_proposals.submit(self.source)
        self.url = f"{self.base}{row['id']}/"
        self.token = self.client.get(self.url).json()["token"]

    def post(self, decision, status=200, **payload):
        body = {"decision": decision, "token": self.token, **payload}
        response = self.client.post(self.url, body, **self.origin)
        self.assertEqual(response.status_code, status, response.content[:400])
        return response.json()

    def preview(self, selection, status=200):
        result = self.post("preview", status, selection=selection)
        if status == 200:
            self.assertNotIn("token", result)
            self.approval = {"selection": selection, "previewToken": result["previewToken"]}
        return result

    def test_selected_revision_history_receipt_and_replay(self):
        self.start(self.task, self.log, self.matter, self.report)
        selection = [{"index": 0, "changes": {"title": "私人修订", "dueDate": "2026-12-18"}},
                     {"index": 2, "changes": {"priority": "high", "nextStep": "会后补充"}},
                     {"index": 3, "changes": {"text": self.report["text"].replace("总览", "本周汇总")}}]
        planned = self.preview(selection)
        self.assertEqual(planned["indices"], [0, 2, 3])
        self.assertEqual(planned["edited"], [0, 2, 3])
        self.assertFalse(Task.objects.exists() or Matter.objects.exists() or WeeklyReport.objects.exists())
        self.assertIsNone(AgentProposal.objects.get().review)
        history = self.post("approve", **self.approval)
        self.assertEqual(history["actions"][0]["title"], self.task["title"])
        self.assertEqual(history["review"]["actions"], planned["actions"])
        self.assertNotIn("previewToken", str(history))
        self.assertEqual(Task.objects.get().title, "私人修订")
        self.assertEqual(Matter.objects.get().next_step, "会后补充")
        self.assertEqual(WeeklyReport.objects.get().title, "本周汇总")
        self.assertFalse(WorkLog.objects.exists())
        for receipt in (agent_tools.invoke("wb_receipt", self.key), agent_tools.invoke("wb_propose", self.source)):
            self.assertEqual(receipt["selection"], dict(total=4, accepted=[1, 3, 4], skipped=[2], edited=[1, 3, 4]))
            self.assertEqual([r["kind"] for r in receipt["results"]], ["task", "matter", "report"])
            self.assertNotIn("review", receipt)
            self.assertNotIn("私人修订", str(receipt))
        self.post("approve", 409, **self.approval)
        self.assertEqual(Task.objects.count(), 1)

    def test_preview_signature_binds_selection_changes_and_time(self):
        self.start(self.task, self.log)
        chosen = [{"index": 1, "changes": {"content": "改写"}}]
        self.preview(chosen)
        self.post("approve", 400, selection=chosen)
        self.post("approve", 403, selection=chosen, previewToken=self.token)
        for altered in ([{"index": 0}], [{"index": 1}], [{"index": 1, "changes": {"content": "另一稿"}}]):
            self.post("approve", 409, selection=altered, previewToken=self.approval["previewToken"])
        with patch("django.core.signing.time.time", return_value=9000000000):
            self.post("approve", 403, **self.approval)
        self.assertFalse(WorkLog.objects.exists() or Task.objects.exists())
        self.assertEqual(self.post("reject")["status"], "rejected")
        self.post("preview", 409, selection=chosen)

    def test_bad_selection_kind_and_identity_changes_rejected(self):
        self.start(self.task, self.log, self.report)
        for selection in ([], None, [{"index": -1}], [{"index": True}], [{"index": 3}],
                          [{"index": 0}, {"index": 0}], [{"index": 1}, {"index": 0}],
                          [{"index": 0, "taskId": 1}], [{"index": 0, "changes": None}],
                          [{"index": 0, "changes": {"kind": "log"}}],
                          [{"index": 0, "changes": {"existingId": 42}}],
                          [{"index": 0, "changes": {"dueDate": "2026-02-29"}}],
                          [{"index": 1, "changes": {"matterId": True}}],
                          [{"index": 2, "changes": {"week": "2026-W10"}}],
                          [{"index": 2, "changes": {"revision": 9}}],
                          [{"index": 2, "changes": {"text": "缺少四段"}}]):
            with self.subTest(selection=selection):
                self.preview(selection, 400)
        self.post("reject", 400, selection=[{"index": 0}])
        self.assertEqual(AgentProposal.objects.get().status, "pending")

    def test_skip_stale_report_or_missing_matter_without_writing_them(self):
        old = Matter.objects.create(title="旧归属")
        self.start(self.report, {**self.task, "matterId": old.pk}, self.log)
        old.delete()
        WeeklyReport.objects.create(year=2026, week=51, title="另一处保存", sections={})
        self.preview([{"index": 0}], 409)
        self.preview([{"index": 1}], 409)
        self.preview([{"index": 2, "changes": {"date": "2026-12-15"}}])
        self.post("approve", **self.approval)
        self.assertEqual(str(WorkLog.objects.get().date), "2026-12-15")
        self.assertFalse(Task.objects.exists())
        self.assertEqual(WeeklyReport.objects.get().title, "另一处保存")

    def test_reassign_recalculates_match_and_rechecks_before_commit(self):
        other = Matter.objects.create(title="转入事项")
        existing = Task.objects.create(title=self.task["title"], matter=other)
        self.start(self.log, self.task)
        selection = [{"index": 0}, {"index": 1, "changes": {"matterId": other.pk}}]
        planned = self.preview(selection)
        self.assertEqual(planned["actions"][1]["existingId"], existing.pk)
        self.assertEqual(planned["actions"][1]["matterTitle"], other.title)
        self.assertIn("第 2 条", planned["warnings"][0])
        other.title = "临时变更"
        other.save()
        self.post("approve", 409, **self.approval)
        self.assertFalse(WorkLog.objects.exists())
        self.preview(selection)
        result = self.post("approve", **self.approval)
        self.assertFalse(result["results"][1]["created"])
        self.assertEqual(Task.objects.count(), 1)

    def test_duplicate_after_edit_and_partial_transaction_failure(self):
        self.start(self.task, {**self.task, "title": "其他工作"}, self.log, self.report)
        self.preview([{"index": 0}, {"index": 1, "changes": {"title": self.task["title"]}}], 400)
        self.preview([{"index": 0}, {"index": 2}, {"index": 3}])
        with patch.object(services, "save_report", side_effect=services.StaleReport()):
            self.post("approve", 409, **self.approval)
        self.assertIsNone(AgentProposal.objects.get().review)
        self.assertFalse(Task.objects.exists() or WorkLog.objects.exists())
