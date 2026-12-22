"""仅回放可核对的日内事件。排期、实际工时、变更时间分别取自原记录。"""
from datetime import datetime, time, timedelta

from django.db import transaction
from django.db.models import Q
from django.utils import timezone
from rest_framework import serializers
from rest_framework.decorators import api_view
from rest_framework.response import Response

from apps.tracker.models import Task
from .calendar import check, clock
from .models import Change, Slot, TimeEntry


def moment(value):
    return timezone.localtime(value).strftime("%H:%M")


@api_view(["GET"])
@transaction.atomic
def replay(request):
    day = serializers.DateField().run_validation(request.query_params.get("date"))
    check(day.year >= 1900 and day <= timezone.localdate(), "只能回顾今天或之前的日期。")
    start = timezone.make_aware(datetime.combine(day, time.min))
    end = start + timedelta(days=1)
    events = []
    planned = 0
    actual = None
    assigned = set()
    for slot in Slot.objects.filter(date=day).select_related("task").order_by("start", "pk"):
        if slot.task_id:
            assigned.add(slot.task_id)
            planned += slot.end - slot.start
        events.append(dict(kind="plan" if slot.task_id else "fixed", title=slot.task.title if slot.task_id else slot.title,
                           time=clock(slot.start), end=clock(slot.end), source=f"排期 #{slot.id}"))
    for entry in TimeEntry.objects.filter(day=day).defer("note").order_by("start", "pk"):
        actual = (actual or 0) + entry.end - entry.start
        events.append(dict(kind="actual", title=entry.title, time=clock(entry.start),
                           end=clock(entry.end), source=f"工时 #{entry.id}"))
    added = Q(created_at__gte=start, created_at__lt=end)
    finished = Q(status=Task.Status.DONE, done_at__gte=start, done_at__lt=end)
    open_targets = Q(due_date=day) | Q(planned_date=day) | Q(pk__in=assigned)
    pending = []
    for task in Task.objects.filter(added | finished | open_targets).only(
        "title", "created_at", "done_at", "status", "due_date", "planned_date"
    ).order_by("pk"):
        info = dict(title=task.title, source=f"待办 #{task.id}")
        if start <= task.created_at < end:
            events.append(dict(kind="created", time=moment(task.created_at), **info))
        if task.status == Task.Status.DONE:
            if task.done_at and start <= task.done_at < end:
                events.append(dict(kind="done", time=moment(task.done_at), **info))
        elif task.pk in assigned or task.planned_date == day or task.due_date == day:
            pending.append(info)
    changes = Change.objects.filter(created__gte=start, created__lt=end).order_by("created", "pk")
    for change in changes:
        old_by_task = {s["task_id"]: s for s in change.before}
        for move in change.after:
            old = old_by_task.get(move["taskId"])
            previous = (f'{old["date"]} {clock(old["start"])}–{clock(old["end"])}' if old else "未排期")
            target = f'{move["date"]} {move["start"]}–{move["end"]}'
            if previous == target:
                continue
            events.append(dict(kind="moved" if old else "placed", title=move["title"],
                               source=f'排程 #{change.pk} / 待办 #{move["taskId"]}', time=moment(change.created),
                               detail=f"{previous} → {target}" + (" · 已撤销" if change.reversed else "")))
    events.sort(key=lambda event: event["time"])
    return Response(dict(date=day, events=events, planned=planned, actual=actual, pending=pending))
