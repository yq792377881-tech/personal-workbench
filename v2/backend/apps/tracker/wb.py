"""wb —— 给智能体用的命令行接口。

直接读写数据库，不依赖网页服务是否在运行。约定：
- 退出码 0：成功（或本来就已经是这样）。
- 退出码 1：被拒绝。标准错误输出一行 `wb <命令>: <错误码>: <说明>`；按错误码处理，不要原样重试。
- 退出码 2：参数或输入错误，什么都没写入。
- 写命令返回写入后的完整对象；`wb report draft` 输出纯文本。
"""
import os
import sys
from pathlib import Path


def _ensure_django() -> None:
    from django.conf import settings

    if settings.configured:
        return
    backend = Path(__file__).resolve().parents[2]
    if str(backend) not in sys.path:
        sys.path.insert(0, str(backend))
    os.environ.setdefault("DJANGO_SETTINGS_MODULE", "config.settings")
    import django

    django.setup()


_ensure_django()

import argparse
import json
import re
from datetime import date

from django.utils import timezone

from . import services
from .models import Matter, Task, WeeklyReport, WorkLog
from .serializers import LogSerializer, MatterSerializer, TaskSerializer

PRIORITIES = ["high", "medium", "low"]
REPEATS = ["none", "daily", "weekly", "monthly", "quarterly", "yearly"]
MATTER_STATUSES = ["not_started", "active", "waiting", "done", "parked"]
TASK_STATUSES = ["todo", "doing", "done"]
TASK_FILTERS = ["active", "overdue", "today", "week", "done", "all"]


class Refusal(Exception):
    """被拒绝（退出码 1）：带一个稳定的错误码；说明文字可以变，错误码不能变。"""

    def __init__(self, code: str, detail: str):
        self.code = code
        self.detail = detail


class InvalidInput(Exception):
    """参数或输入错误（退出码 2）：什么都没写入。"""

    def __init__(self, detail: str):
        self.detail = detail


def main(argv: list[str] | None = None) -> int:
    parser = build_parser()
    try:
        args = parser.parse_args(argv)
    except SystemExit as exc:
        return int(exc.code) if isinstance(exc.code, int) else 2
    try:
        payload = args.handler(args)
    except Refusal as refusal:
        print(f"wb {args.command}: {refusal.code}: {refusal.detail}", file=sys.stderr)
        return 1
    except InvalidInput as invalid:
        print(f"wb {args.command}: invalid-input: {invalid.detail}", file=sys.stderr)
        return 2
    if payload is not None:
        print(json.dumps(payload, ensure_ascii=False, indent=2))
    return 0


# ---------- 通用小工具 ----------

def _parse_date(value, *, allow_none: bool = False) -> date | None:
    if value is None:
        if allow_none:
            return None
        raise InvalidInput("缺少日期")
    if value == "none":
        return None
    try:
        return date.fromisoformat(value)
    except ValueError:
        raise InvalidInput(f"日期格式应为 YYYY-MM-DD：{value}")


def _resolve_matter(value: str) -> Matter:
    try:
        pk = int(value)
    except (TypeError, ValueError):
        raise InvalidInput(f"事项编号不合法：{value}")
    matter = Matter.objects.filter(pk=pk).first()
    if matter is None:
        raise Refusal("unknown-matter", f"没有编号为 {pk} 的事项")
    return matter


def _optional_matter(value: str | None) -> Matter | None:
    if value is None or value == "none":
        return None
    return _resolve_matter(value)


def _get_matter(pk: int) -> Matter:
    matter = Matter.objects.filter(pk=pk).first()
    if matter is None:
        raise Refusal("unknown-matter", f"没有编号为 {pk} 的事项")
    return matter


def _get_task(pk: int) -> Task:
    task = Task.objects.filter(pk=pk).first()
    if task is None:
        raise Refusal("unknown-task", f"没有编号为 {pk} 的待办")
    return task


def _get_log(pk: int) -> WorkLog:
    log = WorkLog.objects.filter(pk=pk).first()
    if log is None:
        raise Refusal("unknown-log", f"没有编号为 {pk} 的日志")
    return log


def _parse_week(value: str | None) -> tuple[int, int]:
    if not value:
        year, week, _ = timezone.localdate().isocalendar()
        return year, week
    match = re.fullmatch(r"(\d{4})-W(\d{1,2})", value.strip())
    if not match:
        raise InvalidInput("周格式应为 YYYY-Www，例如 2026-W51")
    year, week = int(match.group(1)), int(match.group(2))
    try:
        services.iso_week_bounds(year, week)
    except ValueError:
        raise InvalidInput(f"周次不合法：{value}")
    return year, week


# ---------- 各命令 ----------

def cmd_info(args):
    data = services.meta()
    data["counts"] = {
        "matters": Matter.objects.count(),
        "tasks": Task.objects.count(),
        "logs": WorkLog.objects.count(),
        "reports": WeeklyReport.objects.count(),
    }
    return data


def _matter_fields(args: dict) -> dict:
    fields: dict = {}
    if args.get("title") is not None:
        title = args["title"].strip()
        if not title:
            raise InvalidInput("标题不能为空。")
        fields["title"] = title
    if args.get("status") is not None:
        fields["status"] = args["status"]
    if args.get("priority") is not None:
        fields["priority"] = args["priority"]
    if args.get("target_date") is not None:
        fields["target_date"] = _parse_date(args["target_date"])
    if args.get("next_step") is not None:
        fields["next_step"] = args["next_step"]
    if args.get("next_week_plan") is not None:
        fields["next_week_plan"] = args["next_week_plan"]
    if args.get("risk") is not None:
        fields["risk"] = args["risk"]
    if args.get("risk_open") is not None:
        fields["risk_open"] = args["risk_open"] == "true"
    if args.get("notes") is not None:
        fields["notes"] = args["notes"]
    return fields


def cmd_matter_add(args):
    fields = _matter_fields(
        {
            "title": args.title,
            "status": args.status,
            "priority": args.priority,
            "target_date": args.target_date,
            "next_step": args.next_step,
            "next_week_plan": args.next_week_plan,
            "risk": args.risk,
            "notes": args.notes,
        }
    )
    matter = services.create_matter(**fields)
    return {"status": "created", "matter": MatterSerializer(matter).data}


def cmd_matter_list(args):
    if args.stale_days is not None:
        matters = services.stale_matters(args.stale_days)
        return {
            "matters": [
                {**MatterSerializer(matter).data, "lastActivityAt": services.iso_datetime(services.last_activity_at(matter))}
                for matter in matters
            ]
        }
    apply = {
        "active": lambda queryset: queryset.filter(status__in=(Matter.Status.ACTIVE, Matter.Status.WAITING)),
        "not_started": lambda queryset: queryset.filter(status=Matter.Status.NOT_STARTED),
        "done": lambda queryset: queryset.filter(status=Matter.Status.DONE),
        "parked": lambda queryset: queryset.filter(status=Matter.Status.PARKED),
        "all": lambda queryset: queryset,
    }[args.status]
    matters = services.ordered_matters(apply(Matter.objects.all()))
    return {"matters": MatterSerializer(matters, many=True).data}


def cmd_matter_show(args):
    matter = _get_matter(args.id)
    return {"matter": MatterSerializer(matter).data, "timeline": services.timeline_entries(matter)}


def cmd_matter_update(args):
    matter = _get_matter(args.id)
    fields = _matter_fields(
        {
            "title": args.title,
            "status": args.status,
            "priority": args.priority,
            "target_date": args.target_date,
            "next_step": args.next_step,
            "next_week_plan": args.next_week_plan,
            "risk": args.risk,
            "risk_open": args.risk_open,
            "notes": args.notes,
        }
    )
    if not fields:
        raise InvalidInput("没有要改的内容。")
    matter = services.update_matter(matter, fields)
    return {"status": "ok", "matter": MatterSerializer(matter).data}


def _task_fields(args: dict) -> dict:
    fields: dict = {}
    if args.get("title") is not None:
        title = args["title"].strip()
        if not title:
            raise InvalidInput("标题不能为空。")
        fields["title"] = title
    if args.get("due") is not None:
        fields["due_date"] = _parse_date(args["due"])
    if args.get("priority") is not None:
        fields["priority"] = args["priority"]
    if args.get("matter") is not None:
        fields["matter"] = _optional_matter(args["matter"])
    if args.get("repeat") is not None:
        fields["repeat"] = args["repeat"]
    if args.get("notes") is not None:
        fields["notes"] = args["notes"]
    return fields


def cmd_task_add(args):
    fields = _task_fields(
        {
            "title": args.title,
            "due": args.due,
            "priority": args.priority,
            "matter": args.matter,
            "repeat": args.repeat,
            "notes": args.notes,
        }
    )
    if fields.get("repeat", Task.Repeat.NONE) != Task.Repeat.NONE and fields.get("due_date") is None:
        raise Refusal("invalid-repeat", "选了重复规则必须填截止日期，请补 --due")
    task, created = services.create_task(**fields)
    return {"status": "created" if created else "existing", "task": TaskSerializer(task).data}


def cmd_task_list(args):
    today = timezone.localdate()
    monday, sunday = services.week_bounds(today)
    apply = {
        "active": lambda queryset: queryset.exclude(status=Task.Status.DONE),
        "overdue": lambda queryset: queryset.exclude(status=Task.Status.DONE).filter(due_date__lt=today),
        "today": lambda queryset: queryset.exclude(status=Task.Status.DONE).filter(due_date=today),
        "week": lambda queryset: queryset.exclude(status=Task.Status.DONE).filter(due_date__range=(monday, sunday)),
        "done": lambda queryset: queryset.filter(status=Task.Status.DONE),
        "all": lambda queryset: queryset,
    }[args.filter]
    tasks = services.ordered_tasks(apply(Task.objects.select_related("matter")))
    if args.matter:
        tasks = tasks.filter(matter=_resolve_matter(args.matter))
    return {"tasks": TaskSerializer(tasks, many=True).data}


def cmd_task_update(args):
    task = _get_task(args.id)
    changes = _task_fields(
        {
            "title": args.title,
            "due": args.due,
            "priority": args.priority,
            "matter": args.matter,
            "repeat": args.repeat,
            "notes": args.notes,
        }
    )
    if args.done:
        changes["status"] = Task.Status.DONE
    if args.status is not None:
        changes["status"] = args.status
    if not changes:
        raise InvalidInput("没有要改的内容。")
    repeat = changes.get("repeat", task.repeat)
    due = changes.get("due_date", task.due_date) if "due_date" in changes else task.due_date
    if repeat != Task.Repeat.NONE and due is None:
        raise Refusal("invalid-repeat", "选了重复规则必须填截止日期，请补 --due")
    was_done = task.status == Task.Status.DONE
    try:
        updated = services.update_task(task, changes)
    except services.TaskConflict as error:
        raise Refusal("task-conflict", str(error)) from error
    spawned = None
    if updated.status == Task.Status.DONE and not was_done and updated.repeat != Task.Repeat.NONE:
        spawned = Task.objects.filter(previous_occurrence=updated).first()
    return {
        "status": "ok",
        "task": TaskSerializer(updated).data,
        "next": TaskSerializer(spawned).data if spawned else None,
    }


def _log_fields(args: dict) -> dict:
    fields: dict = {}
    if args.get("text") is not None:
        text = args["text"].strip()
        if not text:
            raise InvalidInput("内容不能为空。")
        fields["content"] = text
    if args.get("date") is not None:
        fields["date"] = _parse_date(args["date"])
    if args.get("matter") is not None:
        fields["matter"] = _optional_matter(args["matter"])
    return fields


def cmd_log_add(args):
    log = WorkLog.objects.create(**_log_fields({"text": args.text, "date": args.date, "matter": args.matter}))
    return {"status": "created", "log": LogSerializer(log).data}


def cmd_log_list(args):
    logs = WorkLog.objects.select_related("matter").order_by("-date", "-created_at", "-id")
    if args.since:
        logs = logs.filter(date__gte=_parse_date(args.since))
    if args.until:
        logs = logs.filter(date__lte=_parse_date(args.until))
    if args.matter == "unassigned":
        logs = logs.filter(matter__isnull=True)
    elif args.matter:
        logs = logs.filter(matter=_resolve_matter(args.matter))
    if args.q:
        logs = logs.filter(content__icontains=args.q.strip())
    logs = logs[: max(args.limit, 1)]
    return {"logs": LogSerializer(logs, many=True).data}


def cmd_log_update(args):
    log = _get_log(args.id)
    fields = _log_fields({"text": args.text, "date": args.date, "matter": args.matter})
    if not fields:
        raise InvalidInput("没有要改的内容。")
    for field, value in fields.items():
        setattr(log, field, value)
    log.save()
    return {"status": "ok", "log": LogSerializer(log).data}


def cmd_report_draft(args):
    year, week = _parse_week(args.week)
    print(services.draft_report_json(year, week)["text"])
    return None


def cmd_report_show(args):
    year, week = _parse_week(args.week)
    return {"report": services.get_report(year, week)}


def cmd_report_save(args):
    year, week = _parse_week(args.week)
    try:
        text = Path(args.file).read_text(encoding="utf-8")
    except OSError as error:
        raise InvalidInput(f"读不到文件：{args.file}（{error.strerror or error}）")
    try:
        title, sections = services.parse_report_text(text)
    except ValueError as error:
        raise InvalidInput(str(error))
    try:
        report = services.save_report(year, week, title=title, sections=sections, revision=args.revision)
    except services.StaleReport:
        raise Refusal("stale-report", "这一周的周报刚被别处改过，请重新 wb report show 读取后再保存")
    return {"status": "ok", "report": services.report_json(report)}


# ---------- 参数解析 ----------

def _group(parent, name: str, help_text: str):
    parser = parent.add_parser(name, help=help_text)
    return parser.add_subparsers(dest="action", required=True)


def _leaf(parent, name: str, command: str, help_text: str):
    parser = parent.add_parser(name, help=help_text)
    parser.set_defaults(command=command)
    return parser


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(prog="wb", description="个人工作台命令行接口")
    top = parser.add_subparsers(dest="group", required=True)

    info = _leaf(top, "info", "info", "返回各取值范围和当前数量")
    info.set_defaults(handler=cmd_info)

    log_group = _group(top, "log", "日志")
    leaf = _leaf(log_group, "add", "log add", "新增日志")
    leaf.add_argument("--text", required=True)
    leaf.add_argument("--date")
    leaf.add_argument("--matter")
    leaf.set_defaults(handler=cmd_log_add)
    leaf = _leaf(log_group, "list", "log list", "列出日志")
    leaf.add_argument("--since")
    leaf.add_argument("--until")
    leaf.add_argument("--matter")
    leaf.add_argument("--q")
    leaf.add_argument("--limit", type=int, default=50)
    leaf.set_defaults(handler=cmd_log_list)
    leaf = _leaf(log_group, "update", "log update", "修改日志")
    leaf.add_argument("id", type=int)
    leaf.add_argument("--text")
    leaf.add_argument("--date")
    leaf.add_argument("--matter")
    leaf.set_defaults(handler=cmd_log_update)

    task_group = _group(top, "task", "待办")
    leaf = _leaf(task_group, "add", "task add", "新增待办")
    leaf.add_argument("--title", required=True)
    leaf.add_argument("--due")
    leaf.add_argument("--priority", choices=PRIORITIES, default="medium")
    leaf.add_argument("--matter")
    leaf.add_argument("--repeat", choices=REPEATS, default="none")
    leaf.add_argument("--notes", default="")
    leaf.set_defaults(handler=cmd_task_add)
    leaf = _leaf(task_group, "list", "task list", "列出待办")
    leaf.add_argument("--filter", choices=TASK_FILTERS, default="active")
    leaf.add_argument("--matter")
    leaf.set_defaults(handler=cmd_task_list)
    leaf = _leaf(task_group, "update", "task update", "修改待办；--done 标记完成")
    leaf.add_argument("id", type=int)
    leaf.add_argument("--title")
    leaf.add_argument("--status", choices=TASK_STATUSES)
    leaf.add_argument("--done", action="store_true")
    leaf.add_argument("--due")
    leaf.add_argument("--priority", choices=PRIORITIES)
    leaf.add_argument("--matter")
    leaf.add_argument("--repeat", choices=REPEATS)
    leaf.add_argument("--notes")
    leaf.set_defaults(handler=cmd_task_update)

    matter_group = _group(top, "matter", "事项")
    leaf = _leaf(matter_group, "add", "matter add", "新增事项")
    leaf.add_argument("--title", required=True)
    leaf.add_argument("--status", choices=MATTER_STATUSES, default="not_started")
    leaf.add_argument("--priority", choices=PRIORITIES, default="medium")
    leaf.add_argument("--target-date")
    leaf.add_argument("--next-step", default="")
    leaf.add_argument("--next-week-plan", default="")
    leaf.add_argument("--risk", default="")
    leaf.add_argument("--notes", default="")
    leaf.set_defaults(handler=cmd_matter_add)
    leaf = _leaf(matter_group, "list", "matter list", "列出事项；--stale-days N 只看超过 N 天没动静的进行中事项")
    leaf.add_argument("--status", choices=["active", "not_started", "done", "parked", "all"], default="active")
    leaf.add_argument("--stale-days", type=int)
    leaf.set_defaults(handler=cmd_matter_list)
    leaf = _leaf(matter_group, "show", "matter show", "事项详情和它的时间线")
    leaf.add_argument("id", type=int)
    leaf.set_defaults(handler=cmd_matter_show)
    leaf = _leaf(matter_group, "update", "matter update", "修改事项")
    leaf.add_argument("id", type=int)
    leaf.add_argument("--title")
    leaf.add_argument("--status", choices=MATTER_STATUSES)
    leaf.add_argument("--priority", choices=PRIORITIES)
    leaf.add_argument("--target-date")
    leaf.add_argument("--next-step")
    leaf.add_argument("--next-week-plan")
    leaf.add_argument("--risk")
    leaf.add_argument("--risk-open", choices=["true", "false"])
    leaf.add_argument("--notes")
    leaf.set_defaults(handler=cmd_matter_update)

    report_group = _group(top, "report", "周报")
    leaf = _leaf(report_group, "draft", "report draft", "按规则输出某一周的初稿纯文本")
    leaf.add_argument("--week")
    leaf.set_defaults(handler=cmd_report_draft)
    leaf = _leaf(report_group, "show", "report show", "读取某一周周报的当前内容和版本号")
    leaf.add_argument("--week")
    leaf.set_defaults(handler=cmd_report_show)
    leaf = _leaf(report_group, "save", "report save", "把带四个段落标题的文本写回某一周")
    leaf.add_argument("--week")
    leaf.add_argument("--file", required=True)
    leaf.add_argument("--revision", type=int, required=True)
    leaf.set_defaults(handler=cmd_report_save)

    return parser


if __name__ == "__main__":
    raise SystemExit(main())
