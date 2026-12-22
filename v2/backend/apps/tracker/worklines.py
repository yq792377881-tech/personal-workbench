"""按领域编号汇总工作线，所有关联均取自本人已保存的记录。"""
from collections import defaultdict

from django.db.models import Case, OuterRef, Q, Subquery, Value, When
from django.utils import timezone
from rest_framework.decorators import api_view
from rest_framework.response import Response

from apps.attention.models import Attention
from apps.planning.models import Goal
from .brief import STALE_DAYS, follow_up_order, latest_activity, with_activity
from .models import ChangeRecord, Matter, Task
from .serializers import MatterSerializer
from .services import ordered_matters, ordered_tasks, week_bounds


def open_tasks():
    grouped = defaultdict(list)
    tasks = Task.objects.exclude(status=Task.Status.DONE).only(
        "id", "matter_id", "title", "priority", "due_date", "status"
    )
    for task in ordered_tasks(tasks):
        grouped[task.matter_id].append({
            "id": task.pk, "title": task.title, "priority": task.priority,
            "dueDate": task.due_date, "status": task.status,
        })
    return grouped


def week_goals(today):
    grouped = defaultdict(list)
    monday, sunday = week_bounds(today)
    goals = Goal.objects.filter(
        span=Goal.Span.WEEK, status=Goal.Status.ACTIVE, start=monday, end=sunday, matters__isnull=False
    ).order_by("id")
    for link in goals.values("id", "title", "outcome", "matters"):
        grouped[link.pop("matters")].append(link)
    return grouped


def reminders(today):
    grouped = defaultdict(list)
    items = Attention.objects.filter(
        Q(resolved__isnull=True) | Q(review_date__lte=today), comparison__isnull=True
    ).only("id", "matter_id", "title", "kind", "date", "due_date", "review_date", "resolved")
    for item in sorted(items, key=follow_up_order):
        grouped[item.matter_id].append({
            "id": item.pk, "title": item.title, "kind": item.kind,
            "date": item.date, "dueDate": item.due_date, "reviewDate": item.review_date,
            "resolved": item.resolved is not None,
        })
    return grouped


def matters_with_activity(today):
    # 创建领域、完成待办会同时写变更记录，保留原动作的名称。
    change = ChangeRecord.objects.filter(matter_id=OuterRef("pk")).order_by("-created_at", "-id").annotate(
        kind=Case(
            When(field="created", then=Value("创建领域")),
            When(target_type="task", field="status", new_value="done", then=Value("完成待办")),
            default=Value("领域或待办变更"),
        )
    )
    matters = with_activity(Matter.objects.all(), today).annotate(change_kind=Subquery(change.values("kind")[:1]))
    return ordered_matters(matters)


@api_view(["GET"])
def worklines(request):
    today = timezone.localdate()
    tasks = open_tasks()
    goals = week_goals(today)
    follow_ups = reminders(today)
    matters = list(matters_with_activity(today))
    lines = []
    for matter, detail in zip(matters, MatterSerializer(matters, many=True).data):
        last, source = latest_activity(matter)
        kinds = {"created": "创建领域", "change": matter.change_kind, "task": "新建待办",
                 "done": "完成待办", "log": "新增日志"}
        lines.append({
            "matter": detail, "lastDate": last, "lastKind": kinds[source], "inactiveDays": (today - last).days,
            "hasDueWork": matter.has_due_work,
            "tasks": tasks[matter.pk], "goals": goals[matter.pk], "followUps": follow_ups[matter.pk],
        })
    return Response({
        "today": today, "staleDays": STALE_DAYS, "lines": lines,
        "unassigned": {"tasks": len(tasks[None]), "followUps": len(follow_ups[None])},
    })
