"""Local weekly scheduling. Intervals are half-open and measured in Shanghai minutes."""
from collections import defaultdict
from datetime import timedelta
from hashlib import sha256

from django.utils import timezone
from rest_framework.exceptions import ValidationError

from apps.tracker.models import Task, TaskDependency
from .forecast import clock, forecast_revision, reserve, weekly_forecast
from .models import Change, Estimate, Goal, Slot, WorkDay


def check(condition, message):
    if not condition:
        raise ValidationError({"detail": message})


def gaps(start, end, occupied):
    for left, right in sorted(occupied):
        if left >= end:
            break
        if start < left:
            yield start, left
        start = max(start, right)
    if start < end:
        yield start, end


def detail(slot):
    return dict(id=slot.id, taskId=slot.task_id, title=slot.task.title if slot.task_id else slot.title,
                date=slot.date.isoformat(), start=clock(slot.start), end=clock(slot.end), locked=slot.locked,
                done=bool(slot.task_id and slot.task.status == Task.Status.DONE))


class Calendar:
    def __init__(self, day):
        now = timezone.localtime()
        self.today = now.date()
        self.minute = now.hour * 60 + now.minute
        self.dates = [day + timedelta(days=i - day.weekday()) for i in range(7)]
        self.hours = WorkDay.objects.filter(date__in=self.dates).in_bulk()
        self.tasks = Task.objects.exclude(status=Task.Status.DONE).in_bulk()
        # 未完成待办已全部读入，按编号识别前置状态，无需逐项查询。
        links = TaskDependency.objects.exclude(task__status=Task.Status.DONE)
        self.dependencies = list(links.order_by("task_id", "prerequisite_id").values_list("task_id", "prerequisite_id"))
        self.blocked_by = defaultdict(list)
        for task_id, prerequisite_id in self.dependencies:
            if prerequisite_id in self.tasks:
                self.blocked_by[task_id].append(prerequisite_id)
        self.goals = defaultdict(list)
        weekly = Goal.objects.filter(span=Goal.Span.WEEK, status=Goal.Status.ACTIVE, start=self.dates[0])
        for task_id, goal_id, title in weekly.order_by("id").values_list("tasks", "id", "title"):
            if task_id in self.tasks:
                self.goals[task_id].append(dict(id=goal_id, title=title))
        self.estimates = dict(Estimate.objects.values_list("task_id", "minutes"))
        self.slots = defaultdict(list)
        self.booked = {}
        for slot in Slot.objects.select_related("task").order_by("date", "start", "id"):
            self.slots[slot.date].append(slot)
            if slot.task_id:
                self.booked[slot.task_id] = slot
        self.last = Change.objects.order_by("-id").first()

    def task_order(self, task):
        priority = {"high": 0, "medium": 1, "low": 2}[task.priority]
        return (task.due_date is None, task.due_date, priority, task.id not in self.goals, task.id)

    def revision(self):
        snapshot = (
            self.today, self.dates[0], sorted((d, h.start, h.end) for d, h in self.hours.items()),
            sorted((t.id, t.updated_at) for t in self.tasks.values()), sorted(self.estimates.items()),
            sorted(self.goals.items()), self.dependencies,
            [detail(s) for rows in self.slots.values() for s in rows],
            (self.last.id, self.last.reversed) if self.last else None,
        )
        return sha256(repr(snapshot).encode()).hexdigest()

    def occupied(self, day, exclude=()):
        return [(s.start, s.end) for s in self.slots[day] if s.task_id not in exclude]

    def future_windows(self, start, end, exclude=(), additions=()):
        result = {}
        for day in self.dates:
            if day < max(start, self.today) or day > end or day not in self.hours:
                continue
            hours = self.hours[day]
            left = max(hours.start, self.minute if day == self.today else 0)
            occupied = self.occupied(day, exclude)
            occupied.extend((s.start, s.end) for s in additions if s.date == day)
            result[day] = list(gaps(left, hours.end, occupied))
        return result

    def day_info(self, day):
        result = dict(date=day.isoformat(), start=None, end=None, capacity=None, free=None, remaining=None,
                      slots=[detail(s) for s in self.slots[day]])
        hours = self.hours.get(day)
        if hours is not None:
            fixed = [(s.start, s.end) for s in self.slots[day] if s.locked or not s.task_id]
            remaining = self.future_windows(day, day).get(day, [])
            result.update(start=clock(hours.start), end=clock(hours.end),
                          capacity=sum(b-a for a, b in gaps(hours.start, hours.end, fixed)),
                          free=sum(b-a for a, b in gaps(hours.start, hours.end, self.occupied(day))),
                          remaining=sum(b-a for a, b in remaining))
        return result

    def risk(self, task, slot, minutes):
        due = task.due_date
        if task.id in self.blocked_by:
            return ("已逾期 · 前置待办未完成" if due and due < self.today else "前置待办未完成"), None
        if due and due < self.today:
            return "已逾期", None
        if slot and due and slot.date > due:
            return "计划晚于截止日", None
        if slot and (slot.date < self.today or (slot.date == self.today and slot.end <= self.minute)):
            return "时段已过，待重排", None
        if slot:
            return ("估时超过已排时段" if minutes and minutes > slot.end-slot.start else "已安排"), None
        if minutes is None:
            return "待估时", None
        if not due:
            return "无硬截止", None
        if due > self.dates[-1]:
            return "截止在本周之后", None
        if due < self.dates[0]:
            return "早于所选周截止", None
        windows = self.future_windows(self.dates[0], due)
        unknown = any(self.today <= day <= due and day not in windows for day in self.dates)
        longest = 0
        for day in reversed(windows):
            for left, right in reversed(windows[day]):
                longest = max(longest, right-left)
                if right-left >= minutes:
                    return ("部分日程未知" if unknown else "待安排"), f"{day:%m/%d} {clock(right-minutes)}"
        return ("日程不全" if unknown else f"连续时段缺 {minutes-longest} 分钟"), None

    def payload(self):
        tasks = []
        for task in sorted(self.tasks.values(), key=self.task_order):
            slot = self.booked.get(task.id)
            minutes = self.estimates.get(task.id)
            risk, latest = self.risk(task, slot, minutes)
            tasks.append(dict(id=task.id, title=task.title, priority=task.priority, dueDate=task.due_date, plannedDate=task.planned_date,
                              minutes=minutes, slot=detail(slot) if slot else None, risk=risk, latest=latest,
                              goals=self.goals.get(task.id, []), blockedBy=self.blocked_by.get(task.id, [])))
        return dict(today=self.today.isoformat(), revision=self.revision(), tasks=tasks,
                    days=[self.day_info(day) for day in self.dates], canUndo=self.can_undo(),
                    forecast=weekly_forecast(self))

    def can_undo(self):
        if not self.last or self.last.reversed:
            return False
        for entry in self.last.after:
            slot = self.booked.get(entry["taskId"])
            if not slot or slot.task_id in self.blocked_by or detail(slot) != entry or slot.date not in self.dates:
                return False
        exclude = {entry["taskId"] for entry in self.last.after}
        for entry in self.last.before:
            day = entry["date"]
            hours = WorkDay.objects.filter(date=day).first()
            if not hours or not (hours.start <= entry["start"] < entry["end"] <= hours.end):
                return False
            if any(s.task_id not in exclude and s.start < entry["end"] and s.end > entry["start"]
                   for s in self.slots[hours.date]):
                return False
        return True

    def suggest(self, ids, start, order=None, *, compare=True):
        """指定顺序只改变尝试次序，仍以本地日程、锁定状态和截止日为准。"""
        check(ids and len(ids) == len(set(ids)), "请选择待办，不要重复。")
        check(set(ids).issubset(self.tasks), "待办已完成或不存在，请刷新。")
        check(not any(i in self.blocked_by for i in ids), "所选工作仍有前置待办未完成，请先完成前置待办。")
        if order is None:
            order = sorted(ids, key=lambda key: self.task_order(self.tasks[key]))
        else:
            check(all(type(i) is int for i in order) and len(order) == len(ids) and set(order) == set(ids),
                  "排程顺序必须恰好包含每个所选待办的编号一次。")
        check(all(not self.booked[i].locked for i in ids if i in self.booked), "请先解锁要改排的时间。")
        windows = self.future_windows(start, self.dates[-1], set(ids))
        moves, missed, proposed = [], [], []
        for task_id in order:
            task = self.tasks[task_id]
            minutes = self.estimates.get(task.id)
            # 过期工作仍可补排，保留原始逾期标记。未过期工作不能静默排到截止日之后。
            due = task.due_date if task.due_date and task.due_date >= self.today else self.dates[-1]
            fit = reserve(windows, due, minutes, task.planned_date)
            if fit is None:
                if not minutes:
                    reason = "请先填写估时"
                elif due < start:
                    reason = "所选开始日已晚于截止日"
                elif not any(day <= due for day in windows):
                    reason = "请先设置截止前的工作时段"
                else:
                    longest = max((b-a for d, spans in windows.items() if d <= due for a, b in spans), default=0)
                    reason = f"已知日程最长连续空档 {longest} 分钟，尚缺 {minutes-longest} 分钟"
                missed.append(dict(title=task.title, reason=reason))
                continue
            day, _, left = fit
            if compare:
                proposed.append(Slot(task_id=task_id, date=day, start=left, end=left + minutes))
            moves.append(dict(taskId=task.id, title=task.title, date=day.isoformat(),
                              start=clock(left), end=clock(left + minutes)))
        result = dict(moves=moves, missed=missed, remaining=self.day_info(start)["remaining"])
        if compare and not missed:
            before, after = weekly_forecast(self), weekly_forecast(self, proposed)
            result.update(beforeForecast=before, forecast=after, forecastRevision=forecast_revision(before, after))
        return result
