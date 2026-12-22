from django.db import models
from django.utils import timezone


class Comparison(models.Model):
    """一次比较保留原数以及调整依据。修正口径时另建对照。"""
    name = models.CharField(max_length=160)
    metric = models.CharField(max_length=8, choices=(("cost", "成本"), ("income", "收入")))
    period = models.CharField(max_length=7)
    base = models.CharField(max_length=7)
    current = models.DecimalField(max_digits=14, decimal_places=2)
    previous = models.DecimalField(max_digits=14, decimal_places=2)
    adjustment = models.DecimalField(max_digits=14, decimal_places=2, default=0)
    source = models.TextField()
    scope = models.TextField(blank=True)
    confirmed = models.BooleanField(default=False)
    created = models.DateTimeField(auto_now_add=True)


class Review(models.Model):
    """私人复盘和可导出的知识草稿不混入日志或周报。"""
    class Validity(models.TextChoices):
        PENDING = "pending", "待验证"
        VALID = "valid", "仍适用"
        RETIRED = "retired", "已失效"

    title = models.CharField(max_length=160)
    date = models.DateField(default=timezone.localdate)
    fact = models.TextField()
    decision = models.TextField(blank=True)
    method = models.TextField(blank=True)
    matter = models.ForeignKey("tracker.Matter", null=True, blank=True, on_delete=models.SET_NULL, related_name="+")
    applicability = models.CharField(max_length=1000, blank=True, default="")
    validity = models.CharField(max_length=10, choices=Validity.choices, default=Validity.PENDING)
    validation = models.CharField(max_length=1000, blank=True, default="")
    validated_on = models.DateField(null=True, blank=True)
    reference = models.TextField(blank=True)
    comparison = models.ForeignKey(Comparison, on_delete=models.PROTECT, null=True, blank=True)
    revision = models.PositiveIntegerField(default=1)
    updated = models.DateTimeField(auto_now=True)
    # 同一份日结或周复盘重复提交只保存一次。手工复盘没有此键。
    snapshot_key = models.CharField(max_length=90, unique=True, null=True, editable=False)


class ExplanationVersion(models.Model):
    """每次确认都保留该比较下完整的原因清单，历史裁定不跟随修订改变。"""
    comparison = models.ForeignKey(Comparison, related_name="explanations", on_delete=models.PROTECT)
    revision = models.PositiveIntegerField()
    items = models.JSONField()
    created = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ("-revision",)
        constraints = [
            models.UniqueConstraint(fields=("comparison", "revision"), name="unique_explanation_version"),
            models.CheckConstraint(condition=models.Q(revision__gte=1), name="valid_explanation_revision"),
        ]
