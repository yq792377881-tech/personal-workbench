"""单条与批量共用快捷修改。确认时核对整组版本，撤销同样经过完整校验。"""
from datetime import date

from django.core import signing
from django.db import OperationalError, transaction
from rest_framework.decorators import api_view
from rest_framework.exceptions import ValidationError
from rest_framework.fields import DateTimeField
from rest_framework.response import Response

from .dependencies import valid_id
from .models import Priority, Task
from .serializers import TaskSerializer
from .services import TaskConflict, update_task

SALT = "tracker.quick-edit.undo.v1"
FIELDS = {"dueDate", "priority", "matterId"}


def require(condition, message):
    if not condition:
        raise ValidationError({"detail": message})


def parse(body):
    require(isinstance(body, dict) and not body.keys() - {"items", "undoToken"}, "只接受待办清单和撤销凭据。")
    rows = body.get("items")
    require(isinstance(rows, list) and 1 <= len(rows) <= 100, "每次请选择 1 至 100 项待办。")
    items = {}
    for row in rows:
        require(isinstance(row, dict) and row.keys() == {"id", "updatedAt", "changes"},
                "每项都须包含待办编号、当前版本和修改内容。")
        pk, changes = row["id"], row["changes"]
        require(valid_id(pk), "待办编号须为有效的正整数。")
        require(pk not in items, f"待办 #{pk} 重复提交。")
        require(isinstance(row["updatedAt"], str) and row["updatedAt"], f"待办 #{pk} 缺少当前版本。")
        require(isinstance(changes, dict) and changes and changes.keys() <= FIELDS,
                f"待办 #{pk} 仅可修改截止日、优先级和所属事项。")
        if "priority" in changes:
            require(changes["priority"] in Priority.values, f"待办 #{pk} 优先级无效。")
        if changes.get("matterId") is not None:
            require(valid_id(changes["matterId"]), f"待办 #{pk} 的事项编号无效。")
        if changes.get("dueDate") is not None:
            due = changes["dueDate"]
            require(isinstance(due, str) and len(due) == 10 and due[4] == due[7] == "-",
                    f"待办 #{pk} 截止日应为 YYYY-MM-DD 格式。")
        items[pk] = row
    if "undoToken" not in body:
        return items, None
    token = body["undoToken"]
    require(isinstance(token, str) and token, "撤销凭据无效。")
    try:
        undo = signing.loads(token, salt=SALT)
    except signing.BadSignature:
        raise TaskConflict("撤销凭据失效，请刷新后重新核对。")
    if set(undo) != {str(pk) for pk in items}:
        raise TaskConflict("撤销范围与原操作不一致，请重新核对。")
    return items, undo


def validate(task, row):
    pk = row["id"]
    if task is None:
        raise TaskConflict(f"待办 #{pk} 不存在或已删除，请刷新后重新核对。")
    if task.status == Task.Status.DONE:
        raise TaskConflict(f"待办 #{pk} 已完成，无法快捷修改。")
    if DateTimeField().to_representation(task.updated_at) != row["updatedAt"]:
        raise TaskConflict(f"待办 #{pk} 已变化，请刷新后重新核对。")
    serializer = TaskSerializer(task, data=row["changes"], partial=True)
    if not serializer.is_valid():
        if "matterId" in serializer.errors:
            raise TaskConflict(f"待办 #{pk} 所选的事项已不存在，请重新选择。")
        if task.repeat != Task.Repeat.NONE and row["changes"].get("dueDate") is None:
            raise ValidationError({"detail": f"待办 #{pk} 有重复规则，不能清空截止日。"})
        raise ValidationError({"detail": f"待办 #{pk} 的截止日期无效。"})
    return {k: v for k, v in serializer.validated_data.items() if getattr(task, k) != v}


def check_duplicates(tasks, changes):
    # 按提交后的最终状态检查，允许同名待办互换日期。旧的重名不妨碍单改优先级。
    moved = {}
    for pk, patch in changes.items():
        if "due_date" not in patch and "matter" not in patch:
            continue
        task = tasks[pk]
        matter = patch.get("matter", task.matter)
        key = (task.title, patch.get("due_date", task.due_date), matter.pk if matter else None, task.repeat)
        if key in moved:
            raise TaskConflict(f"修改后待办 #{pk} 与 #{moved[key]} 重复，请重新核对。")
        moved[key] = pk
    if not moved:
        return
    others = Task.objects.filter(title__in={key[0] for key in moved}).exclude(
        status=Task.Status.DONE
    ).exclude(pk__in=moved.values())
    for pk, *key in others.values_list("pk", "title", "due_date", "matter_id", "repeat"):
        if tuple(key) in moved:
            raise TaskConflict(f"修改后待办 #{moved[tuple(key)]} 与 #{pk} 重复，请重新核对。")


@transaction.atomic
def apply(items, undo):
    tasks = Task.objects.select_for_update().select_related("matter").in_bulk(items)
    changes = {pk: validate(tasks.get(pk), row) for pk, row in items.items()}
    check_duplicates(tasks, changes)
    inverse = {}
    results = []
    for pk, row in items.items():
        task, patch = tasks[pk], changes[pk]
        before = {"dueDate": task.due_date.isoformat() if task.due_date else None,
                  "priority": task.priority, "matterId": task.matter_id}
        original = {key: before[key] for key in row["changes"]}
        anchor = task.repeat_anchor.isoformat() if task.repeat_anchor else None
        if undo is not None:
            version, expected, matter_id, previous_anchor = undo[str(pk)]
            if version != row["updatedAt"] or expected != row["changes"] or matter_id != task.matter_id:
                raise TaskConflict(f"待办 #{pk} 的撤销内容与原操作不一致，请重新核对。")
        if patch:
            task = update_task(task, patch)
            # 例如 1 月 31 日的月度待办在 2 月仅到 28 日。撤销须找回 31 日的原始约定。
            if undo is not None and task.repeat != Task.Repeat.NONE:
                task.repeat_anchor = date.fromisoformat(previous_anchor) if previous_anchor else None
                task.save(update_fields=["repeat_anchor"])
        inverse[str(pk)] = [DateTimeField().to_representation(task.updated_at), original, task.matter_id, anchor]
        results.append(task)
    return {"results": TaskSerializer(results, many=True).data, "undoToken": signing.dumps(inverse, salt=SALT)}


@api_view(["POST"])
def quick_edit(request):
    try:
        return Response(apply(*parse(request.data)))
    except TaskConflict as exc:
        return Response({"detail": str(exc)}, status=409)
    except OperationalError as exc:
        if "locked" not in str(exc).lower():
            raise
        return Response({"detail": "其他修改正在保存，请刷新后重新核对。"}, status=409)
