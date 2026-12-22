from .testing import ApiTestCase


class MatterApiTests(ApiTestCase):
    def test_creating_a_matter_assigns_numbers_from_one(self):
        first = self.create_matter("交付时效整改")
        second = self.create_matter("Q1 排班调整")
        self.assertEqual((first["number"], second["number"]), (1, 2))
        self.assertEqual(first["status"], "not_started")
        self.assertEqual(first["priority"], "medium")

    def test_matter_numbers_are_not_reused_after_deletion(self):
        self.create_matter("第一件")
        second = self.create_matter("第二件")
        self.client.delete(f"/api/matters/{second['id']}/")
        third = self.create_matter("第三件")
        self.assertEqual(third["number"], 3)

    def test_writes_from_another_origin_are_rejected(self):
        response = self.client.post(
            "/api/matters/",
            {"title": "跨站写入"},
            HTTP_ORIGIN="https://evil.example",
        )
        self.assertEqual(response.status_code, 403)
        self.assertEqual(self.client.get("/api/matters/").json()["results"], [])

    def test_updating_tracked_fields_records_each_change(self):
        matter = self.create_matter("交付时效整改")
        response = self.client.patch(
            f"/api/matters/{matter['id']}/",
            {"status": "active", "nextStep": "和各组确认班次", "notes": "改备注不留记录"},
        )
        self.assertEqual(response.status_code, 200, response.content)
        self.assertIsNone(response.json()["completedAt"])
        timeline = self.client.get(f"/api/matters/{matter['id']}/timeline/").json()["results"]
        self.assertEqual(
            [(item["field"], item["text"]) for item in timeline],
            [("next_step", "下一步 已修改"), ("status", "状态：待启动 → 进行中"), ("created", "创建事项")],
        )
        self.assertEqual((timeline[1]["oldValue"], timeline[1]["newValue"]), ("not_started", "active"))

    def test_completing_a_matter_records_the_completion_time(self):
        matter = self.create_matter("外包合同续签")
        response = self.client.patch(f"/api/matters/{matter['id']}/", {"status": "done"})
        self.assertIsNotNone(response.json()["completedAt"])

    def test_filling_a_risk_opens_it_and_clearing_closes_it(self):
        matter = self.create_matter("外包到岗率下降")
        opened = self.client.patch(f"/api/matters/{matter['id']}/", {"risk": "已向人力资源部反馈"}).json()
        self.assertTrue(opened["riskOpen"])
        cleared = self.client.patch(f"/api/matters/{matter['id']}/", {"risk": ""}).json()
        self.assertFalse(cleared["riskOpen"])
