"""插单只重排直接相撞的可移动待办。其他时段仍然是硬约束。"""
from .calendar import check, clock
from .forecast import forecast_revision, reserve, weekly_forecast
from .models import Slot


def insertion(calendar, ids, day, left):
    check(len(ids) == 1 and ids[0] in calendar.tasks, "请选择一项未完成的待办。")
    key = ids[0]
    task = calendar.tasks[key]
    minutes = calendar.estimates.get(key)
    check(minutes, "请先为插单填写预计用时。")
    check(key not in calendar.blocked_by, "有前置待办未完成，请先核对。")
    previous = calendar.booked.get(key)
    check(not previous or not previous.locked, "不能移动已锁定的安排。")
    check(not previous or previous.date != calendar.today or
          not previous.start <= calendar.minute < previous.end, "不能用插单移动当前正在进行的安排。")
    right = left + minutes
    hours = calendar.hours.get(day)
    check(hours and hours.start <= left < right <= hours.end, "插单须在已设置的工作时段内完整排下。")
    check(day > calendar.today or left >= calendar.minute, "开始时间已过，请另选时段。")
    check(not task.due_date or task.due_date < calendar.today or day <= task.due_date,
          "不能将未过期的待办排到截止日之后。")
    check(not previous or (previous.date, previous.start, previous.end) != (day, left, right),
          "已排在该时段，请选择其他时间。")

    conflicts = [s for s in calendar.slots[day] if s.task_id != key and s.start < right and s.end > left]
    for slot in conflicts:
        check(slot.task_id and not slot.locked, "该位置有固定或锁定安排，请另选空档。")
        check(slot.task_id in calendar.tasks, "已完成的安排保留原时段，请另选空档。")
        check(slot.task_id not in calendar.blocked_by, "相撞的安排在等待前置，不能自动移动。")
        check(day > calendar.today or slot.start > calendar.minute, "不能挪动正在进行的安排，请另选空档。")
        check(slot.task_id in calendar.estimates, "请先为需要让位的工作补充估时。")
    check(len(conflicts) < 100, "相撞的安排超过单次上限，请在规划中分批核对。")
    moved = [Slot(task_id=key, date=day, start=left, end=right)]
    missed = []
    if conflicts:
        excluded = {key} | {s.task_id for s in conflicts}
        windows = calendar.future_windows(day, calendar.dates[-1], excluded, moved)
        windows[day] = [(max(a, right), b) for a, b in windows[day] if b > right]
        for slot in sorted(conflicts, key=lambda s: calendar.task_order(s.task)):
            # 不擅自缩短让位项。已有时长、最新估时取较长者。
            duration = max(slot.end - slot.start, calendar.estimates[slot.task_id])
            due = slot.task.due_date
            limit = min(due, calendar.dates[-1]) if due and due >= calendar.today else calendar.dates[-1]
            fit = reserve(windows, limit, duration)
            if not fit:
                reason = (f"插入后至 {limit:%m/%d} 截止前" if limit == due else "插入后至本周末")
                missed.append(dict(title=slot.task.title,
                                   reason=reason + f"没有已知的 {duration} 分钟连续空档。"))
                continue
            date, _, start = fit
            moved.append(Slot(task_id=slot.task_id, date=date, start=start, end=start + duration))

    moves = [dict(taskId=s.task_id, title=calendar.tasks[s.task_id].title, date=s.date.isoformat(),
                  start=clock(s.start), end=clock(s.end)) for s in moved]
    result = dict(moves=moves, missed=missed, remaining=calendar.day_info(day)["remaining"])
    if not missed:
        before, after = weekly_forecast(calendar), weekly_forecast(calendar, moved)
        result.update(beforeForecast=before, forecast=after, forecastRevision=forecast_revision(before, after))
    return result
