"""保存直接前置关系。后续关系和能否开始始终依据当前记录计算。"""
from collections import defaultdict
from hashlib import sha256

from django.db import OperationalError, transaction
from django.shortcuts import get_object_or_404
from rest_framework.decorators import api_view
from rest_framework.exceptions import ValidationError
from rest_framework.response import Response

from .models import Task, TaskDependency
from .serializers import task_link
from .services import record_change


def valid_id(value):
    return type(value) is int and 0 < value <= 2**63 - 1


def snapshot(task):
    # 从当前任务沿后续边走一次，排除所有会形成环的候选。迭代处理长链。
    after = defaultdict(set)
    before = set()
    for dest, source in TaskDependency.objects.values_list("task_id", "prerequisite_id"):
        after[source].add(dest)
        if dest == task.pk:
            before.add(source)
    excluded = set()
    stack = [task.pk]
    while stack:
        node = stack.pop()
        if node not in excluded:
            excluded.add(node)
            stack.extend(after[node] - excluded)
    rows = {t.id: task_link(t) for t in Task.objects.only("id", "title", "status", "due_date").order_by("id")}
    data = dict(
        id=task.pk, status=task.status,
        prerequisites=[rows[key] for key in sorted(before)],
        dependents=[rows[key] for key in sorted(after[task.pk])],
        options=[row for key, row in rows.items() if key not in excluded],
    )
    data["revision"] = sha256(repr((task.updated_at, data)).encode()).hexdigest()
    return data


def replace(task, current, body):
    if not isinstance(body, dict) or set(body) != {"revision", "ids"}:
        raise ValidationError({"detail": "请提交当前版本和前置待办列表。"})
    if body["revision"] != current["revision"]:
        return Response({"detail": "待办或前置关系已变化，请重新载入后核对。"}, status=409)
    if task.status == Task.Status.DONE:
        raise ValidationError({"detail": "已完成的待办不能修改前置关系。"})
    ids = body["ids"]
    if not isinstance(ids, list) or not all(valid_id(i) for i in ids):
        raise ValidationError({"detail": "前置待办须使用有效的整数编号。"})
    selected = set(ids)
    if len(selected) != len(ids):
        raise ValidationError({"detail": "请勿重复选择同一条前置待办。"})
    if task.pk in selected:
        raise ValidationError({"detail": "待办不能依赖自身。"})
    if selected.difference(row["id"] for row in current["options"]):
        raise ValidationError({"detail": "前置待办不存在或会形成循环依赖，请重新核对。"})
    original = {row["id"] for row in current["prerequisites"]}
    if original == selected:
        return Response(current)
    TaskDependency.objects.filter(task=task, prerequisite_id__in=original - selected).delete()
    TaskDependency.objects.bulk_create(
        TaskDependency(task=task, prerequisite_id=i) for i in sorted(selected - original)
    )
    task.save(update_fields=["updated_at"])

    def numbers(values):
        return "、".join(f"#{i}" for i in sorted(values)) or "无"

    record_change(task.matter, "prerequisites", numbers(original), numbers(selected), task=task)
    return Response(snapshot(task))


@api_view(["GET", "PUT"])
def dependencies(request, pk):
    if not valid_id(pk):
        raise ValidationError({"detail": "待办编号无效。"})
    try:
        with transaction.atomic():
            task = get_object_or_404(Task, pk=pk)
            current = snapshot(task)
            if request.method == "PUT":
                return replace(task, current, request.data)
            return Response(current)
    except OperationalError as exc:
        if "locked" not in str(exc).lower():
            raise
        return Response({"detail": "另一项变更正在保存，请重新核对前置关系。"}, status=409)
