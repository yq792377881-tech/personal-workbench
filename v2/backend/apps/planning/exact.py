"""Preview user-selected start times without moving any unselected work."""
from collections import defaultdict

from .calendar import check
from .forecast import clock, forecast_revision, weekly_forecast
from .models import Slot


def exact_schedule(calendar, ids, first_day, placements):
    keys = [item["taskId"] for item in placements]
    check(ids and len(keys) == len(ids) == len(set(keys)) and set(keys) == set(ids),
          "请为所选待办各填写一个开始时间。")
    excluded = set(keys)
    occupied = defaultdict(list)
    moves, proposed = [], []
    for item in placements:
        key, day = item["taskId"], item["date"]
        task = calendar.tasks.get(key)
        old = calendar.booked.get(key)
        check(task and not (old and old.locked), "请选择未完成且未锁定的待办。")
        check(key not in calendar.blocked_by, "所选待办仍有前置待办未完成。")
        check(day in calendar.dates and day >= first_day, "请选择起排日期至本周日之间的日期。")
        check(not task.due_date or task.due_date < calendar.today or day <= task.due_date,
              f"「{task.title}」所选日期晚于截止日。")
        hours = calendar.hours.get(day)
        duration = calendar.estimates.get(key)
        check(duration, f"请先填写「{task.title}」的估时。")
        hour, minute = map(int, item["start"].split(":"))
        start = hour * 60 + minute
        end = start + duration
        check(hours and hours.start <= start < end <= hours.end,
              f"「{task.title}」超出当天工作时段。")
        check(day != calendar.today or start >= calendar.minute,
              f"「{task.title}」的开始时间已经过去。")
        check(all(b <= start or a >= end for a, b in
                  calendar.occupied(day, excluded) + occupied[day]),
              f"「{task.title}」所选时段与其他安排重叠。")
        occupied[day].append((start, end))
        proposed.append(Slot(task_id=key, date=day, start=start, end=end))
        moves.append(dict(taskId=key, title=task.title, date=day.isoformat(), start=clock(start), end=clock(end)))
    before, after = weekly_forecast(calendar), weekly_forecast(calendar, proposed)
    return dict(moves=moves, missed=[], remaining=calendar.day_info(first_day)["remaining"],
                beforeForecast=before, forecast=after, forecastRevision=forecast_revision(before, after))
