"""待办的个人提醒和成果独立于排期、重复规则及自动周报。"""
from django.db import IntegrityError, OperationalError, transaction
from django.shortcuts import get_object_or_404
from django.utils import timezone
from rest_framework import serializers
from rest_framework.decorators import api_view
from rest_framework.response import Response

from .dependencies import valid_id
from .services import iso_datetime
from .models import Task, TaskOutcome, TaskReminder


class Revision(serializers.IntegerField):
    def to_internal_value(self, data):
        if type(data) is not int:
            raise serializers.ValidationError("缺少有效的整数版本。")
        return super().to_internal_value(data)


class Versioned(serializers.Serializer):
    revision = Revision(min_value=0, max_value=2147483646)
    updatedAt = serializers.DateTimeField()


class ReminderFields(Versioned):
    at = serializers.DateTimeField(allow_null=True)

    def validate_at(self, value):
        if value is not None and value <= timezone.now():
            raise serializers.ValidationError("请选择将来的提醒时间。")
        return value


class OutcomeFields(Versioned):
    result = serializers.CharField(max_length=1000)
    evidence = serializers.CharField(max_length=500, allow_blank=True)


def describe(task, row, model):
    fields = dict(taskId=task.id, title=task.title, updatedAt=iso_datetime(task.updated_at), revision=row.revision if row else 0)
    if model == TaskReminder:
        return {**fields, "at": iso_datetime(row.at) if row else None}
    return {
        **fields, "result": row.result if row else "", "evidence": row.evidence if row else "",
        "previous": bool(row and row.completed != task.done_at),
    }


@api_view(["GET"])
def reminders(request):
    rows = TaskReminder.objects.filter(at__isnull=False).exclude(
        task__status=Task.Status.DONE
    ).order_by("at", "task_id").select_related("task")
    return Response({"results": [describe(row.task, row, TaskReminder) for row in rows], "now": iso_datetime(timezone.now())})


def conflict():
    return Response({"detail": "记录已变更，请重新打开核对。已保存的内容未被覆盖。"}, status=409)


def handle(request, pk, model, serializer):
    if not valid_id(pk):
        return Response({"detail": "待办编号无效。"}, status=400)
    try:
        with transaction.atomic():
            task = get_object_or_404(Task, pk=pk)
            row = model.objects.filter(task=task).first()
            if model == TaskReminder and task.status == Task.Status.DONE:
                return Response({"detail": "待办已完成，无需设置提醒。"}, status=409)
            if model == TaskOutcome and task.status != Task.Status.DONE:
                return Response({"detail": "待办尚未完成，请完成后再记录成果。"}, status=409)
            if request.method == "PUT":
                payload = serializer(data=request.data)
                payload.is_valid(raise_exception=True)
                values = dict(payload.validated_data)
                revision = values.pop("revision")
                if values.pop("updatedAt") != task.updated_at or revision != (row.revision if row else 0):
                    return conflict()
                if model == TaskOutcome:
                    values["completed"] = task.done_at
                row, _ = model.objects.update_or_create(task=task, defaults={**values, "revision": revision+1})
            return Response(describe(task, row, model))
    except IntegrityError:
        return conflict()
    except OperationalError as error:
        if "locked" not in str(error).lower():
            raise
        return conflict()


@api_view(["GET", "PUT"])
def reminder(request, pk):
    return handle(request, pk, TaskReminder, ReminderFields)


@api_view(["GET", "PUT"])
def outcome(request, pk):
    return handle(request, pk, TaskOutcome, OutcomeFields)
