from django.db import models
from django.db.models.signals import pre_delete
from django.dispatch import receiver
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
    planned_date = models.DateField(null=True, blank=True)
    priority = models.CharField(max_length=10, choices=Priority.choices, default=Priority.MEDIUM)
    matter = models.ForeignKey(Matter, null=True, blank=True, on_delete=models.SET_NULL, related_name="tasks")
    repeat = models.CharField(max_length=10, choices=Repeat.choices, default=Repeat.NONE)
    repeat_anchor = models.DateField(null=True, blank=True)
    previous_occurrence = models.OneToOneField(
        "self", null=True, blank=True, on_delete=models.SET_NULL, related_name="next_occurrence",
    )
    notes = models.TextField(blank=True, default="")
    done_at = models.DateTimeField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    def __str__(self) -> str:
        return f"#{self.pk} {self.title}"


class TaskDependency(models.Model):
    """当前待办须等指定前置待办完成。删除前置前须明确解除引用。"""

    task = models.ForeignKey(Task, related_name="prerequisite_links", on_delete=models.CASCADE)
    prerequisite = models.ForeignKey(Task, related_name="dependent_links", on_delete=models.PROTECT)

    class Meta:
        constraints = [
            models.UniqueConstraint(fields=["task", "prerequisite"], name="task_dependency_unique"),
            models.CheckConstraint(condition=~models.Q(task=models.F("prerequisite")), name="task_dependency_no_self"),
        ]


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


class TaskCheckpoint(models.Model):
    """每条待办保存最近一次停下的位置和下一步，恢复时保留记录。"""

    task = models.OneToOneField(Task, on_delete=models.CASCADE, related_name="checkpoint")
    progress = models.CharField(max_length=1000)
    location = models.CharField(max_length=500, blank=True, default="")
    next_step = models.CharField(max_length=500)
    filename = models.CharField(max_length=255, blank=True, default="")
    fingerprint = models.CharField(max_length=64, blank=True, default="")
    paused = models.BooleanField(default=True)
    revision = models.PositiveIntegerField(default=1)
    updated_at = models.DateTimeField(auto_now=True)


class RecycleEntry(models.Model):
    """仅保存尚未恢复的删除记录。页面只读取概要，不传输快照。"""

    class Kind(models.TextChoices):
        TASK = "task", "待办"
        MATTER = "matter", "事项"
        LOG = "log", "日志"

    kind = models.CharField(max_length=10, choices=Kind.choices)
    number = models.PositiveBigIntegerField()
    title = models.CharField(max_length=300)
    details = models.JSONField(default=list)
    deleted_at = models.DateTimeField(auto_now_add=True)
    snapshot = models.JSONField()

    class Meta:
        constraints = [
            models.UniqueConstraint(fields=("kind", "number"), name="recycle_unique_record"),
        ]


class TaskReminder(models.Model):
    """每个待办至多一个生效的提醒，取消后仍保存版本。"""

    task = models.OneToOneField(Task, related_name="reminder", on_delete=models.CASCADE)
    at = models.DateTimeField(null=True, db_index=True)
    revision = models.PositiveIntegerField(default=1)


class TaskOutcome(models.Model):
    """成果属于当期行动，完成后可以补充，不生成后续待办或对外发布。"""

    task = models.OneToOneField(Task, related_name="outcome", on_delete=models.CASCADE)
    result = models.CharField(max_length=1000)
    evidence = models.CharField(max_length=500, blank=True)
    completed = models.DateTimeField(null=True)
    updated = models.DateTimeField(auto_now=True)
    revision = models.PositiveIntegerField(default=1)


class Project(models.Model):
    """项目使用本人填写的阶段，各事项独立存在，可同时参与多个项目。"""

    title = models.CharField(max_length=200)
    stage = models.CharField(max_length=60, default="筹备")
    target_date = models.DateField(blank=True, null=True)
    deliverable = models.CharField(max_length=1000, blank=True)
    criterion = models.CharField(max_length=1000, blank=True)
    favorite = models.BooleanField(default=False)
    archived = models.BooleanField(default=False)
    revision = models.PositiveIntegerField(default=1)
    matters = models.ManyToManyField(Matter, related_name="projects", blank=True)


class Milestone(models.Model):
    project = models.ForeignKey(Project, related_name="milestones", on_delete=models.CASCADE)
    title = models.CharField(max_length=200)
    date = models.DateField(blank=True, null=True)
    criterion = models.CharField(max_length=1000, blank=True)
    result = models.CharField(max_length=2000, blank=True)
    done = models.BooleanField(default=False)
    position = models.PositiveIntegerField(default=0)


@receiver(pre_delete, sender=Matter)
def revise_projects_before_unlink(instance, using, **kwargs):
    """事项移入回收站也会改变项目关联，使之前打开的表单过期。"""
    instance.projects.using(using).update(revision=models.F("revision") + 1)


class AgentProposal(models.Model):
    """外部建议及本人整批审批记录。未批准的建议不进入业务表。"""

    class Status(models.TextChoices):
        PENDING = "pending", "待确认"
        APPROVED = "approved", "已通过"
        REJECTED = "rejected", "已驳回"

    request_id = models.CharField(max_length=80, unique=True)
    request_hash = models.CharField(max_length=64)
    source = models.CharField(max_length=120)
    actions = models.JSONField()
    baseline = models.JSONField()
    warnings = models.JSONField(default=list)
    status = models.CharField(max_length=10, choices=Status.choices, default=Status.PENDING)
    created_at = models.DateTimeField(auto_now_add=True)
    handled_at = models.DateTimeField(null=True)
    results = models.JSONField(default=list)
    # 保留外部原始建议，单独记录本人最终确认的范围、修订稿和提醒。
    review = models.JSONField(null=True, blank=True)


class Party(models.Model):
    """个人维护的责任方名录。停用仍保留过往交付。"""

    class Kind(models.TextChoices):
        PERSON = "person", "人员"
        UNIT = "unit", "协作单元"

    kind = models.CharField(max_length=10, choices=Kind.choices)
    name = models.CharField(max_length=120)
    contact = models.CharField(max_length=120, blank=True)
    active = models.BooleanField(default=True)
    deleted = models.BooleanField(default=False)
    revision = models.PositiveIntegerField(default=1)

    class Meta:
        constraints = [models.UniqueConstraint(fields=["kind", "name"], name="unique_party_name_per_kind")]


class PartyGroup(models.Model):
    """名录中可反复选用的一组责任方。交付始终直接关联各责任方。"""

    name = models.CharField(max_length=120, unique=True)
    active = models.BooleanField(default=True)
    deleted = models.BooleanField(default=False)
    revision = models.PositiveIntegerField(default=1)


class PartyGroupMember(models.Model):
    group = models.ForeignKey(PartyGroup, related_name="members", on_delete=models.CASCADE)
    party = models.ForeignKey(Party, related_name="memberships", on_delete=models.PROTECT)
    position = models.PositiveSmallIntegerField()

    class Meta:
        ordering = ["position"]
        constraints = [
            models.UniqueConstraint(fields=["group", "party"], name="unique_party_in_group"),
            models.UniqueConstraint(fields=["group", "position"], name="unique_party_group_position"),
        ]


class DeliveryGroup(models.Model):
    """项目归属只取清单的明确选择，关联事项可同时参加其他项目。"""

    title = models.CharField(max_length=200)
    description = models.CharField(max_length=2000, blank=True)
    project = models.ForeignKey(Project, related_name="delivery_groups", on_delete=models.SET_NULL, null=True)
    matter = models.ForeignKey(Matter, related_name="delivery_groups", on_delete=models.SET_NULL, null=True)
    milestone = models.ForeignKey(Milestone, related_name="delivery_groups", on_delete=models.PROTECT, null=True)
    revision = models.PositiveIntegerField(default=1)


class Delivery(models.Model):
    """每名责任方的一份交付。不占个人工时，跟进日期与承诺期限独立。"""

    class Status(models.TextChoices):
        DRAFT = "draft", "待下发"
        WAITING = "waiting", "待交付"
        REVIEW = "review", "待核对"
        RETURNED = "returned", "待补交"
        ACCEPTED = "accepted", "已通过"
        CANCELLED = "cancelled", "已取消"

    group = models.ForeignKey(DeliveryGroup, related_name="deliveries", on_delete=models.PROTECT)
    party = models.ForeignKey(Party, related_name="deliveries", on_delete=models.PROTECT)
    task = models.ForeignKey(Task, related_name="deliveries", on_delete=models.SET_NULL, null=True)
    title = models.CharField(max_length=300)
    status = models.CharField(max_length=10, choices=Status.choices, default=Status.DRAFT, db_index=True)
    due_date = models.DateField(null=True)
    due_time = models.TimeField(null=True)
    due_tentative = models.BooleanField(default=False)
    first_due_date = models.DateField(null=True)
    first_due_time = models.TimeField(null=True)
    follow_up_date = models.DateField(null=True)
    dispatched_at = models.DateTimeField(null=True)
    received_date = models.DateField(null=True)
    received_time = models.TimeField(null=True)
    accepted_at = models.DateTimeField(null=True)
    revision = models.PositiveIntegerField(default=1)

    class Meta:
        constraints = [
            models.UniqueConstraint(fields=["group", "party", "title"], condition=~models.Q(status="cancelled"),
                                    name="unique_active_delivery"),
        ]


class DeliveryEvent(models.Model):
    """仅追加。补录的实际回件日期独立于登记时间，撤销保留前后记录。"""

    delivery = models.ForeignKey(Delivery, related_name="events", on_delete=models.PROTECT)
    action = models.CharField(max_length=20)
    reason = models.CharField(max_length=1000, blank=True)
    evidence = models.CharField(max_length=1500, blank=True)
    at = models.DateTimeField(auto_now_add=True)
    before = models.JSONField(default=dict)
    after = models.JSONField()


@receiver(pre_delete, sender=Task)
def revise_deliveries_before_unlink(instance, using, **kwargs):
    instance.deliveries.using(using).update(revision=models.F("revision") + 1)


@receiver(pre_delete, sender=Matter)
def revise_delivery_groups_before_unlink(instance, using, **kwargs):
    groups = instance.delivery_groups.using(using)
    Delivery.objects.using(using).filter(group__in=groups).update(revision=models.F("revision") + 1)
    groups.update(revision=models.F("revision") + 1)
