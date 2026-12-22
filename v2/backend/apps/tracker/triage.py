"""按约定日期或未落实的明确行动提醒。工作领域本身没有行动要求。"""
import json
import re
from collections import defaultdict
from datetime import date, timedelta
from graphlib import CycleError, TopologicalSorter
from hashlib import sha256

from django.db import transaction
from django.db.models import Exists, OuterRef, Q
from django.utils import timezone
from rest_framework.decorators import api_view
from rest_framework.response import Response

from apps.attention.models import Attention, Clue, Meeting, SignalResolution
from apps.attention.personal_actions import EXCLUDED, candidates
from apps.planning.calendar import clock

from .collaboration import AWAITING, OPEN, is_overdue
from .models import Delivery, Task, TaskDependency

BLOCKER_DAYS = 3


def suggestion(kind, obj, detail, *, level="risk", day=None, missing=(), affected=(), facts=()):
    task = obj if isinstance(obj, Task) else None
    item = obj if isinstance(obj, Attention) else None
    delivery = obj if isinstance(obj, Delivery) else None
    matter = obj.matter if task or item else None
    due = obj.due_date if task or item or delivery else None
    if kind == "review" or (delivery and delivery.due_tentative):
        due = None
    title = obj.series if kind == "meeting" else obj.title
    if delivery:
        title = f"{delivery.party.name} · {title}"
    row = dict(
        key=f"{kind}-{obj.pk}", kind=kind, level=level, title=title,
        detail=detail, date=day, task=task.pk if task else None, meeting=obj.pk if kind == "meeting" else None,
        attention=item.pk if item else None, delivery=delivery.pk if delivery else None,
        matter=matter.pk if matter else None, matterTitle=matter.title if matter else "",
        dueDate=due, missing=sorted(missing), affected=list(affected),
    )
    # 同一条记录的编号稳定。判断所依据的事实变化后，暂隐的旧提示不再适用。
    payload = json.dumps([row, facts], sort_keys=True, default=str)
    row["stamp"] = sha256(payload.encode()).hexdigest()[:16]
    return row


def ancestors(root, before):
    seen = set()
    pending = [root]
    while pending:
        current = pending.pop()
        if current not in seen:
            seen.add(current)
            pending.extend(before[current] - seen)
    return seen


def task_suggestions(tasks, now):
    today = now.date()
    horizon = today + timedelta(days=BLOCKER_DAYS)
    before, after = defaultdict(set), defaultdict(set)
    for child, parent in TaskDependency.objects.values_list("task_id", "prerequisite_id"):
        before[child].add(parent)
        after[parent].add(child)
    # 正常图只查一次。若旧库有异常环，再逐条核对后续是否反过来也是前置。
    try:
        TopologicalSorter(before).prepare()
        cyclic = False
    except CycleError:
        cyclic = True
    open_ids = tasks.keys()
    for pk, task in tasks.items():
        missing = before[pk] & open_ids
        affected = []
        if task.matter_id and after[pk]:
            upstream = ancestors(pk, before) if cyclic else set()
            for child_id in after[pk] & open_ids:
                child = tasks[child_id]
                if not child.matter_id or child.matter_id == task.matter_id:
                    continue
                others = (before[child_id] & open_ids) - {pk}
                cycle = child_id in upstream
                affected.append(dict(
                    id=child_id, title=child.title, matter=child.matter_id, matterTitle=child.matter.title,
                    dueDate=child.due_date, ready=not others and not cycle, missing=sorted(others), cycle=cycle,
                ))
        if affected:
            affected.sort(key=lambda r: (r["dueDate"] or date.max, r["id"]))
            ready = sum(r["ready"] for r in affected)
            urgent = sum(bool(r["dueDate"] and r["dueDate"] <= horizon) for r in affected)
            detail = f"其他领域有 {len(affected)} 条待办以此为前置。"
            if urgent:
                detail += f"其中 {urgent} 条已到期或将在 {BLOCKER_DAYS} 天内到期。"
            detail += f"完成本条后，{ready} 条可满足前置条件。"
            if missing:
                detail += "本条也有未完成的前置。"
            if any(r["cycle"] for r in affected):
                detail += "涉及循环依赖，请核对前置关系。"
            yield suggestion("blocker", task, detail, level="risk" if urgent else "suggestion",
                             missing=missing, affected=affected,
                             facts=(task.status, task.priority))

        if task.due_date and task.due_date < today:
            yield suggestion("overdue", task, "已超过截止日，待办尚未完成。", day=task.due_date,
                             missing=missing, facts=(task.status, task.priority))
            continue

        # 当天截止仍有时间。只依据已经过去的执行日或时段判断，任一日期已重排就不报警。
        slot = getattr(task, "slot", None)
        dates = [d for d in (slot.date if slot else None, task.planned_date) if d]
        if not dates or max(dates) > today:
            continue
        if max(dates) == today and not (slot and slot.date == today and slot.end <= now.hour * 60 + now.minute):
            continue
        reasons = []
        if slot:
            reasons.append(f"排期 {slot.date} {clock(slot.start)}–{clock(slot.end)}")
        if task.planned_date:
            reasons.append(f"执行日 {task.planned_date}")
        detail = "、".join(reasons) + "。待办尚未完成，未见新的安排。"
        yield suggestion("missed", task, detail, day=max(dates), missing=missing,
                         facts=(task.status, task.priority, slot.locked if slot else None))


def meeting_suggestions(today):
    meetings = Meeting.objects.filter(day__range=(today - timedelta(days=13), today)).annotate(
        has_task=Exists(Task.objects.filter(meeting=OuterRef("pk"))),
        has_item=Exists(Attention.objects.filter(meeting=OuterRef("pk"), comparison=None)),
        source_task=Exists(Clue.objects.filter(source__meeting=OuterRef("pk"), task__isnull=False)),
        source_item=Exists(SignalResolution.objects.filter(
            source__meeting=OuterRef("pk"), item__isnull=False, item__comparison=None,
        )),
    ).order_by("-day", "-id").only("series", "day", "decisions")
    seen = set()
    for meeting in meetings:
        if meeting.series in seen:
            continue
        # 先取本系列最近一次，再判断有无决议，不能回退到更早的场次。
        seen.add(meeting.series)
        decision = meeting.decisions.strip().rstrip("。；. ")
        empty = {"", "无", "暂无", "无决议", "暂无决议", "无新增决议", "无结论", "待定"}
        if not any(s.strip() not in empty and not EXCLUDED.search(s.strip()) for s in re.split(r"[。;；\n]", decision)):
            continue
        if meeting.has_task or meeting.has_item or meeting.source_task or meeting.source_item:
            continue
        # 用收集箱已有规则识别本人承诺，普通决议留在建议区，不传出原文。
        own = any(candidates(decision))
        detail = ("决议中有本人承诺，未见关联待办或个人跟进。请核对落实情况。" if own else
                  "有决议但未见关联行动。需要后续时，可在会议中关联待办或个人跟进。")
        yield suggestion("meeting", meeting, detail, day=meeting.day, level="risk" if own else "suggestion",
                         facts=(decision,))


def follow_up_suggestions(today):
    pending = Q(resolved__isnull=True) & (Q(date__lte=today) | Q(due_date__lte=today))
    review = Q(resolved__isnull=False, review_date__lte=today)
    items = Attention.objects.filter(pending | review, comparison=None).select_related("matter").only(
        "title", "kind", "date", "due_date", "resolved", "review_date", "matter__title",
    )
    for item in items:
        if item.resolved:
            yield suggestion("review", item, f"约定在 {item.review_date} 复查，已到复查日。",
                             day=item.review_date, facts=(item.resolved,))
            continue
        action = "决定" if item.kind == Attention.Kind.DECISION else "回看"
        day = min(d for d in (item.date, item.due_date) if d)
        if item.date and item.date <= today:
            detail = f"约定在 {item.date} {action}，尚未结案。"
        else:
            detail = "已到交付日，个人跟进仍未结案。"
        yield suggestion("followup", item, detail, day=day, facts=(item.kind, item.date))


def delivery_suggestions(now):
    today = now.date()
    # 交付到期时刻沿用项目管理规则。已收、草稿或暂定期限都不能当作逾期。
    due = Q(status__in=AWAITING, due_date__lte=today, due_tentative=False)
    check = Q(status__in=OPEN, follow_up_date__lte=today)
    rows = Delivery.objects.filter(due | check).select_related("party", "group").only(
        "title", "party__name", "group__title", "status", "due_date", "due_time", "due_tentative", "follow_up_date",
    )
    for row in rows:
        overdue = is_overdue(row, now)
        follow = row.follow_up_date and row.follow_up_date <= today
        if not overdue and not follow:
            continue
        parts = []
        if row.group.title != row.title:
            parts.append("清单「" + row.group.title + "」")
        if overdue:
            status = "逾期待补交" if row.status == Delivery.Status.RETURNED else "逾期未交"
            parts.append((f"{row.due_time:%H:%M} 截止，" if row.due_time else "") + status)
        if follow:
            parts.append(f"已到约定跟进日 {row.follow_up_date}")
        yield suggestion("delivery", row, " · ".join(parts), day=row.due_date if overdue else row.follow_up_date,
                         facts=(row.status, row.follow_up_date, row.due_date, row.due_time, row.due_tentative))


def rank(row, today):
    deadlines = [r["dueDate"] for r in [row, *row["affected"]] if r["dueDate"]]
    if row["kind"] in ("review", "followup", "delivery"):
        deadlines.append(row["date"])
    first = min(deadlines, default=date.max)
    urgent = first <= today + timedelta(days=BLOCKER_DAYS)
    kind = ("overdue", "delivery", "followup", "review", "blocker", "missed", "meeting").index(row["kind"])
    return (row["level"] != "risk", not urgent, first if urgent else date.max, kind, -len(row["affected"]),
            first, -(row["date"] or date.min).toordinal(), row["key"])


@api_view(["GET"])
@transaction.atomic
def triage(request):
    now = timezone.localtime()
    today = now.date()
    tasks = Task.objects.exclude(status=Task.Status.DONE).select_related("matter", "slot").only(
        "title", "status", "priority", "planned_date", "due_date", "matter__title",
        "slot__date", "slot__start", "slot__end", "slot__locked",
    ).in_bulk()
    results = [*task_suggestions(tasks, now), *meeting_suggestions(today),
               *follow_up_suggestions(today), *delivery_suggestions(now)]
    results.sort(key=lambda row: rank(row, today))
    return Response({"today": today, "results": results})
