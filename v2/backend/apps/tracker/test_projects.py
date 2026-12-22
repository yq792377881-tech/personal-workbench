from unittest.mock import patch

from django.db import OperationalError, connection
from django.test.utils import CaptureQueriesContext
from django.utils import timezone

from apps.attention.models import Attention, Clue, Source

from .models import Matter, Milestone, Project, RecycleEntry, Task, TaskOutcome, WorkLog
from .testing import ApiTestCase


class ProjectTests(ApiTestCase):
    url = "/api/projects/"

    def read(self):
        response = self.client.get(self.url)
        self.assertEqual(response.status_code, 200, response.content)
        self.assertEqual(response["Cache-Control"], "no-store")
        return response.json()["results"]

    def create(self, status=201, **values):
        response = self.client.post(self.url, {"title": "质量例会准备", **values})
        self.assertEqual(response.status_code, status, response.content)
        return response.json()

    def update(self, project, status=200, **values):
        response = self.client.put(f"{self.url}{project['id']}/", {"revision": project["revision"], **values})
        self.assertEqual(response.status_code, status, response.content)
        return response.json()

    def test_custom_stages_favorites_archive_and_no_permanent_delete(self):
        self.assertEqual(self.read(), [])
        a = self.create(stage="试行中", deliverable="交接清单", criterion="样本记录逐项可查", targetDate="2026-12-30")
        b = self.create(title="第二项", favorite=True)
        self.assertEqual(self.read(), [b, a])
        self.assertEqual((a["stage"], a["targetDate"], a["revision"]), ("试行中", "2026-12-30", 1))
        b = self.update(b, archived=True)
        self.assertEqual(self.read(), [a, b])
        b = self.update(b, stage="等待实测", archived=False)
        self.assertEqual(self.read(), [b, a])
        self.assertEqual(self.client.delete(f"{self.url}{a['id']}/").status_code, 405)
        self.assertEqual(Project.objects.count(), 2)

    def test_live_summary_uses_only_related_objects_and_current_outcomes(self):
        a = self.create_matter(title="整理", risk="记录缺失", nextStep="核实范围")["id"]
        b = self.create_matter(title="归档")["id"]
        task = self.create_task("复核范围", status="done", matterId=a, notes="个人备注")[0]
        done = Task.objects.get(pk=task["id"])
        TaskOutcome.objects.create(task=done, result="已补齐", evidence="表格位置", completed=done.done_at)
        source = Source.objects.create(name="会议记录", fingerprint="a" * 64, content="无关的原文")
        clue = Clue.objects.create(task=done, quote="我来复核范围", line=3, title=done.title, source=source)
        item = Attention.objects.create(matter_id=a, kind="waiting", title="等说明", reason="其他判断")
        log = self.create_log("已审阅", matterId=b)
        self.create_task("无归属")
        self.create_log("其他日志")
        project = self.create(matterIds=[a, b])
        first, second = project["matters"]
        self.assertEqual((first["id"], first["riskOpen"], first["risk"], first["nextStep"]),
                         (a, True, "记录缺失", "核实范围"))
        self.assertEqual(first["items"][0]["id"], item.pk)
        self.assertFalse(first["items"][0]["resolved"])
        self.assertEqual((first["logs"], second["tasks"], second["logs"][0]["id"]), ([], [], log["id"]))
        detail, = first["tasks"]
        self.assertEqual(detail["outcome"], {"result": "已补齐", "evidence": "表格位置"})
        self.assertEqual(detail["clues"], [{"id": clue.pk, "sourceId": source.pk, "source": source.name,
                                            "line": 3, "quote": clue.quote}])
        for value in ("无关的原文", "个人备注", "其他判断", "无归属", "其他日志", source.fingerprint):
            self.assertNotIn(value, str(project))
        self.client.patch(f"/api/tasks/{done.pk}/", {"status": "todo"})
        Attention.objects.filter(pk=item.pk).update(conclusion="已核对", resolved=timezone.now())
        refreshed = self.read()[0]["matters"][0]
        self.assertIsNone(refreshed["tasks"][0]["outcome"])
        self.assertTrue(refreshed["items"][0]["resolved"])
        self.assertEqual(refreshed["items"][0]["conclusion"], "已核对")

    def test_removing_shared_matter_preserves_other_links_and_original_data(self):
        pk = self.create_matter()["id"]
        self.create_task("准备材料", matterId=pk)
        self.create_log("已收集", matterId=pk)
        a = self.create(matterIds=[pk])
        b = self.create(title="另一项目", matterIds=[pk])
        a = self.update(a, matterIds=[])
        self.assertEqual((a["matters"], a["matterIds"]), ([], []))
        self.assertIn(b, self.read())
        self.assertEqual(Matter.objects.get().pk, pk)
        self.assertEqual((Task.objects.get().matter_id, WorkLog.objects.get().matter_id), (pk, pk))

    def test_milestone_reordering_edit_and_omitted_fields_keep_existing_result(self):
        created = self.create(milestones=[
            {"title": "初稿", "criterion": "清单齐全", "date": "2026-12-18", "done": True, "result": "初稿已核对"},
            {"title": "定稿"},
        ])
        first, second = created["milestones"]
        ordered = self.update(created, milestones=[second, {"id": first["id"], "title": "修订初稿", "done": False}])
        self.assertEqual(ordered["milestones"], [second, {**first, "title": "修订初稿", "done": False}])
        saved = self.update(ordered, milestones=[{**first, "result": "修订完成"}, {"title": "再次核验"}])
        self.assertEqual(saved["milestones"][0]["result"], "修订完成")
        self.assertNotEqual(saved["milestones"][1]["id"], second["id"])
        self.assertFalse(Milestone.objects.filter(pk=second["id"]).exists())

    def test_milestone_removal_clearing_and_cross_project_injection_roll_back(self):
        matter = self.create_matter()["id"]
        project = self.create(milestones=[{"title": "保留结论", "result": "已确认"}, {"title": "完成", "done": True}])
        other = self.create(title="另一项目", milestones=[{"title": "外部"}])
        original = self.read()
        first, second = project["milestones"]
        for rows in ([], [first], [second], [first, first, second], [first, second, *other["milestones"]],
                     [{"title": "先创建"}, {**first, "result": " "}, second]):
            with self.subTest(rows=rows):
                self.update(project, 400, milestones=rows, matterIds=[matter], title="不应保存")
                self.assertEqual(self.read(), original)
        self.create(400, milestones=[first])
        self.assertEqual(Project.objects.count(), 2)

    def test_invalid_or_stale_changes_leave_project_intact(self):
        matter = self.create_matter()["id"]
        for attrs in ({"title": " "}, {"title": "长" * 201}, {"stage": " "}, {"revision": 1},
                      {"favorite": 1}, {"archived": "false"}, {"targetDate": "2026-02-29"},
                      {"matterIds": [matter, matter]}, {"matterIds": [True]}, {"matterIds": [999]},
                      {"matterIds": [10**90]}, {"milestones": [{"title": " "}]}):
            with self.subTest(attrs=attrs):
                self.create(400, **attrs)
        self.assertEqual(self.read(), [])
        project = self.create()
        for revision in (None, True, "1", 1.0, 10**80):
            self.update(project, 400, revision=revision, stage="不保存")
        saved = self.update(project, title="已保存")
        self.update(project, 409, stage="旧版本", matterIds=[matter])
        with patch.object(Project.objects, "select_for_update", side_effect=OperationalError("database is locked")):
            self.update(saved, 409, stage="并发")
        self.assertEqual(self.read(), [saved])
        self.assertEqual(self.client.put(f"{self.url}{10**40}/", {}).status_code, 400)
        self.assertEqual(self.client.put(self.url, {}).status_code, 405)

    def test_recycle_only_relinks_unmodified_projects(self):
        pk = self.create_matter()["id"]
        first = self.create(matterIds=[pk], milestones=[{"title": "完成", "result": "交接完毕"}])
        second = self.create(title="另一个", matterIds=[pk])
        self.assertEqual(self.client.delete(f"/api/matters/{pk}/").status_code, 204)
        self.update(first, 409, title="失效修改", matterIds=[pk])
        before_restore = {row["id"]: row for row in self.read()}
        self.assertTrue(all(p["revision"] == 2 and p["matterIds"] == [] for p in before_restore.values()))
        changed = self.update(before_restore[second["id"]], stage="已切换到新阶段")
        entry = RecycleEntry.objects.get()
        response = self.client.post(f"/api/recycle/{entry.pk}/restore/", {})
        self.assertEqual(response.status_code, 200, response.content)
        warning, = response.json()["warnings"]
        self.assertIn(f"项目 #{second['id']}", warning)
        projects = {row["id"]: row for row in self.read()}
        self.assertEqual(projects[first["id"]], {**first, "revision": 3})
        self.assertEqual(projects[second["id"]], changed)

    def test_pre_project_snapshot_restores_without_project_links(self):
        matter = self.create_matter()
        self.client.delete(f"/api/matters/{matter['id']}/")
        entry = RecycleEntry.objects.get()
        entry.snapshot.pop("projects")
        entry.save(update_fields=["snapshot"])
        response = self.client.post(f"/api/recycle/{entry.pk}/restore/", {})
        self.assertEqual(response.status_code, 200, response.content)
        self.assertEqual(response.json()["warnings"], [])
        self.assertEqual(Matter.objects.get().title, matter["title"])

    def test_list_fetches_related_rows_in_batches(self):
        matter = self.create_matter()["id"]
        for idx in range(6):
            task_id = self.create_task(f"核实 {idx}", matterId=matter)[0]["id"]
            source = Source.objects.create(name=f"材料 {idx}", fingerprint=str(idx), content="原文")
            Clue.objects.create(task_id=task_id, source=source, line=1, quote="核实", title="核实")
            self.create(title=f"项目 {idx}", matterIds=[matter], milestones=[{"title": "初稿"}])
        with CaptureQueriesContext(connection) as queries:
            self.assertEqual(len(self.read()), 6)
        selects = [q for q in queries.captured_queries if q["sql"].startswith("SELECT")]
        self.assertLessEqual(len(selects), 8)
