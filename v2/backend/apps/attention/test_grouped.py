from apps.planning.models import Estimate
from apps.tracker.models import Task
from apps.tracker.testing import ApiTestCase

from .models import Clue, Source


class GroupedInboxTests(ApiTestCase):
    url = "/api/attention/inbox/"

    def scan(self, name, content, day="2026-12-16"):
        response = self.client.post(self.url, {"content": content, "name": name, "sourceDate": day})
        self.assertIn(response.status_code, [200, 201], response.content)
        return response.json()

    def groups(self):
        return self.client.get(self.url).json()["groups"]

    def decide(self, ids, action="create", **fields):
        return self.client.post(f"/api/attention/clues/{ids[0]}/", {
            "action": action, "clueIds": ids, "title": "核对费用范围", **fields,
        })

    def test_three_sources_one_action_meeting_link_and_estimate(self):
        text = "\n我负责周五前核对费用范围。\n请将材料转发给其他人。"
        self.assertTrue(self.scan("消息", text)["created"])
        self.assertFalse(self.scan("消息", text)["created"])
        meetings = "/api/attention/meetings/"
        meeting = self.client.post(meetings, {
            "series": "经营会", "day": "2026-12-16", "minutes": "\n我来核对费用范围，截止下周一。",
        }).json()
        self.client.post(f"{meetings}{meeting['id']}/check/", {"revision": meeting["revision"]})
        log = self.create_log("我明天负责核对费用范围。", date="2026-12-17")
        self.client.post(self.url, {"logId": log["id"]})
        data = self.client.get(self.url).json()
        ids, = data["groups"]
        self.assertEqual(len(ids), 3)
        self.assertEqual([s["clues"][0]["line"] for s in data["sources"]], [1, 2, 2])
        self.assertEqual([s["clues"][0]["suggestedDate"] for s in data["sources"]],
                         ["2026-12-18", "2026-12-21", "2026-12-18"])
        self.assertEqual(self.client.get("/api/attention/summary/").json()["pending"], 1)
        self.assertEqual(self.decide(ids).status_code, 400)
        self.assertEqual(self.decide(ids, minutes=0).status_code, 400)
        self.assertFalse(Task.objects.exists())
        self.assertEqual(Clue.objects.filter(status="pending").count(), 3)
        matter = self.create_matter("月度复核")
        args = dict(minutes=65, matterId=matter["id"], priority="high", dueDate="2026-12-18")
        first = self.decide(ids, **args).json()
        second = self.decide(ids, **args).json()
        self.assertTrue(first["changed"])
        self.assertFalse(second["changed"])
        task = Task.objects.get()
        self.assertEqual((task.matter_id, task.priority, str(task.due_date)), (matter["id"], "high", "2026-12-18"))
        self.assertEqual(Estimate.objects.get(task=task).minutes, 65)
        self.assertEqual(Clue.objects.filter(task=task).count(), 3)
        self.assertEqual(self.client.get(meetings).json()["meetings"][0]["linked"], [task.pk])
        self.assertEqual(self.groups(), [])

    def test_months_and_meaningful_title_numbers_not_merged(self):
        self.scan("报表", "我负责核对范围。", "2026-11-25")
        self.scan("消息", "我负责核对范围。", "2026-12-25")
        self.scan("另一份", "我来核对11月范围。\n我来核对12月范围。")
        self.scan("会议", "我负责2026-12-27前核对范围。")
        self.assertEqual(sorted(map(len, self.groups())), [1, 1, 1, 2])
        self.assertEqual(self.decide([c.id for c in Clue.objects.all()]).status_code, 400)
        self.assertEqual(Clue.objects.filter(status="pending").count(), 5)

    def test_message_timestamp_is_not_a_deadline(self):
        self.scan("合成转出", "[2026-12-16 08:00] 我：我明天核对范围。\n"
                  "2026-12-16 09:30 我负责核对费用。\n"
                  "2026-12-16 09:35 同事：我来核对排班。", "2026-12-19")
        entries = self.client.get(self.url).json()["sources"][0]["clues"]
        self.assertEqual(len(entries), 2)
        by_title = {row["topic"]: row for row in entries}
        self.assertEqual(by_title["核对范围"]["suggestedDate"], "2026-12-17")
        self.assertEqual(by_title["核对费用"]["messageDate"], "2026-12-16")
        self.assertIsNone(by_title["核对费用"]["suggestedDate"])

    def test_unknown_dates_split_and_stale_transaction(self):
        self.scan("企微", "我明天核对费用范围。", None)
        self.scan("纪要", "周五前，我来核对费用范围。", None)
        data = self.client.get(self.url).json()
        self.assertTrue(all(s["clues"][0]["suggestedDate"] is None for s in data["sources"]))
        ids, = data["groups"]
        self.assertEqual(len(ids), 2)
        self.assertEqual(self.decide(ids).status_code, 400)
        self.assertEqual(self.decide(ids[:1], "ignore").status_code, 200)
        self.assertEqual(self.decide(ids, dueDate="2026-12-21").status_code, 409)
        self.assertEqual(self.groups(), [ids[1:]])
        self.assertEqual(self.decide(ids[1:]).status_code, 200)
        self.assertIsNone(Task.objects.get().due_date)
        self.assertFalse(Estimate.objects.exists())

    def test_link_only_after_confirming_unchanged_deadline(self):
        self.scan("会议", "我负责核对费用范围（周五前）。")
        self.scan("消息", "我负责核对费用范围，截止2026-12-22。")
        ids, = self.groups()
        self.assertEqual(len(ids), 2)
        task, _ = self.create_task("已有核对", dueDate="2026-12-21")
        args = dict(taskId=task["id"], dueDate=task["dueDate"])
        self.assertEqual(self.decide(ids, "link", **args).status_code, 400)
        self.assertEqual(self.decide(ids, "link", **args, keepDate=True).status_code, 200)
        self.assertEqual(str(Task.objects.get().due_date), "2026-12-21")
        self.assertEqual(Clue.objects.filter(task_id=task["id"]).count(), 2)

    def test_same_text_new_date_separate_snapshot_and_repeated_lines(self):
        text = "我明天核对。\n我明天核对。"
        self.scan("消息", text, "2026-12-16")
        self.scan("消息", text, "2026-12-17")
        self.assertEqual(Source.objects.count(), 2)
        self.assertEqual(len(self.groups()[0]), 4)
        self.assertEqual(self.client.post(self.url, {"content": text, "sourceDate": "2026-12-32"}).status_code, 400)
        self.assertEqual(Source.objects.count(), 2)

    def test_same_named_independent_sources_and_invalid_date(self):
        content = "我来核对费用范围，截止12月18日。"
        for kind in ["text", "file", "minutes"]:
            data = {"name": "经营分析", "sourceType": kind, "content": content}
            self.assertTrue(self.client.post(self.url, data).json()["created"])
            self.assertFalse(self.client.post(self.url, data).json()["created"])
        self.scan("会议", "我于2026-12-19前核对费用范围。")
        data = self.client.get(self.url).json()
        ids, = data["groups"]
        self.assertEqual(len(ids), 4)
        self.assertIsNone(data["sources"][1]["clues"][0]["suggestedDate"])
        self.assertEqual(self.decide(ids).status_code, 400)
        self.scan("错误日期", "我负责2026-02-31前核对成本。")
        invalid = self.client.get(self.url).json()["sources"][0]["clues"][0]
        self.assertIsNone(invalid["suggestedDate"])
        self.assertEqual(invalid["dateText"], "2026-02-31")

    def test_changed_link_target_deadline_and_missing_clue_leave_group_intact(self):
        self.scan("会议", "我来核对费用范围。")
        self.scan("消息", "我负责核对费用范围。")
        ids, = self.groups()
        task, _ = self.create_task("原任务", dueDate="2026-12-23")
        self.assertEqual(self.decide(ids, "link", taskId=task["id"], dueDate="2026-12-22").status_code, 400)
        self.assertEqual(self.decide([*ids, 999]).status_code, 404)
        self.assertEqual(self.groups(), [ids])
        self.assertEqual(self.decide(ids, "link", taskId=task["id"], dueDate="2026-12-23").status_code, 200)
        self.assertFalse(self.decide(ids, "link", taskId=task["id"]).json()["changed"])

    def test_skip_completed_cancelled_other_or_question(self):
        text = ("第一行\n我会对照费用。\n我已完成汇报。\n我负责出单（已取消）。\n"
                "周五前小李负责报价。\n明天我们核对金额。\n我明天来核对吗？")
        self.assertEqual(self.scan("纪要", text)["count"], 1)
        self.assertEqual(Clue.objects.get().line, 2)
        self.assertEqual(self.client.post(self.url, {"content": " "}).status_code, 400)
        self.assertEqual(Source.objects.count(), 1)
