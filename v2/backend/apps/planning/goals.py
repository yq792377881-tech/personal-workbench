"""目标按自然周期归档。结转引用本人选中的待办和交付，保留原记录。"""
from calendar import monthrange
from contextlib import contextmanager
from datetime import date, timedelta

from django.db import IntegrityError, OperationalError, transaction
from django.db.models import Prefetch
from django.shortcuts import get_object_or_404
from django.utils import timezone
from rest_framework import serializers
from rest_framework.decorators import api_view
from rest_framework.exceptions import APIException
from rest_framework.response import Response

from apps.tracker.models import Delivery, Matter, Priority, Task
from apps.tracker.services import create_task
from .calendar import check
from .models import Estimate, Goal

MAX_ID = 2**53 - 1
MAX_LINKS = 100


class Conflict(APIException):
    status_code = 409
    default_detail = "目标已更新，请刷新后重新核对。"


@contextmanager
def guarded():
    try:
        with transaction.atomic():
            yield
    except OperationalError as exc:
        if "locked" not in str(exc).lower():
            raise
        raise Conflict("另一项变更正在保存，请刷新后重新核对。") from exc
    except IntegrityError as exc:
        if "UNIQUE constraint failed: planning_goal." not in str(exc):
            raise
        raise Conflict("同一周期已有同名目标或已结转，请刷新后核对。") from exc


def period(span, anchor):
    check(1900 <= anchor.year <= 9998, "请选择 1900 至 9998 年内的日期。")
    if span == Goal.Span.WEEK:
        start = anchor - timedelta(days=anchor.weekday())
        return start, start + timedelta(days=6)
    months = {Goal.Span.YEAR: 12, Goal.Span.QUARTER: 3, Goal.Span.MONTH: 1}[span]
    first = (anchor.month - 1) // months * months + 1
    last = first + months - 1
    return date(anchor.year, first, 1), date(anchor.year, last, monthrange(anchor.year, last)[1])


class PositiveInt(serializers.IntegerField):
    def __init__(self, **kwargs):
        kwargs.setdefault("max_value", MAX_ID)
        super().__init__(min_value=1, **kwargs)

    def to_internal_value(self, data):
        if type(data) is not int:
            self.fail("invalid")
        return super().to_internal_value(data)


class Links(serializers.ListField):
    child = PositiveInt()

    def to_internal_value(self, data):
        values = super().to_internal_value(data)
        if len(values) != len(set(values)):
            raise serializers.ValidationError("关联条目不能重复。")
        return sorted(values)


class CalendarDate(serializers.DateField):
    def to_internal_value(self, data):
        value = super().to_internal_value(data)
        if data != value.isoformat():
            raise serializers.ValidationError("请输入 YYYY-MM-DD 格式的日期。")
        return value


class GoalInput(serializers.Serializer):
    title = serializers.CharField(max_length=200)
    outcome = serializers.CharField(max_length=1000)
    span = serializers.ChoiceField(choices=Goal.Span.choices)
    anchor = CalendarDate()
    parent = PositiveInt(allow_null=True, source="parent_id")
    status = serializers.ChoiceField(choices=Goal.Status.choices)
    result = serializers.CharField(max_length=2000, allow_blank=True)
    matters = Links(max_length=MAX_LINKS)
    tasks = Links(max_length=MAX_LINKS)
    deliveries = Links(max_length=MAX_LINKS, required=False)
    revision = PositiveInt(required=False)

    def validate(self, data):
        check(data["status"] != Goal.Status.DONE or data["result"], "完成目标前请记录实际结果。")
        data["start"], data["end"] = period(data["span"], data.pop("anchor"))
        for model, key in [(Matter, "matters"), (Task, "tasks"), (Delivery, "deliveries")]:
            ids = data.get(key, [])
            check(model.objects.filter(pk__in=ids).count() == len(ids), "所选事项、待办或交付已不存在，请重新核对。")
        return data


class CarryInput(serializers.Serializer):
    revision = PositiveInt()
    tasks = Links(max_length=MAX_LINKS)
    deliveries = Links(max_length=MAX_LINKS, required=False, default=list)


class DeliveryLinks(serializers.Serializer):
    revision = PositiveInt()
    deliveries = Links(max_length=MAX_LINKS)


class ActionInput(serializers.Serializer):
    revision = PositiveInt()
    title = serializers.CharField(max_length=300)
    priority = serializers.ChoiceField(choices=Priority.choices)
    dueDate = CalendarDate(allow_null=True, source="due_date")
    matterId = PositiveInt(allow_null=True, source="matter_id")
    minutes = PositiveInt(allow_null=True, max_value=1440)


DELIVERY_CLOSED = (Delivery.Status.ACCEPTED, Delivery.Status.CANCELLED)


def collaboration_totals(rows, now):
    from apps.tracker.collaboration import is_overdue

    live = [row for row in rows if row.status != Delivery.Status.CANCELLED]
    return dict(expected=len(live),
                received=sum(row.status in (Delivery.Status.REVIEW, Delivery.Status.ACCEPTED) for row in live),
                accepted=sum(row.status == Delivery.Status.ACCEPTED for row in live),
                overdue=sum(is_overdue(row, now) for row in live))


def payload(goal, now=None):
    deliveries = goal.deliveries.all()
    return dict(id=goal.pk, title=goal.title, outcome=goal.outcome, span=goal.span, start=goal.start,
                end=goal.end, parent=goal.parent_id, status=goal.status, result=goal.result,
                revision=goal.revision, carriedFrom=goal.carried_from_id,
                matters=sorted(m.pk for m in goal.matters.all()), tasks=sorted(t.pk for t in goal.tasks.all()),
                deliveries=sorted(row.pk for row in deliveries),
                collaboration=collaboration_totals(deliveries, now or timezone.localtime()))


def current_goal(pk, data):
    check(0 < pk <= MAX_ID, "目标编号无效。")
    check("revision" in data, "请提供目标版本。")
    goal = get_object_or_404(Goal, pk=pk)
    if data.pop("revision") != goal.revision:
        raise Conflict()
    return goal


def revise(goal, **changes):
    changes["revision"] = goal.revision + 1
    if not Goal.objects.filter(pk=goal.pk, revision=goal.revision).update(**changes):
        raise Conflict()
    goal.refresh_from_db()


def append_delivery_links(goal_id, delivery_ids):
    """Join newly created checklist rows to a goal in the creation transaction."""
    with guarded():
        goal = get_object_or_404(Goal, pk=goal_id)
        check(goal.status == Goal.Status.ACTIVE, "请先将目标恢复为进行中。")
        selected = set(goal.deliveries.values_list("pk", flat=True)) | set(delivery_ids)
        check(len(selected) <= MAX_LINKS, f"每个目标最多关联 {MAX_LINKS} 条协作交付。")
        revise(goal)
        goal.deliveries.add(*delivery_ids)


def can_parent(parent, child):
    return (Goal.Span.values.index(parent.span) < Goal.Span.values.index(child.span)
            and parent.start <= child.end and child.start <= parent.end)


def save_goal(request, pk=None):
    form = GoalInput(data=request.data)
    form.is_valid(raise_exception=True)
    fields = form.validated_data
    links = {key: fields.pop(key) for key in ("matters", "tasks", "deliveries") if key in fields}
    original = current_goal(pk, fields) if pk is not None else None
    if not original:
        links.setdefault("deliveries", [])
    check("revision" not in fields, "新建目标无需指定版本。")
    candidate = Goal(**fields)
    if candidate.parent_id:
        parent = Goal.objects.filter(pk=candidate.parent_id).first()
        check(parent and parent.pk != pk and can_parent(parent, candidate),
              "请选择周期更长且日期有交集的上级目标。")
    if original and (original.span, original.start) != (candidate.span, candidate.start):
        check(not original.carried_from_id and not Goal.objects.filter(carried_from=original).exists(),
              "已发生结转的目标需保留原周期。")
        check(all(can_parent(candidate, child) for child in original.children.all()),
              "周期变化会使下级目标脱离原定范围，请先调整下级目标。")
    existing = Goal.objects.filter(span=candidate.span, start=candidate.start, title=candidate.title).first()
    if existing and existing.pk != pk:
        if original is None and all(getattr(existing, key) == value for key, value in fields.items()):
            record = payload(existing)
            if all(record[key] == ids for key, ids in links.items()):
                return Response(record)
        raise Conflict("同一周期已有同名目标，请打开原目标核对或修改标题。")
    if original:
        revise(original, **fields)
        goal = original
    else:
        candidate.save()
        goal = candidate
    goal.matters.set(links["matters"])
    goal.tasks.set(links["tasks"])
    if "deliveries" in links:
        goal.deliveries.set(links["deliveries"])
    return Response(payload(goal), status=200 if original else 201)


@api_view(["GET", "POST"])
def goals(request):
    with guarded():
        if request.method == "POST":
            return save_goal(request)
        items = Goal.objects.prefetch_related(
            Prefetch("matters", queryset=Matter.objects.only("id")),
            Prefetch("tasks", queryset=Task.objects.only("id")),
            Prefetch("deliveries", queryset=Delivery.objects.only("id", "status", "due_date", "due_time", "due_tentative")),
        ).order_by("-start", "-id")
        now = timezone.localtime()
        return Response({"today": now.date(), "goals": [payload(goal, now) for goal in items]})


@api_view(["PUT"])
def update_goal(request, pk):
    with guarded():
        return save_goal(request, pk)


@api_view(["GET", "PUT"])
def goal_deliveries(request, pk):
    check(0 < pk <= MAX_ID, "目标编号无效。")
    with guarded():
        if request.method == "GET":
            from apps.tracker.collaboration import delivery_payload, delivery_queryset

            goal = get_object_or_404(Goal, pk=pk)
            now = timezone.localtime()
            rows = delivery_queryset().filter(goals=goal)
            return Response({"deliveries": [delivery_payload(row, now) for row in rows]})
        form = DeliveryLinks(data=request.data)
        form.is_valid(raise_exception=True)
        data = form.validated_data
        goal = current_goal(pk, data)
        ids = data["deliveries"]
        check(Delivery.objects.filter(pk__in=ids).count() == len(ids),
              "所选交付已不存在，请重新核对。")
        if set(goal.deliveries.values_list("pk", flat=True)) != set(ids):
            revise(goal)
            goal.deliveries.set(ids)
        return Response(payload(goal))


@api_view(["POST"])
def carry_goal(request, pk):
    form = CarryInput(data=request.data)
    form.is_valid(raise_exception=True)
    with guarded():
        goal = current_goal(pk, form.validated_data)
        check(goal.span == Goal.Span.WEEK and goal.status != Goal.Status.DONE, "只能结转尚未完成的周目标。")
        if Goal.objects.filter(carried_from=goal).exists():
            raise Conflict("该目标已结转，请查看下一周。")
        selected = form.validated_data["tasks"]
        available = goal.tasks.filter(pk__in=selected).exclude(status=Task.Status.DONE)
        check(available.count() == len(selected), "请只选择该周目标下尚未完成的待办。")
        selected_deliveries = form.validated_data["deliveries"]
        open_deliveries = goal.deliveries.filter(pk__in=selected_deliveries).exclude(status__in=DELIVERY_CLOSED)
        check(open_deliveries.count() == len(selected_deliveries),
              "请只选择该周目标下尚未处理完的协作交付。")
        start, end = period(goal.span, goal.start + timedelta(days=7))
        if Goal.objects.filter(span=goal.span, start=start, title=goal.title).exists():
            raise Conflict("下周已有同名目标，请核对后手动关联待办。")
        successor = Goal(title=goal.title, outcome=goal.outcome, span=goal.span, start=start, end=end,
                         carried_from=goal)
        if goal.parent_id and can_parent(goal.parent, successor):
            successor.parent = goal.parent
        revise(goal)
        successor.save()
        successor.matters.set(goal.matters.all())
        successor.tasks.set(selected)
        successor.deliveries.set(selected_deliveries)
        return Response(payload(successor), status=201)


@api_view(["POST"])
def add_task(request, pk):
    form = ActionInput(data=request.data)
    form.is_valid(raise_exception=True)
    with guarded():
        fields = form.validated_data
        goal = current_goal(pk, fields)
        check(goal.status == Goal.Status.ACTIVE, "请先将目标恢复为进行中。")
        check(goal.tasks.count() < MAX_LINKS, f"每个目标最多关联 {MAX_LINKS} 条待办。")
        check(not fields["matter_id"] or Matter.objects.filter(pk=fields["matter_id"]).exists(),
              "所选事项已不存在，请重新核对。")
        minutes = fields.pop("minutes")
        task, created = create_task(**fields)
        if not created:
            raise Conflict(f"已有相同的未完成待办 #{task.pk}。请在「编辑目标 → 关联待办」中核对并选择。")
        if minutes is not None:
            Estimate.objects.create(task=task, minutes=minutes)
        goal.tasks.add(task)
        revise(goal)
        return Response(payload(goal), status=201)
