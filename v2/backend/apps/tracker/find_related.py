"""全局搜索仅显示本机工作对象的标题与定位信息，私人复盘仍在原入口搜索。"""
from django.db.models import Q

from apps.attention.models import Attention, Meeting
from apps.planning.models import Goal
from .models import Milestone, Project, TaskOutcome


def related(text):
    query = text.strip()
    if not query:
        return []
    results = []

    def add(kind, pk, title, hint, *, closed=False):
        results.append(dict(kind=kind, id=pk, title=title, hint=hint, closed=closed))

    for p in Project.objects.filter(Q(title__icontains=query) | Q(deliverable__icontains=query)
                                    | Q(stage__icontains=query)).order_by("archived", "-favorite", "-id")[:8]:
        add("project", p.id, p.title, "已归档" if p.archived else p.stage)
    for m in Milestone.objects.select_related("project").filter(title__icontains=query).order_by("-id")[:8]:
        add("milestone", m.project_id, m.title, m.project.title)
    for g in Goal.objects.filter(Q(title__icontains=query) | Q(outcome__icontains=query)).order_by("-start", "-id")[:8]:
        add("goal", g.id, g.title, str(g.start))
    for a in Attention.objects.filter(title__icontains=query, comparison=None).order_by("-id")[:8]:
        hint = "已处理" if a.resolved else a.get_kind_display()
        add("follow", a.id, a.title, hint, closed=bool(a.resolved))
    for m in Meeting.objects.filter(Q(series__icontains=query) | Q(decisions__icontains=query)).order_by("-day", "-id")[:8]:
        add("meeting", m.id, m.series, str(m.day))
    for row in TaskOutcome.objects.select_related("task").filter(
            Q(result__icontains=query) | Q(evidence__icontains=query), task__status="done").order_by("-updated")[:8]:
        if row.completed == row.task.done_at:
            add("outcome", row.task_id, row.task.title, "查看成果与依据")
    return results
