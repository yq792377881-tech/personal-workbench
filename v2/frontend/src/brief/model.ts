import type { PlanDay, Planning, WorkItem } from "../planning/api";
import { needsSchedule, suggestedIds } from "../planning/suggest";
import type { AttentionItem } from "../attention/api";

type FollowUp = Pick<
  AttentionItem,
  "id" | "title" | "kind" | "date" | "dueDate" | "reviewDate" | "reason"
> & { resolved: boolean };
export type Brief = {
  today: string;
  yesterday: string;
  completedToday?: number;
  hasCompletedTasks?: boolean;
  paused?: { task: number; next: string }[];
  carry: { task: number; reason: string; next: string }[];
  followUps: FollowUp[];
  stale: { id: number; title: string; days: number; next: string }[];
  staleDays: number;
};

function minute(time: string) {
  const [h, m] = time.split(":").map(Number);
  return h * 60 + m;
}

export function dayGaps(day: PlanDay, now: string) {
  const { start, end } = day;
  if (!start || !end || start >= end || now >= end) return [];
  // 与规划页一致，已完成待办的原时段也保留，连续空档不能跨过占用。
  const gaps: { from: string; to: string; length: number }[] = [];
  let cursor = now > start ? now : start;
  for (const slot of [...day.slots].sort((a, b) => a.start.localeCompare(b.start))) {
    if (slot.start >= end) break;
    if (slot.start > cursor)
      gaps.push({ from: cursor, to: slot.start, length: minute(slot.start) - minute(cursor) });
    if (slot.end > cursor) cursor = slot.end;
  }
  if (cursor < end) gaps.push({ from: cursor, to: end, length: minute(end) - minute(cursor) });
  return gaps;
}

export function availability(day: PlanDay, now: string, gaps = dayGaps(day, now)) {
  const { start, end } = day;
  if (!start || !end) return { message: "还没设置今天的工作时段", longest: null };
  if (start === end) return { message: "今天是休息日", longest: 0 };
  if (now >= end) return { message: "今天的工作时段已结束", longest: 0 };
  if (!gaps.length) return { message: "今天余下的时段已排满", longest: 0 };
  const first = gaps[0];
  return {
    message: "下一段空闲 " + first.from + "–" + first.to + "，共 " + first.length + " 分钟",
    longest: Math.max(...gaps.map((g) => g.length)),
  };
}

/** 各建议按现有排期独立找空档，不提前占用，也不假设其他建议已经生效。 */
export function focusOptions(tasks: WorkItem[], picks: number[], gaps: ReturnType<typeof dayGaps>) {
  const byId = new Map(tasks.map((t) => [t.id, t]));
  const downstream = new Map<number, number>();
  for (const task of tasks) {
    const before = task.blockedBy;
    if (before?.length === 1) downstream.set(before[0], (downstream.get(before[0]) ?? 0) + 1);
  }
  return picks.flatMap((id) => {
    const task = byId.get(id);
    if (!task?.minutes || task.slot?.locked || task.slot?.done || task.blockedBy?.length) return [];
    const duration = task.minutes;
    const gap = gaps.find((g) => g.length >= duration);
    const finish = gap ? minute(gap.from) + duration : 0;
    const end = String(Math.floor(finish / 60)).padStart(2, "0") + ":" + String(finish % 60).padStart(2, "0");
    return [
      {
        task,
        time: gap ? gap.from + "–" + end : null,
        end: gap ? end : null,
        releases: downstream.get(id) ?? 0,
      },
    ];
  });
}

// 规划的时段为左闭右开。前置恰好在后续开始时完成，无需改排。
export function earlierDependents(plan: Pick<Planning, "tasks" | "today">, id: number, end: string) {
  return plan.tasks.flatMap(({ blockedBy, title, slot }) => {
    if (!slot || slot.done || !blockedBy?.includes(id)) return [];
    if (slot.date > plan.today || (slot.date === plan.today && slot.start >= end)) return [];
    const date = slot.date === plan.today ? "" : slot.date + " ";
    return [date + slot.start + "–" + slot.end + " 的「" + title + "」" + (slot.locked ? "（已锁定）" : "")];
  });
}

/** 执行日和时段有冲突时保留较后的安排，硬截止独立判断。 */
export function dueForToday(task: Pick<WorkItem, "dueDate" | "plannedDate" | "slot">, today: string) {
  if (task.slot?.done) return false;
  if (task.dueDate && task.dueDate <= today) return true;
  const { plannedDate, slot } = task;
  return !!(plannedDate || slot) && (!plannedDate || plannedDate <= today) && (!slot || slot.date <= today);
}

export function dayComplete(tasks: WorkItem[], brief: Brief) {
  return !!brief.completedToday && !brief.carry.length && !tasks.some((t) => dueForToday(t, brief.today));
}

export function priorities(tasks: WorkItem[], brief: Brief, now: string) {
  const byId = new Map(tasks.map((t) => [t.id, t]));
  const carry = new Map(brief.carry.map((c) => [c.task, c]));
  const candidates = dayComplete(tasks, brief) ? [] : tasks.filter((t) =>
    dueForToday(t, brief.today) || (!t.plannedDate && !t.dueDate && !t.slot),
  );
  const picks = suggestedIds(candidates, brief.today, now);
  // 同一待办只展示一次，保留其余入选理由和断点。
  const ids = new Set([
    ...picks,
    ...carry.keys(),
    ...tasks.filter((t) => t.dueDate && t.dueDate <= brief.today).map((t) => t.id),
  ]);
  const rows = Array.from(ids).flatMap((id) => {
    const task = byId.get(id);
    return task ? [{ task, rank: picks.indexOf(id) + 1, carry: carry.get(id) }] : [];
  });
  const missing = candidates.filter(
    (t) => !t.minutes && !t.slot?.locked && needsSchedule(t, brief.today, now),
  ).length;
  return { picks, rows, missing };
}

export function followUpLabel(item: FollowUp, today: string) {
  const date = (d: string) => (d === today ? "今天" : d.slice(0, 4) === today.slice(0, 4) ? d.slice(5) : d);
  if (item.resolved) return "已结复查 · " + date(item.reviewDate!);
  return [
    item.kind === "decision" ? "待决策" : "等反馈",
    item.date ? date(item.date) + " 回看" : "未设回看日",
    item.dueDate && item.dueDate !== item.date && date(item.dueDate) + " 截止",
  ]
    .filter(Boolean)
    .join(" · ");
}
