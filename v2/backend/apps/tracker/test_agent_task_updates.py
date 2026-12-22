"""用隔离库验证读取版本、待审变更、本人确认和冲突保护。"""
from datetime import date
from unittest.mock import patch

from rest_framework.exceptions import ValidationError

from apps.planning.models import Slot
from . import agent_proposals, agent_tools, services
from .agent_proposals import Conflict
from .models import AgentProposal, ChangeRecord, Matter, Task, WorkLog
from .testing import ApiTestCase, at


class AgentTaskUpdateTests(ApiTestCase):
    version = "2026-12-17T09:00:00.123456+08:00"
    selection = [{"index": 0}, {"index": 1}]
    log = dict(kind="log", content="同批工作日志")

    @classmethod
    def setUpTestData(cls):
        cls.old = Matter.objects.create(title="原事项", notes="隐私")
        cls.new = Matter.objects.create(title="新事项", notes="隐私")
        cls.task = Task.objects.create(title="核对日期", status="doing", notes="隐私", matter=cls.old,
                                       planned_date="2026-12-18", due_date="2026-12-19")
        Task.objects.filter(pk=cls.task.pk).update(updated_at=at("2026-12-17T01:00:00.123456Z"))
        cls.action = dict(kind="task_update", taskId=cls.task.pk, expectedUpdatedAt=cls.version,
                          changes=dict(priority="high", plannedDate="2026-12-17", dueDate=None, matterId=cls.new.pk))

    def submit(self, *actions):
        payload = dict(requestId="task-update-001", source="合成测试", actions=list(actions))
        row, _ = agent_proposals.submit(payload)
        self.url = f"/api/agent/proposals/{row['id']}/"
        self.token = self.client.get(self.url).json()["token"]
        return row

    def decide(self, decision, status=200, **kwargs):
        payload = dict(decision=decision, token=self.token, **kwargs)
        response = self.client.post(self.url, payload, HTTP_ORIGIN="http://testserver")
        self.assertEqual(response.status_code, status, response.content[:300])
        return response.json()

    def plan(self, action):
        self.submit(self.log, action)
        data = self.decide("preview", selection=self.selection)
        return dict(selection=self.selection, previewToken=data["previewToken"])

    def assert_pending(self):
        self.assertEqual(AgentProposal.objects.get().status, "pending")
        self.assertFalse(ChangeRecord.objects.exists() or WorkLog.objects.exists())
        self.task.refresh_from_db()
        self.assertEqual(self.task.priority, "medium")

    def test_exact_version_and_schema(self):
        result = agent_tools.invoke("wb_find", {"query": "核对日期", "kind": "task"})["results"][0]
        self.assertEqual(result["updatedAt"], self.version)
        self.assertEqual((result["priority"], result["repeat"]), ("medium", "none"))
        self.assertNotIn("updated_at", result)
        self.assertNotIn("隐私", str(result))
        rule = next(a for a in agent_tools.ACTIONS if a["properties"]["kind"]["const"] == "task_update")
        self.assertEqual(set(rule["required"]), set(self.action))
        self.assertEqual(rule["properties"]["taskId"]["type"], "integer")
        changes = rule["properties"]["changes"]
        self.assertFalse(changes["additionalProperties"])
        self.assertEqual(changes["minProperties"], 1)
        self.assertEqual(set(changes["properties"]), set(self.action["changes"]))

    def test_approval_required_and_preserves_slot_notes_and_status(self):
        slot = Slot.objects.create(task=self.task, date="2026-12-18", start=510, end=550, locked=True, title="隐私")
        saved = Slot.objects.values().get(pk=slot.pk)
        proposed = self.submit(self.log, self.action)
        self.assertNotIn("隐私", str(proposed))
        action = proposed["actions"][1]
        self.assertEqual(action["before"], dict(priority="medium", plannedDate="2026-12-18", dueDate="2026-12-19",
                                               matterId=self.old.pk, matterTitle="原事项"))
        self.assertEqual((action["title"], action["matterTitle"]), ("核对日期", "新事项"))
        self.assertIn("排期", proposed["warnings"][0])
        self.decide("approve", 400)
        self.decide("preview", 400, selection=[{"index": 1, "changes": {"priority": "low"}}])
        data = self.decide("preview", selection=self.selection)
        self.assert_pending()
        result = self.decide("approve", selection=self.selection, previewToken=data["previewToken"])
        self.assertEqual(result["results"][1], dict(kind="task_update", id=self.task.pk, created=False))
        self.task.refresh_from_db()
        self.assertEqual((self.task.priority, self.task.matter_id, self.task.planned_date, self.task.due_date),
                         ("high", self.new.pk, date(2026, 12, 17), None))
        self.assertEqual((self.task.notes, self.task.status, self.task.title), ("隐私", "doing", "核对日期"))
        self.assertEqual(Slot.objects.values().get(pk=slot.pk), saved)
        self.assertCountEqual(ChangeRecord.objects.filter(task=self.task).values_list("field", flat=True),
                              ["priority", "matter", "planned_date", "due_date"])

    def test_explicit_null_clears_links_and_unspecified_fields_are_retained(self):
        planned = self.plan({**self.action, "changes": {"matterId": None, "plannedDate": None}})
        result = self.decide("approve", **planned)
        self.assertIsNone(result["actions"][1]["matterTitle"])
        self.task.refresh_from_db()
        self.assertEqual((self.task.matter_id, self.task.planned_date, self.task.due_date),
                         (None, None, date(2026, 12, 19)))

    def test_reject_invalid_structure_ids_dates_and_protected_fields(self):
        cases = [{"taskId": x} for x in (True, 0, 1.2, None, "1", 2**53)]
        cases += [{"expectedUpdatedAt": x} for x in (None, [], " ", "2026-12-17", "2026-12-17T08:00:00")]
        cases += [{"changes": x} for x in (None, [], {}, {"status": "done"}, {"title": "改名"}, {"priority": "1"},
                                           {"notes": "文字"}, {"repeat": "none"}, {"matterId": True}, {"matterId": 0},
                                           {"priority": None}, {"plannedDate": "20261217"}, {"dueDate": "2026-02-29"})]
        for fields in [*cases, {"before": {}}, {"matterTitle": "伪造标题"}]:
            with self.subTest(fields=fields), self.assertRaises(ValidationError):
                self.submit({**self.action, **fields})
        self.assertFalse(AgentProposal.objects.exists())

    def test_missing_unchanged_stale_finished_or_recurring_task(self):
        for fields in ({"taskId": 9999}, {"expectedUpdatedAt": self.version.replace("456", "457")},
                       {"changes": {"priority": "medium", "matterId": self.old.pk}}, {"changes": {"matterId": 9999}}):
            with self.subTest(fields=fields), self.assertRaises(Conflict):
                self.submit({**self.action, **fields})
        for status, repeat in (("done", "none"), ("todo", "weekly")):
            Task.objects.filter(pk=self.task.pk).update(status=status, repeat=repeat)
            with self.assertRaises(Conflict):
                self.submit(self.action)
        self.assertFalse(AgentProposal.objects.exists())

    def test_duplicates_in_batch_and_in_database(self):
        other = dict(kind="task", title=self.task.title, matterId=self.new.pk)
        for actions in ((self.action, other), (self.action, {**self.action, "changes": {"priority": "low"}})):
            with self.assertRaises(ValidationError):
                self.submit(*actions)
        existing = Task.objects.create(title=self.task.title, matter=self.new)
        with self.assertRaises(Conflict):
            self.submit(self.action)
        Task.objects.filter(pk=existing.pk).update(status="done")
        planned = self.plan(self.action)
        Task.objects.filter(pk=existing.pk).update(status="todo")
        self.decide("approve", 409, **planned)
        self.assert_pending()

    def test_renamed_or_removed_matter_and_changed_slot_invalidate_preview(self):
        planned = self.plan(self.action)
        for matter in (self.new, self.old):
            Matter.objects.filter(pk=matter.pk).update(title="临时改名")
            self.decide("approve", 409, **planned)
            Matter.objects.filter(pk=matter.pk).update(title=matter.title)
        slot = Slot.objects.create(task=self.task, date="2026-12-17", start=300, end=320)
        self.decide("approve", 409, **planned)
        slot.delete()
        self.new.delete()
        self.decide("approve", 409, **planned)
        self.assert_pending()

    def test_conflict_at_write_rolls_back_other_selected_actions(self):
        planned = self.plan(self.action)
        with patch.object(services, "update_task", side_effect=services.TaskConflict("已变化")):
            self.decide("approve", 409, **planned)
        self.assert_pending()
        services.update_task(self.task, {"notes": "新的备注"})
        self.decide("approve", 409, **planned)
        self.assert_pending()
        selected = [{"index": 0}]
        data = self.decide("preview", selection=selected)
        accepted = self.decide("approve", selection=selected, previewToken=data["previewToken"])
        self.assertEqual(accepted["selection"]["skipped"], [2])
        self.assertEqual(WorkLog.objects.get().content, self.log["content"])
        self.task.refresh_from_db()
        self.assertEqual((self.task.notes, self.task.priority), ("新的备注", "medium"))
