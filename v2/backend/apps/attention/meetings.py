from django.db import IntegrityError, transaction
from django.db.models import F
from django.utils import timezone
from rest_framework import serializers
from rest_framework.decorators import api_view
from rest_framework.response import Response

from apps.tracker.models import Task

from .inbox import scan
from .models import Attention, Meeting
from .signal_text import signal_count


class MeetingInput(serializers.Serializer):
    series = serializers.CharField(max_length=120)
    day = serializers.DateField()
    minutes = serializers.CharField(trim_whitespace=False, max_length=100000, allow_blank=True, default="")
    decisions = serializers.CharField(max_length=20000, allow_blank=True, default="")
    progress = serializers.CharField(max_length=20000, allow_blank=True, default="")
    nextAgenda = serializers.CharField(source="next_agenda", max_length=20000, allow_blank=True, default="")
    tasks = serializers.PrimaryKeyRelatedField(many=True, queryset=Task.objects.all(), default=list)
    items = serializers.PrimaryKeyRelatedField(many=True, queryset=Attention.objects.all(), default=list)
    revision = serializers.IntegerField(min_value=0, required=False)


def describe(meeting):
    clues = [clue for source in meeting.sources.all() for clue in source.clues.all()]
    return {
        "id": meeting.id, "series": meeting.series, "day": meeting.day,
        "minutes": meeting.minutes, "decisions": meeting.decisions, "progress": meeting.progress,
        "nextAgenda": meeting.next_agenda, "revision": meeting.revision,
        "tasks": [task.pk for task in meeting.tasks.all()],
        "items": [item.pk for item in meeting.items.all()],
        "linked": sorted({clue.task_id for clue in clues if clue.task_id}),
        "pending": sum(clue.status == "pending" for clue in clues),
    }


@api_view(["GET", "POST", "PUT"])
def meetings(request, pk=None):
    if request.method == "GET" and pk is None:
        records = Meeting.objects.prefetch_related("tasks", "items", "sources__clues").order_by("-day", "-id")
        return Response({"meetings": [describe(m) for m in records], "today": timezone.localdate()})
    if (request.method, pk is None) not in (("POST", True), ("PUT", False)):
        return Response(status=405)

    payload = MeetingInput(data=request.data)
    payload.is_valid(raise_exception=True)
    values = dict(payload.validated_data)
    revision = values.pop("revision", None)
    tasks = values.pop("tasks")
    items = values.pop("items")
    try:
        with transaction.atomic():
            if pk is None:
                meeting = Meeting.objects.create(**values)
            else:
                # 保留首次登记的系列和日期，避免把既有会议证据挪给其他场次。
                changed = Meeting.objects.filter(
                    pk=pk, series=values["series"], day=values["day"], revision=revision,
                ).update(**values, revision=F("revision") + 1)
                if not changed:
                    return Response({"detail": "会议版本已变化，请重新打开原会议。"}, status=409)
                meeting = Meeting.objects.get(pk=pk)
            meeting.tasks.set(tasks)
            meeting.items.set(items)
    except IntegrityError:
        return Response({"detail": "同系列当天已有会议，请在原会议中补充。"}, status=409)
    return Response(describe(meeting), status=201 if pk is None else 200)


@api_view(["POST"])
@transaction.atomic
def check_minutes(request, pk):
    meeting = Meeting.objects.filter(pk=pk).first()
    if not meeting or request.data.get("revision") != meeting.revision:
        return Response({"detail": "会议版本已变化，请刷新后再试。"}, status=409)
    if not meeting.minutes.strip():
        return Response({"detail": "请先填写会议纪要原文。"}, status=400)
    source, created, count = scan(
        f"meeting:{meeting.pk}", f"{meeting.series} · {meeting.day}",
        meeting.minutes.replace("\r\n", "\n").replace("\r", "\n"),
        source_date=meeting.day,
    )
    meeting.sources.add(source)
    result = {"created": created, "count": count}
    if request.query_params.get("includeSignals") == "1":
        result.update(id=source.pk, signalCount=signal_count(source))
    return Response(result)
