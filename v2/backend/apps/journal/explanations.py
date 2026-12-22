"""对单份经营比较中的可比差额逐条核查，金额和剩余差额仅由服务端计算。"""
from decimal import Decimal
import re
import unicodedata

from django.db import IntegrityError, OperationalError, transaction
from django.shortcuts import get_object_or_404
from rest_framework.decorators import api_view
from rest_framework.exceptions import ValidationError
from rest_framework.response import Response

from .models import Comparison, ExplanationVersion


def require(condition, message):
    if not condition:
        raise ValidationError({"detail": message})


def title_key(title):
    # 统一全半角、大小写、空白、标点。不推测同义词，不混同正负值。
    text = unicodedata.normalize("NFKC", title).casefold()
    text = re.sub(r"(?<!\d)\.|\.(?!\d)|-(?!\d)", "", text)
    return re.sub(r"[^\w.+%-]|_", "", text)


def field(item, key, label, limit, prefix):
    value = item.get(key, "")
    require(isinstance(value, str) and len(value) <= limit, f"{prefix}{label}须为不超过 {limit} 字的文本。")
    require(not re.search(r"[\x00\ud800-\udfff]", value), f"{prefix}{label}包含无效字符。")
    return value.strip()


def normalize(case, data):
    require(isinstance(data, dict), "请提交版本和原因清单。")
    revision = data.get("revision")
    require(type(revision) is int and revision >= 0, "缺少有效的核查版本。")
    items = data.get("items")
    require(isinstance(items, list) and len(items) <= 30, "请提交原因清单，最多 30 条。")
    names = {}
    rows = []
    for index, item in enumerate(items, 1):
        prefix = f"第 {index} 条原因的"
        require(isinstance(item, dict), prefix + "格式无效。")
        title = field(item, "title", "标题", 160, prefix)
        key = title_key(title)
        require(any(c.isalnum() for c in key), prefix + "标题不能为空或仅含标点。")
        if key in names:
            raise ValidationError({"detail": f"第 {index} 条与第 {names[key]} 条标题重复，请核对是否重复计量。"})
        names[key] = index
        category = item.get("category")
        status = item.get("status")
        require(category in ("data", "business", "mixed", "unknown"), prefix + "类型无效。")
        require(status in ("pending", "confirmed", "rejected"), prefix + "状态无效。")
        support = field(item, "support", "支持证据", 2000, prefix)
        counter = field(item, "counter", "反驳证据", 2000, prefix)
        decision = field(item, "decision", "裁定依据", 2000, prefix)
        check = field(item, "check", "核查思路", 1000, prefix)
        amount = item.get("amount")
        if status == "confirmed":
            require(case.confirmed, "请先核实该比较的共同范围和调整依据，再确认原因。")
            require(category != "unknown", prefix + "类型尚未核定。")
            require(support and decision, prefix + "支持证据、出处和裁定依据须填全。")
        if status == "rejected":
            require(counter and decision, prefix + "反驳证据与排除依据须填全。")
        if amount is not None:
            require(status == "confirmed", "仅已核实的原因可以填写影响金额。")
            require(isinstance(amount, str) and re.fullmatch(r"[+-]?[0-9]{1,12}(?:\.[0-9]{1,2})?", amount),
                    prefix + "金额须为十进制字符串，整数最多 12 位，小数最多 2 位。")
            value = Decimal(amount)
            amount = f"{value:.2f}" if value else "0.00"
        rows.append(dict(title=title, category=category, status=status, amount=amount, support=support,
                         counter=counter, decision=decision, check=check))
    return revision, rows


def summary(case, items):
    if not case.confirmed:
        return dict(confirmedAmount=None, residual=None, warnings=["口径尚未确认，暂不计算原因金额和未解释差额。"])
    delta = Decimal(case.current) + Decimal(case.adjustment) - Decimal(case.previous)
    confirmed = [item for item in items if item["status"] == "confirmed"]
    amounts = [Decimal(item["amount"]) for item in confirmed if item["amount"] is not None]
    total = sum(amounts, Decimal("0.00"))
    residual = delta - total
    warnings = []
    if len(confirmed) > len(amounts):
        warnings.append("已核实但未量化的原因未计入合计。")
    if any(a < 0 for a in amounts) and any(a > 0 for a in amounts):
        warnings.append("正负影响相互抵消，请核对各项是否独立、有无重叠。")
    if abs(total) > abs(delta):
        warnings.append("已核实金额的绝对值超过可比差额，请核对重复计量、反向影响与口径调整。")
    if total * delta < 0:
        warnings.append("已核实金额和可比差额方向相反，请核对正负号及未列出的影响。")
    if not residual and any(item["status"] == "pending" for item in items):
        warnings.append("差额已对平，仍有待核原因。")
    return dict(confirmedAmount=f"{total:.2f}", residual=f"{residual:.2f}", warnings=warnings)


def snapshot(case, version):
    items = version.items if version else []
    return dict(revision=version.revision if version else 0, created=version.created if version else None,
                items=items, **summary(case, items))


def current_explanation(case):
    return snapshot(case, case.explanations.first())


def handle(request, pk, preview=False):
    require(0 < pk <= 2**53 - 1, "比较编号无效。")
    case = get_object_or_404(Comparison, pk=pk)
    latest = case.explanations.first()
    revision = latest.revision if latest else 0
    current = latest.items if latest else []
    created = False
    if request.method == "POST":
        expected, items = normalize(case, request.data)
        retry = not preview and expected + 1 == revision and current == items
        if expected != revision and not retry:
            return Response({"detail": "原因清单已更新，请刷新后重新核对。"}, status=409)
        if preview:
            return Response(dict(revision=revision, items=items, **summary(case, items)))
        if items != current:
            latest = ExplanationVersion.objects.create(comparison=case, revision=revision + 1, items=items)
            created = True
    body = snapshot(case, latest)
    body["history"] = [snapshot(case, row) for row in case.explanations.filter(revision__lt=body["revision"])]
    return Response(body, status=201 if created else 200)


@api_view(["GET", "POST"])
def explanations(request, pk):
    try:
        with transaction.atomic():
            return handle(request, pk)
    except IntegrityError as exc:
        if "UNIQUE constraint failed: journal_explanationversion." not in str(exc):
            raise
    except OperationalError as exc:
        if "locked" not in str(exc).lower():
            raise
    return Response({"detail": "正在保存其他变更，请刷新后重新核对。"}, status=409)


@api_view(["POST"])
def preview_explanations(request, pk):
    return handle(request, pk, preview=True)
