from unittest.mock import patch

from django.db import OperationalError

from apps.planning.models import Goal, Slot

from .models import Delivery, DeliveryEvent, DeliveryGroup, Matter, Milestone, PartyGroupMember, Project, Task
from .testing import ApiTestCase, at, frozen_now


class CollaborationTests(ApiTestCase):
    url = "/api/collaboration/"
    now = at("2026-12-18T18:00:00+08:00")

    def setUp(self):
        super().setUp()
        self.enterContext(frozen_now(self.now))
        self.a = self.party("甲")
        self.b = self.party("乙组", "unit")
        self.c = self.party("丙组", "unit")

    def party(self, name, kind="person", status=201):
        response = self.client.post(self.url + "parties/", dict(name=name, kind=kind))
        self.assertEqual(response.status_code, status, response.content)
        return response.json().get("id")

    def read(self, **query):
        response = self.client.get(self.url, query)
        self.assertEqual(response.status_code, 200, response.content)
        return response.json()

    def create(self, *rows, status=201, **fields):
        response = self.client.post(self.url + "groups/", {
            "title": "设备台账", "deliveries": list(rows), **fields,
        })
        self.assertEqual(response.status_code, status, response.content)
        return response.json()

    def edit(self, group, status=200, **fields):
        response = self.client.patch(self.url + f"groups/{group['id']}/", {
            "revision": group["revision"], **fields,
        })
        self.assertEqual(response.status_code, status, response.content)
        return response.json()

    def act(self, row, action, status=200, **fields):
        response = self.client.post(self.url + f"deliveries/{row['id']}/", {
            "revision": row["revision"], "action": action, **fields,
        })
        self.assertEqual(response.status_code, status, response.content)
        return response.json()

    def dispatch(self, *rows, status=200):
        response = self.client.post(self.url + "dispatch/", dict(deliveries=[
            dict(id=row["id"], revision=row["revision"]) for row in rows
        ]))
        self.assertEqual(response.status_code, status, response.content)
        return response.json().get("deliveries")

    def test_home_includes_new_drafts_and_future_waiting_lists_without_reclassifying_them_as_overdue(self):
        self.assertEqual(self.read(home=1), dict(today="2026-12-18", lists=[], projects=[]))
        old = Project.objects.create(title="归档后仍需催办")
        past = self.create(dict(partyId=self.a, dispatched=True, dueDate="2026-12-17"), projectId=old.pk)
        old.archived = True
        old.save()
        future = self.create(dict(partyId=self.b, dispatched=True, dueDate="2026-12-19"))
        draft = self.create(dict(partyId=self.a), dict(partyId=self.b, dueDate="2026-12-16"))
        new, waiting, overdue = self.read(home=1)["lists"]
        self.assertEqual([new["id"], waiting["id"], overdue["id"]],
                         [item["group"]["id"] for item in (draft, future, past)])
        self.assertEqual((new["total"], new["draft"], new["actionCount"], new["overdue"]), (2, 2, 2, 0))
        self.assertEqual(new["next"], draft["deliveries"][1])
        self.assertIsNone(new["projectId"])
        self.assertIsNone(new["projectTitle"])
        self.assertEqual((waiting["open"], waiting["actionCount"]), (1, 0))
        self.assertEqual((overdue["projectTitle"], overdue["overdue"]), (old.title, 1))
        self.assertEqual(self.read(home=1)["projects"], [])
        self.assertEqual(self.read(attention=1)["total"], 1)
        with frozen_now(at("2026-12-18T16:00:00+00:00")):
            state = self.read(home=1)
            self.assertEqual(state["today"], "2026-12-19")
            self.assertEqual(state["lists"][1]["dueToday"], 1)
            self.assertEqual(state["lists"][1]["actionCount"], 1)

    def test_home_counts_overlapping_reasons_once_and_picks_the_first_action_then_removes_closed_lists(self):
        base = dict(partyId=self.a, dispatched=True, dueDate="2026-12-18")
        rows = self.create(
            dict(partyId=self.a, title="待下发"), dict(**base, title="今日", dueTime="18:00"),
            dict(**base, title="暂定", dueTime="17:55", dueTentative=True),
            dict(**base, title="核对", followUpDate="2026-12-18"),
            dict(**base, title="逾期", dueTime="17:58", followUpDate="2026-12-17"),
            dict(**base, title="通过"), dict(**base, title="取消"),
            dict(**base, title="补交"),
        )["deliveries"]
        review = self.act(rows[3], "receive", evidence="不应展示的原文")
        self.act(rows[5], "receiveAndAccept")
        self.act(rows[6], "cancel", reason="已撤回")
        back = self.act(self.act(rows[7], "receive"), "return", reason="重交", dueDate="2026-12-21")
        summary, = self.read(home=1)["lists"]
        self.assertNotIn("不应展示的原文", str(summary))
        self.assertEqual(summary, dict(
            id=rows[0]["groupId"], title="设备台账", projectId=None, projectTitle=None,
            total=7, received=2, accepted=1, open=6, returned=1, actionCount=5,
            draft=1, review=1, overdue=1, followUp=3, dueToday=1, next=rows[4],
        ))
        for row, expected in [(rows[4], review), (review, rows[2]), (rows[2], rows[1]),
                              (rows[1], rows[0]), (rows[0], back)]:
            self.act(row, "cancel", reason="撤回")
            self.assertEqual(self.read(home=1)["lists"][0]["next"]["id"], expected["id"])
        self.assertEqual(self.read(home=1)["lists"][0]["actionCount"], 0)
        self.act(back, "receiveAndAccept")
        self.assertEqual(self.read(home=1)["lists"], [])

    def test_home_shows_project_dates_and_ordered_milestones_without_loading_directory_or_details(self):
        project = Project.objects.create(title="设备", stage="验收", target_date="2026-12-22", deliverable="内部说明")
        other = Project.objects.create(title="在办", favorite=True)
        last = Milestone.objects.create(project=project, title="验收", date="2026-12-22", position=1)
        first = Milestone.objects.create(project=project, title="提交材料", done=True, result="内部说明")
        for i in range(4):
            self.create(dict(partyId=self.a, dispatched=True), title=f"清单{i}",
                        description="内部说明", projectId=project.pk)
        state = self.read(home=1)
        self.assertEqual(set(state), {"today", "lists", "projects"})
        self.assertNotIn("内部说明", str(state))
        self.assertEqual(len(state["lists"]), 4)
        self.assertEqual(state["projects"], [
            dict(id=other.pk, title="在办", stage=other.stage, targetDate=None, milestones=[]),
            dict(id=project.pk, title="设备", stage="验收", targetDate="2026-12-22", milestones=[
                dict(id=first.pk, title=first.title, done=True, date=None),
                dict(id=last.pk, title=last.title, done=False, date="2026-12-22"),
            ]),
        ])

    def test_partial_dispatch_and_independent_receipts(self):
        settings = dict(dueDate="2026-12-18", dueTime="17:00")
        a, b, c = self.create(*(dict(partyId=pk, **settings) for pk in (self.a, self.b, self.c)))["deliveries"]
        self.assertFalse(a["isOverdue"])
        self.assertIsNone(a["firstDueDate"])
        self.assertEqual(self.read(attention=1)["total"], 0)
        a, b = self.dispatch(a, b)
        self.assertTrue(a["isOverdue"])
        self.assertEqual(self.read()["deliveries"][-1]["status"], "draft")
        c = self.act(c, "dispatch")
        self.act(a, "accept", 400)
        a = self.act(a, "receiveAndAccept")
        b = self.act(b, "receive", evidence="材料原件", receivedDate="2026-12-18", receivedTime="16:55")
        self.assertEqual(b["receivedAt"], "2026-12-18T16:55:00+08:00")
        self.assertEqual(b["history"][0]["evidence"], "材料原件")
        self.assertEqual(a["acceptedAt"], self.now.isoformat())
        self.assertFalse(b["isOverdue"])
        self.assertTrue(c["isOverdue"])
        state = self.read()
        self.assertNotIn("材料原件", str(state))
        self.assertEqual([row["status"] for row in state["deliveries"]], ["accepted", "review", "waiting"])
        self.assertEqual([row["id"] for row in self.read(attention=1)["deliveries"]], [c["id"], b["id"]])
        b = self.act(b, "return", reason="缺设备编号")
        self.assertEqual((b["receivedAt"], b["dueDate"], b["status"]), (None, None, "returned"))
        self.assertEqual(b["history"][0]["before"]["receivedAt"], "2026-12-18T16:55:00+08:00")
        self.assertEqual(b["firstDueTime"], "17:00")
        self.act(b, "reschedule", 400, dueDate="2026-12-21")
        b = self.act(b, "reschedule", dueDate="2026-12-21", reason="补充编号")
        self.assertEqual((b["firstDueDate"], b["dueDate"]), ("2026-12-18", "2026-12-21"))
        b = self.act(self.act(b, "receive"), "accept")
        self.assertEqual((b["status"], b["receivedAt"]), ("accepted", self.now.isoformat()))
        b = self.act(b, "reopen", reason="复核附件")
        self.assertEqual((b["status"], b["acceptedAt"]), ("review", None))
        self.assertEqual(self.read()["deliveries"][0]["status"], "accepted")
        self.assertFalse(Task.objects.exists())
        self.assertFalse(Slot.objects.exists())

    def test_timezone_exact_time_tentative_unknown_and_deduplicated_reminders(self):
        base = dict(partyId=self.a, dispatched=True, dueDate="2026-12-18")
        rows = self.create(
            dict(**base, title="当天"), dict(**base, title="到点", dueTime="18:00"),
            dict(**base, title="已过", dueTime="17:59", followUpDate="2026-12-15"),
            dict(**base, title="暂定", dueTime="17:59", dueTentative=True),
            dict(partyId=self.b, dispatched=True, followUpDate="2026-12-18"),
            dict(partyId=self.c, dispatched=True, followUpDate="2026-12-17"),
        )["deliveries"]
        self.assertEqual([r["isOverdue"] for r in rows], [False, False, True, False, False, False])
        self.assertEqual([r["isDueToday"] for r in rows], [True, True, False, False, False, False])
        self.assertEqual([r["isFollowUpDue"] for r in rows], [False, False, True, True, True, True])
        self.assertIsNone(rows[3]["firstDueDate"])
        summary = self.read(attention=1)
        self.assertEqual((summary["total"], len(summary["deliveries"])), (4, 3))
        self.assertEqual((summary["parties"], summary["groups"]), ([], []))
        with frozen_now(at("2026-12-18T16:00:00+00:00")):
            state = self.read()
            self.assertEqual(state["today"], "2026-12-19")
            self.assertTrue(all(r["isOverdue"] for r in state["deliveries"][:3]))
        changed = self.act(rows[3], "reschedule", dueDate="2026-12-20", reason="确认")
        self.assertEqual(changed["firstDueDate"], "2026-12-20")
        changed = self.act(changed, "setFollowUp", followUpDate="2026-12-18")
        self.assertTrue(changed["isFollowUpDue"])
        self.assertFalse(changed["isOverdue"])
        self.assertFalse(self.act(changed, "setFollowUp", followUpDate=None)["isFollowUpDue"])

    def test_backfilled_receipt_and_short_undo_window(self):
        row, = self.create(dict(partyId=self.a, dispatched=True, dueDate="2026-12-17"))["deliveries"]
        self.act(row, "receive", 400, receivedDate="2026-12-19")
        self.act(row, "receive", 400, receivedDate="2026-12-18", receivedTime="18:01")
        self.act(row, "receive", 400, receivedTime="12:00")
        self.act(row, "undo", 400)
        first = self.act(row, "receive", receivedDate="2026-12-17")
        self.assertEqual(first["receivedAt"], "2026-12-17")
        self.assertEqual(at(first["history"][0]["at"]), self.now)
        accepted = self.act(first, "accept")
        self.act(first, "undo", 409)
        restored = self.act(accepted, "undo")
        self.assertEqual((restored["receivedAt"], restored["status"]), ("2026-12-17", "review"))
        self.act(restored, "undo", 400)
        returned = self.act(restored, "return", reason="补件")
        with frozen_now(at("2026-12-18T18:00:31+08:00")):
            self.act(returned, "undo", 400)
        self.assertEqual([e["action"] for e in returned["history"]],
                         ["return", "undo", "accept", "receive", "create"])
        self.assertEqual(self.client.get(self.url + f"deliveries/{row['id']}/").json(), returned)

    def test_stale_and_failed_batch_does_not_partially_dispatch(self):
        a, b = self.create(dict(partyId=self.a), dict(partyId=self.b))["deliveries"]
        self.dispatch(a, a, status=400)
        self.dispatch(a, {**b, "revision": 5}, status=409)
        self.dispatch(a, {**b, "id": 999}, status=409)
        updated = self.client.patch(self.url + f"parties/{self.b}/", dict(active=False, revision=1))
        self.assertEqual(updated.status_code, 200)
        self.dispatch(a, b, status=400)
        self.assertEqual([r["status"] for r in self.read()["deliveries"]], ["draft", "draft"])
        self.assertEqual(DeliveryEvent.objects.count(), 2)
        self.assertFalse(Delivery.objects.filter(dispatched_at__isnull=False).exists())
        self.create(dict(partyId=self.b), status=400)
        b = self.act(b, "changeParty", partyId=self.c)
        a, b = self.dispatch(a, b)
        self.act(a, "changeParty", 400, partyId=self.c, reason="重复")
        self.act(a, "changeParty", 400, partyId=self.b, reason="停用")
        self.act(a, "changeParty", 400, partyId=self.c)
        self.act(a, "cancel", 400)
        a = self.act(a, "cancel", reason="撤回")
        self.assertFalse(a["isOverdue"])
        self.assertEqual(self.act(b, "changeParty", partyId=self.a, reason="移交")["partyName"], "甲")
        self.act(a, "undo", 400)

    def test_project_milestone_constraint_and_shared_matter(self):
        matter = Matter.objects.create(title="清查")
        project = Project.objects.create(title="设备")
        other = Project.objects.create(title="会务")
        matter.projects.set([project, other])
        milestone = Milestone.objects.create(project=project, title="盘点")
        data = dict(partyId=self.a, dispatched=True, dueDate="2026-12-17")
        self.create(data, projectId=other.pk, milestoneId=milestone.pk, status=400)
        saved = self.create(data, projectId=project.pk, milestoneId=milestone.pk, matterId=matter.pk)
        group = saved["group"]
        old = saved["deliveries"][0]
        self.assertEqual(self.read(matterId=matter.pk)["deliveries"], [old])
        self.assertEqual(self.read(projectId=other.pk)["deliveries"], [])
        self.assertEqual(self.read(groupId=group["id"])["groups"], [group])
        changed = self.client.put(f"/api/projects/{project.pk}/", dict(milestones=[], revision=1))
        self.assertEqual(changed.status_code, 400)
        self.assertTrue(Milestone.objects.filter(pk=milestone.pk).exists())
        self.edit(group, 400, projectId=other.pk)
        changed = self.client.put(f"/api/projects/{project.pk}/", dict(archived=True, revision=1))
        self.assertEqual(changed.status_code, 200)
        self.assertEqual(self.read(attention=1)["deliveries"], [old])
        saved = self.edit(group, projectId=None, milestoneId=None)
        self.assertEqual(saved["deliveries"][0]["id"], old["id"])
        self.assertEqual(self.read(projectId="unassigned")["groups"], [saved["group"]])
        self.act(old, "receive", 409)
        self.edit(group, 409, title="旧页面")
        changed = self.client.put(f"/api/projects/{project.pk}/", dict(milestones=[], revision=2))
        self.assertEqual(changed.status_code, 200)
        matter.delete()
        self.edit(saved["group"], 409, title="旧页面")
        self.assertIsNone(self.read()["deliveries"][0]["matterId"])

    def test_personal_actions_deduplicated_independent_and_protected_on_unlink(self):
        matter = Matter.objects.create(title="清查")
        a, b = self.create(dict(partyId=self.a, dispatched=True, dueDate="2026-12-19"),
                           dict(partyId=self.b, dispatched=True), matterId=matter.pk)["deliveries"]
        a = self.act(a, "createTask", taskTitle="复核")
        self.assertIsNone(Task.objects.get().due_date)
        self.act(a, "undo", 400)
        self.act(a, "createTask", 400, taskTitle="复核")
        b = self.act(b, "createTask", taskTitle="复核")
        self.assertEqual(a["taskId"], b["taskId"])
        self.assertEqual(Task.objects.get().matter, matter)
        b = self.act(b, "linkTask", taskId=None)
        self.assertIsNone(b["taskId"])
        b = self.act(b, "linkTask", taskId=a["taskId"])
        a = self.act(a, "receiveAndAccept")
        self.assertEqual(Task.objects.get().status, "todo")
        self.assertEqual(self.client.patch(f"/api/tasks/{a['taskId']}/", {"status": "done"}).status_code, 200)
        self.assertEqual(self.read()["deliveries"][1]["status"], "waiting")
        a = self.act(a, "linkTask", taskId=None)
        self.act(a, "linkTask", 400, taskId=b["taskId"])
        Task.objects.get().delete()
        self.act(b, "receive", 409)
        self.act(a, "undo", 400)
        self.assertIsNone(self.read()["deliveries"][1]["taskId"])

    def test_goal_links_created_atomically_and_explicitly(self):
        response = self.client.post("/api/planning/goals/", dict(
            title="台账复核", outcome="收齐复核记录", span="week", anchor="2026-12-18", parent=None,
            status="active", result="", matters=[], tasks=[],
        ))
        self.assertEqual(response.status_code, 201)
        goal = Goal.objects.get()
        self.create(dict(partyId=self.a), status=404, goalId=goal.pk + 1)
        self.assertFalse(DeliveryGroup.objects.exists())
        saved = self.create(dict(partyId=self.a, dispatched=True), goalId=goal.pk)
        row, = saved["deliveries"]
        self.edit(saved["group"], deliveries=[dict(partyId=self.b)])
        self.assertEqual(list(goal.deliveries.values_list("id", flat=True)), [row["id"]])
        self.act(row, "receiveAndAccept")
        goal.refresh_from_db()
        self.assertEqual(goal.revision, 2)
        self.assertEqual(goal.status, "active")
        goal_state = self.client.get("/api/planning/goals/").json()["goals"][0]
        self.assertEqual(goal_state["collaboration"], dict(accepted=1, expected=1, overdue=0, received=1))

    def test_directory_duplicates_invalid_inputs_and_locked_database(self):
        self.party(" 甲 ", status=409)
        self.party(" ABC ")
        self.party("ａｂｃ", status=409)
        self.party("", status=400)
        data = dict(partyId=self.a, title="台账A")
        for bad in (dict(partyId=True), dict(partyId=2**80), dict(partyId=999), dict(data, dispatched="false"),
                    dict(data, dueTime="17:30"), dict(data, dueDate="2026-02-29"),
                    dict(data, dueDate="2026-12-18", dueTime="12:30:01"), dict(data, dueTentative=True),
                    dict(data, status="accepted")):
            self.create(bad, status=400)
        self.create(data, dict(data, title="台账ａ"), status=400)
        self.create(*[dict(data, title=str(i)) for i in range(51)], status=400)
        self.assertFalse(Delivery.objects.exists())
        saved = self.create(data, dict(data, title="台账B"))
        self.edit(saved["group"], status=400, deliveries=[data])
        row = saved["deliveries"][0]
        self.act(row, "dispatch", 400, evidence="不应存储")
        self.act(row, "dispatch", 400, revision=True)
        self.act(row, "receiveAndAccept", 400)
        self.assertEqual(self.client.get(self.url, {"matterId": "x"}).status_code, 400)
        directory = self.read(directory=1)
        self.assertEqual((len(directory["parties"]), directory["groups"], directory["deliveries"]), (4, [], []))
        with patch.object(DeliveryEvent.objects, "create", side_effect=OperationalError("database is locked")):
            self.act(row, "dispatch", 409)
        self.assertEqual(self.read()["deliveries"], saved["deliveries"])
        changed = self.client.patch(self.url + f"parties/{self.a}/", dict(name="甲方", revision=1))
        self.assertEqual(changed.status_code, 200)
        self.act(row, "dispatch", 409)
        self.assertEqual(self.read()["deliveries"][0]["partyName"], "甲方")
        self.assertEqual(self.client.patch(self.url + f"parties/{self.a}/",
                                           dict(name="甲方", revision=1)).status_code, 409)

    def party_group(self, group=None, status=None, **fields):
        url = self.url + "party-groups/"
        if group:
            response = self.client.patch(url + f"{group['id']}/", {"revision": group["revision"], **fields})
        else:
            response = self.client.post(url, fields)
        self.assertEqual(response.status_code, status or (200 if group else 201), response.content)
        return response.json()

    def test_party_groups_are_ordered_reusable_selections_not_delivery_links(self):
        members = [self.b, self.a]
        group = self.party_group(name="  台账收集  ", memberIds=members)
        self.assertEqual(group, dict(id=group["id"], name="台账收集", active=True, deleted=False,
                                     revision=1, memberIds=members))
        other = self.party_group(name="复核", memberIds=[self.c, self.a])
        self.assertEqual(self.read(directory=1)["partyGroups"], [group, other])
        self.assertEqual(self.read(attention=1)["partyGroups"], [])
        self.assertFalse(DeliveryGroup.objects.exists())
        saved = self.create(*(dict(partyId=pk, dispatched=True) for pk in group["memberIds"]))
        self.assertEqual(self.read(groupId=saved["group"]["id"])["partyGroups"], [group, other])
        edited = self.party_group(group, name="台账汇总", memberIds=[self.c, self.b])
        self.assertEqual(edited["revision"], 2)
        self.party_group(group, status=409, memberIds=[self.a])
        disabled = self.party_group(edited, active=False)
        self.assertEqual(self.read()["partyGroups"], [other, disabled])
        enabled = self.party_group(disabled, active=True)
        self.assertEqual(self.read()["partyGroups"], [enabled, other])
        self.assertEqual(enabled["memberIds"], [self.c, self.b])
        self.assertEqual(self.read()["deliveries"], saved["deliveries"])
        self.assertEqual(DeliveryEvent.objects.count(), 2)
        self.act(saved["deliveries"][0], "receiveAndAccept")
        self.assertEqual(self.read()["deliveries"][1]["status"], "waiting")

    def test_party_group_can_keep_or_remove_but_not_add_inactive_party(self):
        group = self.party_group(name="复核", memberIds=[self.b, self.a])
        changed = self.client.patch(self.url + f"parties/{self.b}/", dict(active=False, revision=1))
        self.assertEqual(changed.status_code, 200)
        self.assertEqual(self.read(directory=1)["partyGroups"], [group])
        self.party_group(name="另一个组", memberIds=[self.b], status=400)
        edited = self.party_group(group, memberIds=[self.a, self.b, self.c])
        removed = self.party_group(edited, memberIds=[self.c])
        self.party_group(removed, name="无效修改", memberIds=[self.b], status=400)
        self.assertEqual(self.read()["partyGroups"], [removed])
        self.client.patch(self.url + f"parties/{self.b}/", dict(active=True, revision=2))
        self.party_group(removed, memberIds=[self.b])

    def test_party_group_conflicts_input_limits_and_write_protection(self):
        group = self.party_group(name="团队 A", memberIds=[self.a])
        disabled = self.party_group(group, active=False)
        self.party_group(name=" 团队 ａ ", memberIds=[self.b], status=409)
        other = self.party_group(name="团队 B", memberIds=[self.b])
        self.party_group(other, name="团队 a", status=409)
        self.party_group(other, status=400)
        self.party_group(other, memberIds=[], status=400)
        self.party_group(other, active="true", status=400)
        self.party_group(name="无成员", status=400)
        self.party_group(name="  ", memberIds=[self.a], status=400)
        self.party_group(memberIds=[self.c], status=400)
        self.party_group(name="无效", memberIds=[self.c], groupIds=[other["id"]], status=400)
        for ids in ([], [self.a, self.a], [self.a, 999], [True], ["1"], [0], [2**80], None):
            self.party_group(name="无效", memberIds=ids, status=400)
        url = self.url + "party-groups/"
        detail = url + f"{other['id']}/"
        self.assertEqual(self.client.patch(detail, dict(memberIds=[self.c])).status_code, 400)
        self.assertEqual(self.client.patch(url, {}).status_code, 405)
        self.assertEqual(self.client.post(detail, {}).status_code, 405)
        self.assertEqual(self.client.delete(detail).status_code, 400)
        self.assertEqual(self.client.post(url, {}, HTTP_ORIGIN="https://example.org").status_code, 403)
        self.assertEqual(self.read()["partyGroups"], [other, disabled])
        many = [self.party(f"成员{i}") for i in range(51)]
        self.party_group(other, memberIds=many, status=400)
        self.assertEqual(self.party_group(other, memberIds=many[:50])["memberIds"], many[:50])

    def test_party_group_failed_replacement_preserves_members_and_revision(self):
        group = self.party_group(name="交接", memberIds=[self.b, self.a])
        with patch.object(PartyGroupMember.objects, "bulk_create", side_effect=OperationalError("database is locked")):
            self.party_group(group, memberIds=[self.a, self.c], name="未保存", status=409)
        self.assertEqual(self.read(directory=1)["partyGroups"], [group])
        self.party_group(group, memberIds=[self.a, self.b])
        self.assertEqual(self.read(directory=1)["partyGroups"][0]["memberIds"], [self.a, self.b])

    def test_deleted_party_is_retained_for_history_only_until_restored(self):
        group = self.party_group(name="复核", memberIds=[self.b, self.a])
        saved = self.create(dict(partyId=self.a), dict(partyId=self.b),
                            dict(partyId=self.b, title="检查表", dispatched=True))
        a, b, sent = saved["deliveries"]
        url = self.url + f"parties/{self.b}/"
        deleted = self.client.delete(url, dict(revision=1)).json()
        self.assertEqual((deleted["active"], deleted["deleted"], deleted["revision"]), (False, True, 2))
        self.assertEqual(self.read()["parties"][-1], deleted)
        self.assertEqual(self.read()["deliveries"], saved["deliveries"])
        self.assertEqual(self.read(directory=1)["partyGroups"], [group])
        self.assertEqual(self.read(attention=1)["parties"], [])
        duplicate = self.client.post(self.url + "parties/", dict(name="乙组", kind="unit"))
        self.assertEqual(duplicate.status_code, 409)
        self.assertIn("恢复", duplicate.json()["detail"])
        self.create(dict(partyId=self.b), status=400)
        self.act(a, "changeParty", 400, partyId=self.b)
        self.act(b, "dispatch", 400)
        self.dispatch(a, b, status=400)
        self.assertEqual(self.read()["deliveries"], saved["deliveries"])
        self.assertEqual(self.act(sent, "receiveAndAccept")["status"], "accepted")
        moved = self.act(b, "changeParty", partyId=self.c)
        self.act(moved, "undo", 400)
        self.party_group(name="新增", memberIds=[self.b], status=400)
        edited = self.party_group(group, memberIds=[self.b, self.a, self.c])
        self.assertEqual(edited["memberIds"], [self.b, self.a, self.c])
        recovered = self.client.patch(url, dict(revision=2, deleted=False)).json()
        self.assertEqual((recovered["active"], recovered["deleted"], recovered["id"]), (True, False, self.b))
        self.assertEqual(self.act(moved, "undo")["partyId"], self.b)
        self.assertEqual(self.read(directory=1)["partyGroups"], [edited])

    def test_directory_deletion_preserves_previous_state_and_prevents_stale_edits(self):
        group = self.party_group(name="复核", memberIds=[self.b, self.a])
        for path, pk in (("parties", self.b), ("party-groups", group["id"])):
            url = self.url + f"{path}/{pk}/"
            inactive = self.client.patch(url, dict(active=False, revision=1)).json()
            self.assertEqual(self.client.delete(url, dict(revision=1)).status_code, 409)
            self.assertEqual(self.client.delete(url, dict(revision=2, active=False)).status_code, 400)
            self.assertEqual(self.client.delete(url, dict(revision=2), HTTP_ORIGIN="https://other.test").status_code, 403)
            self.assertEqual(self.client.patch(url, dict(revision=2, deleted=True)).status_code, 400)
            deleted = self.client.delete(url, dict(revision=2)).json()
            self.assertEqual(deleted, {**inactive, "revision": 3, "deleted": True})
            self.assertEqual(self.client.delete(url, dict(revision=3)).status_code, 409)
            self.assertEqual(self.client.patch(url, dict(revision=3, active=True)).status_code, 409)
            self.assertEqual(self.client.patch(url, dict(revision=3, deleted=False, active=True)).status_code, 400)
            self.assertEqual(self.client.patch(url, dict(revision=2, deleted=False)).status_code, 409)
            if path == "party-groups":
                self.assertEqual(self.read(directory=1)["partyGroups"], [deleted])
                self.assertEqual(self.read()["partyGroups"], [deleted])
                duplicate = self.party_group(name="复核", memberIds=[self.a], status=409)
                self.assertIn("恢复", duplicate["detail"])
            restored = self.client.patch(url, dict(revision=3, deleted=False)).json()
            self.assertEqual(restored, {**inactive, "revision": 4})
            self.assertEqual(self.client.patch(url, dict(revision=4, deleted=False)).status_code, 409)
        self.assertEqual(self.read()["partyGroups"][0]["memberIds"], [self.b, self.a])
