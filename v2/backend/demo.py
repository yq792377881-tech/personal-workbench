"""仅用于 --demo 创建的临时空库。"""
from datetime import timedelta
import os
from pathlib import Path

import django

os.environ.setdefault("DJANGO_SETTINGS_MODULE", "config.settings")
django.setup()

from django.conf import settings
from django.db import transaction
from django.utils import timezone
from apps.attention.inbox import scan
from apps.attention.models import Attention, Meeting
from apps.journal.models import Review
from apps.planning.goals import period
from apps.planning.calendar import clock, detail
from apps.planning.models import Change, Estimate, Goal, Slot, TimeEntry, WorkDay
from apps.tracker.models import Matter, Task, TaskCheckpoint, TaskDependency, WorkLog


@transaction.atomic
def seed():
    if not settings.WORKBENCH_DEMO or not Path(settings.DATA_DIR).name.startswith("lab-v2-demo.") or Task.objects.exists():
        raise RuntimeError("仅允许向临时演示库写入示例。")
    day = timezone.localdate()
    tomorrow = day + timedelta(days=1)
    later = day + timedelta(days=2)
    handoff = Matter.objects.create(title="例会与工作交接", status="active", priority="high",
        next_step="补齐本周交接清单", risk="两份记录的交接日期不一致", risk_open=True)
    shifts = Matter.objects.create(title="轮班安排优化", status="active", next_step="整理下周排班草案")
    feedback = Matter.objects.create(title="交付时效跟踪", status="waiting", next_step="核对反馈中的缺失记录")
    Matter.objects.create(title="准备下周培训", status="not_started", target_date=later)
    filed = Matter.objects.create(title="整理交接资料目录", status="active", next_step="核对目录中缺少的两份纪要")
    Matter.objects.filter(pk=filed.pk).update(created_at=timezone.now() - timedelta(days=9))
    for n in range(7):
        WorkDay.objects.create(date=day+timedelta(days=n-day.weekday()), start=540, end=1080)
    actions = []
    for title, start, minutes, due, matter in [
        ("核对本周未结事项", 570, 60, day, handoff), ("整理下周排班方案", 840, 45, later, shifts),
        ("整理本周交接清单", 960, 60, tomorrow, handoff), ("整理例会决议与未结问题", None, 30, day, None),
        ("更新人力需求清单", None, 45, tomorrow, shifts), ("归档例会纪要", None, 30, None, handoff)
    ]:
        task = Task.objects.create(title=title, due_date=due, matter=matter,priority="high" if due==day else "medium")
        actions.append(task)
        Estimate.objects.create(task=task,minutes=minutes)
        if start is not None:
            Slot.objects.create(date=day,start=start,end=start+minutes,task=task)
    Slot.objects.create(date=day,start=660,end=690,title="每周工作例会",locked=True)
    yesterday = day - timedelta(days=1)
    carry = Task.objects.create(title="核对交接日期差异", matter=handoff, priority="high", due_date=yesterday)
    Estimate.objects.create(task=carry, minutes=20)
    TaskCheckpoint.objects.create(task=carry, progress="已经找到两处日期不同的记录。", location="每周工作例会纪要",
                                  next_step="对照原始纪要，确认哪一天交付。")
    # 已排期的清单等日期核实，未排期的归档要等两项都完成。
    TaskDependency.objects.create(task=actions[2], prerequisite=carry)
    TaskDependency.objects.create(task=actions[5], prerequisite=actions[3])
    TaskDependency.objects.create(task=actions[5], prerequisite=actions[2])
    # 白天只有一段能容纳两小时的连续空档。演示单项可行、合并后相互挤占。
    for title, matter in [("编制交接培训材料", handoff), ("核对轮班变更记录", shifts)]:
        task = Task.objects.create(title=title, due_date=day, matter=matter, priority="medium")
        Estimate.objects.create(task=task, minutes=120)
    Task.objects.create(title="补充例会待确认问题", due_date=tomorrow, matter=handoff)
    decision = Attention.objects.create(title="确定本周交接重点",kind="decision",matter=handoff,
        date=day, due_date=day,reason="先整理临近交付的事项，还是先确认排班？")
    Attention.objects.create(title="交付时效汇总表反馈",kind="waiting",matter=feedback,
        date=tomorrow,due_date=later,reason="确认下次反馈时间。")
    Attention.objects.create(title="试用新的交接清单", kind="decision", date=yesterday,matter=handoff,
        resolved=timezone.now()-timedelta(days=1), conclusion="已决定试用，复查是否还有漏填的截止日。", review_date=day)
    minutes="我负责补齐交接清单的参考资料。\n会后由我整理上次讨论的核对清单。"
    scan("text:月度例会摘录", "月度例会摘录", minutes)
    sample = day.replace(day=16)
    scan("text:工作群摘录", "工作群摘录", f"[{sample} 09:15] 我：我负责明天确认交接时间。")
    scan("minutes:每周工作例会", "每周工作例会", "我来确认交接时间，截止后天。", source_date=sample)
    completed = Task.objects.create(title="整理上周行动记录", matter=handoff, status="done",
                                    due_date=day, done_at=timezone.now())
    parent = None
    for span, title, outcome in [
        ("year", "建立稳定的工作交接流程", "每项未结工作都能查到当前进度和下一步。"),
        ("quarter", "统一例会记录模板", "在两次例会试用，核对是否遗漏个人承诺。"),
        ("month", "整理本月未结工作", "标明进度、卡点和下次回看日。"),
        ("week", "完成本周工作交接", "交接清单覆盖全部未结行动，每项都有下一步和回看日。"),
    ]:
        start, end = period(span, day)
        parent = Goal.objects.create(span=span, title=title, outcome=outcome,
                                     start=start, end=end, parent=parent)
        parent.matters.add(handoff)
        if span == "month":
            parent.tasks.add(actions[5])
    parent.tasks.add(completed, actions[0], actions[2], actions[5])
    staffing = Goal.objects.create(span="week", title="确定下周排班草案",
                                   outcome="列明缺口与待核实的班次。", start=start, end=end)
    staffing.matters.add(shifts)
    staffing.tasks.add(actions[1], actions[4])
    # 演示改排记录和已发生的实际时段，避免在当天清晨预填未来工时。
    now = timezone.localtime()
    for action, start, end in [(completed, 540, 565), (actions[0], 570, 645),
                               (actions[4], 705, 725), (actions[1], 840, 870)]:
        if end <= now.hour * 60 + now.minute:
            TimeEntry.objects.create(task=action, original_task_id=action.pk, title=action.title,
                                     day=day, start=start, end=end)
    slot = actions[2].slot
    for old, new in [(720, 885), (885, slot.start)]:
        before = dict(task_id=slot.task_id, date=day.isoformat(), start=old, end=old + 60, locked=False)
        after = {**detail(slot), "start": clock(new), "end": clock(new + 60)}
        Change.objects.create(before=[before], after=[after])
    meeting=Meeting.objects.create(series="每周工作例会", day=day-timedelta(days=7),minutes=minutes,
        decisions="本周先核对未结事项，再更新交接清单。",next_agenda="复查交接清单和需要跟进的反馈。")
    meeting.items.add(decision)
    WorkLog.objects.create(content="整理例会记录时发现交接日期不一致，待核实原文。",matter=handoff)
    Review.objects.create(title="例会结束前确认下一步",
        matter=handoff, validity="valid", validated_on=day,
        applicability="例会结束前核对个人承诺，尤其是纪要和消息的期限不一致时。",
        validation="连续两次交接都核对了行动和截止日，发现一处日期差异并查到了原文。",
        fact="上次例会只记了决议，整理纪要时还要重新核对截止日。",
        decision="把个人承诺、等待反馈和需要决定的问题分开记录。",
        method="会后逐条核对行动、期限和来源。期限冲突时先查原文，确认后再排程。",
        reference="每周工作例会 · 上次纪要")


if __name__ == "__main__":
    seed()
