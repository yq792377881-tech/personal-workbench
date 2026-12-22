from decimal import Decimal, ROUND_HALF_UP
from functools import wraps

from django.conf import settings
from django.db import OperationalError, transaction
from django.db.models import Case, IntegerField, Value, When
from django.http import JsonResponse
from django.shortcuts import get_object_or_404
from django.urls import path
from django.utils import timezone
from rest_framework import serializers
from rest_framework.decorators import api_view
from rest_framework.response import Response

from apps.planning.goals import MAX_ID, PositiveInt
from apps.tracker.models import Matter
from .explanations import explanations, preview_explanations
from .models import Comparison, Review
from .recommendations import task_methods
from .retrospective import effort, retrospective


class ComparisonSerializer(serializers.ModelSerializer):
    period = serializers.RegexField(r"^[1-9]\d{3}-(0[1-9]|1[0-2])$")
    base = serializers.RegexField(r"^[1-9]\d{3}-(0[1-9]|1[0-2])$")

    class Meta:
        model = Comparison
        fields = ("id", "name", "metric", "period", "base", "current", "previous",
                  "adjustment", "scope", "source", "confirmed")

    def validate(self, data):
        if data["base"] >= data["period"]:
            raise serializers.ValidationError("基期必须早于本期。")
        if data.get("confirmed") and not data.get("scope"):
            raise serializers.ValidationError("请填写共同范围及调整依据。")
        return data

    def to_representation(self, obj):
        data = super().to_representation(obj)
        data.update(rawDelta=str(obj.current - obj.previous), adjusted=None, delta=None, rate=None)
        if obj.confirmed:
            adjusted = obj.current + obj.adjustment
            delta = adjusted - obj.previous
            data.update(adjusted=str(adjusted), delta=str(delta))
            if obj.previous > 0:
                data["rate"] = str((delta * 100 / obj.previous).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP))
        return data


class ReviewSerializer(serializers.ModelSerializer):
    matter = PositiveInt(source="matter_id", required=False, allow_null=True)
    validatedOn = serializers.DateField(source="validated_on", read_only=True, allow_null=True)
    revalidate = serializers.BooleanField(write_only=True, required=False)

    class Meta:
        model = Review
        fields = ("id", "date", "title", "fact", "decision", "method", "reference", "comparison", "revision",
                  "matter", "applicability", "validity", "validation", "validatedOn", "revalidate")
        read_only_fields = ("revision",)

    def validate_matter(self, value):
        if value is not None and not Matter.objects.filter(pk=value).exists():
            raise serializers.ValidationError("所选事项已不存在，请重新选择。")
        return value

    def validate_comparison(self, value):
        if not settings.BUSINESS_ENABLED and getattr(value, "pk", None) != getattr(self.instance, "comparison_id", None):
            raise serializers.ValidationError("此版本不支持更改原有专题关联。")
        return value

    def validate(self, data):
        previous = self.instance or Review()
        status = data.get("validity", previous.validity)
        method = data.get("method", previous.method)
        scope = data.get("applicability", previous.applicability)
        evidence = data.get("validation", previous.validation)
        changed = method != previous.method or scope != previous.applicability
        status_changed = status != previous.validity
        # 回传整份旧表单不代表用户重新核验过新方法。沿用原依据需主动确认。
        rechecked = data.pop("revalidate", False) or (
            "validity" in data and evidence != previous.validation and bool(evidence)
        )
        if status == Review.Validity.PENDING or (changed and not status_changed and not rechecked):
            data.update(validity=Review.Validity.PENDING, validation="", validated_on=None)
            return data
        if not method.strip() or not scope.strip() or not evidence.strip():
            raise serializers.ValidationError({"detail": "请填写方法、适用范围和验证或失效依据。"})
        if status_changed and ("validation" not in data or not rechecked):
            raise serializers.ValidationError({"validation": "更改状态时请填写本次验证或失效依据。"})
        if rechecked or evidence != previous.validation:
            data["validated_on"] = timezone.localdate()
        return data


def collection(request, model, serializer):
    if request.method == "GET":
        return Response(serializer(model.objects.order_by("-id"), many=True).data)
    form = serializer(data=request.data)
    form.is_valid(raise_exception=True)
    form.save()
    return Response(form.data, status=201)


@api_view(["GET", "POST"])
def comparisons(request):
    return collection(request, Comparison, ComparisonSerializer)


@api_view(["GET"])
def methods(request, pk):
    case = get_object_or_404(Comparison, pk=pk)
    matches = (Review.objects.select_related("comparison")
               .filter(comparison__metric=case.metric, comparison__period__lt=case.period)
               .exclude(method="")
               .annotate(same=Case(When(comparison__name=case.name, then=Value(1)),
                                   default=Value(0), output_field=IntegerField()))
               .order_by("-same", "-comparison__period", "-date", "-pk")[:3])
    return Response([dict(id=r.pk, title=r.title, method=r.method, period=r.comparison.period,
                          same=bool(r.same), comparison=r.comparison_id, confirmed=r.comparison.confirmed)
                     for r in matches])


def review_transaction(view):
    @wraps(view)
    def guarded(*args, **kwargs):
        try:
            with transaction.atomic():
                return view(*args, **kwargs)
        except OperationalError as exc:
            if "locked" not in str(exc).lower():
                raise
            return Response({"detail": "另一项变更正在保存，请重新核对复盘。"}, status=409)

    return guarded


@api_view(["GET", "POST"])
@review_transaction
def reviews(request):
    return collection(request, Review, ReviewSerializer)


@api_view(["PATCH"])
@review_transaction
def edit_review(request, pk):
    if not 0 < pk <= MAX_ID:
        return Response({"detail": "复盘编号无效。"}, status=400)
    review = get_object_or_404(Review, pk=pk)
    revision = request.data.get("revision") if isinstance(request.data, dict) else None
    if type(revision) is not int or not 0 < revision <= MAX_ID:
        return Response({"detail": "缺少有效的复盘版本。"}, status=400)
    if revision != review.revision:
        return Response({"detail": "复盘已在其他页面修改。请保留当前文字，重新核对版本。"}, status=409)
    form = ReviewSerializer(review, data=request.data, partial=True)
    form.is_valid(raise_exception=True)
    updated = Review.objects.filter(pk=pk, revision=revision).update(
        **form.validated_data, revision=revision+1, updated=timezone.now())
    if not updated:
        return Response({"detail": "复盘已在其他页面修改。请保留当前文字，重新核对版本。"}, status=409)
    review.refresh_from_db()
    return Response(ReviewSerializer(review).data)


@api_view(["GET"])
def health(request):
    Review.objects.exists()
    return Response({"ok": True, "demo": settings.WORKBENCH_DEMO})


def business_endpoint(view):
    @wraps(view)
    def guarded(request, *args, **kwargs):
        if not settings.BUSINESS_ENABLED:
            return JsonResponse({"detail": "此功能已停用。"}, status=404)
        return view(request, *args, **kwargs)

    return guarded


urlpatterns = [
    path("tasks/<int:pk>/methods/", task_methods),
    path("retrospective/", retrospective),
    path("effort/", effort),
    path("comparisons/", business_endpoint(comparisons)),
    path("comparisons/<int:pk>/methods/", business_endpoint(methods)),
    path("comparisons/<int:pk>/explanations/", business_endpoint(explanations)),
    path("comparisons/<int:pk>/explanations/preview/", business_endpoint(preview_explanations)),
    path("reviews/", reviews),
    path("reviews/<int:pk>/", edit_review),
    path("health/", health),
]
