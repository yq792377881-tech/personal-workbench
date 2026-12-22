"""按周试排截至周末的待办。所有分配仅修改本次计算的空档副本。"""
from collections import defaultdict
from hashlib import sha256


def clock(value):
    return f"{value // 60:02d}:{value % 60:02d}"


def reserve(windows, due, minutes, preferred=None):
    """试排和正式预览都使用同一规则。仅缩短空档左端，保留序号供追溯占用。"""
    if not minutes:
        return None
    # 执行日仅作为优先尝试的日期，不突破截止日、所选起点和工作时段。
    if preferred in windows and preferred <= due:
        fit = reserve({preferred: windows[preferred]}, due, minutes)
        if fit is not None:
            return fit
    for day, spans in windows.items():
        if day > due:
            break
        for index, (left, right) in enumerate(spans):
            if right - left >= minutes:
                spans[index] = left + minutes, right
                return day, index, left
    return None


def forecast_revision(*snapshots):
    """时间流逝也能改变其他待办的可排性，仅校验有业务含义的变化。"""
    result = []
    for snapshot in snapshots:
        rows = [(i["id"], i["status"], i["day"], i["start"], i["end"], i["competing"])
                for i in snapshot["items"]]
        shortages = [(d["date"], None if d["shortfall"] is None else d["shortfall"] > 0)
                     for d in snapshot["days"]]
        result.append((rows, shortages))
    return sha256(repr(result).encode()).hexdigest()


def existing_status(calendar, task, slot, minutes):
    """只有未安排、或原时段已过且未锁定的工作参与试排。"""
    if task.id in calendar.blocked_by:
        blocked = calendar.blocked_by[task.id]
        ids = "、".join(f"#{pk}" for pk in blocked[:3])
        count = f" 等 {len(blocked)} 项" if len(blocked) > 3 else ""
        return "blocked", f"前置待办 {ids}{count} 未完成" + ("，保留原时段" if slot else "，暂不试排")
    if slot:
        expired = slot.date < calendar.today or (slot.date == calendar.today and slot.end <= calendar.minute)
        if expired and slot.locked:
            return "locked", "原时段已过，需先解锁"
        if not expired:
            if slot.date > task.due_date:
                return "late", f"已排在 {slot.date:%m/%d}，晚于原截止日"
            if not minutes:
                return "estimate", "已有安排，待补估时核对时长"
            if minutes > slot.end - slot.start:
                return "short", f"已排时段比估时少 {minutes - (slot.end - slot.start)} 分钟"
            return "scheduled", "已有安排覆盖估时"
    if calendar.today <= task.due_date < calendar.dates[0]:
        return "prior", "截止早于所选周，请回到原周核对"
    if not minutes:
        return "estimate", "补充估时后可试排"
    return None


def daily_load(dates, original, demand, allocated):
    """逐日累计原空档与到期待排工时。已知休息为 0，未知日期不作缺口断言。"""
    result = []
    known = None
    incomplete = False
    required = 0
    for day in dates:
        required += demand[day]
        if day in original:
            known = (known or 0) + sum(right - left for left, right in original[day])
        else:
            incomplete = True
        result.append(dict(date=day.isoformat(), available=known, demand=required,
                           shortfall=None if incomplete else max(0, required - known),
                           allocated=allocated[day]))
    return result


def weekly_forecast(calendar, proposed=()):
    dates = [day for day in calendar.dates if day >= calendar.today]
    if not dates:
        return dict(days=[], items=[])
    replacements = {s.task_id: s for s in proposed}
    windows = calendar.future_windows(dates[0], dates[-1], exclude=replacements, additions=proposed)
    original = {day: spans.copy() for day, spans in windows.items()}
    owners = defaultdict(list)
    demand, allocated = defaultdict(int), defaultdict(int)
    items = []
    for task in sorted(calendar.tasks.values(), key=calendar.task_order):
        if not task.due_date or task.due_date > dates[-1]:
            continue
        overdue = task.due_date < calendar.today
        due = dates[-1] if overdue else task.due_date
        minutes = calendar.estimates.get(task.id)
        slot = replacements.get(task.id) or calendar.booked.get(task.id)
        relevant = [day for day in dates if day <= due]
        known = [day for day in relevant if day in windows]
        lengths = [right - left for day in known for left, right in windows[day]]
        longest = max(lengths, default=0) if known else None
        row = dict(id=task.id, day=None, start=None, end=None, longest=longest, competing=[])
        items.append(row)
        status = existing_status(calendar, task, slot, minutes)
        if status:
            row["status"], row["reason"] = status
            continue

        # 已逾期项按周日计补排量。原始截止日和优先级仍决定先后顺序。
        demand[due] += minutes
        fit = reserve(windows, due, minutes, task.planned_date)
        if fit:
            day, index, left = fit
            allocated[day] += minutes
            owners[day, index].append(task.id)
            row.update(status="fits", reason="已逾期，本周可补排" if overdue else "可在截止前排入",
                       day=day.isoformat(), start=clock(left), end=clock(left + minutes))
            continue

        # 只归因于原本能放下整件工作的空档，避免把别处的试排算成竞争。
        row["competing"] = [
            owner for day in known for index, (left, right) in enumerate(original[day])
            if right - left >= minutes for owner in owners[day, index][:3]
        ][:3]
        remaining = sum(lengths)
        if len(known) < len(relevant):
            row.update(status="uncertain", reason=f"尚有 {len(relevant) - len(known)} 天未设置工作时段")
        elif remaining < minutes:
            row.update(status="capacity", reason=f"剩余空档共 {remaining} 分钟，少 {minutes - remaining} 分钟")
        else:
            row.update(status="fragmented", reason=f"最长连续空档 {longest} 分钟，还差 {minutes - longest} 分钟")
    return dict(days=daily_load(dates, original, demand, allocated), items=items)
