"""汇报选材只读。以实际完成时间取历史，当前风险、安排和里程碑另列。"""
import re
from collections import defaultdict
from datetime import date, datetime, time, timedelta

from django.db import transaction
from django.db.models import Q
from django.utils import timezone
from rest_framework.decorators import api_view
from rest_framework.exceptions import ValidationError
from rest_framework.response import Response

from apps.planning.goals import MAX_ID
from .models import Matter, Milestone, Project, Task
from .services import add_months

DAY = timedelta(days=1)
GROUPS = ("done", "risk", "ongoing", "next", "milestone")
NUMBER = re.compile(r"\d|[零一二三四五六七八九十百千万亿两]{1,15}(?:万|亿|元|份|次|个|人|项|天|例|批|件|倍|成|%)|百分之")


def invalid(message):
    raise ValidationError({"detail": message})


def interval(params):
    if any(k not in {"start", "end", "project", "matter"} or len(params.getlist(k)) != 1 for k in params):
        invalid("请核对日期和筛选条件，不能重复提交。")
    try:
        start = date.fromisoformat(params["start"])
        end = date.fromisoformat(params["end"])
        if start.isoformat() != params["start"] or end.isoformat() != params["end"]:
            raise ValueError
    except (KeyError, ValueError):
        invalid("请按 YYYY-MM-DD 填写有效的起止日期。")
    if not 1900 <= start.year <= end.year <= 9998 or not 0 <= (end - start).days < 366:
        invalid("请按先后顺序选择 1900 至 9998 年的日期，含首尾最多 366 天。")
    # 整月、季度或年度按完整月份顺延，其余区间取等长的下期。
    following = end + DAY
    if start.day == following.day == 1:
        months = (following.year - start.year) * 12 + following.month - start.month
        next_end = date.max if following.year == 9999 and months == 12 else add_months(following, months) - DAY
    else:
        next_end = date.fromordinal(min(date.max.toordinal(), following.toordinal() + (end - start).days))
    return start, end, following, next_end


def optional_id(params, field):
    if field not in params:
        return None
    value = params[field]
    if not re.fullmatch(r"[1-9][0-9]{0,15}", value) or int(value) > MAX_ID:
        invalid("项目或事项编号无效。")
    return int(value)


def options(project, matter):
    projects = list(Project.objects.order_by("archived", "-favorite", "id").values("id", "title", "archived"))
    matters = list(Matter.objects.order_by("id").values("id", "title"))
    links = defaultdict(list)
    membership = defaultdict(list)
    for p, m in Project.matters.through.objects.order_by("matter_id").values_list("project_id", "matter_id"):
        links[p].append(m)
        membership[m].append(p)
    for item in projects:
        item["matterIds"] = links[item["id"]]
    if project and project not in {p["id"] for p in projects}:
        invalid("所选项目已不存在。")
    if matter and matter not in {m["id"] for m in matters}:
        invalid("所选事项已不存在。")
    if matter and project and matter not in links[project]:
        invalid("所选事项不属于此项目，请重新选择。")
    scope = [matter] if matter else links[project] if project else None
    # 多项目共用事项时不重复计数，也不替本人选定某一个项目。
    owners = {m: project or ids[0] for m, ids in membership.items() if project or len(ids) == 1}
    return projects, matters, scope, owners


def material(key, group, title, *, day=None, date_kind=None, detail="", evidence="", task=None, matter=None,
             project=None, warnings=()):
    flags = list(warnings)
    if group != "done":
        flags.append("当前状态，不能据此还原历史进度。")
    # 排期等系统拼入的日期不当作业务数字。
    content = title if task and group != "done" else " ".join((title, detail, evidence))
    if NUMBER.search(content):
        flags.append("含数字，请核对原始依据、单位和统计口径。")
    # 记录了依据不等于本人核验。系统没有人工核验字段。
    return dict(key=key, group=group, title=title, date=day, dateKind=date_kind, detail=detail, evidence=evidence,
                task=task, matter=matter, project=project, verified=False, warnings=flags)


def task_rows(queryset, owners, start, end, next_end, lower, upper):
    finished = Q(status=Task.Status.DONE, done_at__gte=lower, done_at__lt=upper)
    plans = Q(status=Task.Status.DOING) | Q(planned_date__range=(start, next_end)) | (
        Q(slot__date__range=(start, next_end)) | Q(due_date__range=(start, next_end))
    )
    tasks = queryset.filter(finished | (~Q(status=Task.Status.DONE) & plans)).select_related(
        "outcome", "slot"
    ).defer("notes")
    for task in tasks:
        ids = dict(task=task.pk, matter=task.matter_id, project=owners.get(task.matter_id))
        dates = [("排期", getattr(getattr(task, "slot", None), "date", None)),
                 ("计划", task.planned_date), ("截止", task.due_date)]
        dates = [(label, day) for label, day in dates if day]
        if task.status == Task.Status.DONE:
            outcome = getattr(task, "outcome", None)
            flags = []
            if outcome and outcome.completed != task.done_at:
                flags.append("成果属于此前一次完成，已排除，请重新确认。")
                outcome = None
            if outcome and timezone.localdate(outcome.updated) > end:
                flags.append("成果在期后补录或修改，请核对跨期内容。")
            if not outcome or not outcome.evidence.strip():
                flags.append("缺少成果依据，请补充或核对。")
            else:
                flags.append("依据由本人填写，请核对原件后再引用。")
            if outcome:
                flags.append("私人记录，引用前请检查披露范围。")
            if any(not start <= d <= end for _, d in dates):
                flags.append("计划、排期或截止日跨期，按实际完成日归入本期。")
            yield material(f"task-{task.pk}", "done", task.title, day=timezone.localdate(task.done_at),
                           detail=outcome.result if outcome else "", evidence=outcome.evidence if outcome else "",
                           warnings=flags, **ids)
            continue

        # 同一条待办最多出现一次。优先看本期安排，再看下期安排，区间内按排期、计划、截止取值。
        current = next((pair for pair in dates if start <= pair[1] <= end), None)
        future = next((pair for pair in dates if end < pair[1] <= next_end), None)
        group = "next" if future and not current else "ongoing"
        date_kind, day = current or future or (None, None)
        detail = " · ".join([f"当前{task.get_status_display()}", *(f"{label} {d}" for label, d in dates)])
        bounds = (end + DAY, next_end) if group == "next" else (start, end)
        flags = ["计划、排期或截止日跨期，请核对归属。"] if any(not bounds[0] <= d <= bounds[1] for _, d in dates) else []
        yield material(f"task-{task.pk}", group, task.title, day=day, date_kind=date_kind, detail=detail,
                       warnings=flags, **ids)


def matter_rows(queryset, owners, start, end, next_end, lower, upper):
    for item in queryset.defer("notes", "next_week_plan"):
        ids = dict(matter=item.pk, project=owners.get(item.pk))
        if item.risk_open and item.risk.strip():
            yield material(f"risk-{item.pk}", "risk", item.title, detail=item.risk, **ids)
        if item.status == Matter.Status.DONE:
            if item.completed_at and lower <= item.completed_at < upper:
                flags = ["依据为事项完成状态，请核对实际交付物。"]
                if item.target_date and not start <= item.target_date <= end:
                    flags.append("目标日期跨期，按实际完成日归入本期。")
                yield material(f"matter-{item.pk}", "done", item.title, day=timezone.localdate(item.completed_at),
                               warnings=flags, **ids)
            continue
        if item.status == Matter.Status.PARKED:
            continue
        day = item.target_date
        if day and end < day <= next_end:
            group = "next"
        elif item.status in (Matter.Status.ACTIVE, Matter.Status.WAITING) or (day and start <= day <= end):
            group = "ongoing"
        else:
            continue
        detail = " · ".join(filter(None, (f"当前{item.get_status_display()}", item.next_step)))
        yield material(f"matter-{item.pk}", group, item.title, day=day, date_kind="目标" if day else None,
                       detail=detail, **ids)


def milestone_rows(project, start, end):
    records = Milestone.objects.filter(Q(date__range=(start, end)) | Q(date=None))
    if project:
        records = records.filter(project_id=project)
    for row in records:
        flags = ["仅有目标日期，实际完成日期未记录。" if row.date else "没有目标日期，无法判断所属期间。"]
        parts = ["当前已标记完成" if row.done else "当前未完成"]
        if row.criterion:
            parts.append(f"完成条件 · {row.criterion}")
        if row.result:
            parts.append(f"记录结果 · {row.result}")
        elif row.done:
            flags.append("已标记完成，缺少结果记录。")
        yield material(f"milestone-{row.pk}", "milestone", row.title, day=row.date,
                       project=row.project_id, detail=" · ".join(parts), warnings=flags)


@api_view(["GET"])
@transaction.atomic
def digest(request):
    params = request.query_params
    start, end, following, next_end = interval(params)
    project = optional_id(params, "project")
    matter = optional_id(params, "matter")
    projects, matters, scope, owners = options(project, matter)
    now = timezone.now()
    lower = timezone.make_aware(datetime.combine(start, time.min))
    upper = min(timezone.make_aware(datetime.combine(following, time.min)), now + timedelta(microseconds=1))
    tasks, records = Task.objects.all(), Matter.objects.all()
    if scope is not None:
        tasks = tasks.filter(matter_id__in=scope)
        records = records.filter(pk__in=scope)
    rows = list(task_rows(tasks, owners, start, end, next_end, lower, upper))
    rows.extend(matter_rows(records, owners, start, end, next_end, lower, upper))
    if not matter:
        rows.extend(milestone_rows(project, start, end))
    rows.sort(key=lambda r: (GROUPS.index(r["group"]), r["date"] or date.max, r["key"]))
    return Response(dict(start=start, end=end, today=timezone.localdate(now), nextStart=following, nextEnd=next_end,
                         projects=projects, matters=matters, results=rows))
