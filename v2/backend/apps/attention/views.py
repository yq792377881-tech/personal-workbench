from functools import wraps

from django.conf import settings
from django.db import OperationalError, transaction
from django.db.models import F
from django.utils import timezone
from rest_framework import serializers
from rest_framework.decorators import api_view
from rest_framework.response import Response

from apps.planning.goals import MAX_ID, PositiveInt
from apps.tracker.models import Matter
from .matching import evidence, grouped
from .models import Attention, Clue


class ItemSerializer(serializers.ModelSerializer):
    matter = PositiveInt(source="matter_id", required=False, allow_null=True)
    dueDate = serializers.DateField(source="due_date", required=False, allow_null=True)
    reviewDate = serializers.DateField(source="review_date", required=False, allow_null=True)

    class Meta:
        model = Attention
        fields = ("id", "kind", "title", "date", "dueDate", "reason", "conclusion", "matter",
                  "reviewDate", "resolved", "revision", "comparison", "improvement", "criterion")
        read_only_fields = ("resolved", "revision")

    def validate_matter(self, value):
        if value is not None and not Matter.objects.filter(pk=value).exists():
            raise serializers.ValidationError("所选事项已不存在，请重新选择。")
        return value

    def validate(self, attrs):
        if not settings.BUSINESS_ENABLED and not self.instance and attrs.get("comparison") is not None:
            raise serializers.ValidationError("此版本不支持新增专题关联。")
        if self.instance and "comparison" in attrs and self.instance.comparison_id != getattr(attrs["comparison"], "pk", None):
            raise serializers.ValidationError("已保存的跟进不能更换原始经营专题。")
        if attrs.get("matter_id") and (attrs.get("comparison") or getattr(self.instance, "comparison_id", None)):
            raise serializers.ValidationError("原有专题跟进不能关联个人事项。")
        if not attrs.get("conclusion") and attrs.get("review_date"):
            raise serializers.ValidationError("复查日期需要先记录结论。")
        if not self.instance and attrs.get("conclusion"):
            raise serializers.ValidationError("新建条目需先保留为待处理。")
        return attrs


def open_items():
    return Attention.objects.filter(resolved=None).order_by(F("date").asc(nulls_last=True), "-id")


@api_view(["GET"])
def summary(request):
    pending = Clue.objects.filter(status="pending").select_related("source").order_by("-source_id", "id")
    groups = list(grouped(pending))
    return Response({
        "pending": len(groups),
        "clues": [{"id": c.pk, "title": evidence(c)["topic"], "source": c.source.name}
                  for c in (group[0] for group in groups[:5])],
        "items": ItemSerializer(open_items(), many=True).data,
    })


def guard_changes(view):
    @wraps(view)
    def guarded(request, *args, **kwargs):
        if request.method == "GET":
            return view(request, *args, **kwargs)
        try:
            with transaction.atomic():
                return view(request, *args, **kwargs)
        except OperationalError as exc:
            if "locked" not in str(exc).lower():
                raise
            return Response({"detail": "另一项变更正在保存，请刷新后重新核对。"}, status=409)
    return guarded


@api_view(["GET", "POST"])
@guard_changes
def items(request):
    if request.method == "GET":
        return Response({
            "items": ItemSerializer(open_items(), many=True).data,
            "resolved": ItemSerializer(Attention.objects.exclude(resolved=None).order_by("-resolved"), many=True).data,
            "today": timezone.localdate(),
        })
    item = ItemSerializer(data=request.data)
    item.is_valid(raise_exception=True)
    item.save()
    return Response(item.data, status=201)


@api_view(["PUT"])
@guard_changes
def update_item(request, pk):
    if not 0 < pk <= MAX_ID:
        return Response({"detail": "条目编号无效。"}, status=400)
    item = Attention.objects.filter(pk=pk).first()
    if not item:
        return Response({"detail": "条目不存在。"}, status=404)
    payload = ItemSerializer(item, data=request.data)
    payload.is_valid(raise_exception=True)
    values = payload.validated_data
    if not item.resolved and values.get("conclusion"):
        values["resolved"] = timezone.now()
    if item.resolved and not values.get("conclusion"):
        return Response({"detail": "不能清空已记录的结论。"}, status=400)
    revision = request.data.get("revision")
    if type(revision) is not int or not 0 < revision <= MAX_ID:
        return Response({"detail": "缺少有效的跟进版本。"}, status=400)
    if revision != item.revision or not Attention.objects.filter(
        id=pk, revision=item.revision
    ).update(**values, revision=F("revision") + 1, updated=timezone.now()):
        return Response({"detail": "此条目已更新。请关闭后重新打开对照。"}, status=409)
    item.refresh_from_db()
    return Response(ItemSerializer(item).data)
