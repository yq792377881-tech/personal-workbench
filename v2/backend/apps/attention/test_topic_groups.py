from apps.tracker.models import Task
from apps.tracker.testing import ApiTestCase

from .models import Clue


class TopicGroupTests(ApiTestCase):
    inbox = "/api/attention/inbox/"

    def collect(self, *lines, day="2026-12-16", name="材料"):
        response = self.client.post(self.inbox, {
            "name": name, "sourceDate": day, "content": "\n".join(lines),
        })
        self.assertEqual(response.status_code, 201, response.content)
        self.assertEqual(response.json()["count"], len(lines))
        return list(Clue.objects.filter(source_id=response.json()["id"]).order_by("id").values_list("id", flat=True))

    def groups(self):
        return self.client.get(self.inbox).json()["groups"]

    def decide(self, ids, **fields):
        return self.client.post(f"/api/attention/clues/{ids[0]}/", {
            "action": "create", "clueIds": ids, "title": "核对交接清单", **fields,
        })

    def test_suggestion_keeps_original_evidence_and_waits_for_explicit_selection(self):
        message, = self.collect("[2026-12-16 08:00] 我：我明天核对交接清单。", name="消息")
        minutes, extra = self.collect("我负责周五前核实交接清单。", "我来复核交接清单。", name="纪要")
        data = self.client.get(self.inbox).json()
        self.assertEqual(data["groups"], [[minutes, extra, message]])
        self.assertEqual(self.client.get("/api/attention/summary/").json()["pending"], 1)
        first = data["sources"][0]["clues"][0]
        self.assertEqual((first["topic"], first["title"], first["quote"], first["suggestedDate"]),
                         ("核实交接清单", "周五前核实交接清单", "我负责周五前核实交接清单", "2026-12-18"))
        second = data["sources"][1]["clues"][0]
        self.assertEqual((second["topic"], second["messageDate"], second["suggestedDate"]),
                         ("核对交接清单", "2026-12-16", "2026-12-17"))
        self.assertFalse(Task.objects.exists())
        self.assertEqual(self.decide([minutes, message]).status_code, 400)
        self.assertEqual(Clue.objects.filter(status="pending").count(), 3)
        self.assertEqual(self.decide([minutes, message], dueDate="2026-12-17").status_code, 200)
        task = Task.objects.get()
        self.assertEqual((task.title, str(task.due_date)), ("核对交接清单", "2026-12-17"))
        self.assertEqual(Clue.objects.filter(task=task).count(), 2)
        self.assertEqual(self.groups(), [[extra]])

    def test_only_known_leading_verbs_group(self):
        ids = self.collect("我来汇总交接清单。", "我负责汇集交接清单。", "我来发送交接清单。",
                           "我来发出交接清单。", "我来整理交接清单。", "我来先发送交接清单。", "我来先发出交接清单。")
        self.assertEqual(self.groups(), [ids[:2], ids[2:4], [ids[4]], [ids[5]], [ids[6]]])

    def test_objects_qualifiers_quantities_identifiers_and_periods_must_match(self):
        ids = self.collect("我来核对12月A组2份交接清单。", "我来核实11月A组2份交接清单。",
                           "我来复核12月A组3份交接清单。", "我来核实12月A组2份交接清单初稿。",
                           "我来复核12月A组2份排班清单。", "我来核实12月B组2份交接清单。",
                           "我来核实12月a组2份交接清单。", "我来核实12月A组2份交接清单。")
        self.assertEqual(self.groups(), [[ids[0], ids[-1]], *[[i] for i in ids[1:-1]]])
        self.assertEqual(self.decide(ids[:2]).status_code, 400)
        self.assertFalse(Task.objects.exists())

    def test_ambiguous_scope_short_titles_and_truncated_text_are_not_suggestions(self):
        objects = ["表", "清单", "1234", "合同审批清单", "交接清单是否齐全", "交接清单还未确认",
                   "交接清单不含附件", "交接清单怎么办", "交接清单" * 80]
        ids = self.collect(*(f"我来{verb}{obj}。" for obj in objects for verb in ("核对", "复核")))
        self.assertEqual(self.groups(), [[i] for i in ids])

    def test_month_and_year_boundaries_never_use_an_undated_clue_as_bridge(self):
        december, = self.collect("我来核对交接清单。", day="2026-12-16")
        november, = self.collect("我来核实交接清单。", day="2026-11-30")
        previous, = self.collect("我来复核交接清单。", day="2025-12-12")
        unknown, partial = self.collect("我来复核交接清单。", "我来核实交接清单，截止12月20日。", day=None)
        self.assertEqual(self.groups(), [[unknown], [partial], [previous], [november], [december]])
        for other in [previous, november]:
            self.assertEqual(self.decide([december, other], dueDate="2026-12-18").status_code, 400)
        self.assertEqual(Clue.objects.filter(status="pending").count(), 5)

    def test_resolved_deadline_not_import_month_determines_group(self):
        ids = self.collect("我来核对交接清单，截止2027-01-02。", "我来核实交接清单，截止2026-12-31。",
                           "我来复核交接清单，截止2027-01-03。")
        self.assertEqual(self.groups(), [[ids[0], ids[2]], [ids[1]]])

    def test_invalid_dates_and_different_times_do_not_lose_qualifiers(self):
        ids = self.collect("我来核对交接清单，截止2026-02-31。", "我来核实交接清单，截止2026-12-31。",
                           "我来核实交接清单，明天上午8:30前。", "我来复核交接清单，明天下午8:30前。")
        self.assertEqual(self.groups(), [[i] for i in ids])
