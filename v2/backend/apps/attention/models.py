from django.db import models


class Source(models.Model):
    """只保存本人主动送入收集箱的快照，按来源和内容识别同一版本。"""

    name = models.CharField(max_length=160)
    fingerprint = models.CharField(max_length=64, unique=True)
    content = models.TextField()
    log_id = models.PositiveBigIntegerField(null=True)
    source_date = models.DateField(null=True, blank=True)
    created = models.DateTimeField(auto_now_add=True)


class Clue(models.Model):
    source = models.ForeignKey(Source, on_delete=models.CASCADE, related_name="clues")
    quote = models.TextField()
    line = models.PositiveIntegerField()
    title = models.CharField(max_length=300)
    status = models.CharField(max_length=12, default="pending")
    task = models.ForeignKey("tracker.Task", on_delete=models.SET_NULL, null=True)
    handled = models.DateTimeField(null=True)


class Attention(models.Model):
    class Kind(models.TextChoices):
        WAITING = "waiting", "等反馈"
        DECISION = "decision", "等我决定"

    title = models.CharField(max_length=300)
    kind = models.CharField(max_length=10, choices=Kind.choices)
    date = models.DateField(null=True)
    due_date = models.DateField(null=True)
    reason = models.TextField(blank=True)
    matter = models.ForeignKey("tracker.Matter", on_delete=models.SET_NULL, null=True, blank=True, related_name="+")
    comparison = models.ForeignKey("journal.Comparison", on_delete=models.PROTECT, null=True, blank=True)
    improvement = models.TextField(blank=True)
    criterion = models.TextField(blank=True)
    conclusion = models.TextField(blank=True)
    review_date = models.DateField(null=True)
    resolved = models.DateTimeField(null=True)
    updated = models.DateTimeField(auto_now=True)
    revision = models.PositiveIntegerField(default=1)


class SignalResolution(models.Model):
    """只有本人确认后才保存处理决定。原句通过来源快照和稳定键回查。"""

    class Action(models.TextChoices):
        KEEP = "keep", "留作资料"
        FOLLOW = "follow", "新建跟进"
        LINK = "link", "附到跟进"

    source = models.ForeignKey(Source, on_delete=models.PROTECT, related_name="signal_resolutions")
    key = models.CharField(max_length=64, unique=True)
    action = models.CharField(max_length=8, choices=Action.choices)
    item = models.ForeignKey(Attention, on_delete=models.PROTECT, null=True)
    request_hash = models.CharField(max_length=64)
    handled = models.DateTimeField(auto_now_add=True)

    class Meta:
        constraints = [
            models.CheckConstraint(
                condition=models.Q(action="keep", item=None) | models.Q(action__in=("follow", "link"), item__isnull=False),
                name="signal_action_matches_item",
            ),
        ]


class Meeting(models.Model):
    """同一系列的每次会议独立记录，待办与跟进引用各自的实时状态。"""

    series = models.CharField(max_length=120)
    day = models.DateField()
    minutes = models.TextField(blank=True)
    decisions = models.TextField(blank=True)
    progress = models.TextField(blank=True)
    next_agenda = models.TextField(blank=True)
    tasks = models.ManyToManyField("tracker.Task", blank=True)
    items = models.ManyToManyField(Attention, blank=True)
    sources = models.ManyToManyField(Source, blank=True)
    revision = models.PositiveIntegerField(default=1)

    class Meta:
        constraints = [models.UniqueConstraint(fields=["series", "day"], name="meeting_series_day")]
