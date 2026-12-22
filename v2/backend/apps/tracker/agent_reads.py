"""本机智能体的只读查询。只选工具所需字段，不查询日记、复盘、成果及材料正文。"""
from datetime import date, datetime, time, timedelta
import json
import re

from django.core.serializers.json import DjangoJSONEncoder
from django.db import transaction
from django.db.models import F, Q
from django.db.models.functions import Length, Trim
from django.http import QueryDict
from django.utils import timezone
from rest_framework.exceptions import ValidationError

from apps.attention.models import Attention, Clue, Meeting
from apps.planning.goals import MAX_ID
from apps.planning.models import Goal
from . import digest, services, trace
from .models import Matter, Milestone, Priority, Project, Task, TaskDependency, WeeklyReport


def _tool(description, properties=None, required=()):
    return dict(description=description, inputSchema=dict(
        type="object", properties=properties or {}, required=list(required), additionalProperties=False,
    ))


_ID = {"type": "integer", "minimum": 1, "maximum": MAX_ID}
_DAY = {"type": "string", "format": "date", "pattern": r"^[0-9]{4}-[0-9]{2}-[0-9]{2}$"}
_KINDS = ("task", "matter", "project", "goal", "meeting", "attention")
TOOLS = {
    "wb_today": _tool("按上海日期查看今日重点、逾期、待跟进和未判断线索数量。仅返回简要信息。"),
    "wb_find": _tool("按标题或会议系列查找待办、事项、项目、目标、会议或决策跟进。可用 nextOffset 翻页。"
                     "调整待办时请原样保留 updatedAt，作为 expectedUpdatedAt 提交。", {
        "query": {"type": "string", "minLength": 1, "maxLength": 80},
        "kind": {"type": "string", "enum": list(_KINDS)},
        "limit": {"type": "integer", "minimum": 1, "maximum": 30, "default": 12},
        "offset": {"type": "integer", "minimum": 0, "maximum": 10000, "default": 0},
    }, ["query"]),
    "wb_trace": _tool("按待办编号追溯关联、前置及完成后的影响，不包含私人依据正文。", {"taskId": _ID}, ["taskId"]),
    "wb_summary": _tool("按上海日期汇总选定范围的可引用事实及 Markdown 草稿，含首尾最多 366 天。可限定事项或项目。", {
        "start": _DAY, "end": _DAY, "matterId": _ID, "projectId": _ID,
    }, ["start", "end"]),
    "wb_weekly": _tool("用当前记录生成指定 ISO 周的四段周报草稿，返回现有版本号，不保存或覆盖周报。", {
        "week": {"type": "string", "pattern": r"^[0-9]{4}-W[0-9]{2}$"},
    }, ["week"]),
}


def _validate(name, args):
    if type(name) is not str or name not in TOOLS:
        raise ValueError("未知的工作台只读工具。")
    schema = TOOLS[name]["inputSchema"]
    if type(args) is not dict or not set(schema["required"]) <= args.keys() <= schema["properties"].keys():
        raise ValueError("请核对必填参数，不能添加未声明的字段。")
    for key, value in args.items():
        rule = schema["properties"][key]
        if rule["type"] == "integer":
            valid = type(value) is int and rule["minimum"] <= value <= rule["maximum"]
        else:
            valid = (type(value) is str and 0 < len(value) <= rule.get("maxLength", 16)
                     and value.strip() and not re.search(r"[\x00-\x1f\x7f\ud800-\udfff]", value)
                     and ("enum" not in rule or value in rule["enum"])
                     and ("pattern" not in rule or re.fullmatch(rule["pattern"], value)))
        if not valid:
            raise ValueError(f"请核对参数 {key} 的格式与范围。")


def _short(text, limit=110):
    text = " ".join(text.split())
    return text if len(text) <= limit else text[:limit-1] + "…"


def _today():
    today = timezone.localdate()
    active = Task.objects.exclude(status=Task.Status.DONE)
    focused = active.filter(
        Q(due_date__lte=today) | Q(planned_date__lte=today) | Q(slot__date=today)
        | Q(priority=Priority.HIGH) | Q(status=Task.Status.DOING) | Q(reminder__at__lte=timezone.now())
    )
    rows = list(services.ordered_tasks(focused).values(
        "id", "title", "status", "priority", "due_date", "planned_date", "slot__date", "matter_id",
    )[:13])
    blocked = set(TaskDependency.objects.filter(task_id__in=[r["id"] for r in rows])
                  .exclude(prerequisite__status=Task.Status.DONE).values_list("task_id", flat=True))
    tasks = [dict(id=r["id"], title=_short(r["title"]), status=r["status"], priority=r["priority"],
                  matterId=r["matter_id"], dueDate=r["due_date"], plannedDate=r["planned_date"],
                  slotDate=r["slot__date"], blocked=r["id"] in blocked) for r in rows[:12]]
    follow = Attention.objects.filter(comparison=None, resolved=None).filter(
        Q(date__lte=today) | Q(due_date__lte=today) | Q(date=None)
    )
    attention = [dict(id=pk, title=_short(title), kind=kind, date=day, dueDate=due)
                 for pk, title, kind, day, due in follow.order_by(F("date").asc(nulls_last=True), "id")
                 .values_list("pk", "title", "kind", "date", "due_date")[:8]]
    counts = dict(overdue=active.filter(due_date__lt=today).count(), dueToday=active.filter(due_date=today).count(),
                  plannedToday=active.filter(planned_date=today).count(), focus=focused.count(),
                  attention=follow.count(), pending=Clue.objects.filter(status="pending").count())
    return dict(today=today, counts=counts, tasks=tasks, attention=attention,
                truncated=len(rows) > 12 or counts["attention"] > 8)


def _find(query, kind=None, offset=0, limit=12):
    # 搜索条件与投影保持一致，不通过命中与否暴露私人字段。
    sources = {
        "task": (Task.objects.all(), "title", ("status", "matter_id", "due_date", "planned_date",
                                                "priority", "repeat", "updated_at")),
        "matter": (Matter.objects.all(), "title", ("status", "target_date")),
        "project": (Project.objects.all(), "title", ("archived", "target_date")),
        "goal": (Goal.objects.all(), "title", ("status", "span", "start", "end")),
        "meeting": (Meeting.objects.all(), "series", ("day",)),
        "attention": (Attention.objects.filter(comparison=None), "title", ("kind", "date", "resolved")),
    }
    aliases = {"matter_id": "matterId", "due_date": "dueDate", "planned_date": "plannedDate",
               "target_date": "targetDate", "kind": "attentionKind"}
    remaining = offset
    results = []
    for category in ([kind] if kind else _KINDS):
        qs, field, extra = sources[category]
        qs = qs.filter(**{field+"__icontains": query.strip()}).order_by("-id")
        if remaining:
            count = qs.count()
            if remaining >= count:
                remaining -= count
                continue
        for row in qs.values("id", field, *extra)[remaining:remaining + limit + 1 - len(results)]:
            data = {aliases.get(k, k): row[k] for k in extra}
            if category == "task":
                # DjangoJSONEncoder 会把时间截到毫秒，不能用作精确版本。
                data["updatedAt"] = services.iso_datetime(data.pop("updated_at"))
            if "resolved" in data:
                data["resolved"] = data["resolved"] is not None
            results.append(dict(kind=category, id=row["id"], title=_short(row[field]), **data))
        remaining = 0
        if len(results) > limit:
            break
    more = len(results) > limit
    return dict(results=results[:limit], truncated=more,
                nextOffset=offset+limit if more and offset+limit <= 10000 else None)


def _trace(taskId):
    task = Task.objects.only("id", "title", "status", "matter_id").filter(pk=taskId).first()
    if task is None:
        raise ValueError("没有找到该待办，请核对编号。")
    groups = {key: [] for key in ("direct", "context", "upstream", "downstream")}
    impact = trace.dependencies(task, groups)
    direct, context = groups["direct"], groups["context"]
    if task.matter_id:
        matter = Matter.objects.only("id", "title", "status", "risk_open").get(pk=task.matter_id)
        direct.append(trace.item("matter", matter.pk, matter.title, "所属事项", matter.get_status_display(),
                                 riskOpen=matter.risk_open))
        for pk, title in matter.projects.order_by("id").values_list("pk", "title")[:9]:
            context.append(trace.item("project", pk, title, "同事项项目", ""))
        for pk, title, resolved in (Attention.objects.filter(matter_id=matter.pk, comparison=None)
                                    .order_by("id").values_list("pk", "title", "resolved")[:9]):
            context.append(trace.item("attention", pk, title, "同事项跟进", "已结" if resolved else "未结"))
        for pk, title in matter.goals.exclude(tasks=task).order_by("id").values_list("pk", "title")[:9]:
            context.append(trace.item("goal", pk, title, "同事项目标", ""))
    for pk, title in task.goals.order_by("id").values_list("pk", "title")[:9]:
        direct.append(trace.item("goal", pk, title, "关联目标", ""))
    source_ids = Clue.objects.filter(task=task).values("source_id")
    meetings = Meeting.objects.filter(Q(tasks=task) | Q(sources__in=source_ids)).distinct()
    for pk, title, day in meetings.order_by("-day", "id").values_list("pk", "series", "day")[:9]:
        direct.append(trace.item("meeting", pk, title, "关联会议", str(day)))
    truncated = any(len(rows) > 8 for rows in groups.values()) or any(len(ids) > 20 for ids in impact.values())
    sections = []
    for key, rows in groups.items():
        for row in rows[:8]:
            row["title"] = _short(row["title"])
            if len(row.get("via", [])) > 8:
                row["via"] = row["via"][:8]
                row["viaTruncated"] = truncated = True
        sections.append(dict(key=key, title=trace.GROUPS[key], items=rows[:8]))
    return dict(taskId=task.pk, title=_short(task.title), status=task.status, groups=sections,
                impact={key: ids[:20] for key, ids in impact.items()}, truncated=truncated)


def _summary(start, end, matterId=None, projectId=None):
    params = QueryDict(mutable=True)
    params.update({"start": start, "end": end})
    try:
        start, end, following, next_end = digest.interval(params)
        _, _, scope, owners = digest.options(projectId, matterId)
    except ValidationError as exc:
        raise ValueError(str(exc.detail["detail"])) from None
    now = timezone.now()
    lower = timezone.make_aware(datetime.combine(start, time.min))
    upper = min(timezone.make_aware(datetime.combine(following, time.min)), now + timedelta(microseconds=1))
    tasks, matters = Task.objects.all(), Matter.objects.all()
    if scope is not None:
        tasks = tasks.filter(matter_id__in=scope)
        matters = matters.filter(pk__in=scope)

    # 沿用汇报选材的时间归属。不能调用 task_rows 或 milestone_rows，它们会加载私人结果与凭据。
    buckets = {key: [] for key in digest.GROUPS}
    limit = 7
    truncated = False

    def add(group, kind, row, status, day=None, label=None, matter=None, project=None):
        nonlocal truncated
        bucket = buckets[group]
        bucket.append(dict(key=f"{kind}-{row.pk}", kind=kind, id=row.pk, group=group, date=day,
                           dateKind=label, title=_short(row.title, 84), status=status,
                           matterId=matter, projectId=project or owners.get(matter), verified=False))
        bucket.sort(key=lambda entry: (entry["date"] or date.max, entry["key"]))
        if len(bucket) > limit:
            truncated = True
            bucket.pop()

    query = tasks.only("id", "title", "matter_id", "status", "done_at", "planned_date", "due_date").annotate(
        slot_day=F("slot__date"))
    for row in query.iterator():
        if row.status == Task.Status.DONE:
            if row.done_at and lower <= row.done_at < upper:
                add("done", "task", row, "已完成", timezone.localdate(row.done_at), "完成", row.matter_id)
            continue
        dates = [(name, d) for name, d in (("排期", row.slot_day), ("计划", row.planned_date), ("截止", row.due_date)) if d]
        current = next((entry for entry in dates if start <= entry[1] <= end), None)
        future = next((entry for entry in dates if end < entry[1] <= next_end), None)
        if current or future or row.status == Task.Status.DOING:
            label, day = current or future or (None, None)
            add("next" if future and not current else "ongoing", "task", row, row.get_status_display(),
                day, label, row.matter_id)

    records = matters.only("id", "title", "status", "target_date", "completed_at", "risk_open")
    for row in records.annotate(risk_length=Length(Trim("risk"))).iterator():
        if row.risk_open and row.risk_length:
            add("risk", "risk", row, "存在未关闭风险", matter=row.pk)
        if row.status == Matter.Status.DONE:
            if row.completed_at and lower <= row.completed_at < upper:
                add("done", "matter", row, "已完成", timezone.localdate(row.completed_at), "完成", row.pk)
            continue
        if row.status == Matter.Status.PARKED:
            continue
        target = row.target_date
        if target and end < target <= next_end:
            group = "next"
        elif row.status in services.ACTIVE_MATTER_STATUSES or (target and start <= target <= end):
            group = "ongoing"
        else:
            continue
        add(group, "matter", row, row.get_status_display(), target, "目标" if target else None, row.pk)

    if not matterId:
        milestones = Milestone.objects.filter(Q(date__range=(start, end)) | Q(date=None))
        if projectId:
            milestones = milestones.filter(project_id=projectId)
        for row in milestones.only("id", "title", "project_id", "date", "done").iterator():
            add("milestone", "milestone", row, "标记完成" if row.done else "未完成",
                row.date, "目标" if row.date else None, project=row.project_id)

    headings = {"done": "实际完成", "risk": "当前风险", "ongoing": "当前进展与本期安排",
                "next": "下期安排", "milestone": "里程碑目标（不代表实际完成时间）"}
    labels = {"task": "待办", "matter": "事项", "milestone": "里程碑", "risk": "事项"}
    scope_text = " · ".join(filter(None, (f"项目 #{projectId}" if projectId else "",
                                          f"事项 #{matterId}" if matterId else ""))) or "全部工作"
    today = timezone.localdate(now)
    lines = [f"# 工作总结 · {scope_text}", f"本期 {start} 至 {end}，下期 {following} 至 {next_end}（上海日期，含首尾）。",
             f"仅完成项按实际完成日归属。其余按 {today} 的最新记录列出，引用前请核对。"]
    facts = []
    for group, rows in buckets.items():
        if rows:
            lines.append("## " + headings[group])
        for fact in rows:
            facts.append(fact)
            title = re.sub(r"([^\w\s\u3000-\u303f\uff00-\uffef])", r"\\\1", fact["title"])
            stamp = f' · {fact["dateKind"]} {fact["date"]}' if fact["date"] else ""
            lines.append(f'- {title} · {fact["status"]}{stamp}（{labels[fact["kind"]]} #{fact["id"]}）')
    if not facts:
        lines.append("当前范围内没有符合条件的记录。")
    if truncated:
        lines.append("各组最多展示 7 条。请缩小日期或项目范围查看其余记录。")
    return dict(start=start, end=end, today=today, nextStart=following, nextEnd=next_end, matterId=matterId,
                projectId=projectId, facts=facts, markdown="\n\n".join(lines), truncated=truncated)


def _weekly(week):
    year, number = int(week[:4]), int(week[-2:])
    try:
        if not 2000 <= year <= 2100:
            raise ValueError
        start, end = services.iso_week_bounds(year, number)
    except ValueError:
        raise ValueError("请填写 2000 至 2100 年的有效 ISO 周次，例如 2026-W51。") from None
    title = services.default_report_title(start, end)
    revision = WeeklyReport.objects.filter(year=year, week=number).values_list("revision", flat=True).first()
    # 仅取构建四段周报必需的字段，不把已保存周报的手工正文或备注作为草稿输入。
    lower = timezone.make_aware(datetime.combine(start, time.min))
    upper = timezone.make_aware(datetime.combine(end + timedelta(days=1), time.min))
    today = timezone.localdate()
    groups = {key: [] for key in services.SECTION_KEYS}
    for task, matter, priority, parent_priority, done in Task.objects.filter(
        done_at__gte=lower, done_at__lt=upper,
    ).values_list("title", "matter__title", "priority", "matter__priority", "done_at"):
        text = f"{matter}：{task}" if matter else task
        groups["done"].append((services.PRIORITY_ORDER[parent_priority or priority], done, text))
    for m in Matter.objects.defer("notes"):
        rank = services.PRIORITY_ORDER[m.priority]
        if m.completed_at and lower <= m.completed_at < upper:
            groups["done"].append((rank, m.completed_at, f"【事项】{m.title}"))
        if m.risk_open and m.risk:
            groups["risks"].append((rank, m.created_at, f"{m.title}：{m.risk}"))
        if m.status in services.ACTIVE_MATTER_STATUSES:
            label = m.title + ("（已超期）" if m.target_date and m.target_date < today else "")
            groups["ongoing"].append((rank, m.created_at, f"{label} — {m.next_step}" if m.next_step else label))
            if m.next_week_plan:
                groups["next"].append((rank, m.target_date or date.max, f"{m.title}：{m.next_week_plan}"))
    upcoming = Task.objects.exclude(status=Task.Status.DONE).filter(
        due_date__range=(end+timedelta(days=1), end+timedelta(days=7)))
    for task, due, priority, parent_priority in upcoming.values_list("title", "due_date", "priority", "matter__priority"):
        groups["next"].append((services.PRIORITY_ORDER[parent_priority or priority], due, f"{due:%m-%d} 前{task}"))
    sections = {}
    truncated = False
    for key, rows in groups.items():
        rows.sort(key=lambda r: r[:2])
        if len(rows) > 12 or any(len(r[2]) > 180 for r in rows[:12]):
            truncated = True
        sections[key] = services.numbered([r[2] if len(r[2]) <= 180 else r[2][:179]+"…" for r in rows[:12]])
    return dict(week=week, start=start, end=end, title=title, revision=revision or 0, sections=sections,
                text=services.build_report_text(title, sections), truncated=truncated)


_HANDLERS = dict(wb_today=_today, wb_find=_find, wb_trace=_trace, wb_summary=_summary, wb_weekly=_weekly)


def call(name, arguments):
    _validate(name, arguments)
    with transaction.atomic():
        result = _HANDLERS[name](**arguments)
    return json.loads(json.dumps(result, cls=DjangoJSONEncoder, ensure_ascii=False))
