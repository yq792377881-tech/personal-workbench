from .models import Task
from .testing import ApiTestCase, at, frozen_now


class TaskApiTests(ApiTestCase):
    def test_a_new_task_is_todo_without_a_due_date_and_links_to_its_matter(self):
        matter = self.create_matter()
        task, created = self.create_task("复核 11 月时效数据", matterId=matter["id"])
        self.assertEqual(created, 201)
        self.assertEqual(
            (task["status"], task["priority"], task["repeat"], task["dueDate"]),
            ("todo", "medium", "none", None),
        )
        self.assertEqual(
            (task["matter"]["id"], task["matter"]["number"], task["matter"]["title"]),
            (matter["id"], matter["number"], "交付时效整改"),
        )

    def test_a_repeating_task_needs_a_due_date(self):
        response = self.client.post("/api/tasks/", {"title": "每周巡检", "repeat": "weekly"})
        self.assertEqual(response.status_code, 400)
        self.assertIn("dueDate", response.json())

    def test_deleting_a_matter_unlinks_its_tasks_instead_of_deleting_them(self):
        matter = self.create_matter()
        task, _ = self.create_task("复核", matterId=matter["id"])
        self.client.delete(f"/api/matters/{matter['id']}/")
        self.assertIsNone(self.client.get(f"/api/tasks/{task['id']}/").json()["matter"])


class TaskCompletionTests(ApiTestCase):
    def complete(self, task_id):
        response = self.client.patch(f"/api/tasks/{task_id}/", {"status": "done"})
        self.assertEqual(response.status_code, 200, response.content)
        return response.json()

    def open_tasks(self):
        return self.client.get("/api/tasks/", {"filter": "active"}).json()["results"]

    def test_completing_a_task_records_when_it_was_done(self):
        task, _ = self.create_task("提交 12 月成本分析", dueDate="2026-12-20")
        with frozen_now(at("2026-12-18T09:30:00+08:00")):
            done = self.complete(task["id"])
        # 时间一律输出为北京时间，页面上不用再换算。
        self.assertEqual((done["status"], done["doneAt"]), ("done", "2026-12-18T09:30:00+08:00"))

    def test_reopening_a_task_clears_the_completion_time(self):
        task, _ = self.create_task("提交 12 月成本分析")
        self.complete(task["id"])
        reopened = self.client.patch(f"/api/tasks/{task['id']}/", {"status": "todo"}).json()
        self.assertEqual((reopened["status"], reopened["doneAt"]), ("todo", None))

    def test_the_next_due_date_follows_the_repeat_rules(self):
        # (说明, 原到期日, 重复规则, 完成时刻, 下一次到期日)
        cases = [
            ("每周五到期，周四提前做完，下一条还是周五", "2026-12-11", "weekly", "2026-12-10T17:00:00+08:00", "2026-12-18"),
            ("每周五到期，拖到下周一才做，下一条是这个周五", "2026-12-11", "weekly", "2026-12-14T10:00:00+08:00", "2026-12-18"),
            ("每日待办拖了三天才做，只生成明天那一条", "2026-12-13", "daily", "2026-12-16T09:00:00+08:00", "2026-12-17"),
            ("每日待办在到期当天做完，下一条是明天", "2026-12-16", "daily", "2026-12-16T23:00:00+08:00", "2026-12-17"),
            ("每月 31 号到期，按时做完，下月没有 31 号取月末", "2026-12-31", "monthly", "2026-12-30T09:00:00+08:00", "2027-01-31"),
            ("每月 31 号到期，拖到 3 月中旬才做，锚点仍是 31 号", "2027-01-31", "monthly", "2027-03-15T09:00:00+08:00", "2027-03-31"),
            ("每季度末到期，拖过了一个周期，跳到下个季度末", "2026-11-30", "quarterly", "2027-03-10T09:00:00+08:00", "2027-05-30"),
            ("闰日到期，下一年没有 2 月 29 日取 28 日", "2028-02-29", "yearly", "2028-03-01T09:00:00+08:00", "2029-02-28"),
        ]
        for description, due_date, repeat, done_at, expected in cases:
            with self.subTest(description):
                Task.objects.all().delete()
                task, _ = self.create_task("周期事务", dueDate=due_date, repeat=repeat)
                with frozen_now(at(done_at)):
                    self.complete(task["id"])
                self.assertEqual([item["dueDate"] for item in self.open_tasks()], [expected])

    def test_the_next_occurrence_inherits_priority_matter_and_notes(self):
        matter = self.create_matter()
        task, _ = self.create_task(
            "提交周质量汇总", dueDate="2026-12-11", repeat="weekly", priority="high", matterId=matter["id"], notes="抄送组长"
        )
        with frozen_now(at("2026-12-11T16:00:00+08:00")):
            self.complete(task["id"])
        following = self.open_tasks()[0]
        self.assertEqual(
            (following["priority"], following["matter"]["id"], following["notes"], following["status"], following["doneAt"]),
            ("high", matter["id"], "抄送组长", "todo", None),
        )

    def test_the_completed_occurrence_stays_as_a_record(self):
        task, _ = self.create_task("提交周质量汇总", dueDate="2026-12-11", repeat="weekly")
        with frozen_now(at("2026-12-11T16:00:00+08:00")):
            self.complete(task["id"])
        done = self.client.get("/api/tasks/", {"filter": "done"}).json()["results"]
        self.assertEqual([(item["id"], item["status"]) for item in done], [(task["id"], "done")])


class TaskListTests(ApiTestCase):
    def ids(self, filter_name):
        return [item["id"] for item in self.client.get("/api/tasks/", {"filter": filter_name}).json()["results"]]

    def test_adding_the_same_open_task_twice_returns_the_existing_one(self):
        first, first_status = self.create_task("提交 12 月成本分析", dueDate="2026-12-20")
        second, second_status = self.create_task("提交 12 月成本分析", dueDate="2026-12-20")
        self.assertEqual((first_status, second_status, second["id"]), (201, 200, first["id"]))
        self.assertEqual(len(self.ids("all")), 1)

    def test_a_completed_task_does_not_block_creating_it_again(self):
        task, _ = self.create_task("提交 11 月成本分析", dueDate="2026-11-20")
        self.client.patch(f"/api/tasks/{task['id']}/", {"status": "done"})
        _, created = self.create_task("提交 11 月成本分析", dueDate="2026-11-20")
        self.assertEqual(created, 201)

    def test_tasks_can_be_listed_by_overdue_today_and_this_week(self):
        with frozen_now(at("2026-12-16T09:00:00+08:00")):  # 周三
            overdue, _ = self.create_task("昨天的", dueDate="2026-12-15")
            today, _ = self.create_task("今天的", dueDate="2026-12-16")
            later_this_week, _ = self.create_task("周六的", dueDate="2026-12-19")
            next_week, _ = self.create_task("下周二的", dueDate="2026-12-22")
            undated, _ = self.create_task("没定日期的")
            self.assertEqual(self.ids("overdue"), [overdue["id"]])
            self.assertEqual(self.ids("today"), [today["id"]])
            self.assertEqual(self.ids("week"), [overdue["id"], today["id"], later_this_week["id"]])
            self.assertEqual(self.ids("active"), [overdue["id"], today["id"], later_this_week["id"], next_week["id"], undated["id"]])

    def test_task_changes_show_up_in_the_matter_timeline(self):
        matter = self.create_matter()
        task, _ = self.create_task("复核 11 月时效数据", matterId=matter["id"], dueDate="2026-12-18")
        response = self.client.patch(f"/api/tasks/{task['id']}/", {"dueDate": "2026-12-20", "status": "done"})
        self.assertEqual(response.status_code, 200, response.content)
        timeline = self.client.get(f"/api/matters/{matter['id']}/timeline/").json()["results"]
        # 同一次保存里先记状态、再记截止日期，时间线倒序所以截止日期在前。
        self.assertEqual(
            [item["text"] for item in timeline if item["kind"] == "change"],
            [
                "待办「复核 11 月时效数据」：截止日期：2026-12-18 → 2026-12-20",
                "待办「复核 11 月时效数据」：状态：待办 → 已完成",
                "创建事项",
            ],
        )
        task_entries = [item for item in timeline if item["kind"] == "task"]
        self.assertEqual((len(task_entries), task_entries[0]["title"], task_entries[0]["status"]), (1, "复核 11 月时效数据", "done"))
