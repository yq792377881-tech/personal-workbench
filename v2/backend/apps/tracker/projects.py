"""项目只保存阶段、里程碑和事项关系。项目进展按当前关联实时读取。"""
from collections import defaultdict

from django.db import IntegrityError, OperationalError, transaction
from django.db.models import F, Prefetch
from django.shortcuts import get_object_or_404
from rest_framework import serializers
from rest_framework.decorators import api_view
from rest_framework.exceptions import APIException, ValidationError
from rest_framework.response import Response

from apps.attention.models import Attention, Clue
from apps.planning.goals import MAX_ID, MAX_LINKS, PositiveInt

from .models import Matter, Milestone, Project, Task, WorkLog
from .services import ordered_tasks


class ProjectChanged(APIException):
    status_code = 409
    default_detail = "项目或关联事项已变化，请刷新后再保存。"


class Flag(serializers.BooleanField):
    def to_internal_value(self, value):
        if type(value) is not bool:
            self.fail("invalid")
        return value


class MilestoneInput(serializers.ModelSerializer):
    id = PositiveInt(required=False)
    done = Flag(required=False)

    class Meta:
        model = Milestone
        fields = ("id", "title", "date", "criterion", "result", "done")


class ProjectInput(serializers.ModelSerializer):
    title = serializers.CharField(max_length=200, required=False)
    revision = PositiveInt(required=False)
    targetDate = serializers.DateField(source="target_date", allow_null=True, required=False)
    favorite = Flag(required=False)
    archived = Flag(required=False)
    matterIds = serializers.ListField(child=PositiveInt(), max_length=MAX_LINKS, required=False)
    milestones = MilestoneInput(many=True, max_length=MAX_LINKS, required=False)

    class Meta:
        model = Project
        fields = ("title", "stage", "targetDate", "deliverable", "criterion", "favorite",
                  "archived", "revision", "matterIds", "milestones")

    def validate_matterIds(self, ids):
        if len(ids) != len(set(ids)):
            raise ValidationError("同一个事项只需关联一次。")
        return ids

    def validate(self, attrs):
        if self.instance is None:
            if "revision" in attrs or "id" in self.initial_data:
                raise ValidationError({"detail": "新项目无需指定编号和版本。"})
            if "title" not in attrs:
                raise ValidationError({"title": "请填写项目名称。"})
        else:
            if "revision" not in attrs:
                raise ValidationError({"revision": "请提交当前项目版本。"})
            if attrs["revision"] != self.instance.revision:
                raise ProjectChanged()
            if attrs.keys() == {"revision"}:
                raise ValidationError({"detail": "请选择要保存的项目内容。"})
            if "id" in self.initial_data and self.initial_data["id"] != self.instance.pk:
                raise ValidationError({"detail": "项目编号不一致。"})
        ids = attrs.get("matterIds")
        if ids and Matter.objects.filter(pk__in=ids).count() != len(ids):
            raise ValidationError({"matterIds": "关联事项不存在，请重新选择。"})
        return attrs


def replace_milestones(project, rows):
    existing = {m.pk: m for m in project.milestones.all()}
    received = [r["id"] for r in rows if "id" in r]
    if len(set(received)) != len(received) or set(received) - existing.keys():
        raise ValidationError({"milestones": "里程碑编号重复或不属于本项目，请刷新后核对。"})
    removed = existing.keys() - set(received)
    if removed and project.delivery_groups.filter(milestone_id__in=removed).exists():
        raise ValidationError({"milestones": "该里程碑仍有关联交付，请先在交付清单中解除关联。"})
    if any(existing[pk].result or existing[pk].done for pk in removed):
        raise ValidationError({"milestones": "不能直接移除已完成或已有结果的里程碑。"})
    for position, row in enumerate(rows):
        pk = row.get("id")
        if pk is None:
            project.milestones.create(position=position, **row)
        else:
            if existing[pk].result and row.get("result") == "":
                raise ValidationError({"milestones": "已有里程碑结果不能清空，请保留或更新原记录。"})
            project.milestones.filter(pk=pk).update(position=position, **{k: v for k, v in row.items() if k != "id"})
    project.milestones.filter(pk__in=removed).delete()


def save_project(pk, data):
    project = get_object_or_404(Project.objects.select_for_update(), pk=pk) if pk else None
    form = ProjectInput(project, data=data)
    form.is_valid(raise_exception=True)
    values = dict(form.validated_data)
    ids = values.pop("matterIds", None)
    milestones = values.pop("milestones", None)
    if project is None:
        project = Project.objects.create(**values)
    else:
        revision = values.pop("revision")
        if not Project.objects.filter(pk=pk, revision=revision).update(**values, revision=F("revision") + 1):
            raise ProjectChanged()
    if ids is not None:
        project.matters.set(ids)
    if milestones is not None:
        replace_milestones(project, milestones)
    return project.pk


def task_detail(task):
    outcome = getattr(task, "outcome", None)
    current = task.status == Task.Status.DONE and outcome and task.done_at == outcome.completed
    return dict(
        id=task.pk, title=task.title, status=task.status, dueDate=task.due_date, priority=task.priority,
        outcome=dict(result=outcome.result, evidence=outcome.evidence) if current else None,
        clues=[dict(id=c.pk, sourceId=c.source_id, source=c.source.name, line=c.line, quote=c.quote)
               for c in task.clue_set.all()],
    )


def matter_detail(matter, items):
    return dict(
        id=matter.pk, title=matter.title, status=matter.status, targetDate=matter.target_date,
        nextStep=matter.next_step, risk=matter.risk, riskOpen=matter.risk_open,
        tasks=[task_detail(task) for task in matter.tasks.all()],
        items=items[matter.pk],
        logs=[dict(id=row.pk, date=row.date, content=row.content) for row in matter.logs.all()],
    )


def project_details(queryset):
    # 只读取所关联事项的记录。跨项目共享同一事项时复用同一份明细。
    projects = list(queryset.prefetch_related(
        Prefetch("milestones", queryset=Milestone.objects.order_by("position", "id")),
        Prefetch("matters", queryset=Matter.objects.only("id").order_by("id"), to_attr="links"),
    ).order_by("archived", "-favorite", F("target_date").asc(nulls_last=True), "-id"))
    ids = {m.pk for p in projects for m in p.links}
    items = defaultdict(list)
    for item in Attention.objects.filter(matter_id__in=ids, comparison=None).order_by("id"):
        items[item.matter_id].append(dict(
            id=item.pk, title=item.title, kind=item.kind, date=item.date, dueDate=item.due_date,
            resolved=bool(item.resolved), conclusion=item.conclusion,
        ))
    clues = Clue.objects.select_related("source").only("task_id", "line", "quote", "source__name").order_by("id")
    tasks = ordered_tasks(Task.objects.select_related("outcome")).prefetch_related(Prefetch("clue_set", queryset=clues))
    matters = Matter.objects.filter(pk__in=ids).prefetch_related(
        Prefetch("tasks", queryset=tasks), Prefetch("logs", queryset=WorkLog.objects.order_by("-date", "-id")),
    )
    details = {m.pk: matter_detail(m, items) for m in matters}
    return [dict(
        id=p.pk, title=p.title, stage=p.stage, targetDate=p.target_date, deliverable=p.deliverable,
        criterion=p.criterion, favorite=p.favorite, archived=p.archived, revision=p.revision,
        matterIds=[m.pk for m in p.links], matters=[details[m.pk] for m in p.links],
        milestones=MilestoneInput(p.milestones.all(), many=True).data,
    ) for p in projects]


@api_view(["GET", "POST", "PUT"])
def projects(request, pk=None):
    if (request.method == "PUT") != (pk is not None):
        return Response(status=405)
    if pk is not None and not 0 < pk <= MAX_ID:
        raise ValidationError({"detail": "项目编号无效。"})
    try:
        with transaction.atomic():
            if request.method == "GET":
                return Response({"results": project_details(Project.objects.all())})
            saved = save_project(pk, request.data)
            result, = project_details(Project.objects.filter(pk=saved))
            return Response(result, status=201 if pk is None else 200)
    except IntegrityError as exc:
        raise ProjectChanged() from exc
    except OperationalError as exc:
        if "locked" not in str(exc).lower():
            raise
        raise ProjectChanged("另一项操作正在修改项目，请刷新重试。") from exc
