from .testing import ApiTestCase, at, frozen_now

WEDNESDAY = "2026-12-16T09:00:00+08:00"


def ids(items):
    return [item["id"] for item in items]


class TodayApiTests(ApiTestCase):
    def today(self):
        return self.client.get("/api/today/").json()

    def test_today_splits_tasks_into_overdue_today_and_the_rest_of_the_week(self):
        with frozen_now(at(WEDNESDAY)):
            overdue, _ = self.create_task("昨天的", dueDate="2026-12-15")
            today, _ = self.create_task("今天的", dueDate="2026-12-16")
            rest, _ = self.create_task("周六的", dueDate="2026-12-19")
            self.create_task("下周二的", dueDate="2026-12-22")
            self.create_task("没定日期的")
            data = self.today()
        self.assertEqual(data["date"], "2026-12-16")
        self.assertEqual(data["stats"], {"overdue": 1, "today": 1, "week": 3})
        self.assertEqual(ids(data["tasks"]["overdue"]), [overdue["id"]])
        self.assertEqual(ids(data["tasks"]["today"]), [today["id"]])
        self.assertEqual(ids(data["tasks"]["restOfWeek"]), [rest["id"]])

    def test_the_week_count_runs_from_monday_to_sunday_and_skips_completed_tasks(self):
        with frozen_now(at(WEDNESDAY)):
            self.create_task("周一的，已经逾期", dueDate="2026-12-14")
            self.create_task("周日的", dueDate="2026-12-20")
            next_monday, _ = self.create_task("下周一的", dueDate="2026-12-21")
            done, _ = self.create_task("做完的", dueDate="2026-12-16")
            self.client.patch(f"/api/tasks/{done['id']}/", {"status": "done"})
            self.assertNotIn(next_monday["id"], ids(self.today()["tasks"]["restOfWeek"]))
            self.assertEqual(self.today()["stats"], {"overdue": 1, "today": 0, "week": 2})

    def test_today_lists_active_and_waiting_matters_by_priority(self):
        active = self.create_matter("交付时效整改", status="active", priority="high", nextStep="出整改方案")
        waiting = self.create_matter("排班系统切换", status="waiting")
        risky = self.create_matter("外包到岗率下降", status="active", priority="low", risk="已向人力资源部反馈")
        self.create_matter("还没开始的", status="not_started")
        self.create_matter("暂缓的", status="parked")
        matters = self.today()["matters"]
        self.assertEqual(ids(matters), [active["id"], waiting["id"], risky["id"]])
        self.assertEqual(
            (matters[0]["nextStep"], matters[2]["riskOpen"], matters[2]["risk"]),
            ("出整改方案", True, "已向人力资源部反馈"),
        )


class SearchApiTests(ApiTestCase):
    def search(self, query):
        return self.client.get("/api/search/", {"q": query}).json()

    def test_search_covers_matters_tasks_and_logs_and_groups_them(self):
        matter = self.create_matter("交付时效整改")
        self.create_matter("Q1 排班调整")
        task, _ = self.create_task("复核 11 月时效数据")
        log = self.create_log("时效会：平均 4.2 天")
        self.create_log("无关的记录")
        results = self.search("时效")
        self.assertEqual(ids(results["matters"]), [matter["id"]])
        self.assertEqual(ids(results["tasks"]), [task["id"]])
        self.assertEqual(ids(results["logs"]), [log["id"]])

    def test_search_returns_at_most_ten_per_group(self):
        for index in range(12):
            self.create_task(f"巡检第 {index} 次")
        self.assertEqual(len(self.search("巡检")["tasks"]), 10)

    def test_a_blank_search_returns_empty_groups(self):
        self.create_task("随便什么")
        self.assertEqual(self.search("  "), {"matters": [], "tasks": [], "logs": []})


class MetaApiTests(ApiTestCase):
    def test_meta_lists_every_option_with_its_chinese_label(self):
        meta = self.client.get("/api/meta/").json()
        self.assertEqual(meta["matterStatuses"][0], {"value": "not_started", "label": "待启动"})
        self.assertEqual(meta["priorities"][0], {"value": "high", "label": "高"})
        self.assertEqual([item["value"] for item in meta["repeats"]], ["none", "daily", "weekly", "monthly", "quarterly", "yearly"])
        self.assertEqual(meta["taskStatuses"][2]["label"], "已完成")
