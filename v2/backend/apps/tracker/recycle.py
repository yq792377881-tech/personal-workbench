"""删除和快照同一事务提交。只重建级联删除的数据，幸存记录仅按版本补回关联。"""
from datetime import date

from django.db import IntegrityError, OperationalError, transaction
from django.db.models import F, ProtectedError
from django.shortcuts import get_object_or_404
from django.utils import timezone
from rest_framework.decorators import api_view
from rest_framework.response import Response

from apps.attention.models import Attention, Clue, Meeting
from apps.journal.models import Review
from apps.planning.models import Estimate, Goal, Slot, TimeEntry, WorkDay

from .dependencies import valid_id
from .models import (
    ChangeRecord, Delivery, DeliveryGroup, Matter, Project, RecycleEntry, Task, TaskCheckpoint, TaskDependency,
    WorkLog, TaskOutcome, TaskReminder,
)
from .services import TaskConflict, check_transition, iso_datetime

Kind = RecycleEntry.Kind
MODELS = {Kind.TASK: Task, Kind.MATTER: Matter, Kind.LOG: WorkLog}
LABELS = {
    "outcomes": "成果", "reminders": "提醒", "changes": "变动", "goals": "目标", "tasks": "待办", "logs": "日志", "items": "跟进",
    "reviews": "复盘", "projects": "项目", "next": "下一期", "edges": "前置",
    "checkpoints": "暂停记录", "estimates": "估时", "slots": "排期", "time": "工时",
    "clues": "来源", "meetings": "会议",
    "deliveries": "协作交付", "delivery_groups": "交付清单",
}


class RestoreConflict(Exception):
    """不能安全还原时，回滚整个操作并保留回收站记录。"""


def encode(values):
    # 保留微秒。关联待办和日志以精确的更新时间识别删除后的改动。
    return {key: value.isoformat() if isinstance(value, date) else value for key, value in values.items()}


def rows(queryset, *fields):
    return [encode(row) for row in queryset.values(*fields)]


def capture(record):
    data = {"record": encode({f.attname: getattr(record, f.attname) for f in record._meta.concrete_fields})}
    if isinstance(record, (Task, Matter)):
        data.update(changes=rows(record.changes), goals=rows(record.goals, "id", "revision"))
    if isinstance(record, Matter):
        data.update(
            projects=rows(record.projects, "id", "revision"),
            delivery_groups=rows(record.delivery_groups, "id", "revision"),
            tasks=rows(record.tasks, "id", "updated_at"),
            logs=rows(record.logs, "id", "updated_at"),
            items=rows(Attention.objects.filter(matter=record), "id", "revision"),
            reviews=rows(Review.objects.filter(matter=record), "id", "revision"),
        )
    if isinstance(record, Task):
        data.update(
            outcomes=rows(TaskOutcome.objects.filter(task=record)),
            reminders=rows(TaskReminder.objects.filter(task=record)),
            next=rows(Task.objects.filter(previous_occurrence=record), "id"),
            edges=rows(record.prerequisite_links),
            checkpoints=rows(TaskCheckpoint.objects.filter(task=record)),
            estimates=rows(Estimate.objects.filter(task=record)),
            slots=rows(Slot.objects.filter(task=record)),
            time=rows(record.time_entries, "id", "revision"),
            clues=rows(Clue.objects.filter(task=record), "id", "source_id", "status", "handled"),
            meetings=rows(record.meeting_set, "id", "revision"),
            deliveries=rows(record.deliveries, "id", "revision"),
        )
    return data


def trash(model, pk):
    if not valid_id(pk):
        return Response({"detail": "记录编号无效。"}, status=400)
    try:
        with transaction.atomic():
            record = get_object_or_404(model.objects.select_for_update(), pk=pk)
            snapshot = capture(record)
            details = [f"{len(snapshot[key])} 条{label}" for key, label in LABELS.items() if snapshot.get(key)]
            if isinstance(record, (Task, WorkLog)) and record.matter_id:
                details.insert(0, f"所属事项 #{record.matter_id}")
            if isinstance(record, WorkLog):
                title = f"{record.date} 工作日志"
                details.insert(0, f"{len(record.content)} 字")
            else:
                title = record.title
                details.insert(0, record.get_status_display())
            kind = next(key for key, cls in MODELS.items() if cls == model)
            RecycleEntry.objects.create(kind=kind, number=pk, title=title, details=details, snapshot=snapshot)
            record.delete()
    except ProtectedError:
        return Response({"detail": "其他待办仍依赖这项工作，请先解除前置关系。"}, status=409)
    except IntegrityError:
        return Response({"detail": "回收站已有同编号记录，未执行删除。"}, status=409)
    except OperationalError as exc:
        if "locked" not in str(exc).lower():
            raise
        return Response({"detail": "另一项操作正在修改记录，请刷新后重试。"}, status=409)
    return Response(status=204)


def insert(model, values):
    # 与 Django 加载 fixture 一致，保留原始日期和创建时间，冲突时禁止覆盖已有编号。
    if model == Task:
        # 0012 以前的回收站记录没有计划日期。
        values = {"planned_date": None, **values}
    obj = model(**{f.attname: f.to_python(values[f.attname]) for f in model._meta.concrete_fields})
    obj.save_base(raw=True, force_insert=True)
    return obj


def warn(warnings, key, number):
    warnings.append(f"{LABELS[key]} #{number} 已变更或移除，未恢复关联。")


def restore_groups(groups, links, warnings):
    # 删除时目标和项目的 pre_delete 信号已将版本加一，会议没有此信号。
    model = groups.model
    key = {Goal: "goals", Project: "projects", Meeting: "meetings"}[model]
    for link in links:
        revision = link["revision"] + (0 if model == Meeting else 1)
        if model.objects.filter(id=link["id"], revision=revision).update(revision=F("revision") + 1):
            groups.add(link["id"])
        else:
            warn(warnings, key, link["id"])


def restore_matter(matter, data, warnings):
    # 先删事项、再删子记录时，子记录的快照中已没有事项编号。
    # 先恢复子记录，再由事项快照补回关系，避免无声丢失归属。
    for key, kind in (("tasks", Kind.TASK), ("logs", Kind.LOG)):
        numbers = [link["id"] for link in data[key]]
        missing = RecycleEntry.objects.filter(kind=kind, number__in=numbers).values_list("number", flat=True).first()
        if missing:
            raise RestoreConflict(f"请先恢复{LABELS[key]} #{missing}，以保留所属事项。")
    for key, model in (("tasks", Task), ("logs", WorkLog), ("items", Attention), ("reviews", Review)):
        for link in data[key]:
            if model in (Task, WorkLog):
                edits = {"updated_at": timezone.now()}
            else:
                edits = {"revision": F("revision") + 1, "updated": timezone.now()}
            if not model.objects.filter(**link, matter_id=None).update(matter=matter, **edits):
                warn(warnings, key, link["id"])
    restore_groups(matter.goals, data["goals"], warnings)
    restore_groups(matter.projects, data.get("projects", []), warnings)
    for link in data.get("delivery_groups", []):
        groups = DeliveryGroup.objects.filter(pk=link["id"], revision=link["revision"] + 1, matter_id=None)
        if groups.update(matter=matter, revision=F("revision") + 1):
            Delivery.objects.filter(group_id=link["id"]).update(revision=F("revision") + 1)
        else:
            warn(warnings, "delivery_groups", link["id"])


def restore_slot(task, slot, warnings):
    day, start, end = slot["date"], slot["start"], slot["end"]
    if task.prerequisite_links.exclude(prerequisite__status=Task.Status.DONE).exists():
        reason = "仍有未完成的前置待办"
    elif not WorkDay.objects.filter(date=day, start__lte=start, end__gte=end).exists():
        reason = "不在当前工作时段内"
    elif Slot.objects.filter(date=day, start__lt=end, end__gt=start).exists():
        reason = "时段已被占用"
    else:
        insert(Slot, slot)
        return
    warnings.append(f"{day} 原排期未恢复，{reason}，请重新排期。")


def restore_task(task, data, warnings):
    if task.status != Task.Status.DONE:
        others = Task.objects.filter(title=task.title, matter_id=task.matter_id, due_date=task.due_date,
                                     repeat=task.repeat).exclude(pk=task.pk).exclude(status=Task.Status.DONE)
        if others.exists():
            raise RestoreConflict("已有相同的未完成待办，请先核对标题、所属事项、截止日和重复规则。")
    for link in data["next"]:
        if not Task.objects.filter(**link, previous_occurrence=None).update(previous_occurrence=task):
            raise RestoreConflict(f"下一期待办 #{link['id']} 已变更或移除，请先核对或恢复该待办。")
    for edge in data["edges"]:
        if not Task.objects.filter(pk=edge["prerequisite_id"]).exists():
            raise RestoreConflict(f"请先恢复前置待办 #{edge['prerequisite_id']}。")
        insert(TaskDependency, edge)
    check_transition(task, task.status)

    for key, model in (("outcomes", TaskOutcome), ("reminders", TaskReminder)):
        for row in data.get(key, []):
            insert(model, {**row, "revision": row["revision"] + 1})
    for checkpoint in data["checkpoints"]:
        insert(TaskCheckpoint, {**checkpoint, "revision": checkpoint["revision"] + 1})
    for estimate in data["estimates"]:
        insert(Estimate, estimate)
    for slot in data["slots"]:
        restore_slot(task, slot, warnings)
    for link in data["time"]:
        # 删除信号已保留原待办编号并将工时版本加一。
        entries = TimeEntry.objects.filter(pk=link["id"], revision=link["revision"] + 1,
                                           original_task_id=task.pk, task_id=None)
        if not entries.update(task=task, revision=F("revision") + 1, updated=timezone.now()):
            warn(warnings, "time", link["id"])
    for link in data["clues"]:
        if not Clue.objects.filter(**link, task_id=None).update(task=task):
            warn(warnings, "clues", link["id"])
    restore_groups(task.meeting_set, data["meetings"], warnings)
    restore_groups(task.goals, data["goals"], warnings)
    for link in data.get("deliveries", []):
        deliveries = Delivery.objects.filter(pk=link["id"], revision=link["revision"] + 1, task_id=None)
        if not deliveries.update(task=task, revision=F("revision") + 1):
            warn(warnings, "deliveries", link["id"])


def restore_record(entry):
    data = entry.snapshot
    values = data["record"]
    model = MODELS[entry.kind]
    if values["id"] != entry.number or model.objects.filter(pk=entry.number).exists():
        raise RestoreConflict("原编号不可用，未覆盖现有记录。")
    matter_id = values.get("matter_id")
    if matter_id and not Matter.objects.filter(pk=matter_id).exists():
        raise RestoreConflict(f"请先恢复所属事项 #{matter_id}。")
    previous = values.get("previous_occurrence_id")
    if previous:
        if not Task.objects.filter(pk=previous).exists():
            raise RestoreConflict(f"请先恢复上一期待办 #{previous}。")
        if Task.objects.filter(previous_occurrence_id=previous).exists():
            raise RestoreConflict(f"待办 #{previous} 已生成新的下一期，未覆盖现有待办。")

    warnings = []
    record = insert(model, values)
    if model == Matter:
        restore_matter(record, data, warnings)
    elif model == Task:
        restore_task(record, data, warnings)
    for row in data.get("changes", []):
        # 变动历史可指向旧事项或已经另归所属的待办，不改写它们的历史归属。
        if model == Matter and row["task_id"] and not Task.objects.filter(pk=row["task_id"]).exists():
            raise RestoreConflict(f"请先恢复待办 #{row['task_id']}，以保留其变动历史。")
        if model == Task and row["matter_id"] and not Matter.objects.filter(pk=row["matter_id"]).exists():
            raise RestoreConflict(f"请先恢复事项 #{row['matter_id']}，以保留变动历史。")
        insert(ChangeRecord, row)
    entry.delete()
    return {"kind": entry.kind, "number": entry.number, "warnings": warnings}


@api_view(["GET"])
def recycle_list(request):
    entries = RecycleEntry.objects.defer("snapshot").order_by("-deleted_at", "-id")
    return Response({"results": [
        dict(id=e.pk, kind=e.kind, number=e.number, title=e.title,
             deletedAt=iso_datetime(e.deleted_at), details=e.details) for e in entries
    ]})


@api_view(["POST"])
def restore(request, pk):
    if not valid_id(pk) or request.data != {}:
        return Response({"detail": "请仅提交有效的回收站编号，恢复时无需修改内容。"}, status=400)
    try:
        with transaction.atomic():
            entry = RecycleEntry.objects.select_for_update().filter(pk=pk).first()
            if entry is None:
                raise RestoreConflict("记录已恢复或不在回收站，请刷新列表。")
            result = restore_record(entry)
    except (RestoreConflict, TaskConflict) as exc:
        return Response({"detail": str(exc)}, status=409)
    except IntegrityError:
        return Response({"detail": "编号或关联已被占用，未恢复，原记录仍在回收站。"}, status=409)
    except OperationalError as exc:
        if "locked" not in str(exc).lower():
            raise
        return Response({"detail": "另一项操作正在修改记录，请刷新后重试。"}, status=409)
    return Response(result)
