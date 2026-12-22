from apps.attention.models import Clue, Meeting, Source

from .models import Task
from .testing import ApiTestCase, at, frozen_now


class TaskEvidenceTests(ApiTestCase):
    def setUp(self):
        super().setUp()
        self.task = Task.objects.create(title="复核两期汇总")
        self.path = f"/api/tasks/{self.task.pk}/"
        self.evidence = self.path + "evidence/"
        with frozen_now(at("2026-12-15T09:30:00+08:00")):
            self.source = Source.objects.create(
                name="会议记录", fingerprint="a" * 64,
                content="无关材料\n我来核对原表\n其他待办的原句\n我来核对范围",
            )
        for line, quote in ((4, "我来核对范围"), (2, "我来核对原表")):
            Clue.objects.create(
                source=self.source, task=self.task, line=line, quote=quote, title=quote,
                handled=at("2026-12-16T14:00:00+08:00"), status="link",
            )
        Clue.objects.create(
            source=self.source, task=Task.objects.create(title="另一个任务"), line=3,
            title="其他任务", quote="其他待办的原句", status="create",
        )
        self.meeting = Meeting.objects.create(series="经营例会", day="2026-12-11", minutes="后来修改的会议内容")
        self.meeting.sources.add(self.source)

    def test_multiple_sources_exact_quotes_and_independent_dates(self):
        with frozen_now(at("2026-12-16T12:00:00+08:00")):
            extra = Source.objects.create(name="手动转入", content="我来核对口径", fingerprint="b" * 64)
        Clue.objects.create(source=extra, task=self.task, line=1, title="核对口径", quote=extra.content, status="create")
        direct = Meeting.objects.create(series="成本复核", day="2026-12-17", decisions="另一个议题")
        direct.tasks.add(self.task)
        with self.assertNumQueries(4):
            response = self.client.get(self.evidence)
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response["Cache-Control"], "no-store")
        data = response.json()
        self.assertEqual(data["taskId"], self.task.pk)
        self.assertEqual(data["meetings"], [{"id": direct.pk, "series": direct.series, "day": direct.day}])
        self.assertEqual([(row["source"], row["line"], row["quote"]) for row in data["clues"]], [
            ("手动转入", 1, "我来核对口径"), ("会议记录", 2, "我来核对原表"), ("会议记录", 4, "我来核对范围"),
        ])
        self.assertIsNone(data["clues"][0]["linkedAt"])
        self.assertEqual(data["clues"][0]["meetings"], [])
        for clue in data["clues"][1:]:
            self.assertEqual(clue["meetings"], [{"id": self.meeting.pk, "series": "经营例会", "day": "2026-12-11"}])
            self.assertEqual(clue["importedAt"], "2026-12-15T09:30:00+08:00")
            self.assertEqual(clue["linkedAt"], "2026-12-16T14:00:00+08:00")
        for hidden in ("无关材料", "其他待办的原句", self.meeting.minutes, direct.decisions, extra.fingerprint):
            self.assertNotIn(hidden, str(data))

    def test_default_task_endpoints_and_weekly_report_never_include_quotes(self):
        with frozen_now(at("2026-12-16T14:00:00+08:00")):
            saved = self.client.patch(self.path, {"status": "done"})
            self.assertEqual(saved.status_code, 200)
            for path in (self.path, "/api/tasks/?filter=all", "/api/reports/2026/51/"):
                response = self.client.get(path)
                self.assertEqual(response.status_code, 200)
                body = str(response.json())
                self.assertIn(self.task.title, body)
                for hidden in ("我来核对原表", self.source.name, self.meeting.series, "clues"):
                    self.assertNotIn(hidden, body)
            self.assertEqual(len(self.client.get(self.evidence).json()["clues"]), 2)

    def test_evidence_is_read_only_and_handles_no_source_and_removed_tasks(self):
        for method in ("post", "put", "patch", "delete"):
            self.assertEqual(getattr(self.client, method)(self.evidence, {}).status_code, 405)
        self.assertEqual(Clue.objects.filter(task=self.task).count(), 2)
        self.source.delete()
        self.assertEqual(self.client.get(self.evidence).json(), {"taskId": self.task.id, "clues": [], "meetings": []})
        self.task.delete()
        self.assertEqual(self.client.get(self.evidence).status_code, 404)
        self.assertEqual(self.client.get(self.path).status_code, 404)
