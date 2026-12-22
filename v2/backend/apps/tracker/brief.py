"""晨间简报只读现有记录，不改动排程、跟进或工作领域。"""
from datetime import date, timedelta

from django.db.models import Count, Exists, Max, OuterRef, Q, Subquery
from django.utils import timezone
from rest_framework.decorators import api_view
from rest_framework.response import Response

from apps.attention.models import Attention
from apps.planning.calendar import clock
from .models import ChangeRecord, Matter, Task, WorkLog
from .services import ordered_matters, ordered_tasks

STALE_DAYS = 7


def unfinished(yesterday):
    tasks = Task.objects.exclude(status=Task.Status.DONE).filter(
        Q(due_date=yesterday) | Q(planned_date=yesterday) | Q(slot__date=yesterday) | Q(checkpoint__paused=True)
    )
    # 每条待办只有一个当前时段和一个暂停位置，同时命中两个条件也只列一次。
    rows = ordered_tasks(tasks).values(
        "id", "due_date", "planned_date", "slot__date", "slot__start",
        "checkpoint__paused", "checkpoint__next_step", "checkpoint__updated_at",
    )
    carry = []
    paused = []
    for row in rows:
        if row["checkpoint__paused"]:
            paused.append((row["checkpoint__updated_at"], row["id"], row["checkpoint__next_step"]))
        reasons = []
        if row["due_date"] == yesterday:
            reasons.append("昨日到期")
        # 已重新排到今天或以后时，旧执行日、旧时段都不再算遗留。硬截止独立判断。
        moved = any(day and day > yesterday for day in (row["planned_date"], row["slot__date"]))
        if not moved and row["planned_date"] == yesterday:
            reasons.append("原定昨日执行")
        if not moved and row["slot__date"] == yesterday:
            reasons.append(f"昨日安排在 {clock(row['slot__start'])}")
        if reasons:
            carry.append({
                "task": row["id"],
                "reason": "，".join(reasons),
                "next": row["checkpoint__next_step"] if row["checkpoint__paused"] else "",
            })
    # 昨日遗留保留待办排序。暂停工作按最近更新时间、待办编号倒序。
    paused.sort(reverse=True)
    return carry, [{"task": task_id, "next": step} for _, task_id, step in paused]


def follow_up_order(item):
    if item.resolved:
        return item.review_date, item.id
    days = (day for day in (item.date, item.due_date) if day)
    return min(days, default=date.max), item.id


def excerpt(item):
    if item.comparison_id:
        return ""
    text = (item.conclusion if item.resolved else "") or item.reason
    if not item.resolved and item.kind == Attention.Kind.DECISION:
        # 方案和原始引用保留在决策详情中。简报只列判断摘要，避免展示区段标记。
        original, marker, _ = text.partition("【个人方案比较 · v1】")
        if marker:
            text = "已比较方案，查看决策详情" + (" · " + original if original.strip() else "")
    text = " ".join(text.split())
    return text if len(text) <= 120 else text[:119] + "…"


def follow_ups(today):
    pending = Q(date__lte=today) | Q(due_date__lte=today)
    items = Attention.objects.filter(
        (Q(resolved__isnull=True) & pending) | Q(resolved__isnull=False, review_date__lte=today)
    ).defer("improvement", "criterion")
    return [
        {
            "id": item.id, "title": item.title, "kind": item.kind,
            "date": item.date, "dueDate": item.due_date, "reviewDate": item.review_date,
            "resolved": item.resolved is not None, "reason": excerpt(item),
        }
        for item in sorted(items, key=follow_up_order)
    ]


def latest(model, field="created_at"):
    # 与 services.last_activity_at 口径一致。分表聚合，避免日志、待办与变更互相乘积。
    times = model.objects.filter(matter_id=OuterRef("pk")).values("matter_id").annotate(stamp=Max(field))
    return Subquery(times.values("stamp"))


def with_activity(matters, today):
    # 与风险检查一致，执行日和时段有分歧时，保留较新的安排。硬截止不会被改排延后。
    scheduled = (Q(planned_date__lte=today) | Q(slot__date__lte=today)) & ~(
        Q(planned_date__gt=today) | Q(slot__date__gt=today)
    )
    due = Task.objects.filter(matter_id=OuterRef("pk")).exclude(status=Task.Status.DONE).filter(
        Q(due_date__lte=today) | scheduled
    )
    return matters.annotate(
        has_due_work=Exists(due),
        change=latest(ChangeRecord), log=latest(WorkLog), task=latest(Task), done=latest(Task, "done_at")
    )


def latest_activity(matter):
    stamps = {"done": matter.done, "log": matter.log, "change": matter.change,
              "task": matter.task, "created": matter.created_at}
    key = max((key for key, stamp in stamps.items() if stamp is not None), key=stamps.get)
    return timezone.localdate(stamps[key]), key


def stale_matters(today):
    active = with_activity(Matter.objects.filter(status=Matter.Status.ACTIVE), today).filter(has_due_work=True).only(
        "id", "title", "created_at", "next_step"
    )
    result = []
    for matter in ordered_matters(active):
        last, _ = latest_activity(matter)
        days = (today - last).days
        if days > STALE_DAYS:
            result.append({"id": matter.id, "title": matter.title, "days": days, "next": matter.next_step})
    return result


@api_view(["GET"])
def brief(request):
    today = timezone.localdate()
    yesterday = today - timedelta(days=1)
    carry, paused = unfinished(yesterday)
    completed = Task.objects.filter(status=Task.Status.DONE).aggregate(
        total=Count("id"), today=Count("id", filter=Q(done_at__date=today)),
    )
    return Response({
        "today": today,
        "completedToday": completed["today"],
        "hasCompletedTasks": completed["total"] > 0,
        "yesterday": yesterday,
        "carry": carry,
        "paused": paused,
        "followUps": follow_ups(today),
        "stale": stale_matters(today),
        "staleDays": STALE_DAYS,
    })
