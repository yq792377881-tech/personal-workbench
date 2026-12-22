import dayjs from "dayjs";
import type { Matter, Task } from "../types";
import type { AttentionItem } from "../attention/api";
import type { ForecastItem, WorkItem } from "../planning/api";
export type Reminder = Pick<AttentionItem, "id" | "title" | "kind" | "date" | "dueDate" | "reviewDate"> & {
  resolved: boolean;
};
export type Line = {
  matter: Matter;
  lastDate: string;
  lastKind: string;
  inactiveDays: number;
  hasDueWork: boolean;
  tasks: Pick<Task, "id" | "title" | "priority" | "dueDate" | "status">[];
  goals: { id: number; title: string; outcome: string }[];
  followUps: Reminder[];
};
export type Lines = {
  today: string;
  staleDays: number;
  lines: Line[];
  unassigned: { tasks: number; followUps: number };
};
export const filters = {
  tracking: "在用",
  risk: "有风险",
  review: "需跟进",
  waiting: "等反馈",
  blocked: "等待前置",
  stale: "停滞",
  left: "收尾未清",
  all: "全部",
};
export type Filter = keyof typeof filters;
const rank = { high: 0, medium: 1, low: 2 };
export function checkDay(a: Reminder) {
  if (a.resolved) return a.reviewDate;
  return [a.date, a.dueDate].filter((v): v is string => !!v).sort()[0] ?? null;
}
export function dueReminder(a: Reminder, today: string) {
  const day = checkDay(a);
  return !!day && day <= today;
}
export function assess(
  lines: Lines,
  forecast: Map<number, ForecastItem>,
  planned: Pick<WorkItem, "id" | "title" | "blockedBy" | "slot">[] = [],
) {
  const { today, staleDays } = lines;
  const horizon = dayjs(today).add(3, "day").format("YYYY-MM-DD");
  const index = new Map(planned.map((t) => [t.id, t]));
  return lines.lines
    .map((line) => {
      const { matter: m, followUps } = line;
      // 周预测只覆盖部分待办，无截止日的依赖也要从完整清单核对。
      const tasks = line.tasks.map((task) => {
        const entry = index.get(task.id);
        const blockers = (entry?.blockedBy ?? []).map((id) => ({ id, title: index.get(id)?.title }));
        const prediction = forecast.get(task.id);
        const blocked = !!blockers.length || prediction?.status === "blocked";
        return { ...task, blockers, blocked, hasSlot: !!entry?.slot, prediction };
      });
      const blocked = tasks.filter((t) => t.blocked);
      const closed = m.status === "done" || m.status === "parked";
      const left = closed && !!(tasks.length || followUps.length);
      const overdue = tasks.filter((t) => t.dueDate && t.dueDate < today).length;
      const riskTasks = tasks.filter(
        (t) =>
          !t.blocked &&
          ["capacity", "fragmented", "short", "late", "locked"].includes(t.prediction?.status ?? ""),
      );
      const unknown = tasks.filter(
        (t) => !t.blocked && ["estimate", "uncertain"].includes(t.prediction?.status ?? ""),
      ).length;
      const targetLate = !closed && !!m.targetDate && m.targetDate < today;
      const targetToday = !closed && m.targetDate === today;
      const due = tasks.filter((t) => t.dueDate === today).length;
      const flags = {
        tracking: !closed,
        all: true,
        left,
        risk:
          m.riskOpen ||
          targetLate ||
          overdue > 0 ||
          riskTasks.length > 0 ||
          blocked.some((t) => !!t.dueDate && t.dueDate <= horizon),
        blocked: blocked.length > 0,
        review: followUps.some((a) => dueReminder(a, today)),
        waiting: m.status === "waiting" || followUps.some((a) => !a.resolved && a.kind === "waiting"),
        stale: m.status === "active" && line.inactiveDays > staleDays && line.hasDueWork === true,
      };
      const signals = [
        left && "收尾未清",
        targetLate && "目标日已过",
        overdue && overdue + " 项逾期",
        m.riskOpen && "风险未解",
        riskTasks.length && riskTasks.length + " 项排程风险",
        blocked.length && blocked.length + " 项等待前置",
        flags.review && "需跟进",
        flags.stale && line.inactiveDays + " 天无更新",
        targetToday && "今天到目标日",
        due && due + " 项今天到期",
        unknown && unknown + " 项排期待核",
      ].filter(Boolean) as string[];
      const sort =
        overdue || targetLate
          ? 0
          : flags.review || left
            ? 1
            : flags.risk
              ? 2
              : due || targetToday
                ? 3
                : flags.stale
                  ? 4
                  : closed
                    ? 6
                    : 5;
      const reminders = [...followUps].sort(
        (a, b) => Number(dueReminder(b, today)) - Number(dueReminder(a, today)),
      );
      return { ...line, tasks, followUps: reminders, flags, signals, sort };
    })
    .sort(
      (a, b) =>
        a.sort - b.sort || rank[a.matter.priority] - rank[b.matter.priority] || a.matter.id - b.matter.id,
    );
}
export type Row = ReturnType<typeof assess>[number];
export function matches(line: Row, search: string) {
  const q = search.trim().toLowerCase();
  const m = line.matter;
  return (
    !q ||
    [
      m.title,
      "#" + m.id,
      m.nextStep,
      m.risk,
      ...line.tasks.flatMap((t) => [
        t.title,
        "#" + t.id,
        ...t.blockers.flatMap((b) => [b.title ?? "", "#" + b.id]),
      ]),
      ...line.goals.map((g) => g.title),
      ...line.followUps.map((a) => a.title),
    ].some((v) => v.toLowerCase().includes(q))
  );
}
export function reminderLink(item: Reminder) {
  return "#/attention?focus=" + item.id + (item.resolved ? "&view=history" : "");
}
