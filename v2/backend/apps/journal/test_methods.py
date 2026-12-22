from unittest.mock import patch

from django.db import OperationalError

from apps.tracker.models import Matter, Task
from apps.tracker.testing import ApiTestCase, at, frozen_now
from .models import Comparison, Review


class ReviewMethodTests(ApiTestCase):
    url = "/api/reviews/"
    form = dict(title="记录归档", fact="私人现场观察", decision="个人判断", method="先核对文件名",
                applicability="文件移交前", validation="两次试用无遗漏", validity="valid", reference="笔记.md")

    def create(self, **changes):
        response = self.client.post(self.url, {**self.form, **changes})
        self.assertEqual(response.status_code, 201, response.content)
        return response.json()

    def edit(self, item, status=200, **changes):
        response = self.client.patch(f"{self.url}{item['id']}/", {"revision": item["revision"], **changes})
        self.assertEqual(response.status_code, status, response.content)
        return response.json()

    def methods(self, title, **fields):
        task = Task.objects.create(title=title, **fields)
        url = f"/api/tasks/{task.pk}/methods/"
        response = self.client.get(url)
        self.assertEqual(response.status_code, 200, response.content)
        self.assertEqual(response["Cache-Control"], "no-store")
        summary = self.client.get(url, {"summary": "1"})
        self.assertEqual(summary.status_code, 200, summary.content)
        self.assertEqual(summary["Cache-Control"], "no-store")
        self.assertEqual(summary.json(), {"count": len(response.json()["items"])})
        return response.json()["items"]

    def test_method_summary_has_no_private_fields_and_refreshes_after_retiring_a_method(self):
        task = Task.objects.create(title="会议纪要")
        url = f"/api/tasks/{task.id}/methods/"
        first = self.create(title="会议纪要记录")
        self.create(method="按会议纪要逐条复核")
        self.assertEqual(self.client.get(url, {"summary": "1"}).json(), {"count": 2})
        self.edit(first, validity="retired", validation="适用条件已变化")
        self.assertEqual(self.client.get(url, {"summary": "1"}).json(), {"count": 1})
        self.assertEqual(self.client.get(url, {"summary": "0"}).json(), self.client.get(url).json())
        self.assertEqual(self.client.get("/api/tasks/999/methods/?summary=1").status_code, 404)

    def test_old_form_partial_update_and_shanghai_verification_date(self):
        item = self.client.post(self.url, {"title": "原有记录", "fact": "当时情况", "method": "核对清单"}).json()
        self.assertEqual([item[k] for k in ("matter", "applicability", "validation", "validity", "validatedOn")],
                         [None, "", "", "pending", None])
        matter = self.create_matter()
        with frozen_now(at("2026-12-16T16:05:00+00:00")):
            first = self.edit(item, matter=matter["id"], applicability="每次交接", validity="valid",
                              validation="已核对", validatedOn="1999-12-31")
        self.assertEqual(first["validatedOn"], "2026-12-17")
        self.assertEqual(first["matter"], matter["id"])
        with frozen_now(at("2026-12-18T09:00:00+08:00")):
            second = self.edit(first, title="更正标题", fact="私下补充", validatedOn=None)
            self.assertEqual(second["validatedOn"], first["validatedOn"])
            third = self.edit(second, revalidate=True)
        self.assertEqual(third["validatedOn"], "2026-12-18")
        self.assertNotIn("revalidate", third)
        self.assertEqual(self.client.get(self.url).json(), [third])
        Matter.objects.get(pk=matter["id"]).delete()
        self.assertIsNone(Review.objects.get().matter_id)

    def test_method_or_scope_edits_require_rechecking_even_if_whole_form_was_sent(self):
        item = self.create()
        for key in ("method", "applicability"):
            with self.subTest(key=key):
                updated = self.edit(item, **{**item, key: "一次修改" + key})
                self.assertEqual([updated[k] for k in ("validity", "validation", "validatedOn")], ["pending", "", None])
                item = self.edit(updated, validity="valid", validation="已复核")
                self.assertEqual(item["validity"], "valid")
        repeated = self.edit(item, method="再改步骤", revalidate=True)
        self.assertEqual(repeated["validation"], "已复核")
        self.assertEqual(repeated["validity"], "valid")
        self.assertEqual(self.edit(repeated, method="再改步骤")["validity"], "valid")

    def test_reject_invalid_scope_status_revision_and_related_matter(self):
        for changes in [dict(validity="wrong"), dict(matter=999), dict(matter=True), dict(matter=10**90),
                        dict(applicability=" "), dict(applicability="字"*1001), dict(method=" "),
                        dict(validation="字"*1001), dict(validity="retired", validation=" ")]:
            with self.subTest(keys=list(changes)):
                self.assertEqual(self.client.post(self.url, {**self.form, **changes}).status_code, 400)
        self.assertFalse(Review.objects.exists())
        item = self.create()
        self.edit(item, 400, revision=False)
        self.edit(item, 400, revision=10**100)
        self.edit(item, 400, validity="retired")
        with patch("apps.journal.urls.ReviewSerializer.validate", side_effect=OperationalError("database is locked")):
            self.edit(item, 409, validation="新依据")
        retired = self.edit(item, validity="retired", validation="不再按文件名识别")
        self.edit(item, 409, validity="valid", validation="旧页面再次覆盖")
        self.edit(retired, 400, validity="valid")
        self.edit(retired, 400, **{**retired, "validity": "valid"})
        self.assertEqual(self.client.get(self.url).json(), [retired])

    def test_same_matter_then_recent_keyword_limit_three_without_private_fields(self):
        related = Matter.objects.create(title="持续推进")
        with frozen_now(at("2026-10-01T09:00:00+08:00")):
            same = self.create(matter=related.id)
        with frozen_now(at("2026-12-16T09:00:00+08:00")):
            self.create(method="收集会议纪要")
            title = self.create(title="会议纪要归档")
            scope = self.create(applicability="起草会议纪要时")
        items = self.methods("本周整理会议纪要", matter=related)
        self.assertEqual([row["id"] for row in items], [same["id"], scope["id"], title["id"]])
        self.assertIn("同一事项", items[0]["reason"])
        self.assertIn("会议纪要", items[1]["reason"])
        self.assertNotIn("私人现场观察", str(items))
        self.assertNotIn("个人判断", str(items))
        self.assertEqual(set(items[0]), {"id", "title", "date", "method", "applicability", "validation",
                                         "validatedOn", "reason", "reference", "validity"})

    def test_exclude_old_topics_unverified_retired_private_or_unrelated_matches(self):
        comparison = Comparison.objects.create(name="原有专题", metric="income", period="2026-05", base="2026-04",
                                               current=1, previous=1, source="旧材料")
        self.create(validity="pending", title="会议纪要")
        self.create(validity="retired", title="会议纪要")
        Review.objects.create(**{**self.form, "title": "会议纪要"}, comparison=comparison, validated_on="2026-04-01")
        Review.objects.create(**{**self.form, "title": "会议纪要"})
        self.create(fact="会议纪要", decision="会议纪要", reference="会议纪要", validation="会议纪要")
        self.assertEqual(self.methods("整理会议纪要"), [])
        self.assertEqual(self.methods("今天完成相关工作 2026"), [])
        self.assertEqual(self.methods("完全无关"), [])
        self.assertEqual(self.client.get("/api/tasks/999/methods/").status_code, 404)
        item = self.create(method="先确认排班，再查 PDF")
        self.assertEqual(self.methods("周末排班")[0]["id"], item["id"])
        self.assertEqual(self.methods("pdf 导出")[0]["id"], item["id"])
        self.assertEqual(self.methods("pdfReader 导出"), [])

    def test_retirement_blocks_new_templates_and_tasks_but_keeps_history(self):
        item = self.create()
        url = "/api/planning/templates/"
        form = dict(title="移交", review=item["id"], revision=1, verified=True,
                    steps=[dict(title="核对文件名", condition="无遗漏", ahead=1)])
        template = self.client.post(url, form).json()
        self.assertEqual(template["reviewValidity"], "valid")
        generate = f"{url}{template['id']}/generate/"
        old = {"due": "2027-01-15"}
        old.update(confirm=True, preview=self.client.post(generate, old).json()["steps"])
        self.assertEqual(self.client.post(generate, old).status_code, 201)
        new = {"due": "2027-01-16"}
        new.update(confirm=True, preview=self.client.post(generate, new).json()["steps"])
        retired = self.edit(item, validity="retired", validation="移交流程已改")
        self.assertEqual(self.client.get(url).json()[0]["reviewValidity"], "retired")
        failed = self.client.post(url, {**form, "revision": retired["revision"]})
        self.assertEqual(failed.status_code, 400)
        self.assertIn("失效", str(failed.json()))
        self.assertTrue(self.client.post(generate, old).json()["existing"])
        blocked = self.client.post(generate, new)
        self.assertEqual(blocked.status_code, 400)
        self.assertIn("失效", str(blocked.json()))
        self.edit(retired, validity="valid", validation="重新核对")
        self.assertEqual(self.client.post(generate, new).status_code, 400)
        self.assertEqual(Task.objects.count(), 1)
        free = self.client.post(url, {**form, "review": None, "method": "独立手填"})
        self.assertEqual(free.status_code, 201)
        self.assertIsNone(free.json()["reviewValidity"])
