"""逐句提取明确的个人承诺。只产生候选，不通过文本直接执行操作。"""
import hashlib

from django.db import transaction
from django.utils import timezone
from rest_framework import serializers
from rest_framework.decorators import api_view
from rest_framework.response import Response

from apps.planning.models import Estimate
from apps.tracker.models import Task, WorkLog
from apps.tracker.serializers import TaskSerializer

from .matching import evidence, grouped
from .personal_actions import EXCLUDED, candidates
from .models import Clue, Source
from .signal_text import signal_count


class ImportSerializer(serializers.Serializer):
    name = serializers.CharField(max_length=160, default="粘贴的消息")
    sourceType = serializers.ChoiceField(choices=["text", "minutes", "file"], default="text")
    sourceDate = serializers.DateField(required=False, allow_null=True)
    content = serializers.CharField(required=False, max_length=100000, trim_whitespace=False)
    logId = serializers.PrimaryKeyRelatedField(queryset=WorkLog.objects.all(), required=False)

    def validate(self, attrs):
        log = attrs.get("logId")
        if log and "content" in attrs:
            raise serializers.ValidationError("请单独选用日志或粘贴文本。")
        if log:
            attrs.update(name=f"日志 #{log.pk} · {log.date}", content=log.content, sourceDate=log.date)
        if not attrs.get("content", "").strip() or len(attrs["content"]) > 100000 or "\x00" in attrs["content"]:
            raise serializers.ValidationError("请选择非空文本，单份最多 10 万字。")
        return attrs


def describe(clue):
    return {
        "id": clue.pk, "title": clue.title, "quote": clue.quote, "line": clue.line,
        "status": clue.status, "taskId": clue.task_id, **evidence(clue),
    }


@api_view(["GET", "POST"])
def inbox(request):
    if request.method == "GET":
        sources = Source.objects.prefetch_related("clues").order_by("-id")
        pending = [c for s in sources for c in s.clues.all() if c.status == "pending"]
        return Response({"groups": [[c.pk for c in group] for group in grouped(pending)], "sources": [
            {"id": s.pk, "name": s.name, "created": s.created, "content": s.content,
             "logId": s.log_id, "sourceDate": s.source_date, "clues": [describe(c) for c in s.clues.all()]}
            for s in sources
        ]})

    serializer = ImportSerializer(data=request.data)
    serializer.is_valid(raise_exception=True)
    data = serializer.validated_data
    log = data.get("logId")
    content = data["content"].replace("\r\n", "\n").replace("\r", "\n")
    name = data["name"]
    origin = f"log:{log.pk}" if log else f"{data['sourceType']}:{name}"
    source, created, count = scan(origin, name, content, log.pk if log else None, data.get("sourceDate"))
    return Response({"created": created, "id": source.pk, "count": count, "signalCount": signal_count(source)},
                    status=201 if created else 200)


def scan(origin, name, content, log_id=None, source_date=None):
    if log_id:
        # 旧版的日志快照只在名称中保留了当时的日期。相同版本沿用原处理结果。
        legacy = Source.objects.filter(log_id=log_id, name=name, content=content, source_date=None).first()
        if legacy:
            return legacy, False, legacy.clues.count()
    if source_date and not origin.startswith("meeting:"):
        origin = f"dated:{source_date}:{origin}"
    signature = hashlib.sha256(f"{origin}\0{content}".encode()).hexdigest()
    fragments = list(candidates(content))
    if len(fragments) > 500:
        raise serializers.ValidationError({"detail":"线索过多，请分批处理，每次不超过 500 条。"})

    with transaction.atomic():
        source, created = Source.objects.get_or_create(
            fingerprint=signature, defaults=dict(name=name, content=content, log_id=log_id, source_date=source_date),
        )
        if not created:
            return source, False, source.clues.count()
        Clue.objects.bulk_create([
            Clue(source=source, line=line, quote=quote, title=title)
            for line, quote, title in fragments
        ])
    return source, created, len(fragments)


class Resolution(serializers.Serializer):
    action = serializers.ChoiceField(choices=("ignore", "link", "create"))
    clueIds = serializers.ListField(child=serializers.IntegerField(min_value=1), required=False, allow_empty=False)
    minutes = serializers.IntegerField(required=False, allow_null=True, min_value=1, max_value=1440)
    keepDate = serializers.BooleanField(required=False, default=False)
    taskId = serializers.IntegerField(min_value=1, required=False)

    def validate(self, attrs):
        if attrs["action"] == "link" and "taskId" not in attrs:
            raise serializers.ValidationError("请选择要关联的待办。")
        return attrs


@api_view(["POST"])
@transaction.atomic
def resolve(request, pk):
    choice = Resolution(data=request.data)
    choice.is_valid(raise_exception=True)
    decision = choice.validated_data
    action = decision["action"]
    ids = set(decision.get("clueIds", [pk]))
    if pk not in ids:
        return Response({"detail": "请确认所选线索。"}, status=400)
    # 条件更新先取得写锁，任一来源失效则整组回滚。使用同一处理时间识别重试。
    changed = Clue.objects.filter(pk__in=ids, status="pending").update(status=action, handled=timezone.now())
    clues = list(Clue.objects.filter(pk__in=ids).select_related("source"))
    clue = next((c for c in clues if c.pk == pk), None)
    if not clue or len(clues) != len(ids):
        transaction.set_rollback(True)
        return Response({"detail": "找不到所选线索。"}, status=404)
    if changed != len(ids):
        transaction.set_rollback(True)
        if not changed and all(
            (c.status, c.handled, c.task_id) == (action, clue.handled, clue.task_id) for c in clues
        ) and (action != "link" or clue.task_id == decision["taskId"]):
            return Response({"changed": False, **describe(clue)})
        return Response({"detail": "部分线索已处理。请关闭并刷新后核对。"}, status=409)
    if len(list(grouped(clues))) > 1:
        raise serializers.ValidationError({"detail": "不同主题或月份请分开处理。"})
    hints = [evidence(c) for c in clues]
    dates = {h["suggestedDate"] or h["dateText"] for h in hints if h["dateText"]}
    if action == "link":
        task = Task.objects.filter(pk=decision["taskId"]).first()
        if not task:
            raise serializers.ValidationError({"detail": "待办已不存在，请重新选择。"})
        due_date = task.due_date.isoformat() if task.due_date else None
        if "dueDate" in request.data and request.data["dueDate"] != due_date:
            raise serializers.ValidationError({"detail": "待办期限已变化，请重新核实。"})
        if dates and dates != {due_date} and (not decision["keepDate"] or "dueDate" not in request.data):
            raise serializers.ValidationError({"detail": "日期不一致，请核实并确认保留原待办期限。"})
        clue.task = task
    elif action == "create":
        fields = {k: v for k, v in request.data.items() if k in ("title", "dueDate", "matterId", "priority")}
        serializer = TaskSerializer(data=fields)
        serializer.is_valid(raise_exception=True)
        values = serializer.validated_data
        if len(dates) > 1 and not values.get("due_date"):
            raise serializers.ValidationError({"detail": "来源日期冲突，请核定截止日。"})
        existing = Task.objects.filter(
            title=values["title"], matter=values.get("matter"), due_date=values.get("due_date"),
        ).exclude(status=Task.Status.DONE).first()
        if existing:
            transaction.set_rollback(True)
            return Response({"detail": f"已存在同名同日待办 #{existing.pk}，请关联原待办或修改标题。"}, status=409)
        clue.task = serializer.save()
        if decision.get("minutes"):
            Estimate.objects.create(task=clue.task, minutes=decision["minutes"])
    if clue.task_id:
        Clue.objects.filter(pk__in=ids).update(task_id=clue.task_id)
    return Response({"changed": True, **describe(clue)})
