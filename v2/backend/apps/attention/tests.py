from django.test import override_settings

from apps.tracker.models import Task
from apps.tracker.testing import ApiTestCase

from .models import Clue, Source


class InboxTests(ApiTestCase):
    def setUp(self):
        super().setUp()
        self.url = "/api/attention/inbox/"
        self.material = {
            "name": "会议纪要",
            "content": "我负责核对两期费用范围。已完成月报。\n我来预排班次（已取消）。小王负责整理排班。",
        }

    def test_import_and_link_once(self):
        response = self.client.post(self.url, self.material)
        self.assertEqual(response.status_code, 201, response.content)
        self.assertEqual(response.json()["count"], 1)
        self.assertEqual(Task.objects.count(), 0)
        clue = Clue.objects.get()
        self.assertEqual(clue.line, 1)
        self.assertEqual(clue.title, "核对两期费用范围")
        self.assertEqual(self.client.post(self.url, {"content": " "}).status_code, 400)
        task, _ = self.create_task(clue.title)
        self.assertEqual(self.client.get("/api/attention/summary/").json()["pending"], 1)
        resolution = f"/api/attention/clues/{clue.pk}/"
        self.assertEqual(self.client.post(resolution, {"action": "link", "taskId": -1}).status_code, 400)
        res = self.client.post(resolution, {"action": "link", "taskId": task["id"]})
        self.assertEqual(res.json()["taskId"], task["id"])
        self.assertFalse(self.client.post(self.url, self.material).json()["created"])
        self.assertEqual(self.client.get("/api/attention/summary/").json()["pending"], 0)
        self.assertEqual(Source.objects.count(), 1)
        self.assertEqual(Task.objects.count(), 1)

    def test_creation_validates_before_commit_and_retry(self):
        self.client.post(self.url, self.material)
        target = f"/api/attention/clues/{Clue.objects.get().pk}/"
        self.assertEqual(self.client.post(target, {"action": "create", "title": " "}).status_code, 400)
        self.assertEqual(Clue.objects.get().status, "pending")
        payload = {"action": "create", "title": "对照费用", "status": "done", "dueDate": "2026-12-31"}
        first = self.client.post(target, payload)
        retry = self.client.post(target, payload)
        self.assertTrue(first.json()["changed"])
        self.assertFalse(retry.json()["changed"])
        self.assertEqual(Task.objects.get().pk, retry.json()["taskId"])
        self.assertEqual(Task.objects.get().status, "todo")

    def test_duplicate_task_no_silent_merge(self):
        self.client.post(self.url, self.material)
        self.create_task("核对费用")
        target = f"/api/attention/clues/{Clue.objects.get().pk}/"
        res = self.client.post(target, {"action": "create", "title": "核对费用"})
        self.assertEqual(res.status_code, 409)
        self.assertEqual(Clue.objects.get().status, "pending")
        self.assertEqual(Task.objects.count(), 1)

    def test_logs_separate_versions_and_ignore(self):
        log = self.create_log("1. 我会检查时间。\n- 我们今晚开会。\n2. 个人待办：跟进上月结果。")
        imported = self.client.post(self.url, {"logId":log["id"]})
        self.assertEqual(imported.json()["count"], 2)
        clue = Clue.objects.get(line=3)
        self.client.post(f"/api/attention/clues/{clue.pk}/", {"action": "ignore"})
        self.assertEqual(self.client.get("/api/attention/summary/").json()["pending"], 1)
        self.client.patch(f"/api/logs/{log['id']}/", {"content": "已完成所有任务。"})
        self.assertEqual(self.client.post(self.url, {"logId":log["id"]}).json()["count"], 0)
        self.assertIn("跟进上月结果", Source.objects.order_by("id").first().content)


class AttentionTests(ApiTestCase):
    def test_decision_closure_does_not_reschedule_followup(self):
        url = "/api/attention/items/"
        decision = self.client.post(url, {
            "kind":"decision", "title":"选择比较范围", "reason":"口径发生变化", "date":"2026-12-16",
        }).json()
        waiting = self.client.post(url, {
            "kind":"waiting", "title":"等新材料", "date":"2026-12-17", "dueDate":"2026-12-18",
        }).json()
        endpoint = f"{url}{decision['id']}/"
        data = {**decision, "conclusion":"采用两期共同范围", "reviewDate":"2027-01-04"}
        self.assertEqual(self.client.put(endpoint, data).status_code, 200)
        self.assertEqual(self.client.put(endpoint, data).status_code, 409)
        result = self.client.get(url).json()
        self.assertEqual(result["items"], [waiting])
        self.assertEqual(result["resolved"][0]["conclusion"], data["conclusion"])
        self.assertEqual(result["resolved"][0]["reason"], decision["reason"])

    def test_date_validation(self):
        url = "/api/attention/items/"
        self.assertEqual(self.client.post(url, {"kind":"unknown", "title":"无效"}).status_code, 400)
        self.assertEqual(self.client.post(url, {"kind":"waiting", "title":"等待","date":"2026-02-31"}).status_code, 400)
        self.assertEqual(self.client.post(url, {"kind":"waiting", "title":"等待"}).status_code, 201)
        self.assertIsNone(self.client.get(url).json()["items"][0]["date"])


class MeetingTests(ApiTestCase):
    def setUp(self):
        super().setUp()
        self.url = "/api/attention/meetings/"
        self.meeting = {
            "series":"经营分析会", "day":"2026-12-10", "minutes":"会议决定由我负责核对范围。考虑是否改排。小张负责记录。",
            "decisions":"核对范围", "nextAgenda":"确认可比金额",
        }

    def test_repeated_minutes_and_entry_are_idempotent(self):
        row = self.client.post(self.url, self.meeting).json()
        self.assertEqual(self.client.post(self.url, self.meeting).status_code, 409)
        check = f"{self.url}{row['id']}/check/"
        for repeated in (False, True):
            data = self.client.post(check, {"revision":row["revision"]}).json()
            self.assertEqual(data, {"count":1, "created":not repeated})
        self.assertEqual(Task.objects.count(), 0)
        self.assertEqual(Clue.objects.count(), 1)
        clue = Clue.objects.get()
        self.client.post(f"/api/attention/clues/{clue.pk}/", {"action":"create","title":clue.title})
        short = self.client.get(self.url).json()["meetings"][0]
        self.assertEqual(short["pending"], 0)
        self.assertEqual(short["linked"], [Task.objects.get().pk])

    def test_recall_previous_decision_with_fresh_progress(self):
        task, _ = self.create_task("核对成本")
        item = self.client.post("/api/attention/items/", {"kind":"waiting","title":"等资料"}).json()
        row = self.client.post(self.url, {**self.meeting,"tasks":[task["id"]], "items":[item["id"]]}).json()
        endpoint = f"{self.url}{row['id']}/"
        self.assertEqual(self.client.put(endpoint, {**row, "progress":"已取得原表"}).status_code, 200)
        self.assertEqual(self.client.put(endpoint, row).status_code, 409)
        self.assertEqual(self.client.post(endpoint+"check/", row).status_code, 409)
        self.client.post(self.url, {"series":row["series"],"day":"2026-12-17"})
        new, old = self.client.get(self.url).json()["meetings"]
        self.assertEqual(old["progress"],"已取得原表")
        self.assertEqual(old["items"], [item["id"]])
        self.assertEqual(old["tasks"], [task["id"]])
        self.assertEqual(old["nextAgenda"], "确认可比金额")
        self.assertEqual(new["decisions"],"")


@override_settings(BUSINESS_ENABLED=True)
class ComparisonFollowupTests(ApiTestCase):
    def test_comparison_followup_keeps_original_evidence(self):
        case = self.client.post("/api/comparisons/", {
            "name":"月度差异", "period":"2026-11", "base":"2026-10", "metric":"cost",
            "current":"112000", "previous":"100000", "source":"费用表!F18",
        }).json()
        url = "/api/attention/items/"
        item = self.client.post(url, {
            "kind":"waiting", "title":"核对费用范围", "comparison":case["id"],
            "reason":case["source"], "improvement":"月结先检查新科目",
            "criterion":"全部调整留有证据", "date":"2027-01-04",
        }).json()
        self.assertEqual(item["comparison"], case["id"])
        self.assertEqual(item["criterion"], "全部调整留有证据")
        self.assertEqual(self.client.get("/api/attention/summary/").json()["items"][0], item)
        endpoint = f"{url}{item['id']}/"
        self.assertEqual(self.client.put(endpoint, {**item, "comparison":None}).status_code, 400)
        closure = self.client.put(endpoint, {**item, "conclusion":"已留存核对明细"})
        self.assertEqual(closure.status_code, 200, closure.content)
        saved = self.client.get(url).json()["resolved"][0]
        self.assertEqual(saved["comparison"],case["id"])
        self.assertEqual(saved["improvement"],item["improvement"])
        self.assertEqual(saved["conclusion"],"已留存核对明细")

    def test_unknown_comparison_rejected_and_independent_followup_allowed(self):
        url = "/api/attention/items/"
        data = {"kind":"waiting","title":"等资料"}
        self.assertEqual(self.client.post(url, {**data,"comparison":888888}).status_code,400)
        self.assertIsNone(self.client.post(url, data).json()["comparison"])
