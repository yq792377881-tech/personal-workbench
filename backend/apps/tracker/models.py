from django.db import models
from django.utils import timezone


class Priority(models.TextChoices):
    HIGH = "high", "高"
    MEDIUM = "medium", "中"
    LOW = "low", "低"


class Matter(models.Model):
    """一件要持续推进的事。短编号就是主键，删除后不复用。"""

    class Status(models.TextChoices):
        NOT_STARTED = "not_started", "待启动"
        ACTIVE = "active", "进行中"
        WAITING = "waiting", "等待中"
        DONE = "done", "已完成"
        PARKED = "parked", "搁置"

    title = models.CharField(max_length=200)
    status = models.CharField(max_length=20, choices=Status.choices, default=Status.NOT_STARTED)
    priority = models.CharField(max_length=10, choices=Priority.choices, default=Priority.MEDIUM)
    target_date = models.DateField(null=True, blank=True)
    next_step = models.CharField(max_length=300, blank=True, default="")
    next_week_plan = models.TextField(blank=True, default="")
    risk = models.TextField(blank=True, default="")
    risk_open = models.BooleanField(default=False)
    notes = models.TextField(blank=True, default="")
    completed_at = models.DateTimeField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    def __str__(self) -> str:
        return f"#{self.pk} {self.title}"


class Task(models.Model):
    """一个具体动作。短编号就是主键，删除后不复用。"""

    class Status(models.TextChoices):
        TODO = "todo", "待办"
        DOING = "doing", "进行中"
        DONE = "done", "已完成"

    class Repeat(models.TextChoices):
        NONE = "none", "不重复"
        DAILY = "daily", "每天"
        WEEKLY = "weekly", "每周"
        MONTHLY = "monthly", "每月"
        QUARTERLY = "quarterly", "每季度"
        YEARLY = "yearly", "每年"

    title = models.CharField(max_length=300)
    status = models.CharField(max_length=10, choices=Status.choices, default=Status.TODO)
    due_date = models.DateField(null=True, blank=True)
    priority = models.CharField(max_length=10, choices=Priority.choices, default=Priority.MEDIUM)
    matter = models.ForeignKey(Matter, null=True, blank=True, on_delete=models.SET_NULL, related_name="tasks")
    repeat = models.CharField(max_length=10, choices=Repeat.choices, default=Repeat.NONE)
    notes = models.TextField(blank=True, default="")
    done_at = models.DateTimeField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    def __str__(self) -> str:
        return f"#{self.pk} {self.title}"


class WorkLog(models.Model):
    """某天发生了什么。短编号就是主键，删除后不复用。"""

    date = models.DateField(default=timezone.localdate)
    content = models.TextField()
    matter = models.ForeignKey(Matter, null=True, blank=True, on_delete=models.SET_NULL, related_name="logs")
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    def __str__(self) -> str:
        return f"#{self.pk} {self.date} {self.content[:30]}"


class ChangeRecord(models.Model):
    """事项或待办的关键变动，用于时间线和判断停滞。"""

    class Target(models.TextChoices):
        MATTER = "matter", "事项"
        TASK = "task", "待办"

    target_type = models.CharField(max_length=10, choices=Target.choices)
    matter = models.ForeignKey(Matter, null=True, on_delete=models.CASCADE, related_name="changes")
    task = models.ForeignKey(Task, null=True, blank=True, on_delete=models.CASCADE, related_name="changes")
    field = models.CharField(max_length=30)
    old_value = models.TextField(null=True, blank=True)
    new_value = models.TextField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)


class WeeklyReport(models.Model):
    """一周一份周报。四段内容放 JSON，revision 用来防止互相覆盖。"""

    year = models.IntegerField()
    week = models.IntegerField()
    title = models.CharField(max_length=200, default="")
    sections = models.JSONField(default=dict)
    revision = models.IntegerField(default=1)
    generated_at = models.DateTimeField(null=True, blank=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        constraints = [models.UniqueConstraint(fields=["year", "week"], name="unique_report_week")]

    def __str__(self) -> str:
        return f"{self.year}-W{self.week:02d} {self.title}"
