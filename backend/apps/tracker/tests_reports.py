from .testing import ApiTestCase, at, frozen_now

YEAR, WEEK = 2026, 51  # 2026-12-14（周一）~ 2026-12-20（周日）


class ReportRuleTests(ApiTestCase):
    def setUp(self):
        super().setUp()
        self.matter_a = self.create_matter(
            "交付时效整改", status="active", priority="high", nextStep="出整改方案", nextWeekPlan="汇总各组时效数据"
        )
        self.matter_b = self.create_matter(
            "外包到岗率下降", status="active", priority="medium", targetDate="2026-12-10", risk="已向人力资源部反馈"
        )
        self.create_matter("排班系统切换", status="waiting", priority="low", targetDate="2026-12-01")
        self.create_matter("已解决的", status="active", priority="low", risk="之前担心的问题", riskOpen=False)

        # 本周做完的两件待办和一件事项
        first, _ = self.create_task("复核 11 月时效数据", matterId=self.matter_a["id"])
        with frozen_now(at("2026-12-16T10:00:00+08:00")):
            self.client.patch(f"/api/tasks/{first['id']}/", {"status": "done"})
        second, _ = self.create_task("整理会议纪要")
        with frozen_now(at("2026-12-15T10:00:00+08:00")):
            self.client.patch(f"/api/tasks/{second['id']}/", {"status": "done"})
        done_matter = self.create_matter("外包合同续签", status="active", priority="low")
        with frozen_now(at("2026-12-17T10:00:00+08:00")):
            self.client.patch(f"/api/matters/{done_matter['id']}/", {"status": "done"})

        # 上周做完的，不该出现在本周报里
        old_task, _ = self.create_task("上周做完的")
        with frozen_now(at("2026-12-09T10:00:00+08:00")):
            self.client.patch(f"/api/tasks/{old_task['id']}/", {"status": "done"})

        self.create_task("本周没做完的", dueDate="2026-12-19")
        self.create_task("提交 12 月成本分析", dueDate="2026-12-22")

    def draft(self, year=YEAR, week=WEEK):
        with frozen_now(at("2026-12-16T09:00:00+08:00")):
            response = self.client.get(f"/api/reports/{year}/{week}/")
        self.assertEqual(response.status_code, 200, response.content)
        return response.json()

    def test_the_week_is_monday_to_sunday(self):
        from datetime import date

        self.assertEqual(date(2026, 12, 16).isocalendar()[:2], (YEAR, WEEK))

    def test_a_week_without_a_saved_report_returns_a_draft(self):
        data = self.draft()
        self.assertEqual((data["exists"], data["revision"]), (False, 0))
        self.assertEqual(data["title"], "实验室运营周报（12-14 ~ 12-20）")

    def test_the_four_sections_follow_the_rules(self):
        sections = self.draft()["sections"]
        self.assertEqual(
            sections["done"],
            "1. 交付时效整改：复核 11 月时效数据\n2. 整理会议纪要\n3. 【事项】外包合同续签",
        )
        self.assertEqual(
            sections["ongoing"],
            "1. 交付时效整改 — 出整改方案\n2. 外包到岗率下降（已超期）\n3. 排班系统切换（已超期）\n4. 已解决的",
        )
        self.assertEqual(sections["risks"], "1. 外包到岗率下降：已向人力资源部反馈")
        self.assertEqual(
            sections["next"],
            "1. 交付时效整改：汇总各组时效数据\n2. 12-22 前提交 12 月成本分析",
        )

    def test_the_plain_text_uses_the_fixed_template(self):
        text = self.draft()["text"]
        self.assertTrue(text.startswith("实验室运营周报（12-14 ~ 12-20）\n\n一、本周完成\n1. 交付时效整改：复核 11 月时效数据"))
        self.assertIn("\n\n二、进行中\n1. 交付时效整改 — 出整改方案\n2. 外包到岗率下降（已超期）", text)
        self.assertIn("\n\n三、问题与风险\n1. 外包到岗率下降：已向人力资源部反馈", text)
        self.assertIn("\n\n四、下周计划\n1. 交付时效整改：汇总各组时效数据\n2. 12-22 前提交 12 月成本分析", text)

    def test_a_week_without_completed_tasks_writes_none(self):
        # 「进行中」「问题与风险」取的是事项当前状态，不按周过滤；按周过滤的「本周完成」才会是空的。
        text = self.draft(2026, 40)["text"]
        self.assertIn("一、本周完成\n无", text)


class ReportSaveTests(ApiTestCase):
    def save(self, body, expected=200, year=YEAR, week=WEEK):
        response = self.client.put(f"/api/reports/{year}/{week}/", body)
        self.assertEqual(response.status_code, expected, response.content)
        return response.json()

    def test_first_save_creates_the_report_with_revision_one(self):
        saved = self.save({"title": "我的周报", "sections": {"done": "1. 写完了", "ongoing": "", "risks": "", "next": ""}, "revision": 0})
        self.assertEqual((saved["exists"], saved["revision"], saved["title"]), (True, 1, "我的周报"))
        self.assertEqual(saved["sections"]["done"], "1. 写完了")
        again = self.client.get(f"/api/reports/{YEAR}/{WEEK}/").json()
        self.assertTrue(again["exists"])
        self.assertEqual(again["title"], "我的周报")

    def test_saving_with_a_stale_revision_is_rejected(self):
        first = self.save({"title": "v1", "sections": {"done": "a"}, "revision": 0})
        stale = self.save({"title": "改坏了", "sections": {"done": "b"}, "revision": 0}, expected=409)
        self.assertEqual(stale["code"], "stale-report")
        second = self.save({"title": "v2", "sections": {"done": "c"}, "revision": first["revision"]})
        self.assertEqual(second["revision"], 2)

    def test_regenerating_overwrites_sections_and_keeps_the_title(self):
        self.save({"title": "我改过的标题", "sections": {"done": "1. 手动改的"}, "revision": 0})
        response = self.client.post(f"/api/reports/{YEAR}/{WEEK}/generate/", {"revision": 1})
        self.assertEqual(response.status_code, 200, response.content)
        data = response.json()
        self.assertEqual((data["title"], data["revision"]), ("我改过的标题", 2))
        self.assertIn("一、本周完成\n无", data["text"])

    def test_generating_creates_the_report_if_missing(self):
        response = self.client.post(f"/api/reports/{YEAR}/{WEEK}/generate/", {})
        self.assertEqual(response.status_code, 200, response.content)
        self.assertEqual((response.json()["exists"], response.json()["revision"]), (True, 1))

    def test_generate_with_a_stale_revision_is_rejected(self):
        self.save({"title": "t", "sections": {}, "revision": 0})
        response = self.client.post(f"/api/reports/{YEAR}/{WEEK}/generate/", {"revision": 0})
        self.assertEqual(response.status_code, 409)
        self.assertEqual(response.json()["code"], "stale-report")

    def test_list_shows_saved_reports_newest_first(self):
        self.save({"title": "t51", "sections": {}, "revision": 0})
        self.save({"title": "t50", "sections": {}, "revision": 0}, week=50)
        results = self.client.get("/api/reports/").json()["results"]
        self.assertEqual([(item["year"], item["week"], item["title"]) for item in results], [(2026, 51, "t51"), (2026, 50, "t50")])

    def test_an_invalid_week_is_rejected(self):
        self.assertEqual(self.client.get("/api/reports/2026/60/").status_code, 400)
        self.assertEqual(self.client.put("/api/reports/2026/60/", {"title": "x", "sections": {}, "revision": 0}).status_code, 400)

    def test_an_empty_week_writes_none_under_every_heading(self):
        text = self.client.get("/api/reports/2026/40/").json()["text"]
        self.assertEqual(
            text,
            "实验室运营周报（09-28 ~ 10-04）\n\n一、本周完成\n无\n\n二、进行中\n无\n\n三、问题与风险\n无\n\n四、下周计划\n无",
        )
