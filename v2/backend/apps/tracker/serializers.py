from django.db.models import Prefetch, prefetch_related_objects
from rest_framework import serializers

from .models import Matter, Priority, Task, TaskDependency, WorkLog


class MatterLinkSerializer(serializers.ModelSerializer):
    """列表里挂在待办或日志上的事项，只带编号和标题。"""

    number = serializers.IntegerField(read_only=True, source="id")

    class Meta:
        model = Matter
        fields = ["id", "number", "title"]


class MatterSerializer(serializers.ModelSerializer):
    """接口字段用驼峰命名，和现有系统的接口风格保持一致。"""

    number = serializers.IntegerField(read_only=True, source="id")
    targetDate = serializers.DateField(required=False, allow_null=True, source="target_date")
    nextStep = serializers.CharField(required=False, allow_blank=True, max_length=300, source="next_step")
    nextWeekPlan = serializers.CharField(required=False, allow_blank=True, source="next_week_plan")
    risk = serializers.CharField(required=False, allow_blank=True)
    riskOpen = serializers.BooleanField(required=False, source="risk_open")
    completedAt = serializers.DateTimeField(read_only=True, source="completed_at")
    createdAt = serializers.DateTimeField(read_only=True, source="created_at")
    updatedAt = serializers.DateTimeField(read_only=True, source="updated_at")

    class Meta:
        model = Matter
        fields = [
            "id", "number", "title", "status", "priority", "targetDate", "nextStep", "nextWeekPlan",
            "risk", "riskOpen", "notes", "completedAt", "createdAt", "updatedAt",
        ]
        read_only_fields = ["completedAt", "createdAt", "updatedAt"]

    def validate_priority(self, value):
        return Priority(value).value


def task_link(task):
    due_date = task.due_date.isoformat() if task.due_date else None
    return dict(id=task.id, title=task.title, status=task.status, dueDate=due_date)


def load_dependencies(tasks):
    def links(related):
        fields = [f"{related}__{key}" for key in ("id", "title", "status", "due_date")]
        return TaskDependency.objects.select_related(related).only(
            "task_id", "prerequisite_id", *fields
        ).order_by(related + "_id")

    prefetch_related_objects(
        tasks,
        Prefetch("prerequisite_links", queryset=links("prerequisite")),
        Prefetch("dependent_links", queryset=links("task")),
    )


class TaskListSerializer(serializers.ListSerializer):
    def to_representation(self, data):
        rows = list(data)
        load_dependencies(rows)
        return super().to_representation(rows)


class TaskSerializer(serializers.ModelSerializer):
    number = serializers.IntegerField(read_only=True, source="id")
    matter = MatterLinkSerializer(read_only=True)
    matterId = serializers.PrimaryKeyRelatedField(
        queryset=Matter.objects.all(), source="matter", allow_null=True, required=False
    )
    dueDate = serializers.DateField(required=False, allow_null=True, source="due_date")
    plannedDate = serializers.DateField(required=False, allow_null=True, source="planned_date")
    doneAt = serializers.DateTimeField(read_only=True, source="done_at")
    prerequisites = serializers.SerializerMethodField()
    dependents = serializers.SerializerMethodField()
    createdAt = serializers.DateTimeField(read_only=True, source="created_at")
    updatedAt = serializers.DateTimeField(read_only=True, source="updated_at")

    class Meta:
        model = Task
        list_serializer_class = TaskListSerializer
        fields = [
            "id", "number", "title", "status", "dueDate", "priority", "matter", "matterId", "repeat",
            "notes", "plannedDate", "doneAt", "createdAt", "updatedAt", "prerequisites", "dependents",
        ]

    def to_representation(self, instance):
        if not self.parent:
            load_dependencies([instance])
        return super().to_representation(instance)

    def get_prerequisites(self, task):
        return [task_link(edge.prerequisite) for edge in task.prerequisite_links.all()]

    def get_dependents(self, task):
        return [task_link(edge.task) for edge in task.dependent_links.all()]

    def validate_title(self, value):
        value = value.strip()
        if not value:
            raise serializers.ValidationError("标题不能为空。")
        return value

    def validate(self, attrs):
        repeat = attrs.get("repeat", self.instance.repeat if self.instance else Task.Repeat.NONE)
        due_date = attrs.get("due_date", self.instance.due_date if self.instance else None)
        if repeat != Task.Repeat.NONE and due_date is None:
            raise serializers.ValidationError({"dueDate": "选了重复规则必须填截止日期。"})
        return attrs


class LogSerializer(serializers.ModelSerializer):
    number = serializers.IntegerField(read_only=True, source="id")
    matter = MatterLinkSerializer(read_only=True)
    matterId = serializers.PrimaryKeyRelatedField(
        queryset=Matter.objects.all(), source="matter", allow_null=True, required=False
    )
    createdAt = serializers.DateTimeField(read_only=True, source="created_at")
    updatedAt = serializers.DateTimeField(read_only=True, source="updated_at")

    class Meta:
        model = WorkLog
        fields = ["id", "number", "date", "content", "matter", "matterId", "createdAt", "updatedAt"]

    def validate_content(self, value):
        value = value.strip()
        if not value:
            raise serializers.ValidationError("内容不能为空。")
        return value
