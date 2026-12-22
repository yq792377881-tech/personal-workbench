"""只读追溯单条待办。同事项背景与直接关联分开，依赖按最短路径展示。"""
from collections import defaultdict, deque

from django.db import transaction
from django.db.models import Q
from django.shortcuts import get_object_or_404
from rest_framework.decorators import api_view
from rest_framework.response import Response

from apps.attention.models import Attention, Clue, Meeting
from apps.planning.models import Goal
from .dependencies import valid_id
from .models import Matter, Task, TaskDependency
from .serializers import TaskSerializer

GROUPS = {
    "direct": "直接关联", "context": "同事项背景", "upstream": "前置待办",
    "downstream": "后续待办", "evidence": "来源原句", "outcome": "本次成果",
}


def item(kind, pk, title, relation, detail, **fields):
    return dict(kind=kind, id=pk, title=title, relation=relation, detail=detail, **fields)


def paths(root, edges):
    """按编号依次展开。只取一条最短路径，交叉依赖及历史异常环不会重复遍历。"""
    queue = deque([root])
    via = {root: []}
    while queue:
        current = queue.popleft()
        for other in sorted(edges[current]):
            if other not in via:
                via[other] = via[current] + [current] if current != root else []
                queue.append(other)
    del via[root]
    return via


def dependencies(task, groups):
    before, after = defaultdict(set), defaultdict(set)
    for dest, source in TaskDependency.objects.values_list("task_id", "prerequisite_id"):
        before[dest].add(source)
        after[source].add(dest)
    root = task.pk
    upstream, downstream = paths(root, before), paths(root, after)
    # 直接后续还有哪些其他前置？只取这些旁支的完成状态，不把它们当成本条的后续。
    others = {link for child in after[root] for link in before[child] if link != root}
    related = Task.objects.only("id", "title", "status", "due_date").in_bulk(
        upstream.keys() | downstream.keys() | others
    )
    open_ids = {pk for pk, row in related.items() if row.status != Task.Status.DONE}
    ready, blocked = [], []
    cycles = upstream.keys() & downstream.keys()
    for pk in sorted(after[root] & open_ids):
        if before[pk] & open_ids or pk in cycles:
            blocked.append(pk)
        elif task.status != Task.Status.DONE:
            ready.append(pk)

    for key, relation, routes in (("upstream", "前置", upstream), ("downstream", "后续", downstream)):
        for pk, via in routes.items():
            if pk in cycles and key == "upstream":
                continue
            row = related[pk]
            status = [row.get_status_display()]
            if row.due_date:
                status.append(f"截止 {row.due_date}")
            if pk in cycles:
                status.append("存在循环依赖，请核对")
            elif key == "downstream" and not via and pk in open_ids:
                if pk in blocked:
                    status.append("仍有未完成的其他前置")
                elif task.status == Task.Status.DONE:
                    status.append("前置已满足")
                else:
                    status.append("完成本条后可开始")
            groups[key].append(item(
                "task", pk, row.title, ("间接" if via else "直接") + relation, " · ".join(status),
                closed=pk not in open_ids, via=via,
            ))
    return dict(ready=ready, blocked=blocked, downstream=sorted(downstream.keys() & open_ids),
                missing=sorted(before[root] & open_ids))


def links(task, groups):
    direct, context = groups["direct"], groups["context"]
    matter = task.matter
    if matter:
        direct.append(item("matter", matter.pk, matter.title, "所属事项", matter.get_status_display(),
                           closed=matter.status == Matter.Status.DONE))
        for project in matter.projects.only("id", "title", "stage", "archived").order_by("id"):
            context.append(item("project", project.pk, project.title, "通过所属事项关联", project.stage,
                                closed=project.archived))
        if matter.risk_open and matter.risk.strip():
            context.append(item("risk", matter.pk, "事项风险", "同事项未关闭风险", matter.risk))
        records = Attention.objects.filter(matter=matter, comparison=None).only(
            "id", "title", "kind", "date", "resolved"
        ).order_by("id")
        for record in records:
            detail = "已记录结论" if record.resolved else f"回看 {record.date}" if record.date else "未设回看日"
            context.append(item("attention", record.pk, record.title,
                                "同事项 · " + record.get_kind_display(), detail, closed=bool(record.resolved)))

    goals = task.goals.only("id", "title", "span", "status").order_by("id")
    seen = set()
    for related, target, relation in (
        (goals, direct, "关联目标"),
        (matter.goals.only("id", "title", "span", "status").order_by("id") if matter else (), context, "同事项目标"),
    ):
        for goal in related:
            if goal.pk not in seen:
                target.append(item("goal", goal.pk, goal.title, relation,
                                   f"{goal.get_span_display()} · {goal.get_status_display()}",
                                   closed=goal.status == Goal.Status.DONE))
                seen.add(goal.pk)


def evidence(task, groups):
    # 同一材料可以有多条本任务原句，不附带整份材料或其他任务的证据。
    sources = {}
    clues = Clue.objects.filter(task=task).select_related("source").only(
        "line", "quote", "source__name"
    ).order_by("source_id", "line", "id")
    for clue in clues:
        title, quotes = sources.setdefault(clue.source_id, (clue.source.name, []))
        quotes.append(f"第 {clue.line} 行 · {clue.quote}")
    for pk, (title, quotes) in sources.items():
        groups["evidence"].append(item("source", pk, title, "所选原句", "\n".join(quotes)))

    direct = set(task.meeting_set.values_list("pk", flat=True))
    meetings = Meeting.objects.filter(Q(pk__in=direct) | Q(sources__in=sources.keys())).only(
        "id", "series", "day"
    ).order_by("-day", "id").distinct()
    for meeting in meetings:
        key, relation = ("direct", "直接关联会议") if meeting.pk in direct else ("evidence", "原句所属会议")
        groups[key].append(item("meeting", meeting.pk, meeting.series, relation, str(meeting.day)))

    outcome = getattr(task, "outcome", None)
    if outcome and task.status == Task.Status.DONE and task.done_at and outcome.completed == task.done_at:
        groups["outcome"].append(item("outcome", task.pk, outcome.result, "本次完成",
                                      outcome.evidence or "尚未填写成果依据", closed=True))


@api_view(["GET"])
@transaction.atomic
def trace(request, pk):
    if not valid_id(pk):
        return Response({"detail": "待办编号无效。"}, status=400)
    task = get_object_or_404(Task.objects.select_related("matter", "outcome").only(
        "id", "title", "repeat", "status", "updated_at", "done_at", "matter__title", "matter__status",
        "matter__risk_open", "matter__risk", "outcome__completed", "outcome__result", "outcome__evidence",
    ), pk=pk)
    groups = {key: [] for key in GROUPS}
    links(task, groups)
    evidence(task, groups)
    impact = dependencies(task, groups)
    revision = TaskSerializer().fields["updatedAt"].to_representation(task.updated_at)
    return Response(dict(
        taskId=task.pk, title=task.title, status=task.status, repeat=task.repeat, revision=revision, impact=impact,
        groups=[dict(key=key, title=title, items=groups[key]) for key, title in GROUPS.items()],
    ))
