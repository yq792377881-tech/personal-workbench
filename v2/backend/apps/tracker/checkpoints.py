from django.db.models import Exists
from django.shortcuts import get_object_or_404
from django.utils import timezone
from rest_framework import serializers
from rest_framework.response import Response
from rest_framework.views import APIView

from .models import Task, TaskCheckpoint


class CheckpointSerializer(serializers.ModelSerializer):
    nextStep = serializers.CharField(source="next_step", max_length=500)
    fingerprint = serializers.RegexField(r"^[a-f0-9]{64}\Z", allow_blank=True)
    filename = serializers.CharField(max_length=255, allow_blank=True)
    revision = serializers.IntegerField(min_value=0)
    paused = serializers.BooleanField()
    updatedAt = serializers.DateTimeField(source="updated_at", read_only=True)

    class Meta:
        model = TaskCheckpoint
        fields = ("progress", "location", "nextStep", "filename", "fingerprint", "paused", "revision", "updatedAt")

    def validate(self, attrs):
        if bool(attrs["filename"]) != bool(attrs["fingerprint"]):
            raise serializers.ValidationError("文件名和摘要必须同时提供或同时留空。")
        return attrs


class TaskCheckpointView(APIView):
    def get(self, request, pk):
        task = get_object_or_404(Task, pk=pk)
        checkpoint = TaskCheckpoint.objects.filter(task=task).first()
        return Response({
            "title": task.title,
            "checkpoint": CheckpointSerializer(checkpoint).data if checkpoint else None,
        })

    def put(self, request, pk):
        task = get_object_or_404(Task, pk=pk)
        serializer = CheckpointSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        data = dict(serializer.validated_data)
        revision = data.pop("revision")
        conflict = Response({"detail": "这条进度已被更新。请先保留输入的文字，再重新打开。"}, status=409)
        if revision == 0:
            if not data["paused"]:
                return Response({"detail": "请先保存暂停位置。"}, status=400)
            _, created = TaskCheckpoint.objects.get_or_create(task=task, defaults=data)
            if not created:
                return conflict
        else:
            checkpoint = TaskCheckpoint.objects.filter(task=task, revision=revision)
            unmet = task.prerequisite_links.exclude(prerequisite__status=Task.Status.DONE)
            if not data["paused"]:
                # 恢复时在同一条 UPDATE 中校验前置和版本，暂停与保存进度不受影响。
                checkpoint = checkpoint.filter(~Exists(unmet))
            changed = checkpoint.update(**data, revision=revision + 1, updated_at=timezone.now())
            if not changed:
                if not data["paused"]:
                    first = unmet.order_by("prerequisite_id").values_list("prerequisite_id", flat=True).first()
                    if first:
                        return Response({"detail": f"前置待办 #{first} 尚未完成，暂时无法恢复工作。"}, status=409)
                return conflict
        return Response({"revision": revision + 1})
