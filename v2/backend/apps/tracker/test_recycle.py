from datetime import date
from unittest.mock import patch

from django.db import OperationalError
from django.utils import timezone

from apps.attention.models import Attention, Clue, Meeting, Source
from apps.journal.models import Review
from apps.planning.models import Estimate, Goal, Slot, TimeEntry, WorkDay

from .models import ChangeRecord, Delivery, DeliveryGroup, Matter, Party, RecycleEntry, Task, TaskCheckpoint, TaskDependency, WorkLog
from .testing import ApiTestCase


class RecycleTests(ApiTestCase):
    day = date(2026, 12, 17)

    def remove(self, kind, number):
        response = self.client.delete(f"/api/{kind}s/{number}/")
        self.assertEqual(response.status_code, 204, response.content)
        entry = self.client.get("/api/recycle/").json()["results"][0]
        self.assertEqual(set(entry), {"id", "kind", "number", "title", "details", "deletedAt"})
        self.assertEqual((entry["kind"], entry["number"]), (kind, number))
        return f"/api/recycle/{entry['id']}/restore/"

    def recover(self, url, status=200):
        response = self.client.post(url, {})
        self.assertEqual(response.status_code, status, response.content)
        return response.json()

    def goal(self):
        return Goal.objects.create(title="完成交接", outcome="形成记录", span="week",
                                   start=self.day, end=self.day)

    def test_delivery_recovery_keeps_progress_and_does_not_override_new_links(self):
        matter_id = self.create_matter()["id"]
        task_id = self.create_task("核对回件")[0]["id"]
        group = DeliveryGroup.objects.create(title="台账", matter_id=matter_id)
        party = Party.objects.create(name="合成单元", kind="unit")
        delivery = Delivery.objects.create(group=group, party=party, task_id=task_id, title="第一份", status="review")
        old_goal = self.goal()
        old_goal.deliveries.add(delivery)
        self.assertEqual(self.recover(self.remove("matter", matter_id))["warnings"], [])
        group.refresh_from_db()
        delivery.refresh_from_db()
        self.assertEqual((group.matter_id, group.revision, delivery.revision), (matter_id, 3, 3))
        self.assertEqual(self.recover(self.remove("task", task_id))["warnings"], [])
        delivery.refresh_from_db()
        self.assertEqual((delivery.task_id, delivery.revision, delivery.status), (task_id, 5, "review"))
        self.assertEqual(old_goal.deliveries.get(), delivery)
        restore_task = self.remove("task", task_id)
        other = self.create_task("确认第二份")[0]["id"]
        Delivery.objects.filter(pk=delivery.pk).update(task_id=other, revision=7)
        self.assertIn("协作交付", self.recover(restore_task)["warnings"][0])
        restore_matter = self.remove("matter", matter_id)
        replacement = self.create_matter("新事项")["id"]
        DeliveryGroup.objects.filter(pk=group.pk).update(matter_id=replacement, revision=5)
        self.assertIn("交付清单", self.recover(restore_matter)["warnings"][0])
        delivery.refresh_from_db()
        self.assertEqual((delivery.task_id, delivery.group.matter_id), (other, replacement))

    def test_restore_task_including_history_evidence_time_schedule_and_pause(self):
        matter = self.create_matter()
        task = self.create_task("整理明细", matterId=matter["id"], notes="私人备注")[0]
        pk = task["id"]
        self.client.patch(f"/api/tasks/{pk}/", {"status": "doing"})
        before = self.client.get(f"/api/tasks/{pk}/").json()
        change = ChangeRecord.objects.filter(task_id=pk).values().get()
        history = self.client.get(f"/api/matters/{matter['id']}/timeline/").json()
        checkpoint = TaskCheckpoint.objects.create(task_id=pk, progress="进度内容", next_step="下一步",
                                                  filename="文件名称", fingerprint="a" * 64)
        Estimate.objects.create(task_id=pk, minutes=30)
        WorkDay.objects.create(date=self.day, start=480, end=900)
        slot = Slot.objects.create(task_id=pk, date=self.day, start=480, end=510, locked=True)
        time = TimeEntry.objects.create(task_id=pk, title="整理明细", day=self.day, start=480, end=500)
        source = Source.objects.create(name="材料", fingerprint="b" * 64, content="原文")
        clue = Clue.objects.create(task_id=pk, source=source, line=1, quote="原文", title="整理明细",
                                   status="accepted", handled=timezone.now())
        meeting = Meeting.objects.create(series="周会", day=self.day)
        meeting.tasks.add(pk)
        goal = self.goal()
        goal.tasks.add(pk)

        url = self.remove("task", pk)
        entries = str(self.client.get("/api/recycle/").json())
        for phrase in ("私人备注", "进度内容", "原文", "文件名称", checkpoint.fingerprint):
            self.assertNotIn(phrase, entries)
        self.assertFalse(Task.objects.filter(pk=pk).exists())
        self.assertFalse(TaskCheckpoint.objects.exists())
        self.assertFalse(Slot.objects.exists())
        self.assertEqual(self.recover(url), {"kind": "task", "number": pk, "warnings": []})
        self.assertEqual(self.client.get(f"/api/tasks/{pk}/").json(), before)
        self.assertEqual(self.client.get(f"/api/matters/{matter['id']}/timeline/").json(), history)
        self.assertEqual(ChangeRecord.objects.filter(task_id=pk).values().get(), change)
        self.assertEqual(Slot.objects.get(), slot)
        self.assertTrue(Slot.objects.get().locked)
        self.assertEqual(Estimate.objects.get(task_id=pk).minutes, 30)
        checkpoint.refresh_from_db()
        time.refresh_from_db()
        clue.refresh_from_db()
        meeting.refresh_from_db()
        goal.refresh_from_db()
        self.assertEqual((checkpoint.fingerprint, checkpoint.revision, checkpoint.paused), ("a" * 64, 2, True))
        self.assertEqual((time.task_id, time.revision, clue.task_id), (pk, 3, pk))
        self.assertEqual((meeting.tasks.get().pk, meeting.revision), (pk, 2))
        self.assertEqual((goal.tasks.get().pk, goal.revision), (pk, 3))
        self.assertEqual(self.client.get("/api/recycle/").json(), {"results": []})
        self.assertIn("已恢复", self.recover(url, 409)["detail"])

    def test_restore_matter_relinks_only_unchanged_records(self):
        pk = self.create_matter(notes="私密记录")["id"]
        other = self.create_matter("新事项")["id"]
        task = self.create_task("起草记录", matterId=pk)[0]["id"]
        changed = self.create_task("改为独立", matterId=pk)[0]["id"]
        moved = self.create_task("移动记录", matterId=pk)[0]["id"]
        log = self.create_log("日志内容", matterId=pk)["id"]
        item = Attention.objects.create(title="等待", kind="waiting", matter_id=pk)
        review = Review.objects.create(title="复盘", fact="私人事实", matter_id=pk)
        goal = self.goal()
        goal.matters.add(pk)
        self.client.patch(f"/api/tasks/{task}/", {"priority": "high"})
        history = list(ChangeRecord.objects.filter(matter_id=pk).order_by("id").values())
        url = self.remove("matter", pk)
        self.assertFalse(ChangeRecord.objects.filter(matter_id=pk).exists())
        self.client.patch(f"/api/tasks/{moved}/", {"matterId": other})
        self.client.patch(f"/api/tasks/{changed}/", {"title": "独立工作"})
        warnings = self.recover(url)["warnings"]
        self.assertEqual(len(warnings), 2)
        self.assertIn(f"待办 #{moved}", str(warnings))
        self.assertIn(f"待办 #{changed}", str(warnings))
        self.assertEqual(Matter.objects.get(pk=pk).notes, "私密记录")
        self.assertEqual(Task.objects.get(pk=task).matter_id, pk)
        self.assertIsNone(Task.objects.get(pk=changed).matter_id)
        self.assertEqual(Task.objects.get(pk=moved).matter_id, other)
        self.assertEqual(WorkLog.objects.get(pk=log).matter_id, pk)
        item.refresh_from_db()
        review.refresh_from_db()
        self.assertEqual((item.matter_id, item.revision), (pk, 2))
        self.assertEqual((review.matter_id, review.revision), (pk, 2))
        self.assertEqual(goal.matters.get().pk, pk)
        self.assertEqual(list(ChangeRecord.objects.filter(matter_id=pk).order_by("id").values()), history)

    def test_restore_log_summary_and_only_empty_post_allowed(self):
        matter = self.create_matter()["id"]
        log = self.create_log("此处记录原文", matterId=matter)
        url = self.remove("log", log["id"])
        self.assertNotIn(log["content"], str(self.client.get("/api/recycle/").json()))
        self.assertEqual(self.client.delete(url).status_code, 405)
        self.assertEqual(self.client.delete("/api/recycle/").status_code, 405)
        self.assertEqual(self.client.post(url, {"number": 7}).status_code, 400)
        self.assertEqual(self.client.post(url, {}, HTTP_ORIGIN="https://outside.invalid").status_code, 403)
        self.assertEqual(self.client.post(f"/api/recycle/{10**40}/restore/", {}).status_code, 400)
        parent_url = self.remove("matter", matter)
        self.assertIn("所属事项", self.recover(url, 409)["detail"])
        self.assertEqual(RecycleEntry.objects.count(), 2)
        self.recover(parent_url)
        self.recover(url)
        self.assertEqual(self.client.get(f"/api/logs/{log['id']}/").json(), log)

    def test_prerequisites_protected_delete_and_restore_rollback(self):
        before = Task.objects.create(title="先核对", status="done")
        after = Task.objects.create(title="再提交", status="doing")
        edge = TaskDependency.objects.create(task=after, prerequisite=before)
        self.assertEqual(self.client.delete(f"/api/tasks/{before.pk}/").status_code, 409)
        self.assertFalse(RecycleEntry.objects.exists())
        url = self.remove("task", after.pk)
        parent_url = self.remove("task", before.pk)
        self.assertIn("请先恢复前置", self.recover(url, 409)["detail"])
        self.recover(parent_url)
        self.client.patch(f"/api/tasks/{before.pk}/", {"status": "todo"})
        self.assertIn("尚未完成", self.recover(url, 409)["detail"])
        self.assertFalse(Task.objects.filter(pk=after.pk).exists())
        self.assertFalse(TaskDependency.objects.exists())
        self.assertEqual(RecycleEntry.objects.get().number, after.pk)
        self.client.patch(f"/api/tasks/{before.pk}/", {"status": "done"})
        self.recover(url)
        self.assertEqual(TaskDependency.objects.get(), edge)

    def test_matter_removed_before_children_can_restore_in_reverse_order(self):
        pk = self.create_matter()["id"]
        task = self.create_task("核对", matterId=pk)[0]["id"]
        log = self.create_log("记录", matterId=pk)["id"]
        parent = self.remove("matter", pk)
        child_task = self.remove("task", task)
        child_log = self.remove("log", log)
        self.assertIn(f"待办 #{task}", self.recover(parent, 409)["detail"])
        self.recover(child_task)
        self.assertIn(f"日志 #{log}", self.recover(parent, 409)["detail"])
        self.assertFalse(Matter.objects.exists())
        self.recover(child_log)
        self.assertEqual(self.recover(parent)["warnings"], [])
        self.assertEqual(Task.objects.get(pk=task).matter_id, pk)
        self.assertEqual(WorkLog.objects.get(pk=log).matter_id, pk)

    def test_changed_slot_goal_time_and_meeting_are_not_overwritten(self):
        task = Task.objects.create(title="整理")
        WorkDay.objects.create(date=self.day, start=480, end=900)
        Slot.objects.create(task=task, date=self.day, start=500, end=530)
        goal = self.goal()
        goal.tasks.add(task)
        meeting = Meeting.objects.create(series="周会", day=self.day)
        meeting.tasks.add(task)
        time = TimeEntry.objects.create(task=task, title="整理", day=self.day, start=480, end=500)
        url = self.remove("task", task.pk)
        busy = Slot.objects.create(date=self.day, start=510, end=540, locked=True)
        Goal.objects.update(revision=3)
        Meeting.objects.update(revision=2)
        TimeEntry.objects.update(note="已修订", revision=3)
        warnings = self.recover(url)["warnings"]
        self.assertEqual(len(warnings), 4)
        self.assertIn("占用", str(warnings))
        self.assertEqual(Slot.objects.get(), busy)
        time.refresh_from_db()
        self.assertEqual((time.note, time.task_id), ("已修订", None))
        self.assertFalse(goal.tasks.exists())
        self.assertFalse(meeting.tasks.exists())

    def test_duplicate_task_and_reused_number_conflict(self):
        task = Task.objects.create(title="核对")
        url = self.remove("task", task.pk)
        duplicate = Task.objects.create(title=task.title)
        self.assertIn("相同", self.recover(url, 409)["detail"])
        self.assertEqual(Task.objects.get(), duplicate)
        Task.objects.create(pk=task.pk, title="同编号另一条")
        self.assertIn("原编号", self.recover(url, 409)["detail"])
        self.assertEqual(Task.objects.get(pk=task.pk).title, "同编号另一条")
        self.assertEqual(RecycleEntry.objects.count(), 1)

    def test_repeating_task_keeps_both_neighbors_and_calendar_anchor(self):
        first = Task.objects.create(title="一月", repeat="monthly", due_date="2027-01-31")
        middle = Task.objects.create(title="二月", previous_occurrence=first, repeat="monthly",
                                     due_date="2027-02-28", repeat_anchor="2027-01-31")
        last = Task.objects.create(title="三月", previous_occurrence=middle)
        url = self.remove("task", middle.pk)
        self.recover(url)
        last.refresh_from_db()
        self.assertEqual(last.previous_occurrence_id, middle.pk)
        self.assertEqual(last.previous_occurrence.previous_occurrence_id, first.pk)
        self.assertEqual(last.previous_occurrence.repeat_anchor, date(2027, 1, 31))
        url = self.remove("task", middle.pk)
        replacement = Task.objects.create(title="另一次", previous_occurrence=first)
        self.assertIn("下一期", self.recover(url, 409)["detail"])
        self.assertEqual(Task.objects.get(previous_occurrence=first), replacement)

    def test_locked_write_never_creates_half_a_snapshot(self):
        task = Task.objects.create(title="核对")
        with patch.object(Task, "delete", side_effect=OperationalError("database is locked")):
            self.assertEqual(self.client.delete(f"/api/tasks/{task.pk}/").status_code, 409)
        self.assertFalse(RecycleEntry.objects.exists())
        self.assertEqual(Task.objects.get(), task)
        url = self.remove("task", task.pk)
        with patch.object(RecycleEntry, "delete", side_effect=OperationalError("database is locked")):
            self.recover(url, 409)
        self.assertFalse(Task.objects.exists())
        self.assertEqual(RecycleEntry.objects.count(), 1)
        self.recover(url)
