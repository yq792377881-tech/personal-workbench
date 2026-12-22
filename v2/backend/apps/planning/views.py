from datetime import date

from django.db import OperationalError, transaction
from django.utils import timezone
from rest_framework import serializers
from rest_framework.response import Response
from rest_framework.views import APIView

from .calendar import Calendar, check, detail, gaps
from .exact import exact_schedule
from .insertion import insertion
from .models import Change, Estimate, Slot, WorkDay


def minute(value):
    h, m = value.split(":")
    return int(h) * 60 + int(m)


def selected_week(request):
    raw = request.query_params.get("date")
    day = serializers.DateField().run_validation(raw) if raw else timezone.localdate()
    check(1900 <= day.year <= 9998, "日期超出范围。")
    return day


CLOCK = r"^(?:[01]\d|2[0-3]):[0-5]\d$"


class BusyInterval(serializers.Serializer):
    day = serializers.DateField()
    start = serializers.RegexField(CLOCK)
    end = serializers.RegexField(CLOCK)


class Placement(serializers.Serializer):
    taskId = serializers.IntegerField(min_value=1)
    date = serializers.DateField()
    start = serializers.RegexField(CLOCK)


class Command(serializers.Serializer):
    revision = serializers.CharField()
    insertAt = serializers.RegexField(CLOCK, required=False)
    forecastRevision = serializers.RegexField(r"^[a-f0-9]{64}\Z", required=False, trim_whitespace=False)
    action = serializers.ChoiceField(choices=[
        "hours", "busy", "importBusy", "estimate", "release", "lock", "move", "reorder", "preview", "apply", "undo",
    ])
    intervals = BusyInterval(many=True, max_length=100, allow_empty=False, required=False)
    day = serializers.DateField(required=False)
    days = serializers.ListField(child=serializers.DateField(), max_length=7, allow_empty=False, required=False)
    start = serializers.RegexField(CLOCK, required=False)
    end = serializers.RegexField(CLOCK, required=False)
    title = serializers.CharField(max_length=200, required=False)
    taskId = serializers.IntegerField(min_value=1, required=False)
    slotId = serializers.IntegerField(min_value=1, required=False)
    minutes = serializers.IntegerField(min_value=1, max_value=1440, required=False, allow_null=True)
    ids = serializers.ListField(child=serializers.IntegerField(min_value=1), max_length=100,
                                allow_empty=False, required=False)
    order = serializers.ListField(child=serializers.JSONField(), max_length=100,
                                  allow_empty=False, required=False)
    moves = serializers.ListField(child=serializers.DictField(), max_length=100, required=False)
    placements = Placement(many=True, max_length=100, allow_empty=False, required=False)


def import_busy(calendar, intervals):
    check(intervals, "请勾选要导入的时段。")
    additions = []
    for item in intervals:
        day = item["day"]
        start, end = minute(item["start"]), minute(item["end"])
        check(day in calendar.dates, "只能导入所选周内的时段。")
        hours = calendar.hours.get(day)
        check(hours and hours.start <= start < end <= hours.end, "只能导入工作时间内的有效时段。")
        slots = calendar.slots[day]
        # 忙闲不依赖第三方事件标识。同一天同一固定时段只需占用一次。
        if any(not s.task_id and (s.start, s.end) == (start, end) for s in slots):
            continue
        check(all(s.end <= start or s.start >= end for s in slots),
              f"{day} {item['start']} 与其他时段冲突，请重新选择。")
        new_slot = Slot(date=day, start=start, end=end, locked=True, title="日历忙碌")
        slots.append(new_slot)
        additions.append(new_slot)
    Slot.objects.bulk_create(additions)


def reorder_day(calendar, data):
    day = data.get("day")
    check(day in calendar.dates and day >= calendar.today, "请选择今天或之后的日期。")
    order = data.get("order", [])
    check(len(order) >= 2 and all(type(task_id) is int for task_id in order)
          and len(set(order)) == len(order), "请选择至少两项待办，每项仅出现一次。")
    slots = {slot.task_id: slot for slot in calendar.slots[day] if slot.task_id is not None}
    check(all(task_id in slots and task_id in calendar.tasks and not slots[task_id].locked
              and not calendar.blocked_by.get(task_id)
              and (day > calendar.today or slots[task_id].start >= calendar.minute)
              for task_id in order),
          "仅可重排当天尚未开始、未完成、未锁定且前置已完成的待办。")
    selected = set(order)
    check([slot.task_id for slot in calendar.slots[day] if slot.task_id in selected] != order,
          "日程顺序没有变化。")
    hours = calendar.hours.get(day)
    check(hours and hours.start < hours.end, "请先设置当天的工作时段。")
    cursor = max(hours.start, min(slots[task_id].start for task_id in order),
                 calendar.minute if day == calendar.today else 0)
    occupied = calendar.occupied(day, selected)
    changes = []
    for task_id in order:
        slot = slots[task_id]
        duration = slot.end - slot.start
        start = next((left for left, right in gaps(cursor, hours.end, occupied) if right - left >= duration),
                     None)
        check(start is not None, "当天没有足够的连续空档按这个顺序安排，原日程已保留。")
        cursor = start + duration
        if (start, cursor) != (slot.start, slot.end):
            changes.append((slot, start, cursor))
    before, after = [], []
    for slot, start, end in changes:
        before.append(dict(task_id=slot.task_id, date=day.isoformat(), start=slot.start, end=slot.end))
        slot.start, slot.end = start, end
        slot.save(update_fields=["start", "end"])
        after.append(detail(slot))
    Change.objects.create(before=before, after=after)


def write_calendar(calendar, data):
    action = data["action"]
    if "placements" in data:
        check(action in ("preview", "apply") and "order" not in data and "insertAt" not in data,
              "指定时间仅可用于手动预览和确认。")
        check(action == "preview" or data.get("forecastRevision"), "请先核对手动安排。")
    check("order" not in data or action in ("preview", "apply", "reorder"), "仅排程及重排可指定顺序。")
    if "insertAt" in data:
        check(action in ("preview", "apply") and "order" not in data, "插单仅支持单项预览和确认。")
        check(action == "preview" or data.get("forecastRevision"), "请先核对插单的交付影响。")
    if action in ("hours", "busy"):
        days = data.get("days") if action == "hours" else [data.get("day")]
        check(days and set(days).issubset(calendar.dates), "请在所选周内设置日期。")
        check("start" in data and "end" in data, "请填写起止时间。")
        start, end = minute(data["start"]), minute(data["end"])
        check(start < end or (action == "hours" and start == end == 0), "结束时间应晚于开始时间。")
        if action == "hours":
            for day in days:
                check(all(s.start >= start and s.end <= end for s in calendar.slots[day]),
                      "已有安排超出新的工作时段，请先调整。")
                WorkDay.objects.update_or_create(date=day, defaults=dict(start=start, end=end))
        else:
            day = days[0]
            hours = calendar.hours.get(day)
            check(hours and hours.start <= start < end <= hours.end, "固定占用必须在已设置的工作时段内。")
            check(data.get("title"), "请填写占用原因。")
            check(all(not s.task_id or s.end <= start or s.start >= end for s in calendar.slots[day]),
                  "和已排待办冲突，请先改排待办。")
            Slot.objects.create(date=day, start=start, end=end, locked=True, title=data["title"])
    elif action == "importBusy":
        import_busy(calendar, data.get("intervals"))
    elif action == "estimate":
        task_id = data.get("taskId")
        check(task_id in calendar.tasks and "minutes" in data, "请选择待办并填写估时。")
        if data["minutes"] is None:
            Estimate.objects.filter(task_id=task_id).delete()
        else:
            Estimate.objects.update_or_create(task_id=task_id, defaults={"minutes": data["minutes"]})
    elif action in ("release", "lock"):
        slot = Slot.objects.filter(id=data.get("slotId"), date__in=calendar.dates).first()
        check(slot and (not slot.task_id or slot.task_id in calendar.tasks), "安排不存在或已完成。")
        if action == "release":
            check(not slot.task_id or not slot.locked, "请先解锁。")
            slot.delete()
        else:
            check(slot.task_id, "不能解锁固定占用。")
            slot.locked = not slot.locked
            slot.save(update_fields=["locked"])
    elif action == "move":
        # 单项手动调整。拖动或时间编辑只改变该待办的时段，保留其估时、锁定状态和其他安排。
        slot = Slot.objects.filter(
            id=data.get("slotId"), task_id=data.get("taskId"), date__in=calendar.dates
        ).first()
        check(slot and slot.task_id in calendar.tasks, "安排不存在、已完成或不在当前周。")
        check(not slot.locked, "已锁定的安排不能直接改时间，请先解锁。")
        check(not calendar.blocked_by.get(slot.task_id), "请先完成前置待办。")
        day = data.get("day")
        check(day in calendar.dates and day >= calendar.today, "请选择今天或之后的日期。")
        check("start" in data and "end" in data, "请填写起止时间。")
        start, end = minute(data["start"]), minute(data["end"])
        check(start < end, "结束时间应晚于开始时间。")
        check(end - start == slot.end - slot.start, "手动调整需保持原估时不变。")
        hours = calendar.hours.get(day)
        check(hours and hours.start <= start < end <= hours.end, "安排必须位于当天工作时段内。")
        if day == calendar.today:
            check(start >= calendar.minute, "不能把安排移到已经过去的时间。")
        check(
            all(s.id == slot.id or s.end <= start or s.start >= end for s in calendar.slots[day]),
            "新的时间和其他安排冲突，请换一个空档。",
        )
        before = [dict(task_id=slot.task_id, date=slot.date.isoformat(), start=slot.start, end=slot.end)]
        slot.date, slot.start, slot.end = day, start, end
        slot.save(update_fields=["date", "start", "end"])
        Change.objects.create(before=before, after=[detail(slot)])
    elif action == "reorder":
        reorder_day(calendar, data)
    elif action in ("apply", "preview"):
        ids = data.get("ids", [])
        check(data.get("day") in calendar.dates and data["day"] >= calendar.today, "请选择本周尚未过去的一天。")
        if "placements" in data:
            proposal = exact_schedule(calendar, ids, data["day"], data["placements"])
        elif "insertAt" in data:
            proposal = insertion(calendar, ids, data["day"], minute(data["insertAt"]))
        else:
            compare = action == "preview" or "forecastRevision" in data
            proposal = calendar.suggest(ids, data["day"], data.get("order"), compare=compare)
        if action == "preview":
            return Response(proposal)
        check(not proposal["missed"] and proposal["moves"] == data.get("moves"),
              "可用时间或建议变化，请重新预览。")
        if "forecastRevision" in data and data["forecastRevision"] != proposal["forecastRevision"]:
            return Response({"detail": "其他待办的交付风险已变化，请重新预览。"}, status=409)
        before, after = [], []
        for item in proposal["moves"]:
            old = calendar.booked.get(item["taskId"])
            if old:
                before.append(dict(task_id=old.task_id, date=old.date.isoformat(), start=old.start, end=old.end))
            saved, _ = Slot.objects.update_or_create(
                task_id=item["taskId"],
                defaults=dict(date=date.fromisoformat(item["date"]), start=minute(item["start"]), end=minute(item["end"])),
            )
            after.append(detail(saved))
        Change.objects.create(before=before, after=after)
    else:
        check(calendar.can_undo(), "上次排程已变化，请手动调整。")
        change = calendar.last
        Slot.objects.filter(pk__in=[s["id"] for s in change.after]).delete()
        Slot.objects.bulk_create(Slot(**s) for s in change.before)
        change.reversed = True
        change.save(update_fields=["reversed"])
    return None


class PlanningView(APIView):
    def get(self, request):
        return Response(Calendar(selected_week(request)).payload())

    def post(self, request):
        command = Command(data=request.data)
        command.is_valid(raise_exception=True)
        week = selected_week(request)
        try:
            with transaction.atomic():
                calendar = Calendar(week)
                if calendar.revision() != command.validated_data["revision"]:
                    return Response({"detail": "待办或时间已变化，请刷新后重试。"}, status=409)
                result = write_calendar(calendar, command.validated_data)
                if result is not None:
                    return result
        except OperationalError as exc:
            if "locked" not in str(exc).lower():
                raise
            return Response({"detail": "另一项修改正在保存，请刷新后重试。"}, status=409)
        return Response(Calendar(week).payload())
