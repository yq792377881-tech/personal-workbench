import io
import json
import tempfile
from contextlib import redirect_stderr, redirect_stdout

from django.test import TestCase

from . import wb
from .testing import at, frozen_now


class CliTests(TestCase):
    def run_wb(self, *argv):
        out, err = io.StringIO(), io.StringIO()
        with redirect_stdout(out), redirect_stderr(err):
            code = wb.main(list(argv))
        return code, out.getvalue(), err.getvalue()

    def ok_json(self, *argv):
        code, out, err = self.run_wb(*argv)
        self.assertEqual(code, 0, err)
        return json.loads(out)

    def refused(self, *argv):
        code, out, err = self.run_wb(*argv)
        self.assertEqual(code, 1, (out, err))
        return err.strip()

    def write_file(self, text: str) -> str:
        handle = tempfile.NamedTemporaryFile("w", suffix=".md", delete=False, encoding="utf-8")
        handle.write(text)
        handle.close()
        return handle.name

    def test_info_lists_options_and_counts(self):
        self.ok_json("matter", "add", "--title", "交付时效整改", "--status", "active")
        data = self.ok_json("info")
        self.assertEqual(data["matterStatuses"][0], {"value": "not_started", "label": "待启动"})
        self.assertEqual(data["counts"]["matters"], 1)
        self.assertEqual(data["counts"]["tasks"], 0)

    def test_matter_add_show_and_update(self):
        created = self.ok_json(
            "matter", "add", "--title", "交付时效整改", "--status", "active", "--priority", "high", "--next-step", "出整改方案"
        )
        self.assertEqual(created["status"], "created")
        matter = created["matter"]
        self.assertEqual((matter["number"], matter["status"], matter["nextStep"]), (1, "active", "出整改方案"))
        updated = self.ok_json("matter", "update", str(matter["id"]), "--risk", "已向人力资源部反馈", "--next-week-plan", "汇总数据")
        self.assertTrue(updated["matter"]["riskOpen"])
        shown = self.ok_json("matter", "show", str(matter["id"]))
        self.assertEqual(shown["matter"]["risk"], "已向人力资源部反馈")
        self.assertEqual(shown["matter"]["nextWeekPlan"], "汇总数据")
        texts = [entry["text"] for entry in shown["timeline"] if entry["kind"] == "change"]
        self.assertIn("问题与风险 已修改", texts)

    def test_task_add_dedupes_open_duplicates(self):
        first = self.ok_json("task", "add", "--title", "提交 12 月成本分析", "--due", "2026-12-20")
        self.assertEqual(first["status"], "created")
        again = self.ok_json("task", "add", "--title", "提交 12 月成本分析", "--due", "2026-12-20")
        self.assertEqual(again["status"], "existing")
        self.assertEqual(again["task"]["id"], first["task"]["id"])
        self.assertEqual(len(self.ok_json("task", "list", "--filter", "all")["tasks"]), 1)

    def test_task_lists_can_be_filtered(self):
        matter = self.ok_json("matter", "add", "--title", "整改")["matter"]
        self.ok_json("task", "add", "--title", "带事项的", "--matter", str(matter["id"]))
        with frozen_now(at("2026-12-16T09:00:00+08:00")):
            self.ok_json("task", "add", "--title", "今天的", "--due", "2026-12-16")
            self.ok_json("task", "add", "--title", "逾期的", "--due", "2026-12-14")
            today = self.ok_json("task", "list", "--filter", "today")
            overdue = self.ok_json("task", "list", "--filter", "overdue")
            by_matter = self.ok_json("task", "list", "--filter", "all", "--matter", str(matter["id"]))
        self.assertEqual([task["title"] for task in today["tasks"]], ["今天的"])
        self.assertEqual([task["title"] for task in overdue["tasks"]], ["逾期的"])
        self.assertEqual([task["title"] for task in by_matter["tasks"]], ["带事项的"])

    def test_completing_a_repeating_task_returns_the_next_one(self):
        created = self.ok_json("task", "add", "--title", "每周质量巡检", "--due", "2026-12-11", "--repeat", "weekly")
        with frozen_now(at("2026-12-11T16:00:00+08:00")):
            updated = self.ok_json("task", "update", str(created["task"]["id"]), "--done")
        self.assertEqual(updated["task"]["status"], "done")
        self.assertEqual((updated["next"]["dueDate"], updated["next"]["status"]), ("2026-12-18", "todo"))

    def test_invalid_repeat_is_refused_with_a_stable_code(self):
        self.assertIn("wb task add: invalid-repeat:", self.refused("task", "add", "--title", "每周巡检", "--repeat", "weekly"))
        self.assertEqual(self.ok_json("task", "list", "--filter", "all")["tasks"], [])
        created = self.ok_json("task", "add", "--title", "每周巡检", "--due", "2026-12-18")
        self.assertIn(
            "invalid-repeat",
            self.refused("task", "update", str(created["task"]["id"]), "--repeat", "weekly", "--due", "none"),
        )

    def test_unknown_references_are_refused(self):
        self.assertIn("wb task add: unknown-matter:", self.refused("task", "add", "--title", "x", "--matter", "999"))
        self.assertIn("wb log update: unknown-log:", self.refused("log", "update", "999", "--text", "x"))
        self.assertIn("wb task update: unknown-task:", self.refused("task", "update", "999", "--done"))

    def test_logs_add_list_and_update(self):
        matter = self.ok_json("matter", "add", "--title", "整改")["matter"]
        first = self.ok_json("log", "add", "--text", "交付时效会", "--date", "2026-12-16", "--matter", str(matter["id"]))
        self.assertEqual(first["status"], "created")
        self.ok_json("log", "add", "--text", "零散想法")
        unassigned = self.ok_json("log", "list", "--matter", "unassigned")
        self.assertEqual([log["content"] for log in unassigned["logs"]], ["零散想法"])
        self.assertEqual(len(self.ok_json("log", "list", "--q", "时效")["logs"]), 1)
        moved = self.ok_json("log", "update", str(unassigned["logs"][0]["id"]), "--matter", str(matter["id"]))
        self.assertEqual(moved["log"]["matter"]["id"], matter["id"])
        self.assertEqual(self.ok_json("log", "list", "--matter", "unassigned")["logs"], [])

    def test_matter_list_stale_days(self):
        with frozen_now(at("2026-12-01T09:00:00+08:00")):
            old = self.ok_json("matter", "add", "--title", "很久没动的事", "--status", "active")["matter"]
        with frozen_now(at("2026-12-15T09:00:00+08:00")):
            self.ok_json("matter", "add", "--title", "刚建的事", "--status", "active")
        with frozen_now(at("2026-12-16T09:00:00+08:00")):
            stale = self.ok_json("matter", "list", "--stale-days", "7")
        self.assertEqual([matter["id"] for matter in stale["matters"]], [old["id"]])
        self.assertIn("lastActivityAt", stale["matters"][0])

    def test_report_draft_is_plain_text(self):
        code, out, err = self.run_wb("report", "draft", "--week", "2026-W51")
        self.assertEqual(code, 0, err)
        self.assertTrue(out.startswith("实验室运营周报（12-14 ~ 12-20）"))
        self.assertIn("一、本周完成", out)

    def test_report_show_save_and_stale_revision(self):
        shown = self.ok_json("report", "show", "--week", "2026-W51")
        self.assertEqual((shown["report"]["exists"], shown["report"]["revision"]), (False, 0))
        path = self.write_file(
            "2026-W51 周报\n\n一、本周完成\n1. 做完一件事\n\n二、进行中\n无\n\n三、问题与风险\n无\n\n四、下周计划\n1. 下周的事\n"
        )
        saved = self.ok_json("report", "save", "--week", "2026-W51", "--file", path, "--revision", "0")
        self.assertEqual(saved["report"]["revision"], 1)
        self.assertEqual(saved["report"]["title"], "2026-W51 周报")
        self.assertEqual(saved["report"]["sections"]["done"], "1. 做完一件事")
        self.assertEqual(saved["report"]["sections"]["ongoing"], "")
        self.assertIn(
            "wb report save: stale-report:",
            self.refused("report", "save", "--week", "2026-W51", "--file", path, "--revision", "0"),
        )
        again = self.ok_json("report", "show", "--week", "2026-W51")
        self.assertEqual(again["report"]["revision"], 1)
        self.assertEqual(again["report"]["sections"]["done"], "1. 做完一件事")

    def test_report_save_rejects_a_file_without_the_four_headings(self):
        path = self.write_file("随便写点东西")
        code, out, err = self.run_wb("report", "save", "--week", "2026-W51", "--file", path, "--revision", "0")
        self.assertEqual(code, 2, (out, err))
        self.assertIn("invalid-input", err)
        self.assertFalse(self.ok_json("report", "show", "--week", "2026-W51")["report"]["exists"])

    def test_usage_errors_exit_with_code_two(self):
        self.assertEqual(self.run_wb("task", "delete", "1")[0], 2)
        self.assertEqual(self.run_wb("task", "add")[0], 2)
        self.assertEqual(self.run_wb("report", "save", "--week", "2026-W51")[0], 2)
