from datetime import timedelta

from django.db import transaction
from django.shortcuts import get_object_or_404
from rest_framework import serializers
from rest_framework.decorators import api_view
from rest_framework.response import Response

from apps.journal.models import Review
from apps.tracker.models import Task, TaskDependency
from .calendar import check
from .models import TemplateBatch, WorkTemplate


class StepSerializer(serializers.Serializer):
    title = serializers.CharField(max_length=160)
    condition = serializers.CharField(max_length=400)
    ahead = serializers.IntegerField(min_value=0, max_value=365)
    depends = serializers.IntegerField(min_value=0, default=0)


class TemplateSerializer(serializers.ModelSerializer):
    steps = StepSerializer(many=True, allow_empty=False, max_length=30)
    verified = serializers.BooleanField(write_only=True)
    reviewTitle = serializers.CharField(source="review.title", read_only=True, default="")
    reviewValidity = serializers.CharField(source="review.validity", read_only=True, default=None)
    currentRevision = serializers.IntegerField(source="review.revision", read_only=True, default=None)

    class Meta:
        model = WorkTemplate
        fields = ("id", "title", "review", "revision", "method", "steps", "verified",
                  "reviewTitle", "reviewValidity", "currentRevision")

    def validate(self, data):
        check(data.pop("verified"), "请先验证方法。")
        review = data.get("review")
        if review:
            check(review.validity != Review.Validity.RETIRED, "方法已失效，不能创建模板。")
            check(review.revision == data.get("revision"), "复盘版本已变化，请重新核对方法。")
            data["method"] = review.method
        else:
            data["revision"] = None
        check(data.get("method", "").strip(), "请填写或选择已验证的方法。")
        for n, step in enumerate(data["steps"]):
            dep = step["depends"]
            check(dep <= n, "只能依赖当前步骤之前的步骤。")
            if dep:
                check(data["steps"][dep - 1]["ahead"] >= step["ahead"], "前置步骤的截止日不能晚于后续步骤。")
        return data


@api_view(["GET", "POST"])
@transaction.atomic
def templates(request):
    if request.method == "GET":
        return Response(TemplateSerializer(WorkTemplate.objects.select_related("review").order_by("-id"), many=True).data)
    form = TemplateSerializer(data=request.data)
    form.is_valid(raise_exception=True)
    form.save()
    return Response(form.data, status=201)


class BatchSerializer(serializers.Serializer):
    due = serializers.DateField()
    confirm = serializers.BooleanField(default=False)
    preview = serializers.ListField(child=serializers.DictField(), required=False)


@api_view(["POST"])
@transaction.atomic
def generate(request, pk):
    template = get_object_or_404(WorkTemplate.objects.select_related("review"), pk=pk)
    form = BatchSerializer(data=request.data)
    form.is_valid(raise_exception=True)
    params = form.validated_data
    due = params["due"]
    check(due.year >= 1901, "交付日期超出范围。")
    preview = [{**s, "due": (due - timedelta(days=s["ahead"])).isoformat()} for s in template.steps]
    batch = TemplateBatch.objects.filter(template=template, due=due).first()
    if batch or not params["confirm"]:
        return Response(dict(steps=preview, tasks=batch.tasks if batch else [], existing=bool(batch)))
    check(not template.review_id or template.review.validity != Review.Validity.RETIRED, "原方法已失效，不能生成新待办。")
    check(not template.review_id or template.review.revision == template.revision, "原方法已更新，请重新核对并另存模板。")
    check(params.get("preview") == preview, "请先预览并核对本期步骤。")
    batch = TemplateBatch.objects.create(template=template, due=due)
    task_ids = []
    dependencies = []
    for step in preview:
        notes = [f"工作模板 #{template.id} · 交付日 {due}", "完成条件　" + step["condition"]]
        if step["depends"]:
            notes.append(f"生成时前置待办 #{task_ids[step['depends'] - 1]}")
        task = Task.objects.create(title=step["title"], due_date=step["due"], notes="\n".join(notes))
        if step["depends"]:
            dependencies.append(TaskDependency(task=task, prerequisite_id=task_ids[step["depends"] - 1]))
        task_ids.append(task.id)
    TaskDependency.objects.bulk_create(dependencies)
    batch.tasks = task_ids
    batch.save(update_fields=["tasks"])
    return Response(dict(steps=preview, tasks=task_ids, existing=False), status=201)
