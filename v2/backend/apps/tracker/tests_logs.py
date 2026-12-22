from .testing import ApiTestCase, at, frozen_now


class LogApiTests(ApiTestCase):
    def logs(self, **params):
        return self.client.get("/api/logs/", params).json()["results"]

    def test_a_new_log_is_dated_today_by_default(self):
        with frozen_now(at("2026-12-16T21:30:00+08:00")):
            log = self.create_log("交付时效会：11 月平均 4.2 天，目标 3.5 天")
        self.assertEqual((log["date"], log["matter"]), ("2026-12-16", None))
        self.assertEqual(log["number"], log["id"])

    def test_a_log_can_be_dated_and_attached_to_a_matter(self):
        matter = self.create_matter()
        log = self.create_log("和各组确认班次", date="2026-12-14", matterId=matter["id"])
        self.assertEqual((log["date"], log["matter"]["title"]), ("2026-12-14", "交付时效整改"))

    def test_a_log_can_be_reassigned_to_a_matter_later(self):
        matter = self.create_matter()
        log = self.create_log("先记下来再说")
        response = self.client.patch(f"/api/logs/{log['id']}/", {"matterId": matter["id"]})
        self.assertEqual(response.status_code, 200, response.content)
        self.assertEqual(response.json()["matter"]["id"], matter["id"])

    def test_logs_are_listed_by_date_then_time_newest_first(self):
        with frozen_now(at("2026-12-16T09:00:00+08:00")):
            newest_day = self.create_log("16 号的")
        with frozen_now(at("2026-12-15T09:00:00+08:00")):
            earlier = self.create_log("15 号早一点")
        with frozen_now(at("2026-12-15T10:00:00+08:00")):
            later = self.create_log("15 号晚一点")
        self.assertEqual([item["id"] for item in self.logs()], [newest_day["id"], later["id"], earlier["id"]])

    def test_logs_can_be_filtered_by_date_range_matter_and_keyword(self):
        matter = self.create_matter()
        old = self.create_log("旧记录", date="2026-11-01")
        attached = self.create_log("时效整改会议", date="2026-12-10", matterId=matter["id"])
        loose = self.create_log("零散想法", date="2026-12-11")
        self.assertEqual([item["id"] for item in self.logs(start="2026-12-01", end="2026-12-31")], [loose["id"], attached["id"]])
        self.assertEqual([item["id"] for item in self.logs(matter=matter["id"])], [attached["id"]])
        self.assertEqual([item["id"] for item in self.logs(matter="unassigned")], [loose["id"], old["id"]])
        self.assertEqual([item["id"] for item in self.logs(q="时效")], [attached["id"]])

    def test_logs_appear_in_the_matter_timeline(self):
        matter = self.create_matter()
        self.create_log("和各组确认班次", matterId=matter["id"])
        timeline = self.client.get(f"/api/matters/{matter['id']}/timeline/").json()["results"]
        log_entries = [item for item in timeline if item["kind"] == "log"]
        self.assertEqual(len(log_entries), 1)
        self.assertEqual((log_entries[0]["content"], log_entries[0]["number"]), ("和各组确认班次", log_entries[0]["id"]))

    def test_deleting_a_matter_unlinks_its_logs(self):
        matter = self.create_matter()
        log = self.create_log("和各组确认班次", matterId=matter["id"])
        self.client.delete(f"/api/matters/{matter['id']}/")
        self.assertIsNone(self.client.get(f"/api/logs/{log['id']}/").json()["matter"])
