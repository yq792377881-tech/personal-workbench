from django.db import models
from django.db.models.signals import pre_delete
from django.dispatch import receiver


class WorkDay(models.Model):
    """缺少记录表示日程未知，起止同为零表示明确休息。"""
    date = models.DateField(primary_key=True)
    start = models.PositiveSmallIntegerField()
    end = models.PositiveSmallIntegerField()


class Estimate(models.Model):
    task = models.OneToOneField("tracker.Task", on_delete=models.CASCADE, primary_key=True)
    minutes = models.PositiveSmallIntegerField()


class Slot(models.Model):
    """固定占用没有关联待办。每个待办只保留一个当前安排。"""
    date = models.DateField(db_index=True)
    start = models.PositiveSmallIntegerField()
    end = models.PositiveSmallIntegerField()
    title = models.CharField(max_length=200, blank=True)
    task = models.OneToOneField("tracker.Task", on_delete=models.CASCADE, null=True)
    locked = models.BooleanField(default=False)


class Change(models.Model):
    created = models.DateTimeField(auto_now_add=True)
    before = models.JSONField()
    after = models.JSONField()
    reversed = models.BooleanField(default=False)


class TimeEntry(models.Model):
    """本人补录的实际投入，保留登记时标题。上海时间，当日左闭右开分钟区间。"""
    task = models.ForeignKey("tracker.Task", on_delete=models.SET_NULL, null=True, related_name="time_entries")
    original_task_id = models.PositiveBigIntegerField(null=True, editable=False)
    title = models.CharField(max_length=300)
    day = models.DateField()
    start = models.PositiveSmallIntegerField()
    end = models.PositiveSmallIntegerField()
    note = models.CharField(max_length=500, blank=True, default="")
    revision = models.PositiveIntegerField(default=1)
    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)

    class Meta:
        constraints = [
            models.CheckConstraint(condition=models.Q(start__lt=models.F("end"), end__lte=1440),
                                   name="time_entry_valid_span"),
            models.UniqueConstraint(fields=("day", "start"), name="time_entry_unique_start"),
        ]


@receiver(pre_delete, sender="tracker.Task")
def retain_time_before_unlink(instance, using, **kwargs):
    """待办删除后，原来的修改或删除请求必须刷新版本。"""
    instance.time_entries.using(using).update(original_task_id=instance.pk, revision=models.F("revision") + 1)


class WorkTemplate(models.Model):
    """只保存当前认可的方法版本和手填步骤，来源全文不进入正式待办。"""
    title = models.CharField(max_length=100)
    review = models.ForeignKey("journal.Review", on_delete=models.PROTECT, null=True)
    revision = models.PositiveIntegerField(null=True)
    method = models.TextField(blank=True)
    steps = models.JSONField()


class TemplateBatch(models.Model):
    template = models.ForeignKey(WorkTemplate, on_delete=models.PROTECT)
    due = models.DateField()
    tasks = models.JSONField(default=list)

    class Meta:
        constraints = [
            models.UniqueConstraint(fields=("template", "due"), name="single_template_batch_per_due"),
        ]


class Goal(models.Model):
    """按自然周期保存预期成果与验收条件。关联事项不会自动纳入所有待办。"""

    class Span(models.TextChoices):
        YEAR = "year", "年度"
        QUARTER = "quarter", "季度"
        MONTH = "month", "月度"
        WEEK = "week", "每周"

    class Status(models.TextChoices):
        ACTIVE = "active", "进行中"
        PAUSED = "paused", "已暂停"
        DONE = "done", "已完成"

    title = models.CharField(max_length=200)
    outcome = models.CharField(max_length=1000)
    span = models.CharField(max_length=10, choices=Span.choices)
    start = models.DateField()
    end = models.DateField()
    parent = models.ForeignKey("self", on_delete=models.PROTECT, null=True, related_name="children")
    status = models.CharField(max_length=10, choices=Status.choices, default=Status.ACTIVE)
    result = models.CharField(max_length=2000, blank=True, default="")
    revision = models.PositiveIntegerField(default=1)
    matters = models.ManyToManyField("tracker.Matter", related_name="goals", blank=True)
    tasks = models.ManyToManyField("tracker.Task", related_name="goals", blank=True)
    deliveries = models.ManyToManyField("tracker.Delivery", related_name="goals", blank=True)
    carried_from = models.OneToOneField("self", on_delete=models.PROTECT, null=True, related_name="carried_to")

    class Meta:
        constraints = [
            models.UniqueConstraint(fields=("span", "start", "title"), name="unique_period_goal_title"),
            models.CheckConstraint(condition=models.Q(start__lte=models.F("end")), name="goal_period_valid"),
            models.CheckConstraint(condition=~models.Q(status="done", result=""), name="goal_result_when_done"),
        ]


@receiver(pre_delete, sender="tracker.Matter")
@receiver(pre_delete, sender="tracker.Task")
@receiver(pre_delete, sender="tracker.Delivery")
def revise_goals_before_unlink(instance, using, **kwargs):
    """删除关联对象时，中间表会随之清理。旧页面的结转或编辑也需重新核对。"""
    instance.goals.using(using).update(revision=models.F("revision") + 1)
