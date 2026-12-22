"""按实际记录组装收工回顾。只有本人挑选、核对并确认的文本才进入私人复盘。"""
from calendar import monthrange
from datetime import timedelta
from decimal import Decimal
from hashlib import sha256
import json

from django.conf import settings
from django.db import OperationalError, transaction
from django.db.models import Count, Prefetch, Q
from django.shortcuts import get_object_or_404
from django.utils import timezone
from rest_framework import serializers
from rest_framework.decorators import api_view
from rest_framework.exceptions import ValidationError
from rest_framework.response import Response

from apps.attention.models import Attention, Meeting
from apps.planning.calendar import clock
from apps.planning.models import Goal
from apps.tracker.models import Task, TaskDependency, WorkLog
from .effort import Effort
from .explanations import current_explanation
from .models import Comparison, Review


def digest(value):
    return sha256(json.dumps(value, sort_keys=True, ensure_ascii=False, default=str).encode()).hexdigest()


def period(params):
    today = timezone.localdate()
    day = serializers.DateField().run_validation(params.get("date", today.isoformat()))
    if not 1900 <= day.year <= 9998 or day > today:
        raise ValidationError("请选择今天或以前的日期。")
    span = serializers.ChoiceField(choices=("day", "week", "month")).run_validation(params.get("span", "day"))
    if span == "month":
        last = day.replace(day=monthrange(day.year, day.month)[1])
        return span, day.replace(day=1), min(last, today)
    if span == "week":
        start = day - timedelta(days=day.weekday())
        return span, start, min(start + timedelta(days=6), today)
    return span, day, day


def moment(stamp):
    return timezone.localtime(stamp).strftime("%m/%d %H:%M")


@api_view(["GET"])
@transaction.atomic
def effort(request):
    today = timezone.localdate()
    task_ids = None
    if "goal" in request.query_params:
        key = serializers.IntegerField(min_value=1, max_value=2**53-1).run_validation(request.query_params["goal"])
        goal = get_object_or_404(Goal, pk=key)
        if goal.start > today:
            raise ValidationError("目标周期尚未开始。")
        start, end = goal.start, min(goal.end, today)
        task_ids = set(goal.tasks.values_list("pk", flat=True))
    else:
        _, start, end = period(request.query_params)
    stats = Effort(start, end, task_ids)
    return Response(dict(start=start, end=end, today=today, **stats.report()))


def goal_progress(span, start, stats):
    lower, upper = stats.lower, stats.upper
    # 只统计本人明确关联的待办。当前状态可能已在所选期间之后更新。
    goals = Goal.objects.filter(span=span, start=start).annotate(
        total=Count("tasks"),
        completed=Count("tasks", filter=Q(tasks__status="done")),
        undated=Count("tasks", filter=Q(tasks__status="done", tasks__done_at__isnull=True)),
        in_period=Count("tasks", filter=Q(tasks__status="done", tasks__done_at__gte=lower, tasks__done_at__lt=upper)),
    ).prefetch_related(Prefetch("tasks", queryset=Task.objects.only("pk"))).order_by("pk")
    for goal in goals:
        action = "当前未关联待办"
        if goal.total:
            action = f"当前关联 {goal.total} 项待办，本期完成 {goal.in_period} 项，目前未完成 {goal.total - goal.completed} 项"
            outside = goal.completed - goal.in_period - goal.undated
            if outside:
                action += f"，期外完成 {outside} 项"
            if goal.undated:
                action += f"，已完成但时间未知 {goal.undated} 项"
        details = [f"验收条件 · {goal.outcome}", action, f"目标当前状态 · {goal.get_status_display()}"]
        workload = stats.goal_detail(t.pk for t in goal.tasks.all())
        if workload:
            details.append(workload)
        if goal.result:
            details.append(f"当前结果记录 · {goal.result}")
        yield dict(key=f"goal-{goal.pk}", group="goals", title=goal.title, detail="\n".join(details),
                   source=f"{'月' if span == 'month' else '周'}目标 #{goal.pk} · 版本 {goal.revision}", goal=goal.pk)


def comparison_detail(case):
    # 经营页和复盘共用同一套 Decimal 计算、取整及零基期规则。
    from .urls import ComparisonSerializer

    figures = ComparisonSerializer(case).data
    lines = [
        f"{case.base} 基期 {case.previous:,.2f} 元 · {case.period} 本期 {case.current:,.2f} 元",
        f"原表差额 {Decimal(figures['rawDelta']):,.2f} 元",
    ]
    if case.confirmed:
        rate = figures["rate"]
        lines.extend([
            f"本期调整 {case.adjustment:,.2f} 元 · 可比金额 {Decimal(figures['adjusted']):,.2f} 元",
            f"可比差额 {Decimal(figures['delta']):,.2f} 元 · "
            + (f"相对变化 {rate}%" if rate is not None else "基期为零或负值，不计算相对变化"),
            f"共同范围与依据 · {case.scope}",
        ])
    else:
        lines.append("口径待核，暂不判断经营变化")
    lines.append(f"取数依据 · {case.source}")
    return "\n".join(lines)


def follow_up(item, start, end):
    case = item.comparison
    details = [f"{case.period} {case.get_metric_display()} · 经营比较 #{case.pk}"]
    if item.improvement:
        details.append(f"改进措施 · {item.improvement}")
    if item.criterion:
        details.append(f"验证判据 · {item.criterion}")
    if item.date:
        details.append(f"计划回看 · {item.date}")
    if item.resolved:
        day = timezone.localdate(item.resolved)
        when = "期前" if day < start else "期后" if day > end else "本期"
        details.append(f"{when}记录结果 · {day} 首次登记")
        details.append(f"当前结论 · {item.conclusion}")
    else:
        details.append("当前待核实")
    if item.review_date:
        details.append(f"复查日 · {item.review_date}")
    return dict(key=f"attention-{item.pk}", group="improvements", title=item.title, detail="\n".join(details),
                source=f"经营跟进 #{item.pk} · 版本 {item.revision}", focus=item.pk, history=bool(item.resolved))


def reasons(case):
    version = current_explanation(case)
    revision = version["revision"]
    if not revision:
        return
    labels = {"confirmed": "已核实", "pending": "待核", "rejected": "已排除"}
    lines = [f"{case.period} 对比 {case.base} · {case.get_metric_display()}"]
    if version["residual"] is not None:
        lines.append(f'可比差额 {case.current + case.adjustment - case.previous:,.2f} 元，'
                     f'已核实定量合计 {version["confirmedAmount"]} 元，未解释差额 {version["residual"]} 元。')
    lines.extend(version["warnings"])
    for n, cause in enumerate(version["items"], 1):
        amount = "" if cause["amount"] is None else f' · {cause["amount"]} 元'
        lines.append(f'{n}. {labels[cause["status"]]} · {cause["title"]}{amount}')
        if cause["decision"]:
            lines.append("判断依据 · " + cause["decision"])
    if not version["items"]:
        lines.append("本版已撤下全部原因。")
    saved = timezone.localdate(version["created"])
    return dict(key=f"reasons-{case.pk}-{revision}", group="reasons", title=case.name,
                detail="\n".join(lines), source=f"经营比较 #{case.pk} · 原因核查第 {revision} 版 · {saved} 保存",
                comparison=case.pk, causeRevision=revision)


def evidence(span, start, end):
    stats = Effort(start, end)
    lower, upper = stats.lower, stats.upper
    rows = []

    def add(key, group, title, detail, source, **extra):
        rows.append(dict(key=key, group=group, title=title, detail=detail, source=source, **extra))

    if span in ("week", "month"):
        rows.extend(goal_progress(span, start, stats))
    month = start.strftime("%Y-%m")
    include_business = settings.BUSINESS_ENABLED and span == "month"
    if include_business:
        for case in Comparison.objects.filter(period=month).order_by("-pk"):
            add(f"comparison-{case.pk}", "business", f"{case.name} · {case.get_metric_display()}",
                comparison_detail(case), f"经营比较 #{case.pk} · {timezone.localdate(case.created)} 录入",
                comparison=case.pk)
            finding = reasons(case)
            if finding:
                rows.append(finding)

    slots = stats.slots
    finished = Q(done_at__gte=lower, done_at__lt=upper)
    relevant = finished | Q(pk__in=slots) | Q(due_date__range=(start, end)) | Q(planned_date__range=(start, end))
    unmet = TaskDependency.objects.exclude(prerequisite__status=Task.Status.DONE).only(
        "task_id", "prerequisite_id"
    ).order_by("prerequisite_id")
    tasks = Task.objects.filter(relevant).select_related("matter", "slot", "checkpoint", "outcome").prefetch_related(
        Prefetch("prerequisite_links", queryset=unmet, to_attr="unmet")
    ).order_by("id")
    for t in tasks:
        slot = slots.get(t.pk)
        locked = getattr(getattr(t, "slot", None), "locked", False)
        complete = t.status == Task.Status.DONE
        in_period = bool(t.done_at and lower <= t.done_at < upper)
        group = "done" if in_period else "later" if complete else "open"
        details = []
        if slot:
            details.append(f"排在 {slot.date:%m/%d} {clock(slot.start)}–{clock(slot.end)}")
        elif in_period:
            details.append("本期无现存排期")
        if t.done_at:
            details.append(f"{moment(t.done_at)} 完成")
            if in_period and hasattr(t, "outcome") and t.outcome.completed == t.done_at:
                details.append("成果 · " + t.outcome.result)
                if t.outcome.evidence:
                    details.append("依据 · " + t.outcome.evidence)
        elif complete:
            details.append("已完成，完成时间未知")
        else:
            details.append("目前未完成")
            if not slot and hasattr(t, "slot"):
                details.append(f"另排在 {t.slot.date} {clock(t.slot.start)}")
            if locked:
                details.append("已锁定")
            if t.unmet:
                details.append("等待前置待办 " + "、".join(f"#{link.prerequisite_id}" for link in t.unmet))
            checkpoint = getattr(t, "checkpoint", None)
            if checkpoint and checkpoint.paused:
                details.append("暂停后下一步 · " + checkpoint.next_step)
        if t.planned_date:
            details.append(f"执行日 {t.planned_date}")
        if t.due_date:
            details.append(f"截止 {t.due_date}")
        if t.matter_id:
            details.append(t.matter.title)
        add(f"task-{t.pk}", group, t.title, " · ".join(details), f"待办 #{t.pk}",
            task=t.pk, planned=bool(slot),
            canPlan=not complete and not locked and not t.unmet)

    rows.extend(stats.moves)
    rows.extend(stats.review_rows())

    since = Q(resolved__gte=lower, resolved__lt=upper)
    due = Q(resolved__isnull=True, date__range=(start, end))
    relevant_items = since | due
    if include_business:
        relevant_items |= Q(comparison__period=month) | (
            Q(comparison__isnull=False) & (Q(review_date__range=(start, end)) | Q(date__range=(start, end)))
        )
    items = Attention.objects.filter(relevant_items).order_by("id")
    if include_business:
        items = items.select_related("comparison")
    for item in items:
        if include_business and item.comparison_id:
            rows.append(follow_up(item, start, end))
            continue
        if item.resolved:
            detail = f"{moment(item.resolved)} 记录结果 · {item.conclusion}"
        else:
            detail = f"{item.date} " + ("等我决定" if item.kind == "decision" else "等待反馈")
        add(f"attention-{item.pk}", "decisions", item.title, detail, f"决策与跟进 #{item.pk}",
            focus=item.pk, history=bool(item.resolved))
    for m in Meeting.objects.filter(day__range=(start, end)).exclude(decisions="").order_by("day", "pk"):
        add(f"meeting-{m.pk}", "decisions", m.series, f"{m.day} 决议 · {m.decisions}", f"会议 #{m.pk}")
    for log in WorkLog.objects.filter(date__range=(start, end)).order_by("date", "pk"):
        add(f"log-{log.pk}", "logs", f"{log.date} 工作日志", log.content, f"日志 #{log.pk}", log=log.pk)
    return rows


class Capture(serializers.Serializer):
    selected = serializers.ListField(child=serializers.CharField(max_length=90), max_length=300)
    comparison = serializers.JSONField(required=False, allow_null=True)
    revision = serializers.CharField(max_length=64)
    extra = serializers.CharField(max_length=8000, allow_blank=True, default="")
    decision = serializers.CharField(max_length=8000, allow_blank=True, default="")
    method = serializers.CharField(max_length=8000, allow_blank=True, default="")


def capture(data, prefix, title, end, selected):
    values = dict(title=title, date=end, decision=data["decision"], method=data["method"])
    primary = data.get("comparison")
    if primary is not None:
        if type(primary) is not int or not any(
            r["group"] == "business" and r["comparison"] == primary for r in selected
        ):
            raise ValidationError("请从已勾选的经营比较中选择本次方法适用的版本。")
        values["comparison_id"] = primary
    lines = [r["title"] + "　" + r["detail"] for r in selected]
    if data["extra"]:
        lines.append(data["extra"])
    if not lines:
        raise ValidationError("请选取至少一项记录，或补充事实与结果。")
    values["fact"] = "\n".join(lines)
    values["reference"] = " · ".join(r["source"] for r in selected)
    if len(values["fact"]) > 100000:
        raise ValidationError("所选资料超过 10 万字，请缩小范围。")
    review, created = Review.objects.get_or_create(snapshot_key=prefix + digest(values), defaults=values)
    return Response({"id": review.pk, "created": created}, status=201 if created else 200)


@api_view(["GET", "POST"])
def retrospective(request):
    span, start, end = period(request.query_params)
    prefix = f"{span}:{start}:"
    title = f"{start} 日结" if span == "day" else f"{start} 至 {end} {'月复盘' if span == 'month' else '周复盘'}"
    try:
        with transaction.atomic():
            rows = evidence(span, start, end)
            revision = digest([title, rows])
            if request.method == "GET":
                saved = Review.objects.filter(snapshot_key__startswith=prefix).order_by("-id")
                return Response(dict(start=start, end=end, today=timezone.localdate(), title=title, rows=rows,
                                     revision=revision, saved=list(saved.values("id", "title")[:5])))
            form = Capture(data=request.data)
            form.is_valid(raise_exception=True)
            data = form.validated_data
            if revision != data["revision"]:
                return Response({"detail": "记录已有变化。请刷新资料，核对后重新预览。"}, status=409)
            keys = set(data["selected"])
            selected = [r for r in rows if r["key"] in keys]
            if len(selected) != len(data["selected"]):
                raise ValidationError("请选择当前回顾范围内的记录，不能重复。")
            return capture(data, prefix, title, end, selected)
    except OperationalError as exc:
        if "locked" not in str(exc).lower():
            raise
        return Response({"detail": "正在保存其他变更，请稍后重新核对。"}, status=409)
