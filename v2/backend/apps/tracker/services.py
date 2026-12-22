"""业务规则都放在这里，接口和命令行共用同一套。"""
import calendar
from datetime import date, datetime, time, timedelta

from django.db import transaction
from django.db.models import Case, F, IntegerField, Max, When
from django.utils import timezone

from .models import ChangeRecord, Matter, Priority, Task, TaskDependency, WeeklyReport, WorkLog, TaskReminder

PRIORITY_ORDER = {Priority.HIGH: 0, Priority.MEDIUM: 1, Priority.LOW: 2}

TRACKED_MATTER_FIELDS = ("status", "priority", "target_date", "next_step", "next_week_plan", "risk", "risk_open")
TRACKED_TASK_FIELDS = ("status", "due_date", "planned_date", "priority", "matter", "repeat")
CHOICE_FIELD_LABELS = {
    "status": "状态",
    "planned_date": "执行日",
    "priority": "优先级",
    "target_date": "目标日期",
    "due_date": "截止日期",
    "matter": "所属事项",
    "repeat": "重复规则",
    "prerequisites": "前置待办",
}
TEXT_FIELD_LABELS = {"next_step": "下一步", "next_week_plan": "下周计划", "risk": "问题与风险"}


def priority_rank():
    return Case(*(When(priority=value, then=rank) for value, rank in PRIORITY_ORDER.items()), output_field=IntegerField())


def ordered_matters(queryset):
    """优先级从高到低，同优先级按更新时间倒序。"""
    return queryset.annotate(priority_rank=priority_rank()).order_by("priority_rank", "-updated_at")


def ordered_tasks(queryset):
    """截止日期升序、没有的排最后；同一天按优先级从高到低。"""
    return queryset.annotate(priority_rank=priority_rank()).order_by(
        F("due_date").asc(nulls_last=True), "priority_rank", "created_at"
    )


def week_bounds(day: date) -> tuple[date, date]:
    """一周指周一到周日。"""
    monday = day - timedelta(days=day.weekday())
    return monday, monday + timedelta(days=6)


def today_payload(day: date | None = None) -> dict:
    """今日页一次取齐：日期、三张统计卡的数字、分好组的待办、进行中的事项。"""
    day = day or timezone.localdate()
    monday, sunday = week_bounds(day)
    open_tasks = Task.objects.exclude(status=Task.Status.DONE).select_related("matter")
    overdue = list(ordered_tasks(open_tasks.filter(due_date__lt=day)))
    due_today = list(ordered_tasks(open_tasks.filter(due_date=day)))
    rest_of_week = list(ordered_tasks(open_tasks.filter(due_date__gt=day, due_date__lte=sunday)))
    active = Matter.objects.filter(status__in=(Matter.Status.ACTIVE, Matter.Status.WAITING))
    return {
        "date": day.isoformat(),
        "stats": {
            "overdue": len(overdue),
            "today": len(due_today),
            "week": open_tasks.filter(due_date__range=(monday, sunday)).count(),
        },
        "tasks": {"overdue": overdue, "today": due_today, "restOfWeek": rest_of_week},
        "matters": list(ordered_matters(active)),
    }


SEARCH_PAGE_SIZE = 10


def search_all(query: str) -> dict:
    """在事项和待办的标题、日志的内容里找，每组最多 10 条。"""
    query = query.strip()
    if not query:
        return {"matters": [], "tasks": [], "logs": []}
    return {
        "matters": list(ordered_matters(Matter.objects.filter(title__icontains=query))[:SEARCH_PAGE_SIZE]),
        "tasks": list(Task.objects.select_related("matter").filter(title__icontains=query).order_by("-created_at")[:SEARCH_PAGE_SIZE]),
        "logs": list(WorkLog.objects.select_related("matter").filter(content__icontains=query).order_by("-date", "-created_at")[:SEARCH_PAGE_SIZE]),
    }


def meta() -> dict:
    """各取值范围和中文标签，页面和智能体都用它，免得各写一份。"""
    return {
        "matterStatuses": options(Matter.Status),
        "taskStatuses": options(Task.Status),
        "priorities": options(Priority),
        "repeats": options(Task.Repeat),
    }


def options(choices) -> list[dict]:
    return [{"value": choice.value, "label": choice.label} for choice in choices]


# ---------- 周报 ----------

REPORT_SECTIONS = (
    ("done", "一、本周完成"),
    ("ongoing", "二、进行中"),
    ("risks", "三、问题与风险"),
    ("next", "四、下周计划"),
)
SECTION_KEYS = tuple(key for key, _ in REPORT_SECTIONS)
ACTIVE_MATTER_STATUSES = (Matter.Status.ACTIVE, Matter.Status.WAITING)


class StaleReport(Exception):
    """版本号对不上：这一周的周报刚被别处改过。"""


class MissingReportRevision(Exception):
    """重新生成已有周报时必须显式传入版本号。"""


def iso_week_bounds(year: int, week: int) -> tuple[date, date]:
    """一周指周一到周日；周次按 ISO 8601。"""
    monday = date.fromisocalendar(year, week, 1)
    return monday, monday + timedelta(days=6)


def default_report_title(monday: date, sunday: date) -> str:
    return f"实验室运营周报（{monday:%m-%d} ~ {sunday:%m-%d}）"


def clean_sections(sections: dict | None) -> dict[str, str]:
    sections = sections or {}
    return {key: str(sections.get(key) or "") for key in SECTION_KEYS}


def numbered(lines: list[str]) -> str:
    return "\n".join(f"{index}. {line}" for index, line in enumerate(lines, 1))


def generate_sections(year: int, week: int, today: date | None = None) -> dict[str, str]:
    """按固定规则汇总四个段落。"""
    monday, sunday = iso_week_bounds(year, week)
    next_monday = monday + timedelta(days=7)
    next_sunday = sunday + timedelta(days=7)
    start = timezone.make_aware(datetime.combine(monday, time.min))
    end = timezone.make_aware(datetime.combine(next_monday, time.min))
    today = today or timezone.localdate()

    def rank(priority: str) -> int:
        return PRIORITY_ORDER.get(priority, 1)

    done_items: list[tuple] = []
    for task in Task.objects.select_related("matter").filter(done_at__gte=start, done_at__lt=end):
        matter = task.matter
        text = f"{matter.title}：{task.title}" if matter else task.title
        done_items.append((rank(matter.priority if matter else task.priority), task.done_at, text))
    for matter in Matter.objects.filter(completed_at__gte=start, completed_at__lt=end):
        done_items.append((rank(matter.priority), matter.completed_at, f"【事项】{matter.title}"))
    done_items.sort(key=lambda item: (item[0], item[1]))

    ongoing_items: list[tuple] = []
    for matter in Matter.objects.filter(status__in=ACTIVE_MATTER_STATUSES):
        overdue = matter.target_date is not None and matter.target_date < today
        title = matter.title + ("（已超期）" if overdue else "")
        line = f"{title} — {matter.next_step}" if matter.next_step else title
        ongoing_items.append((rank(matter.priority), matter.created_at, line))
    ongoing_items.sort(key=lambda item: (item[0], item[1]))

    risk_items: list[tuple] = []
    for matter in Matter.objects.filter(risk_open=True).exclude(risk=""):
        risk_items.append((rank(matter.priority), matter.created_at, f"{matter.title}：{matter.risk}"))
    risk_items.sort(key=lambda item: (item[0], item[1]))

    next_items: list[tuple] = []
    for matter in Matter.objects.filter(status__in=ACTIVE_MATTER_STATUSES).exclude(next_week_plan=""):
        next_items.append(
            (rank(matter.priority), matter.target_date or date.max, f"{matter.title}：{matter.next_week_plan}")
        )
    upcoming = Task.objects.select_related("matter").filter(due_date__range=(next_monday, next_sunday))
    for task in upcoming.exclude(status=Task.Status.DONE):
        matter = task.matter
        next_items.append(
            (rank(matter.priority if matter else task.priority), task.due_date, f"{task.due_date:%m-%d} 前{task.title}")
        )
    next_items.sort(key=lambda item: (item[0], item[1]))

    return {
        "done": numbered([item[2] for item in done_items]),
        "ongoing": numbered([item[2] for item in ongoing_items]),
        "risks": numbered([item[2] for item in risk_items]),
        "next": numbered([item[2] for item in next_items]),
    }


def build_report_text(title: str, sections: dict) -> str:
    """复制出去贴到企业微信或钉钉的纯文本。"""
    sections = clean_sections(sections)
    blocks = [title.strip()]
    for key, heading in REPORT_SECTIONS:
        lines = [line.strip() for line in sections[key].splitlines() if line.strip()]
        blocks.append(heading + "\n" + ("\n".join(lines) if lines else "无"))
    return "\n\n".join(blocks)


def iso_datetime(value) -> str | None:
    return timezone.localtime(value).isoformat() if value else None


def report_json(report: WeeklyReport) -> dict:
    return {
        "year": report.year,
        "week": report.week,
        "title": report.title,
        "sections": clean_sections(report.sections),
        "revision": report.revision,
        "exists": True,
        "generatedAt": iso_datetime(report.generated_at),
        "updatedAt": iso_datetime(report.updated_at),
        "text": build_report_text(report.title, report.sections),
    }


def draft_report_json(year: int, week: int) -> dict:
    monday, sunday = iso_week_bounds(year, week)
    title = default_report_title(monday, sunday)
    sections = generate_sections(year, week)
    return {
        "year": year,
        "week": week,
        "title": title,
        "sections": sections,
        "revision": 0,
        "exists": False,
        "generatedAt": None,
        "updatedAt": None,
        "text": build_report_text(title, sections),
    }


def get_report(year: int, week: int) -> dict:
    """有存过的返回存过的，没有就现算一份草稿（不落库）。"""
    report = WeeklyReport.objects.filter(year=year, week=week).first()
    return report_json(report) if report else draft_report_json(year, week)


def save_report(year: int, week: int, *, title: str | None, sections: dict | None, revision: int | None) -> WeeklyReport:
    sections = clean_sections(sections)
    monday, sunday = iso_week_bounds(year, week)
    with transaction.atomic():
        report = WeeklyReport.objects.filter(year=year, week=week).first()
        if report is None:
            if revision not in (0, None):
                raise StaleReport()
            return WeeklyReport.objects.create(
                year=year,
                week=week,
                title=(title or "").strip() or default_report_title(monday, sunday),
                sections=sections,
                revision=1,
            )
        if report.revision != revision:
            raise StaleReport()
        cleaned_title = (title or "").strip()
        if cleaned_title:
            report.title = cleaned_title
        report.sections = sections
        report.revision += 1
        report.save()
        return report


def generate_report(year: int, week: int, *, revision: int | None = None) -> WeeklyReport:
    """按规则重新生成并保存。已有周报时要带上读到的版本号。"""
    sections = generate_sections(year, week)
    monday, sunday = iso_week_bounds(year, week)
    with transaction.atomic():
        report = WeeklyReport.objects.filter(year=year, week=week).first()
        if report is None:
            if revision not in (None, 0):
                raise StaleReport()
            return WeeklyReport.objects.create(
                year=year,
                week=week,
                title=default_report_title(monday, sunday),
                sections=sections,
                revision=1,
                generated_at=timezone.now(),
            )
        if revision is None:
            raise MissingReportRevision()
        if report.revision != revision:
            raise StaleReport()
        report.sections = sections
        report.revision += 1
        report.generated_at = timezone.now()
        report.save()
        return report


def parse_report_text(text: str) -> tuple[str, dict[str, str]]:
    """把带四个固定段落标题的文本拆回标题和四段；找不到标题就报错。"""
    lines = text.replace("\r\n", "\n").split("\n")
    positions: dict[str, int] = {}
    for index, line in enumerate(lines):
        stripped = line.strip()
        for key, heading in REPORT_SECTIONS:
            if stripped == heading or stripped.startswith(heading + "（") or stripped.startswith(heading + "("):
                positions.setdefault(key, index)
    missing = [heading for key, heading in REPORT_SECTIONS if key not in positions]
    if missing:
        raise ValueError("文件里缺段落标题：" + "、".join(missing))
    title_end = min(positions.values())
    title = "\n".join(line.strip() for line in lines[:title_end] if line.strip())
    sections: dict[str, str] = {}
    for key, _heading in REPORT_SECTIONS:
        start = positions[key] + 1
        later = [position for position in positions.values() if position > positions[key]]
        end = min(later) if later else len(lines)
        body = [line.rstrip() for line in lines[start:end]]
        while body and not body[0].strip():
            body.pop(0)
        while body and not body[-1].strip():
            body.pop()
        content = "\n".join(body)
        sections[key] = "" if content.strip() == "无" else content
    return title, sections


# ---------- 停滞判断（今日简报用） ----------

def last_activity_at(matter: Matter) -> datetime:
    """这件事最近一次有动静的时刻：事项变更、日志、待办新建或完成都算。"""
    stamps = [
        matter.created_at,
        matter.changes.aggregate(latest=Max("created_at"))["latest"],
        WorkLog.objects.filter(matter=matter).aggregate(latest=Max("created_at"))["latest"],
        Task.objects.filter(matter=matter).aggregate(latest=Max("created_at"))["latest"],
        Task.objects.filter(matter=matter).aggregate(latest=Max("done_at"))["latest"],
    ]
    return max(stamp for stamp in stamps if stamp is not None)


def stale_matters(days: int, now: datetime | None = None) -> list[Matter]:
    """进行中或等待中，且超过 N 天没有任何动静的事项。"""
    cutoff = (now or timezone.now()) - timedelta(days=days)
    matters = ordered_matters(Matter.objects.filter(status__in=ACTIVE_MATTER_STATUSES))
    return [matter for matter in matters if last_activity_at(matter) < cutoff]


# ---------- 事项时间线 ----------

def change_entry(record: ChangeRecord) -> dict:
    return {
        "kind": "change",
        "id": record.pk,
        "field": record.field,
        "oldValue": record.old_value,
        "newValue": record.new_value,
        "text": change_summary(record),
        "createdAt": iso_datetime(record.created_at),
    }


def timeline_entries(matter: Matter) -> list[dict]:
    """日志、待办、变动记录混排，按时间倒序。"""
    from .serializers import LogSerializer, TaskSerializer

    entries = [(record.created_at, 0, change_entry(record)) for record in matter.changes.select_related("task")]
    tasks = list(matter.tasks.all())
    for task, data in zip(tasks, TaskSerializer(tasks, many=True).data):
        entries.append((task.created_at, 1, {"kind": "task", **data}))
    for log in matter.logs.all():
        entries.append((log.created_at, 2, {"kind": "log", **LogSerializer(log).data}))
    entries.sort(key=lambda item: item[:2], reverse=True)
    return [entry for _, _, entry in entries]


def snapshot(obj, fields) -> dict:
    return {field: getattr(obj, field) for field in fields}


# ---------- 事项 ----------

def create_matter(**fields) -> Matter:
    fields = normalize_risk(fields)
    matter = Matter(**fields)
    sync_completion(matter)
    with transaction.atomic():
        matter.save()
        record_change(matter, "created", None, None)
    return matter


def update_matter(matter: Matter, changes: dict) -> Matter:
    changes = normalize_risk(changes)
    before = snapshot(matter, TRACKED_MATTER_FIELDS)
    for field, value in changes.items():
        setattr(matter, field, value)
    sync_completion(matter)
    with transaction.atomic():
        matter.save()
        for field in TRACKED_MATTER_FIELDS:
            if before[field] != getattr(matter, field):
                record_change(matter, field, before[field], getattr(matter, field))
    return matter


def normalize_risk(fields: dict) -> dict:
    """填了风险内容就自动打开「未解决」；清空风险就关掉。明确传入的 riskOpen 优先。"""
    fields = dict(fields)
    if fields.get("risk"):
        fields.setdefault("risk_open", True)
    elif "risk" in fields:
        fields["risk_open"] = False
    return fields


def sync_completion(matter: Matter) -> None:
    if matter.status == Matter.Status.DONE and matter.completed_at is None:
        matter.completed_at = timezone.now()
    elif matter.status != Matter.Status.DONE:
        matter.completed_at = None


# ---------- 待办 ----------

def create_task(**fields) -> tuple[Task, bool]:
    """手动录入时只合并同一事项下标题、截止和重复规则都相同的未完成待办。"""
    task = Task(**fields)
    existing = (
        Task.objects.filter(title=task.title, due_date=task.due_date, matter_id=task.matter_id, repeat=task.repeat)
        .exclude(status=Task.Status.DONE).order_by("created_at").first()
    )
    if existing is not None:
        return existing, False
    if task.repeat != Task.Repeat.NONE:
        task.repeat_anchor = task.due_date
    sync_task_completion(task)
    task.save()
    return task, True


class TaskConflict(Exception):
    """待办已变化或本次状态调整违反前置条件。"""


def check_transition(task, status):
    if status in (Task.Status.DOING, Task.Status.DONE):
        unmet = TaskDependency.objects.filter(task=task).exclude(prerequisite__status=Task.Status.DONE)
        first = unmet.order_by("prerequisite_id").values_list("prerequisite_id", flat=True).first()
        if first:
            raise TaskConflict(f"前置待办 #{first} 尚未完成，请先核对前置条件。")
    if task.status == Task.Status.DONE and status != Task.Status.DONE:
        downstream = TaskDependency.objects.filter(prerequisite=task, task__status=Task.Status.DONE)
        first = downstream.order_by("task_id").values_list("task_id", flat=True).first()
        if first:
            raise TaskConflict(f"请先撤销后续待办 #{first} 的完成状态。")


@transaction.atomic
def update_task(task: Task, changes: dict) -> Task:
    changes = dict(changes)
    current = Task.objects.select_for_update().filter(pk=task.pk).first()
    if current is None or current.updated_at != task.updated_at:
        raise TaskConflict("待办已变化，请刷新后重新核对。")
    task = current
    if "status" in changes:
        check_transition(task, changes["status"])
    just_completed = changes.get("status") == Task.Status.DONE and task.status != Task.Status.DONE
    before = snapshot(task, TRACKED_TASK_FIELDS)
    for field, value in changes.items():
        setattr(task, field, value)
    if task.repeat == Task.Repeat.NONE:
        task.repeat_anchor = None
    elif not task.repeat_anchor or task.repeat != before["repeat"] or task.due_date != before["due_date"]:
        # 旧库无锚点时以本期开始。只有明确调整日期或规则才重置日历锚点。
        task.repeat_anchor = task.due_date
    sync_task_completion(task)
    task.save()
    for field in TRACKED_TASK_FIELDS:
        if before[field] != getattr(task, field):
            record_change(task.matter, field, before[field], getattr(task, field), task=task)
    if just_completed:
        TaskReminder.objects.filter(task=task, at__isnull=False).update(at=None, revision=F("revision") + 1)
    if just_completed and task.repeat != Task.Repeat.NONE:
        # 重勾只取回已生成的下一期。即使改名、跨事项或编辑了下一期，也不吞并或覆盖。
        Task.objects.get_or_create(
            previous_occurrence=task,
            defaults={
                "title": task.title,
                "due_date": next_due_date(task.due_date, task.repeat, timezone.localdate(task.done_at), task.repeat_anchor),
                "repeat_anchor": task.repeat_anchor,
                "priority": task.priority,
                "matter": task.matter,
                "repeat": task.repeat,
                "notes": task.notes,
            },
        )
    return task


def sync_task_completion(task: Task) -> None:
    if task.status == Task.Status.DONE and task.done_at is None:
        task.done_at = timezone.now()
    elif task.status != Task.Status.DONE:
        task.done_at = None


def next_due_date(due_date: date, repeat: str, done_on: date, anchor: date | None = None) -> date:
    """按初始日期取严格晚于本期和完成日的第一期，跨过短月后恢复原约定日。"""
    origin = anchor or due_date
    cutoff = max(due_date, done_on)
    if repeat in (Task.Repeat.DAILY, Task.Repeat.WEEKLY):
        days = 1 if repeat == Task.Repeat.DAILY else 7
        return origin + timedelta(days=((cutoff - origin).days // days + 1) * days)
    months = {Task.Repeat.MONTHLY: 1, Task.Repeat.QUARTERLY: 3, Task.Repeat.YEARLY: 12}[repeat]
    elapsed = (cutoff.year - origin.year) * 12 + cutoff.month - origin.month
    offset = elapsed // months * months
    candidate = add_months(origin, offset)
    return candidate if candidate > cutoff else add_months(origin, offset + months)


def add_months(day: date, months: int) -> date:
    month_index = day.month - 1 + months
    year = day.year + month_index // 12
    month = month_index % 12 + 1
    last_day = calendar.monthrange(year, month)[1]
    return date(year, month, min(day.day, last_day))


# ---------- 变动记录 ----------

def record_change(matter: Matter | None, field: str, old, new, *, task: Task | None = None) -> ChangeRecord:
    return ChangeRecord.objects.create(
        target_type=ChangeRecord.Target.TASK if task else ChangeRecord.Target.MATTER,
        matter=task.matter if task else matter,
        task=task,
        field=field,
        old_value=change_text(old),
        new_value=change_text(new),
    )


def change_text(value):
    """把字段值存成文本，便于比较和展示。"""
    if value is None:
        return None
    if isinstance(value, bool):
        return "true" if value else "false"
    if isinstance(value, Matter):
        return str(value.pk)
    return value.isoformat() if hasattr(value, "isoformat") else str(value)


def change_summary(record: ChangeRecord) -> str:
    """时间线上显示的一行话。"""
    is_task = record.target_type == ChangeRecord.Target.TASK
    prefix = f"待办「{record.task.title}」：" if is_task else ""
    field = record.field
    if field == "created":
        return "创建事项"
    if field == "risk_open":
        return f"{prefix}风险 {'标记为未解决' if record.new_value == 'true' else '标记为已解决'}"
    if field in TEXT_FIELD_LABELS:
        return f"{prefix}{TEXT_FIELD_LABELS[field]} 已修改"
    return f"{prefix}{CHOICE_FIELD_LABELS[field]}：{display_value(record, record.old_value)} → {display_value(record, record.new_value)}"


def display_value(record: ChangeRecord, value: str | None) -> str:
    if value is None or value == "":
        return "未设置"
    field = record.field
    if field == "status":
        choices = Task.Status if record.target_type == ChangeRecord.Target.TASK else Matter.Status
        return choices(value).label
    if field == "priority":
        return Priority(value).label
    if field == "repeat":
        return Task.Repeat(value).label
    if field == "matter":
        # 早期版本记录的是带标题的「#编号 标题」快照，直接还原，避免按主键查询。
        if not value.isascii() or not value.isdigit() or len(value) > 19:
            return value
        matter = Matter.objects.filter(pk=value).first()
        return f"#{value} {matter.title}" if matter else f"#{value}"
    return value
