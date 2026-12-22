"""仅在本机用事项和待办标题查找本人已验证的方法。"""
import re

from django.db.models import Case, Value, When
from django.shortcuts import get_object_or_404
from rest_framework.decorators import api_view
from rest_framework.response import Response

from apps.planning.goals import MAX_ID
from apps.tracker.models import Task
from .models import Review


FILLER = re.compile(r"今天|明天|本周|下周|本月|下月|每天|每周|每月|尽快|完成|安排|准备|整理|处理|跟进|确认|检查|我的|一下|相关|工作|任务|待办|事项")
SHORT_TERMS = {"排班", "交接", "例会", "周报", "月报", "归档", "培训", "盘点", "审计", "报销", "验收", "采购"}


def title_keywords(title):
    # 连续中文片段至少三字，保留少量有具体含义的两字词。英文按整个词匹配。
    terms = []
    for word in re.findall(r"[\u3400-\u9fff]+|[A-Za-z][A-Za-z0-9]{2,}", FILLER.sub(" ", title)):
        if word.isascii():
            terms.append(r"(?<![A-Za-z0-9])" + re.escape(word) + r"(?![A-Za-z0-9])")
            continue
        for size in range(min(8, len(word)), 2, -1):
            terms.extend(word[i:i+size] for i in range(len(word) - size + 1))
        terms.extend(term for term in sorted(SHORT_TERMS) if term in word)
    return re.compile("|".join(dict.fromkeys(terms)), re.I) if terms else None


@api_view(["GET"])
def task_methods(request, pk):
    if not 0 < pk <= MAX_ID:
        return Response({"detail": "待办编号无效。"}, status=400)
    summary = request.query_params.get("summary") == "1"
    task = get_object_or_404(Task.objects.only("title", "matter_id"), pk=pk)
    keywords = title_keywords(task.title)
    if not task.matter_id and not keywords:
        return Response({"count": 0} if summary else {"items": []})
    fields = ["title", "method", "matter_id", "applicability", "validation"]
    if not summary:
        fields.extend(["date", "validated_on", "reference", "validity"])
    matches = (Review.objects.filter(validity=Review.Validity.VALID, validated_on__isnull=False,
                                     comparison__isnull=True)
               .only(*fields))
    if task.matter_id:
        matches = matches.annotate(same=Case(When(matter_id=task.matter_id, then=Value(1)), default=Value(0)))
    order = ["-same"] if task.matter_id else []
    count = 0
    items = []
    for review in matches.order_by(*order, "-validated_on", "-date", "-pk").iterator(chunk_size=50):
        if not all(s.strip() for s in (review.method, review.applicability, review.validation)):
            continue
        match = None
        if not task.matter_id or task.matter_id != review.matter_id:
            text = (review.title, review.applicability, review.method)
            match = keywords.search("\n".join(text)) if keywords else None
            if not match:
                continue
        count += 1
        if not summary:
            reason = f"待办标题与这条方法都提到「{match.group()}」" if match else "与待办属于同一事项"
            items.append(dict(id=review.pk, title=review.title, date=review.date, method=review.method,
                              applicability=review.applicability, validation=review.validation,
                              validatedOn=review.validated_on, reason=reason, reference=review.reference,
                              validity=review.validity))
        if count == 3:
            break
    return Response({"count": count} if summary else {"items": items})
