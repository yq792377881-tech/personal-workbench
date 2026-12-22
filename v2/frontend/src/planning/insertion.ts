import type { PlanDay, Planning, Proposal, WorkItem } from "./api";
import { dayGaps } from "../brief/model";

export function asMinute(text: string) {
  return Number(text.slice(0, 2)) * 60 + Number(text.slice(-2));
}

export function asClock(n: number) {
  return String(Math.floor(n / 60)).padStart(2, "0") + ":" + String(n % 60).padStart(2, "0");
}

export function canInsert(task: WorkItem) {
  return !!task.minutes && !task.slot?.locked && !task.slot?.done && !task.blockedBy?.length;
}

function underway(task: WorkItem, today: string, now: string) {
  const slot = task.slot;
  return slot && slot.date === today && slot.start <= now && now < slot.end;
}

export function affectedDependents(tasks: WorkItem[], moves: Proposal["moves"]) {
  const byId = new Map(moves.map((move) => [move.taskId, move]));
  return tasks.filter((task) => {
    const slot = task.slot;
    return (
      slot &&
      !slot.done &&
      task.blockedBy?.some((id) => {
        const move = byId.get(id);
        return move && (slot.date < move.date || (slot.date === move.date && slot.start < move.end));
      })
    );
  });
}

export function nextStart(day: PlanDay, today: string, now: string) {
  return day.date === today && (!day.start || day.start < now) ? now : (day.start ?? "09:00");
}

// 拖放沿工作时段等比定位，吸附到邻近的五分钟。工作时段外不改成另一天。
export function dropTime(day: PlanDay, ratio: number) {
  if (!day.start || !day.end || day.end <= day.start) return;
  const left = asMinute(day.start);
  const right = asMinute(day.end);
  const target = Math.round((left + Math.max(0, Math.min(1, ratio)) * (right - left)) / 5) * 5;
  return asClock(Math.max(left, Math.min(target, right - 1)));
}

export function freeOptions(plan: Planning, item: WorkItem, now: string) {
  if (!canInsert(item) || underway(item, plan.today, now)) return [];
  const length = item.minutes!;
  return plan.days.flatMap((day) => {
    if (day.date < plan.today || (item.dueDate && item.dueDate >= plan.today && day.date > item.dueDate))
      return [];
    const open = { ...day, slots: day.slots.filter((s) => s.taskId !== item.id) };
    return dayGaps(open, day.date === plan.today ? now : "00:00")
      .filter((g) => g.length >= length)
      .map((g) => ({ day: day.date, start: g.from, end: asClock(asMinute(g.from) + length) }))
      .filter(
        (option) =>
          item.slot?.date !== option.day || item.slot.start !== option.start || item.slot.end !== option.end,
      );
  });
}

export function insertLimit(day: PlanDay, item: WorkItem, today: string, now: string, start: string) {
  if (underway(item, today, now)) return "当前时段已开始，请选择其他待办。";
  if (!day.start || !day.end) return "这天还没有工作时段，请先设置或选择其他日期。";
  if (day.start === day.end) return "这天是休息日，请选择其他日期。";
  if (day.date < today || (day.date === today && day.end <= now)) return "这天的工作时段已结束。";
  if (!start) return "请选择开始时间。";
  if (!item.minutes) return "请先补充估时。";
  if (day.date === today && start < now) return "开始时间已过，请另选时段。";
  if (start < day.start || asMinute(start) + item.minutes > asMinute(day.end))
    return "从这里开始放不下整项待办，请另选时段。";
  if (item.dueDate && item.dueDate >= today && day.date > item.dueDate) return "选择的日期已晚于截止日。";
  return "";
}
