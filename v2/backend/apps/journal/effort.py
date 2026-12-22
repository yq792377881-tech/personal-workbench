"""按上海日期核对实际登记、现存排期和改排。统计与私人复盘共享同一份事实。"""
from collections import defaultdict
from datetime import datetime, time, timedelta

from django.db.models import Q
from django.utils import timezone

from apps.planning.calendar import clock
from apps.planning.models import Change, Slot, TimeEntry
from apps.tracker.models import Task


def totals(rows):
    recorded = [r["actual"] for r in rows if r["actual"] is not None]
    return dict(planned=sum(r["planned"] for r in rows), actual=sum(recorded) if recorded else None,
                missing=sum(r["missing"] for r in rows))


class Effort:
    def __init__(self, start, end, task_ids=None):
        self.lower = timezone.make_aware(datetime.combine(start, time.min))
        self.upper = timezone.make_aware(datetime.combine(end + timedelta(days=1), time.min))
        slots = Slot.objects.filter(date__range=(start, end), task__isnull=False)
        entries = TimeEntry.objects.filter(day__range=(start, end))
        if task_ids is not None:
            slots = slots.filter(task_id__in=task_ids)
            entries = entries.filter(task_id__in=task_ids)
        self.slots = {s.task_id: s for s in slots}
        self.moves = []
        self.sources = defaultdict(list)
        self.matters = {None: "未归属事项", -1: "待办已删除"}
        deleted = {}
        delay_lines = defaultdict(list)
        self.load_changes(task_ids, delay_lines, deleted)

        actual = defaultdict(int)
        # 不取备注。已删除待办使用原编号，缺少原编号的旧记录按条独立保留。
        entries = entries.only("pk", "task_id", "original_task_id", "title", "start", "end", "revision")
        for entry in entries.order_by("pk").iterator():
            key = entry.task_id or entry.original_task_id or -entry.pk
            if entry.task_id is None:
                deleted[key] = entry.title
            actual[key] += entry.end - entry.start
            self.sources[key].append(f"工时 #{entry.pk} · 版本 {entry.revision}")

        related = self.slots.keys() | actual.keys() | delay_lines.keys()
        finished = Q(status=Task.Status.DONE, done_at__gte=self.lower, done_at__lt=self.upper)
        tasks = Task.objects.filter(finished | Q(pk__in=related))
        if task_ids is not None:
            tasks = tasks.filter(pk__in=task_ids)
        self.rows = {}
        for key, title, matter, name, status, done_at in tasks.values_list(
            "pk", "title", "matter_id", "matter__title", "status", "done_at"
        ).order_by("pk"):
            deleted.pop(key, None)
            if matter is not None:
                self.matters[matter] = name
            slot = self.slots.get(key)
            completed = status == Task.Status.DONE and done_at and self.lower <= done_at < self.upper
            self.rows[key] = dict(task=key, title=title, matter=matter,
                                  planned=slot.end - slot.start if slot else 0, actual=actual.get(key),
                                  missing=bool(slot or completed) and key not in actual,
                                  delays=len(delay_lines[key]), dates=delay_lines[key])
        for key, title in deleted.items():
            self.rows[key] = dict(task=None, title=title, matter=-1, planned=0, actual=actual.get(key),
                                  missing=False, delays=len(delay_lines[key]), dates=delay_lines[key])

    def load_changes(self, task_ids, delay_lines, titles):
        changes = Change.objects.filter(created__gte=self.lower, created__lt=self.upper)
        for change in changes.order_by("id").iterator():
            previous = {s["task_id"]: s for s in change.before}
            for move in change.after:
                task = move["taskId"]
                if task_ids is not None and task not in task_ids:
                    continue
                before = previous.get(task)
                old = (f'{before["date"]} {clock(before["start"])}–{clock(before["end"])}'
                       if before else "未排期")
                new = f'{move["date"]} {move["start"]}–{move["end"]}'
                if old == new:
                    continue
                confirmed = timezone.localtime(change.created).strftime("%m/%d %H:%M")
                line = f"{confirmed} 确认 · {old} → {new}" + (" · 已撤销" if change.reversed else "")
                self.moves.append(dict(key=f"change-{change.pk}-{task}", group="moves",
                                       title=move["title"], detail=line, source=f"排程 #{change.pk} / 待办 #{task}"))
                # 两侧均为 ISO 日期和补零的 HH:mm。仅改变长度、首次安排、已撤销的改排均不算推迟。
                if before and not change.reversed and (
                    (move["date"], move["start"]) > (before["date"], clock(before["start"]))
                ):
                    titles[task] = move["title"]
                    delay_lines[task].append(line)
                    self.sources[task].append(f"排程 #{change.pk}")

    def report(self):
        tasks = list(self.rows.values())
        groups = defaultdict(list)
        for row in tasks:
            groups[row["matter"]].append(row)
        return dict(**totals(tasks), tasks=tasks, groups=[
            dict(matter=key, title=self.matters[key], **totals(rows)) for key, rows in groups.items()
        ])

    def review_rows(self):
        for key, row in self.rows.items():
            actual = row["actual"]
            if actual is None and row["delays"] < 2:
                continue
            parts = [f'本期现存排期 {row["planned"]} 分钟' if row["planned"] else "本期无现存排期",
                     f"已登记 {actual} 分钟" if actual is not None else "本期未登记工时"]
            if row["delays"]:
                parts.append(f'本期确认推迟 {row["delays"]} 次')
            detail = "\n".join([" · ".join(parts), *row["dates"]])
            ref = f"待办 #{key}" if row["task"] else "待办已删除"
            yield dict(key=f"effort-{key}", group="effort", title=row["title"], detail=detail,
                       source=" / ".join([ref, *self.sources[key]]), task=row["task"])

    def goal_detail(self, keys):
        rows = [self.rows[key] for key in keys if key in self.rows]
        if not rows:
            return ""
        summary = totals(rows)
        parts = []
        if summary["actual"] is not None:
            parts.append(f'已登记 {summary["actual"]} 分钟')
        if summary["missing"]:
            parts.append(f'{summary["missing"]} 项未登记工时')
        delays = sum(r["delays"] for r in rows)
        if delays:
            parts.append(f'确认推迟 {delays} 次')
        return "本期直接关联待办 · " + " · ".join(parts)
