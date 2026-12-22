"""本地交付清单。交付、核对、个人待办和目标达成分别由本人确认。"""
from contextlib import contextmanager
from datetime import date, datetime, time, timedelta
from itertools import groupby
from unicodedata import normalize

from django.db import IntegrityError, OperationalError, transaction
from django.db.models import Case, F, Prefetch, Q, When
from django.shortcuts import get_object_or_404
from django.utils import timezone
from rest_framework import serializers
from rest_framework.decorators import api_view
from rest_framework.exceptions import APIException
from rest_framework.response import Response

from apps.planning.calendar import check
from apps.planning.goals import CalendarDate, MAX_ID, PositiveInt, append_delivery_links

from .models import (
    Delivery, DeliveryEvent, DeliveryGroup, Matter, Milestone, Party, PartyGroup, PartyGroupMember, Project, Task,
)
from .projects import Flag
from .services import create_task, iso_datetime

Status = Delivery.Status
AWAITING = (Status.WAITING, Status.RETURNED)
OPEN = (*AWAITING, Status.DRAFT, Status.REVIEW)
UNDO_WINDOW = timedelta(seconds=30)
MAX_DELIVERIES_PER_BATCH = 50


class Changed(APIException):
    status_code = 409
    default_detail = "记录已变化，请刷新后重新核对。"


@contextmanager
def guarded():
    try:
        with transaction.atomic():
            yield
    except OperationalError as exc:
        if "locked" not in str(exc).lower():
            raise
        raise Changed("另一项修改正在保存，请刷新重试。") from exc
    except IntegrityError as exc:
        raise Changed("关联记录已更改或重复，请刷新后核对。") from exc


def valid_pk(pk):
    check(0 < pk <= MAX_ID, "记录编号无效。")
    return pk


def checked(form):
    form.is_valid(raise_exception=True)
    return form.validated_data


def revise(record, **changes):
    if not type(record).objects.filter(pk=record.pk, revision=record.revision).update(
        revision=F("revision") + 1, **changes,
    ):
        raise Changed()
    record.revision += 1


def normalized(text):
    return normalize("NFKC", text).casefold()


def party_payload(party):
    return dict(id=party.pk, name=party.name, kind=party.kind, contact=party.contact,
                active=party.active and not party.deleted, deleted=party.deleted, revision=party.revision)


def party_group_payload(group):
    return dict(id=group.pk, name=group.name, active=group.active and not group.deleted,
                deleted=group.deleted, revision=group.revision,
                memberIds=[member.party_id for member in group.members.all()])


def group_payload(group):
    return dict(id=group.pk, title=group.title, description=group.description, revision=group.revision,
                projectId=group.project_id, milestoneId=group.milestone_id, matterId=group.matter_id)


def delivery_queryset():
    return Delivery.objects.select_related("party", "group__project").order_by("id")


def iso_date(value):
    return value.isoformat() if value else None


def clock(value):
    return value.isoformat(timespec="minutes") if value else None


def received_at(row):
    if row.received_time is None:
        return iso_date(row.received_date)
    return timezone.make_aware(datetime.combine(row.received_date, row.received_time)).isoformat()


def deadline_passed(row, now):
    today = now.date()
    return bool(row.due_date and (row.due_date < today or (
        row.due_date == today and row.due_time and row.due_time < now.time()
    )))


def is_overdue(row, now):
    return row.status in AWAITING and not row.due_tentative and deadline_passed(row, now)


def delivery_payload(row, now=None):
    now = now or timezone.localtime()
    today = now.date()
    past = deadline_passed(row, now)
    awaiting = row.status in AWAITING
    follow = bool(row.follow_up_date and row.follow_up_date <= today)
    verify = row.due_tentative and past and awaiting
    group = row.group
    return dict(
        id=row.pk, groupId=row.group_id, groupTitle=group.title,
        projectId=group.project_id, projectTitle=group.project.title if group.project_id else None,
        matterId=group.matter_id, milestoneId=group.milestone_id,
        partyId=row.party_id, partyName=row.party.name, partyKind=row.party.kind,
        title=row.title, status=row.status, revision=row.revision,
        dueDate=iso_date(row.due_date), dueTime=clock(row.due_time), dueTentative=row.due_tentative,
        firstDueDate=iso_date(row.first_due_date), firstDueTime=clock(row.first_due_time),
        followUpDate=iso_date(row.follow_up_date), isOverdue=is_overdue(row, now),
        isDueToday=awaiting and not row.due_tentative and row.due_date == today and not past,
        isTentativeDue=verify, isScheduledFollowUpDue=row.status in OPEN and follow,
        isFollowUpDue=row.status in OPEN and (follow or verify),
        dispatchedAt=iso_datetime(row.dispatched_at), receivedAt=received_at(row),
        acceptedAt=iso_datetime(row.accepted_at), taskId=row.task_id,
    )


def detail(row):
    history = [dict(id=e.pk, action=e.action, reason=e.reason, evidence=e.evidence, at=iso_datetime(e.at),
                    before=e.before, after=e.after) for e in row.events.order_by("-id")]
    return {**delivery_payload(row), "history": history}


def attention_queue(rows, now):
    """与 delivery_payload 使用同一到期口径，数据库只取前三条提醒。"""
    today = now.date()
    late = Q(status__in=AWAITING) & (Q(due_date__lt=today) | Q(due_date=today, due_time__lt=now.time()))
    overdue = late & Q(due_tentative=False)
    review = Q(status=Status.REVIEW)
    follow = Q(status__in=OPEN, follow_up_date__lte=today)
    return rows.filter(late | review | follow).order_by(
        Case(When(overdue, then=0), When(review, then=1), default=2),
        F("due_date").asc(nulls_last=True), F("due_time").asc(nulls_last=True), "id",
    )


def home_list(rows, now):
    """同一交付可同时命中多个提醒，待处理数只计一次。"""
    total = accepted = returned = action_count = 0
    counts = dict(overdue=0, review=0, followUp=0, dueToday=0, draft=0)
    first_key = first = None
    for row in rows:
        total += 1
        if row.status == Status.ACCEPTED:
            accepted += 1
            continue
        item = delivery_payload(row, now)
        returned += row.status == Status.RETURNED
        flags = dict(overdue=item["isOverdue"], review=row.status == Status.REVIEW,
                     followUp=item["isFollowUpDue"], dueToday=item["isDueToday"], draft=row.status == Status.DRAFT)
        rank = len(flags)
        for i, (key, applies) in enumerate(flags.items()):
            if applies:
                counts[key] += 1
                rank = min(rank, i)
        action_count += rank < len(flags)
        sort_key = (rank, row.due_date or date.max, row.due_time or time.max, row.pk)
        if first_key is None or sort_key < first_key:
            first_key, first = sort_key, item
    return dict(id=first["groupId"], title=first["groupTitle"], projectId=first["projectId"],
                projectTitle=first["projectTitle"], total=total, received=accepted + counts["review"],
                accepted=accepted, open=total - accepted, returned=returned, actionCount=action_count,
                next=first, **counts)


def home_overview(now):
    # 归档项目的未结交付仍可跟进。只对有未结交付的清单统计已通过数。
    active = Delivery.objects.filter(status__in=OPEN).values("group_id")
    rows = (delivery_queryset().filter(group_id__in=active).exclude(status=Status.CANCELLED)
            .defer("party__contact", "group__description", "group__project__deliverable", "group__project__criterion")
            .order_by("-group_id"))
    lists = [home_list(batch, now) for _, batch in groupby(rows.iterator(), key=lambda row: row.group_id)]
    milestones = Milestone.objects.only("project_id", "title", "date", "done").order_by("position", "id")
    projects = (Project.objects.filter(archived=False).only("title", "stage", "target_date")
                .prefetch_related(Prefetch("milestones", queryset=milestones)).order_by("-favorite", "-id"))
    return dict(today=now.date(), lists=lists, projects=[
        dict(id=p.pk, title=p.title, stage=p.stage, targetDate=iso_date(p.target_date), milestones=[
            dict(id=m.pk, title=m.title, date=iso_date(m.date), done=m.done) for m in p.milestones.all()
        ]) for p in projects
    ])


@api_view(["GET"])
def collaboration(request):
    params = request.query_params
    with guarded():
        now = timezone.localtime()
        if params.get("home") == "1" and params.get("attention") != "1" and params.get("directory") != "1":
            check(len(params) == 1, "今日概览不支持额外筛选。")
            return Response(home_overview(now))
        result = dict(today=now.date(), parties=[], partyGroups=[], deliveries=[], groups=[], total=0)
        if params.get("attention") != "1":
            order = ("deleted", "-active", "name", "id")
            result["parties"] = [party_payload(p) for p in Party.objects.order_by(*order)]
            directory_groups = PartyGroup.objects.prefetch_related("members").order_by(*order)
            result["partyGroups"] = [party_group_payload(group) for group in directory_groups]
        if params.get("directory") == "1":
            return Response(result)
        groups = DeliveryGroup.objects.all()
        for key, field in (("projectId", "project_id"), ("matterId", "matter_id"), ("groupId", "id")):
            if key not in params:
                continue
            value = params[key]
            if field == "project_id" and value == "unassigned":
                groups = groups.filter(project_id=None)
            else:
                check(value.isascii() and value.isdigit() and len(value) <= 16, "筛选编号无效。")
                groups = groups.filter(**{field: valid_pk(int(value))})
        rows = delivery_queryset().filter(group__in=groups)
        if params.get("attention") == "1":
            queue = attention_queue(rows, now)
            result.update(total=queue.count(), deliveries=[delivery_payload(row, now) for row in queue[:3]])
        else:
            result["groups"] = [group_payload(group) for group in groups.order_by("-id")]
            result["deliveries"] = [delivery_payload(row, now) for row in rows]
            result["total"] = len(result["deliveries"])
        return Response(result)


class Form(serializers.Serializer):
    def to_internal_value(self, data):
        if isinstance(data, dict):
            check(not data.keys() - self.fields.keys(), "提交内容中有不支持的字段。")
        return super().to_internal_value(data)


class DirectoryInput(Form):
    name = serializers.CharField(max_length=120, required=False)
    active = Flag(required=False)
    deleted = Flag(required=False)
    revision = PositiveInt(required=False)


class PartyInput(DirectoryInput):
    kind = serializers.ChoiceField(choices=Party.Kind.choices, required=False)
    contact = serializers.CharField(max_length=120, allow_blank=True, required=False)


class PartyGroupInput(DirectoryInput):
    memberIds = serializers.ListField(child=PositiveInt(), allow_empty=False, max_length=MAX_DELIVERIES_PER_BATCH,
                                      required=False)

    def validate_memberIds(self, ids):
        check(len(ids) == len(set(ids)), "同一责任方不能重复加入群组。")
        return ids


def apply_fields(instance, values, *, appending=False):
    updating = instance.pk is not None
    if updating:
        check("revision" in values, "编辑时请提交当前版本。")
        if values.pop("revision") != instance.revision:
            raise Changed()
        check(values or appending, "请选择要保存的内容。")
    else:
        check("revision" not in values, "新建时无需指定版本。")
    changed = any(getattr(instance, key) != value for key, value in values.items())
    for key, value in values.items():
        setattr(instance, key, value)
    return changed


def directory_fields(method, entry, fields):
    # 删除只修改可见性，保留原先的启用状态、群组成员和交付引用。
    if method == "DELETE":
        check(fields.keys() == {"revision"}, "删除时请只提交当前版本。")
        if entry.deleted:
            raise Changed("该记录已删除，请刷新名录。")
        fields["deleted"] = True
    elif "deleted" in fields:
        check(method == "PATCH" and fields.keys() == {"revision", "deleted"} and not fields["deleted"],
              "恢复时只可提交当前版本和恢复标记。")
        if not entry.deleted:
            raise Changed("该记录未删除，请刷新名录。")
    elif entry.deleted:
        raise Changed("该记录已删除，请在名录中恢复后再编辑。")
    members = fields.pop("memberIds", None)
    apply_fields(entry, fields, appending=members is not None)
    return members


def unique_directory_name(entry, others, label):
    key = normalized(entry.name)
    for name, deleted in others.exclude(pk=entry.pk).values_list("name", "deleted"):
        if normalized(name) == key:
            if deleted:
                raise Changed(f"同名{label}已删除，请到名录的「已删除」中恢复。")
            raise Changed(f"已有同名{label}，请直接选用或在名录中重新启用。")


@api_view(["POST", "PATCH", "DELETE"])
def parties(request, pk=None):
    if (request.method == "POST") != (pk is None):
        return Response(status=405)
    with guarded():
        fields = checked(PartyInput(data=request.data))
        party = get_object_or_404(Party, pk=valid_pk(pk)) if pk is not None else Party()
        check(not pk or "kind" not in fields, "责任方类型不能更改。")
        renamed = "name" in fields and party.name != fields["name"]
        directory_fields(request.method, party, fields)
        check(party.name and party.kind, "请填写名称并选择责任方类型。")
        if renamed:
            unique_directory_name(party, Party.objects.filter(kind=party.kind), "责任方")
        if pk is None:
            party.save()
        else:
            revise(party, **fields)
            if renamed:
                party.deliveries.update(revision=F("revision") + 1)
        return Response(party_payload(party), status=201 if pk is None else 200)


def replace_members(group, members):
    previous = list(group.members.values_list("party_id", flat=True))
    if members == previous:
        return
    # 停用成员可留在原群组中，重新启用后恢复选用。不能新增已停用的成员。
    added = set(members).difference(previous)
    check(Party.objects.filter(pk__in=added, active=True, deleted=False).count() == len(added),
          "新增成员已停用、已删除或不存在，请刷新后重新选择。")
    if previous:
        group.members.all().delete()
    PartyGroupMember.objects.bulk_create([
        PartyGroupMember(group=group, party_id=party_id, position=i) for i, party_id in enumerate(members)
    ])


@api_view(["POST", "PATCH", "DELETE"])
def party_groups(request, pk=None):
    if (request.method == "POST") != (pk is None):
        return Response(status=405)
    with guarded():
        fields = checked(PartyGroupInput(data=request.data))
        group = get_object_or_404(PartyGroup, pk=valid_pk(pk)) if pk is not None else PartyGroup()
        members = directory_fields(request.method, group, fields)
        check(group.name, "请填写群组名称。")
        check(pk is not None or members, "请至少选择一名人员或一个协作单元。")
        if "name" in fields:
            unique_directory_name(group, PartyGroup.objects.all(), "群组")
        if pk is None:
            group.save()
        else:
            revise(group, **fields)
        if members is not None:
            replace_members(group, members)
        return Response(party_group_payload(group), status=201 if pk is None else 200)


class ClockTime(serializers.TimeField):
    def to_internal_value(self, data):
        value = super().to_internal_value(data)
        check(data == clock(value), "请输入 HH:MM 格式的时刻。")
        return value


class DeadlineInput(Form):
    dueDate = CalendarDate(required=False, allow_null=True)
    dueTime = ClockTime(required=False, allow_null=True)
    dueTentative = Flag(required=False)
    followUpDate = CalendarDate(required=False, allow_null=True)

    def validate(self, data):
        check(data.get("dueDate") or not (data.get("dueTime") or data.get("dueTentative")),
              "请先填写截止日期，再设定时刻或暂定期限。")
        return data


class DeliveryInput(DeadlineInput):
    partyId = PositiveInt()
    title = serializers.CharField(max_length=300, allow_blank=True, required=False)
    dispatched = Flag(required=False)


class GroupInput(Form):
    title = serializers.CharField(max_length=200, required=False)
    description = serializers.CharField(max_length=2000, allow_blank=True, required=False)
    projectId = PositiveInt(source="project_id", required=False, allow_null=True)
    matterId = PositiveInt(source="matter_id", required=False, allow_null=True)
    milestoneId = PositiveInt(source="milestone_id", required=False, allow_null=True)
    goalId = PositiveInt(required=False)
    deliveries = DeliveryInput(many=True, allow_empty=False, max_length=MAX_DELIVERIES_PER_BATCH, required=False)
    revision = PositiveInt(required=False)


def assign_deadline(row, fields):
    row.due_date = fields.get("dueDate")
    row.due_time = fields.get("dueTime")
    row.due_tentative = fields.get("dueTentative", False)


def remember_deadline(row):
    # 草拟或暂定的日期不构成原承诺。
    if row.dispatched_at and row.due_date and not row.due_tentative and not row.first_due_date:
        row.first_due_date, row.first_due_time = row.due_date, row.due_time


def dispatch(row):
    check(row.status == Status.DRAFT, "只能下发待下发的交付。")
    check(not row.party.deleted, "责任方已删除，请更换责任方或在名录中恢复。")
    check(row.party.active, "责任方已停用，请更换责任方或在名录中重新启用。")
    row.dispatched_at = timezone.now()
    row.status = Status.WAITING
    remember_deadline(row)


def delivery_keys(group, exclude=None):
    rows = group.deliveries.exclude(status=Status.CANCELLED).exclude(pk=exclude)
    return {(pk, normalized(title)) for pk, title in rows.values_list("party_id", "title")}


def add_deliveries(group, selections):
    parties = Party.objects.filter(active=True, deleted=False).in_bulk([item["partyId"] for item in selections])
    keys = delivery_keys(group)
    rows = []
    for item in selections:
        party = parties.get(item["partyId"])
        check(party, "请选择仍在使用的责任方。")
        title = item.get("title") or group.title
        key = (party.pk, normalized(title))
        check(key not in keys, f"{party.name} 在本清单中已有相同交付，请核对交付内容。")
        keys.add(key)
        row = Delivery(group=group, party=party, title=title, follow_up_date=item.get("followUpDate"))
        assign_deadline(row, item)
        if item.get("dispatched"):
            dispatch(row)
        rows.append(row)
    Delivery.objects.bulk_create(rows)
    DeliveryEvent.objects.bulk_create([
        DeliveryEvent(delivery=row, action="create", after=delivery_payload(row)) for row in rows
    ])
    return rows


@api_view(["POST", "PATCH"])
def groups(request, pk=None):
    if (request.method == "PATCH") != (pk is not None):
        return Response(status=405)
    with guarded():
        fields = checked(GroupInput(data=request.data))
        group = get_object_or_404(DeliveryGroup, pk=valid_pk(pk)) if pk is not None else DeliveryGroup()
        project_id = group.project_id
        goal_id = fields.pop("goalId", None)
        check(pk is None or not goal_id, "编辑已有清单时，请在目标中明确选择要关联的交付。")
        items = fields.pop("deliveries", [])
        check(pk is not None or items, "请至少选择一位责任方。")
        metadata_changed = apply_fields(group, fields, appending=bool(items))
        check(group.title, "请填写清单名称。")
        if group.project_id and project_id != group.project_id:
            check(Project.objects.filter(pk=group.project_id, archived=False).exists(), "请选择未归档的项目。")
        if group.milestone_id:
            check(Milestone.objects.filter(pk=group.milestone_id, project_id=group.project_id).exists(),
                  "里程碑须属于当前项目，请先解除旧关联或选择本项目的里程碑。")
        check(not group.matter_id or Matter.objects.filter(pk=group.matter_id).exists(), "所选事项已不存在。")
        if pk is None:
            group.save()
        else:
            revise(group, **fields)
            if metadata_changed:
                group.deliveries.update(revision=F("revision") + 1)
        added = add_deliveries(group, items) if items else []
        if goal_id:
            append_delivery_links(goal_id, [row.pk for row in added])
        rows = delivery_queryset().filter(group=group)
        return Response(dict(group=group_payload(group), deliveries=[delivery_payload(row) for row in rows]),
                        status=201 if pk is None else 200)


RECEIVE_FIELDS = {"receivedDate", "receivedTime", "evidence"}
DEADLINE_FIELDS = {"dueDate", "dueTime", "dueTentative", "reason"}
ACTION_FIELDS = {
    "dispatch": set(), "receive": RECEIVE_FIELDS, "receiveAndAccept": RECEIVE_FIELDS, "accept": set(),
    "return": DEADLINE_FIELDS | {"followUpDate"}, "reschedule": DEADLINE_FIELDS,
    "changeParty": {"partyId", "reason"}, "cancel": {"reason"}, "reopen": {"reason"},
    "undo": set(), "linkTask": {"taskId"}, "createTask": {"taskTitle", "taskDueDate"},
    "setFollowUp": {"followUpDate"},
}


class ActionInput(DeadlineInput):
    action = serializers.ChoiceField(choices=tuple(ACTION_FIELDS))
    revision = PositiveInt()
    reason = serializers.CharField(required=False, max_length=1000)
    evidence = serializers.CharField(required=False, max_length=1500)
    receivedDate = CalendarDate(required=False, allow_null=True)
    receivedTime = ClockTime(required=False, allow_null=True)
    partyId = PositiveInt(required=False)
    taskId = PositiveInt(allow_null=True, required=False)
    taskTitle = serializers.CharField(max_length=300, required=False)
    taskDueDate = CalendarDate(allow_null=True, required=False)

    def validate(self, fields):
        super().validate(fields)
        action = fields["action"]
        check(not fields.keys() - {"revision", "action"} - ACTION_FIELDS[action], "请核对本次操作的内容。")
        required = {"reschedule": "dueDate", "changeParty": "partyId", "setFollowUp": "followUpDate",
                    "linkTask": "taskId", "createTask": "taskTitle"}.get(action)
        check(not required or required in fields, "请补全本次操作的内容。")
        return fields


class DispatchEntry(Form):
    id = PositiveInt()
    revision = PositiveInt()


class DispatchInput(Form):
    deliveries = DispatchEntry(many=True, max_length=100, allow_empty=False)


def receive(row, fields, now):
    check(row.status in AWAITING, "只能登记待交付或待补交的回件。")
    day, at = fields.get("receivedDate"), fields.get("receivedTime")
    if day is None:
        check(not at and "receivedDate" not in fields, "请填写实际收到日期。")
        day, at = now.date(), now.time()
    check(day < now.date() or (day == now.date() and (not at or at <= now.time())), "收到日期或时刻不能晚于现在。")
    row.received_date, row.received_time = day, at
    row.status = Status.REVIEW


def change_party(row, party_id):
    check(party_id != row.party_id, "请选择其他责任方。")
    party = Party.objects.filter(pk=party_id, active=True, deleted=False).first()
    check(party, "请选择仍在使用的责任方。")
    check((party_id, normalized(row.title)) not in delivery_keys(row.group, row.pk),
          "该责任方在本清单中已有相同交付。")
    row.party = party


def link_task(row, action, fields):
    if action == "createTask":
        check(row.task_id is None, "已有个人待办，请先解除关联。")
        row.task, _ = create_task(title=fields["taskTitle"], due_date=fields.get("taskDueDate"),
                                  matter_id=row.group.matter_id)
    else:
        pk = fields["taskId"]
        check(pk != row.task_id, "请选择新的待办或解除已有关联。")
        check(not pk or Task.objects.filter(pk=pk).exclude(status=Task.Status.DONE).exists(),
              "请选择尚未完成的待办。")
        row.task_id = pk


def undo(row, now):
    event = row.events.order_by("-id").first()
    if not event or event.after.get("revision") != row.revision:
        raise Changed()
    check(event.action not in ("create", "undo", "createTask"), "此操作不支持撤销。")
    check(timedelta(0) <= now - event.at <= UNDO_WINDOW, "已超过 30 秒撤销时间，请核对当前记录。")
    values = event.before
    if values["taskId"] and values["taskId"] != row.task_id:
        check(Task.objects.filter(pk=values["taskId"]).exists(), "原待办已移除，不能恢复关联。")
    if event.action == "changeParty":
        check(Party.objects.filter(pk=values["partyId"], active=True, deleted=False).exists(),
              "原责任方已删除或停用，无法撤销。")
    if event.action in ("cancel", "changeParty"):
        check((values["partyId"], normalized(row.title)) not in delivery_keys(row.group, row.pk),
              "清单中已有相同交付，无法撤销。")
    row.status = values["status"]
    row.party_id, row.task_id = values["partyId"], values["taskId"]
    row.due_tentative = values["dueTentative"]
    for attr, key, kind in (
        ("due_date", "dueDate", date), ("due_time", "dueTime", time),
        ("first_due_date", "firstDueDate", date), ("first_due_time", "firstDueTime", time),
        ("follow_up_date", "followUpDate", date), ("dispatched_at", "dispatchedAt", datetime),
        ("accepted_at", "acceptedAt", datetime),
    ):
        setattr(row, attr, kind.fromisoformat(values[key]) if values[key] else None)
    received = values["receivedAt"]
    row.received_date = date.fromisoformat(received[:10]) if received else None
    row.received_time = datetime.fromisoformat(received).time() if received and "T" in received else None


def transition(row, fields, now):
    action = fields["action"]
    if action == "undo":
        return undo(row, now)
    if action == "reopen":
        check(row.status == Status.ACCEPTED, "只能重新打开已通过的交付。")
    elif action in ("createTask", "linkTask"):
        check(row.status != Status.CANCELLED, "已取消的交付无法关联待办。")
        return link_task(row, action, fields)
    else:
        check(row.status in OPEN, "交付已关闭，请核对当前状态。")
    if action in ("return", "cancel", "reopen") or (
        action in ("changeParty", "reschedule") and row.status != Status.DRAFT
    ):
        check(fields.get("reason"), "请记录原因或需要补交的内容。")
    if action == "dispatch":
        dispatch(row)
    elif action in ("receive", "receiveAndAccept", "accept"):
        if action != "accept":
            receive(row, fields, now)
        if action != "receive":
            check(row.status == Status.REVIEW, "请先登记收到材料。")
            row.accepted_at = now
            row.status = Status.ACCEPTED
    elif action == "return":
        check(row.status == Status.REVIEW, "只能退回待核对的交付。")
        row.status = Status.RETURNED
        row.received_date = row.received_time = None
        row.follow_up_date = fields.get("followUpDate")
        assign_deadline(row, fields)
    elif action == "reschedule":
        check(row.status != Status.REVIEW, "已经收到材料，如需补交请先退回。")
        assign_deadline(row, fields)
    elif action == "setFollowUp":
        row.follow_up_date = fields["followUpDate"]
    elif action == "changeParty":
        change_party(row, fields["partyId"])
    elif action == "cancel":
        row.status = Status.CANCELLED
    elif action == "reopen":
        row.accepted_at = None
        row.status = Status.REVIEW
    remember_deadline(row)


def save_action(row, fields):
    if fields["revision"] != row.revision:
        raise Changed()
    now = timezone.localtime()
    before = delivery_payload(row, now)
    transition(row, fields, now)
    revise(row, party_id=row.party_id, task_id=row.task_id, status=row.status,
           due_date=row.due_date, due_time=row.due_time, due_tentative=row.due_tentative,
           first_due_date=row.first_due_date, first_due_time=row.first_due_time,
           follow_up_date=row.follow_up_date, received_date=row.received_date, received_time=row.received_time,
           dispatched_at=row.dispatched_at, accepted_at=row.accepted_at)
    after = delivery_payload(row, now)
    DeliveryEvent.objects.create(delivery=row, action=fields["action"], before=before, after=after,
                                 reason=fields.get("reason", ""), evidence=fields.get("evidence", ""))
    return after


@api_view(["GET", "POST"])
def delivery(request, pk):
    with guarded():
        row = get_object_or_404(delivery_queryset(), pk=valid_pk(pk))
        if request.method == "POST":
            save_action(row, checked(ActionInput(data=request.data)))
        return Response(detail(row))


@api_view(["POST"])
def dispatch_many(request):
    items = checked(DispatchInput(data=request.data))["deliveries"]
    ids = [item["id"] for item in items]
    check(len(set(ids)) == len(ids), "同一交付只能选择一次。")
    with guarded():
        rows = delivery_queryset().filter(status=Status.DRAFT).in_bulk(ids)
        if len(rows) != len(ids) or any(rows[item["id"]].revision != item["revision"] for item in items):
            raise Changed("部分交付已变化，整批未下发。请刷新后核对。")
        return Response({"deliveries": [save_action(rows[item["id"]], {**item, "action": "dispatch"})
                                        for item in items]})
