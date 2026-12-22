import dayjs from "dayjs";
import { dueForToday } from "./model";
import { goalLink, includesDay, labels as goalLabels, type Goal } from "../goals/model";
import type { ForecastItem, Planning, WorkItem } from "../planning/api";
import { labels as forecastLabels } from "../planning/weekModel";
import { shortDate, type HomeLine } from "./progressModel";

function planRisk(task: WorkItem, forecast: ForecastItem | undefined, today: string, now: string) {
  const { slot, dueDate, plannedDate, id, minutes } = task;
  const overdue = dueDate && dueDate < today;
  const expired = slot && (!plannedDate || plannedDate <= today) &&
    (slot.date < today || (slot.date === today && slot.end <= now));
  const due = dueDate === today;
  const blocked = (!!task.blockedBy?.length || forecast?.status === "blocked") &&
    (dueForToday(task, today) || (!!dueDate && dueDate <= dayjs(today).add(3, "day").format("YYYY-MM-DD")));
  const unplanned = !slot && plannedDate && plannedDate <= today;
  // 周预测只覆盖本周截止的工作。无硬截止、跨周的时段仍需检查。
  const issue = forecast && ["capacity", "fragmented", "locked", "late", "short", "prior"].includes(forecast.status)
    ? forecast : null;
  const late = slot && dueDate && slot.date > dueDate;
  const short = task.risk === "估时超过已排时段";
  if (!overdue && !expired && !due && !blocked && !issue && !late && !short && !unplanned) return;

  const rank = overdue ? 0 : expired ? 1 : due ? 2 : blocked ? 3 : issue || late || short ? 4 : 5;
  const label = overdue ? "已逾期" : expired ? "待重排" : due ? "今日到期" : blocked ? "等待前置"
    : issue ? forecastLabels[issue.status] : late ? "晚于截止" : short ? "时长不足" : "待排时段";
  const timing = expired ? shortDate(slot.date, today) + " " + slot.end + " 时段已过"
    : dueDate && !due ? shortDate(dueDate, today) + " 截止"
    : unplanned && !due ? shortDate(plannedDate, today) + " 执行" : "";
  const reason = blocked ? (task.blockedBy?.length ? task.blockedBy.length + " 项前置未完成" : "前置待办未完成")
    : expired && slot.locked ? "需先解锁"
    : issue?.reason || (late ? "计划晚于截止日" : short ? task.risk
      : expired ? "核对完成情况" : slot ? "核对进度" : !minutes ? "补估时后安排" : "尚未安排时段");
  const href = blocked ? "#/tasks?links=1&focus=" + id
    : slot?.locked ? "#/plan?week=" + slot.date
    : issue ? "#/plan?forecast=1&pick=" + id
    : slot && !expired && !late && !short ? "#/tasks?focus=" + id : "#/plan?pick=" + id;
  const line: HomeLine = {
    key: "task-" + id, title: task.title, label, href, actionable: true,
    detail: [timing, reason].filter(Boolean).join(" · "),
    tone: overdue ? "danger" : rank === 5 ? "accent" : "warn",
  };
  return { rank, line };
}

function goalLines(goals: Goal[], tasks: WorkItem[] | null, today: string) {
  const carried = new Set(goals.map((g) => g.carriedFrom));
  // 沿用规划的截止日和优先级排序，避免把最先关联的任务当作下一步。
  const pending = new Map(tasks?.map((task, index) => [task.id, { task, index }]));
  const children = new Map<number, Goal[]>();
  for (const goal of goals) {
    if (goal.parent !== null) {
      if (!children.has(goal.parent)) children.set(goal.parent, []);
      children.get(goal.parent)!.push(goal);
    }
  }
  return goals.flatMap((goal) => {
    if (goal.status !== "active") return [];
    const expired = goal.end < today;
    if (expired ? carried.has(goal.id) : !includesDay(goal, today)) return [];

    const subgoals = children.get(goal.id) ?? [];
    const done = subgoals.filter((child) => child.status === "done").length;
    // 规划返回全部未完成待办。未取到规划时不能用空列表推断待办都已完成。
    const remaining = goal.tasks.flatMap((id) => pending.get(id) ?? []);
    const next = remaining.filter(({ task }) => !task.blockedBy?.length)
      .sort((a, b) => a.index - b.index)[0]?.task;
    const taskKnown = !goal.tasks.length || !!tasks;
    const delivery = goal.collaboration;
    const hasDelivery = !!goal.deliveries?.length || !!delivery?.expected;
    const ready = taskKnown && !remaining.length && done === subgoals.length &&
      (!hasDelivery || (!!delivery && delivery.accepted === delivery.expected)) &&
      !!(goal.tasks.length || subgoals.length || delivery?.expected);
    const blocked = remaining.length > 0 && next === undefined;
    const review = !!delivery && delivery.received > delivery.accepted;
    const due = goal.end === today;
    const urgent = expired || !!delivery?.overdue;
    const blockedSoon = blocked && (goal.end <= dayjs(today).add(3, "day").format("YYYY-MM-DD") ||
      remaining.some(({ task }) => dueForToday(task, today) ||
        (!!task.dueDate && task.dueDate <= dayjs(today).add(3, "day").format("YYYY-MM-DD"))));
    const actionable = urgent || due || ready || blockedSoon || review;
    const summary = [
      expired && shortDate(goal.end, today) + " 已到期",
      due && "今天到期",
      ready && "待核验成果",
      blocked && "等待前置",
      !!delivery?.overdue && "交付逾期 " + delivery.overdue + " 项",
      review && "待核对 " + (delivery.received - delivery.accepted) + " 项",
      !!subgoals.length && "子目标 " + done + "/" + subgoals.length,
      !!goal.tasks.length && (taskKnown
        ? "待办 " + (goal.tasks.length - remaining.length) + "/" + goal.tasks.length : "待办进度未知"),
      hasDelivery && (!delivery ? "交付进度未知" : !delivery.expected ? "暂无有效交付"
        : "已收 " + delivery.received + "/" + delivery.expected + " · 通过 " + delivery.accepted + "/" + delivery.expected),
      next && "下一步 " + next.title,
    ].filter(Boolean);
    const line: HomeLine = {
      key: "goal-" + goal.id, title: goal.title, label: goalLabels[goal.span] + "目标",
      detail: summary.join(" · ") || goal.outcome || "尚未拆解", href: goalLink(goal),
      tone: urgent ? "danger" : blockedSoon || due ? "warn" : ready || review ? "accent" : "muted", actionable,
    };
    return [{ rank: urgent ? 0 : actionable ? 1 : 2, end: goal.end, line }];
  }).sort((a, b) => a.rank - b.rank || a.end.localeCompare(b.end)).map((row) => row.line);
}

export function homePlanning(plan: Planning | null, goals: Goal[], today: string, now: string) {
  const current = plan?.today === today ? plan : null;
  const forecast = new Map(current?.forecast?.items.map((item) => [item.id, item]));
  const pending = current?.tasks.filter((task) => !task.slot?.done) ?? null;
  const risks = (pending ?? []).flatMap((task) => {
    const row = planRisk(task, forecast.get(task.id), today, now);
    return row ? [row] : [];
  }).sort((a, b) => a.rank - b.rank).map((row) => row.line);
  return { risks, goals: goalLines(goals, pending, today) };
}
