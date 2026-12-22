"""收集箱的非行动线索。读取不落库，确认后新建跟进、附原句或仅留资料。"""
import json
from hashlib import sha256

from django.db import IntegrityError, OperationalError, transaction
from django.db.models import F
from django.utils import timezone
from rest_framework import serializers
from rest_framework.decorators import api_view
from rest_framework.exceptions import APIException, NotFound
from rest_framework.response import Response

from apps.planning.goals import PositiveInt

from .models import Attention, SignalResolution, Source
from .signal_text import source_signals
from .views import ItemSerializer

Action = SignalResolution.Action
FOLLOW_FIELDS = {"title", "kind", "date", "dueDate", "reason", "matter"}


class Conflict(APIException):
    status_code = 409
    default_detail = "线索已处理，请刷新后核对。"


class Selection(serializers.Serializer):
    sourceId = PositiveInt()
    key = serializers.RegexField(r"\A[0-9a-f]{64}\Z", trim_whitespace=False)
    action = serializers.ChoiceField(choices=Action.choices)
    itemId = PositiveInt(required=False)
    revision = PositiveInt(required=False)

    def validate(self, attrs):
        allowed = {"sourceId", "key", "action"}
        if attrs["action"] == Action.FOLLOW:
            allowed |= FOLLOW_FIELDS
        elif attrs["action"] == Action.LINK:
            allowed |= {"itemId", "revision"}
            if "itemId" not in attrs or "revision" not in attrs:
                raise serializers.ValidationError({"detail": "请指定要补充的跟进及其当前版本。"})
        if set(self.initial_data) - allowed:
            raise serializers.ValidationError({"detail": "请只提交本次操作需要的字段。"})
        return attrs


def describe(row):
    return {"action": row.action, "itemId": row.item_id}


def list_signals():
    sources = Source.objects.prefetch_related("clues", "signal_resolutions").order_by("-id")
    for source in sources:
        handled = {row.key: describe(row) for row in source.signal_resolutions.all()}
        for signal in source_signals(source):
            yield {**signal, "handled": handled.get(signal["key"])}


def append_quote(reason, citation):
    return f"{reason}\n\n{citation}" if reason else citation


def link_item(values, citation):
    current = Attention.objects.filter(pk=values["itemId"], revision=values["revision"],
                                       resolved=None, comparison=None)
    item = current.first()
    if not item or not current.update(reason=append_quote(item.reason, citation),
                                      revision=F("revision") + 1, updated=timezone.now()):
        raise Conflict("跟进已变更、已结或不可关联，请重新选择未结的个人跟进。")
    return item


@transaction.atomic
def confirm(data, values):
    source = Source.objects.select_for_update().filter(pk=values["sourceId"]).first()
    if not source:
        raise NotFound("找不到原始材料。")
    key, action = values["key"], values["action"]
    fingerprint = sha256(json.dumps(data, sort_keys=True).encode()).hexdigest()
    existing = source.signal_resolutions.filter(key=key).first()
    if existing:
        if existing.request_hash == fingerprint:
            return existing
        raise Conflict()

    # 信任数据库里的原句和行号，不接受客户端提交或改写引用。
    signal = next((s for s in source_signals(source) if s["key"] == key), None)
    if not signal:
        raise NotFound("原始材料中未找到这条线索，请刷新后核对。")
    citation = f"来源《{source.name}》#{source.pk} 第 {signal['line']} 行\n{signal['quote']}"
    item = None
    if action == Action.FOLLOW:
        payload = ItemSerializer(data={k: data[k] for k in FOLLOW_FIELDS if k in data})
        payload.is_valid(raise_exception=True)
        item = payload.save(reason=append_quote(payload.validated_data.get("reason", ""), citation))
    elif action == Action.LINK:
        item = link_item(values, citation)
    return SignalResolution.objects.create(source=source, key=key, request_hash=fingerprint,
                                           action=action, item=item)


@api_view(["GET", "POST"])
def signals(request):
    if request.method == "GET":
        return Response({"results": list(list_signals())})

    selection = Selection(data=request.data)
    selection.is_valid(raise_exception=True)
    try:
        row = confirm(request.data, selection.validated_data)
    except IntegrityError as exc:
        raise Conflict() from exc
    except OperationalError as exc:
        if "locked" not in str(exc).lower():
            raise
        raise Conflict("另一项操作正在保存，请刷新后重试。") from exc
    return Response(describe(row))
