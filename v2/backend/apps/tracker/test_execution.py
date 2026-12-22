from datetime import date

from apps.attention.models import Attention, Meeting
from apps.planning.calendar import Calendar
from apps.planning.models import Estimate, Goal, Slot, WorkDay
from .brief import unfinished
from .models import Project, Task, TaskOutcome
from .testing import ApiTestCase, at, frozen_now

DAY = date(2026, 12, 16)
NEXT = date(2026, 12, 17)


class ExecutionTests(ApiTestCase):
    def test_one_date_does_not_change_the_other_or_reschedule(self):
        task, _ = self.create_task("交接核对", plannedDate=str(DAY), dueDate=str(NEXT))
        self.assertEqual(task["plannedDate"], str(DAY))
        path = f"/api/tasks/{task['id']}/"
        booked = Slot.objects.create(task_id=task["id"], date=DAY, start=610, end=670, locked=True)
        saved = self.client.patch(path, {"plannedDate": "2026-12-18", "expectedUpdatedAt": task["updatedAt"]})
        self.assertEqual(saved.status_code, 200)
        self.assertEqual(saved.json()["dueDate"], str(NEXT))
        booked.refresh_from_db()
        self.assertEqual((booked.date, booked.start, booked.end, booked.locked), (DAY,610,670,True))
        self.assertEqual(self.client.patch(path, {"status":"done","expectedUpdatedAt":task["updatedAt"]}).status_code,409)
        self.assertEqual(self.client.patch(path, {"plannedDate":"2026-02-30"}).status_code,400)
        self.assertIsNone(self.client.patch(path, {"plannedDate":None}).json()["plannedDate"])

    def test_planning_prefers_execution_date_within_deadline(self):
        with frozen_now(at("2026-12-16T08:00:00+08:00")):
            task = Task.objects.create(title="交接核对", planned_date=NEXT, due_date=NEXT)
            Estimate.objects.create(task=task, minutes=30)
            for day in [DAY,NEXT]:
                WorkDay.objects.create(date=day,start=540,end=660)
            self.assertEqual(Calendar(DAY).suggest([task.pk],DAY)["moves"][0]["date"],str(NEXT))
            task.due_date=DAY
            task.save()
            self.assertEqual(Calendar(DAY).suggest([task.pk],DAY)["moves"][0]["date"],str(DAY))
            self.assertFalse(Slot.objects.exists())

    def test_repeat_and_recycle(self):
        task, _ = self.create_task("交接核对", plannedDate=str(DAY), dueDate=str(NEXT), repeat="weekly")
        path = f"/api/tasks/{task['id']}/"
        self.assertEqual(self.client.patch(path, {"status":"done"}).status_code,200)
        self.assertIsNone(Task.objects.get(previous_occurrence_id=task["id"]).planned_date)
        self.assertEqual(self.client.delete(path).status_code,204)
        pk=self.client.get("/api/recycle/").json()["results"][0]["id"]
        self.assertEqual(self.client.post(f"/api/recycle/{pk}/restore/",{}).status_code,200)
        self.assertEqual(self.client.get(path).json()["plannedDate"],str(DAY))

    def test_brief_and_review_reference_same_execution(self):
        task=Task.objects.create(title="核对交接",planned_date=DAY)
        carry,_=unfinished(DAY)
        self.assertEqual([(r["task"],r["reason"]) for r in carry],[(task.id,"原定昨日执行")])
        review=self.client.get("/api/retrospective/", {"date":str(DAY),"span":"day"}).json()
        rows=[r for r in review["rows"] if r.get("task")==task.id]
        self.assertEqual(len(rows),1)
        self.assertIn("执行日 2026-12-16", rows[0]["detail"])

    def test_search_links_to_source_objects_without_exposing_notes(self):
        project=Project.objects.create(title="交接项目")
        project.milestones.create(title="交接阶段一")
        Goal.objects.create(title="交接目标", outcome="交付", start=DAY,end=NEXT,span="week")
        Meeting.objects.create(series="例会",day=DAY,minutes="隐藏",decisions="交接日期")
        Attention.objects.create(kind="waiting",title="交接反馈",reason="隐藏")
        task=Task.objects.create(title="核对记录",status="done",done_at=at("2026-12-16T13:00:00+08:00"))
        TaskOutcome.objects.create(task=task,completed=task.done_at,result="交接完成",evidence="隐藏")
        data=self.client.get("/api/search/",{"q":"交接","related":"1"}).json()["related"]
        self.assertSetEqual({row["kind"] for row in data},{"project","milestone","goal","follow","meeting","outcome"})
        self.assertNotIn("隐藏",str(data))
        self.assertNotIn("related", self.client.get("/api/search/",{"q":"交接"}).json())
