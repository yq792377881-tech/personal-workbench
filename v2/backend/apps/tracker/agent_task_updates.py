"""待审的单次待办调整。排期单独管理，改计划日不移动已有时段。"""
from datetime import date, datetime

from apps.planning.models import Slot
from . import services
from .agent_proposals import Conflict, FIELDS, MAX_ID, day, invalid
from .models import Matter, Priority, Task


def validate(raw):
    if not isinstance(raw, dict) or raw.keys() != FIELDS["task_update"] or raw["kind"] != "task_update":
        invalid("调整待办须提供 taskId、expectedUpdatedAt 和 changes。")
    if type(raw["taskId"]) is not int or not 0 < raw["taskId"] <= MAX_ID:
        invalid("待办编号须为有效的正整数。")
    version = raw["expectedUpdatedAt"]
    try:
        parsed = datetime.fromisoformat(version)
    except (ValueError, TypeError):
        invalid("请用 wb_find 获取待办的 updatedAt。")
    if parsed.tzinfo is None or parsed.isoformat() != version:
        invalid("请原样提交 wb_find 返回的 updatedAt，保留精度和时区。")
    changes = raw["changes"]
    if not isinstance(changes, dict) or not changes or changes.keys() - {"priority", "plannedDate", "dueDate", "matterId"}:
        invalid("请至少调整一项，仅支持优先级、计划日、截止日、所属事项。")
    if "priority" in changes and changes["priority"] not in Priority.values:
        invalid("优先级须为 high、medium 或 low。")
    for key in ("plannedDate", "dueDate"):
        if changes.get(key) is not None:
            day(changes[key], key)
    pk = changes.get("matterId")
    if pk is not None and (type(pk) is not int or not 0 < pk <= MAX_ID):
        invalid("所属事项须为有效的整数编号或 null。")
    return {**raw, "changes": dict(changes)}


def _context(row):
    task = Task.objects.select_related("matter").only(
        "title", "status", "repeat", "updated_at", "priority", "due_date", "planned_date",
        "matter__title", "matter__updated_at",
    ).filter(pk=row["taskId"]).first()
    if not task or services.iso_datetime(task.updated_at) != row["expectedUpdatedAt"]:
        raise Conflict("待办已变化或不存在，请用 wb_find 重新核对。")
    if task.status == Task.Status.DONE or task.repeat != Task.Repeat.NONE:
        raise Conflict("仅可调整未完成、非周期的待办。")
    before = dict(priority=task.priority, plannedDate=task.planned_date.isoformat() if task.planned_date else None,
                  dueDate=task.due_date.isoformat() if task.due_date else None, matterId=task.matter_id,
                  matterTitle=task.matter.title if task.matter else None)
    changes = row["changes"]
    if all(before[key] == value for key, value in changes.items()):
        raise Conflict("调整内容与当前待办相同，请核对后重新提交。")
    target_id = changes.get("matterId", task.matter_id)
    target = task.matter
    if target_id is None:
        target = None
    elif target_id != task.matter_id:
        target = Matter.objects.only("title", "updated_at").filter(pk=target_id).first()
        if not target:
            raise Conflict("目标事项已不存在，请重新核对。")
    duplicates = Task.objects.filter(title=task.title, matter_id=target_id, repeat=Task.Repeat.NONE,
                                     due_date=changes.get("dueDate", task.due_date))
    if duplicates.exclude(pk=task.pk).exclude(status=Task.Status.DONE).exists():
        raise Conflict("调整后与同一事项下同名、同截止日的未完成待办重复。")
    return task, target, before


def preview(row):
    task, target, before = _context(row)
    row.update(title=task.title, before=before, matterTitle=target.title if target else None)
    slot = Slot.objects.filter(task=task).values("id", "date", "start", "end", "locked").first()
    if slot:
        slot["date"] = slot["date"].isoformat()
    baseline = dict(taskId=task.pk, title=task.title, status=task.status, updatedAt=row["expectedUpdatedAt"],
                    before=before, matterVersion=services.iso_datetime(task.matter.updated_at) if task.matter else None,
                    targetId=target.pk if target else None, targetTitle=row["matterTitle"],
                    targetVersion=services.iso_datetime(target.updated_at) if target else None, slot=slot)
    return baseline, "待办已有排期，本次调整不移动原时段。" if slot else None


def apply(row):
    task, target, before = _context(row)
    if row["before"] != before or row["title"] != task.title or row["matterTitle"] != (target.title if target else None):
        raise Conflict("待办或关联事项已变化，请重新核对。")
    changes, fields = row["changes"], {}
    if "priority" in changes:
        fields["priority"] = changes["priority"]
    if "matterId" in changes:
        fields["matter"] = target
    for key, field in (("plannedDate", "planned_date"), ("dueDate", "due_date")):
        if key in changes:
            fields[field] = date.fromisoformat(changes[key]) if changes[key] else None
    try:
        services.update_task(task, fields)
    except services.TaskConflict as exc:
        raise Conflict(str(exc)) from exc
    return dict(kind="task_update", id=task.pk, created=False)
