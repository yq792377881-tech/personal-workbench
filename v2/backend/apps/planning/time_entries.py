"""手工登记的整分钟投入。计划时段、预计用时和任务状态不随之变化。"""
from django.db import IntegrityError, OperationalError, transaction
from django.shortcuts import get_object_or_404
from django.utils import timezone
from rest_framework import serializers
from rest_framework.decorators import api_view
from rest_framework.response import Response

from apps.tracker.models import Task
from .calendar import check, clock
from .goals import CalendarDate, Conflict, MAX_ID, PositiveInt
from .models import TimeEntry


class Minute(serializers.IntegerField):
    def to_internal_value(self, data):
        if type(data) is not int:
            self.fail("invalid")
        return super().to_internal_value(data)


class Version(serializers.Serializer):
    revision = PositiveInt()


class Interval(serializers.Serializer):
    day = CalendarDate()
    start = Minute(min_value=0, max_value=1439)
    end = Minute(min_value=1, max_value=1440)
    note = serializers.CharField(max_length=500, allow_blank=True, required=False)

    def validate_note(self, value):
        check(isinstance(self.initial_data["note"], str), "备注请使用文字。")
        return value

    def validate(self, data):
        now = timezone.localtime()
        check(data["start"] < data["end"], "结束时间必须晚于开始时间，跨日请分开记录。")
        check(data["day"].year >= 1900, "请从 1900 年起选择日期。")
        check((data["day"], data["end"]) <= (now.date(), now.hour * 60 + now.minute),
              "只能记录截至当前分钟已发生的投入。")
        return data


class NewEntry(Interval):
    task = PositiveInt()


class EditEntry(Interval, Version):
    task = PositiveInt(required=False, allow_null=True)


def payload(entry):
    return dict(id=entry.pk, task=entry.task_id, title=entry.title, day=entry.day, start=entry.start,
                end=entry.end, note=entry.note, revision=entry.revision)


def save(request, pk=None):
    form = {"POST": NewEntry, "PUT": EditEntry, "DELETE": Version}[request.method](data=request.data)
    form.is_valid(raise_exception=True)
    fields = form.validated_data
    entry = None
    if pk is not None:
        check(0 < pk <= MAX_ID, "工时编号无效。")
        entry = get_object_or_404(TimeEntry, pk=pk)
        if fields.pop("revision") != entry.revision:
            raise Conflict("工时记录或关联待办已变化，请刷新后核对。")
        current = TimeEntry.objects.filter(pk=pk, revision=entry.revision)
        if request.method == "DELETE":
            if not current.delete()[0]:
                raise Conflict("工时已变化，请刷新后核对。")
            return Response(status=204)
        check(fields.pop("task", entry.task_id) == entry.task_id, "工时不能转移到其他待办。")
    else:
        task = Task.objects.filter(pk=fields.pop("task")).first()
        check(task, "待办已不存在，请重新选择。")
        fields.setdefault("note", "")

    # SQLite 事务内读取重叠区间并写入。另一写者抢先提交时，旧快照写入会失败。
    overlap = TimeEntry.objects.filter(day=fields["day"], start__lt=fields["end"],
                                       end__gt=fields["start"]).exclude(pk=pk).order_by("start").first()
    if overlap:
        if not entry and overlap.task_id == task.pk and all(getattr(overlap, k) == v for k, v in fields.items()):
            return Response(payload(overlap))
        raise Conflict(f"与 {overlap.day} {clock(overlap.start)}–{clock(overlap.end)} "
                       f"的工时记录 #{overlap.pk} 重叠，请核对时段。")

    if entry:
        if not current.update(**fields, updated=timezone.now(), revision=entry.revision + 1):
            raise Conflict("工时已变化，请刷新后核对。")
        entry.refresh_from_db()
        return Response(payload(entry))
    created = TimeEntry.objects.create(task=task, title=task.title, **fields)
    return Response(payload(created), status=201)


def write(request, pk=None):
    try:
        with transaction.atomic():
            return save(request, pk)
    except OperationalError as exc:
        if "locked" not in str(exc).lower():
            raise
        raise Conflict("正在保存其他记录，请刷新后重新核对。") from exc
    except IntegrityError as exc:
        if "UNIQUE constraint failed: planning_timeentry." not in str(exc):
            raise
        raise Conflict("该时段已有工时，请刷新后重新核对。") from exc


@api_view(["GET", "POST"])
def time_entries(request):
    if request.method == "POST":
        return write(request)
    now = timezone.localtime()
    rows = TimeEntry.objects.order_by("-day", "-start")
    return Response(dict(today=now.date(), now=now.strftime("%H:%M"), entries=[payload(e) for e in rows]))


@api_view(["PUT", "DELETE"])
def time_entry(request, pk):
    return write(request, pk)
