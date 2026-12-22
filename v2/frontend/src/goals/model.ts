import dayjs from "dayjs";
import type { Delivery } from "../collaboration/api";
import { isOpen } from "../collaboration/model";
import type { Task } from "../types";

export const spans = ["year", "quarter", "month", "week"] as const;
export type Span = (typeof spans)[number];
export const labels = { year: "年度", quarter: "季度", month: "月度", week: "周" };
export const statuses = { active: "推进中", paused: "已暂缓", done: "已达成" };
export type Goal = {
  id: number;
  title: string;
  span: Span;
  start: string;
  end: string;
  status: keyof typeof statuses;
  outcome: string;
  result: string;
  parent: number | null;
  carriedFrom: number | null;
  revision: number;
  matters: number[];
  tasks: number[];
  deliveries?: number[];
  collaboration?: { expected: number; received: number; accepted: number; overdue: number };
};
export type Period = Pick<Goal, "span" | "start" | "end">;
const iso = "YYYY-MM-DD";

export function validDate(raw: string | null): raw is string {
  return (
    !!raw && raw.length === 10 && raw >= "1900-01-01" && raw <= "9998-12-31" && dayjs(raw).format(iso) === raw
  );
}

export function period(span: Span, anchor: string): Period {
  const day = dayjs(anchor);
  const start =
    span === "week"
      ? day.subtract((day.day() + 6) % 7, "day")
      : span === "quarter"
        ? day.startOf("month").subtract(day.month() % 3, "month")
        : day.startOf(span);
  const end =
    span === "week"
      ? start.add(6, "day")
      : span === "quarter"
        ? start.add(2, "month").endOf("month")
        : day.endOf(span);
  return { span, start: start.format(iso), end: end.format(iso) };
}

export function periodText({ span, start, end }: Period) {
  const first = dayjs(start);
  if (span === "year") return first.format("YYYY 年");
  if (span === "quarter")
    return first.format("YYYY 年") + " 第 " + (Math.floor(first.month() / 3) + 1) + " 季度";
  if (span === "month") return first.format("YYYY 年 M 月");
  return (
    first.format("YYYY/M/D") +
    " – " +
    dayjs(end).format(start.slice(0, 4) === end.slice(0, 4) ? "M/D" : "YYYY/M/D")
  );
}

export function includesDay(range: Period, date: string) {
  return range.start <= date && range.end >= date;
}

export function validParent(parent: Period, child: Period) {
  return (
    spans.indexOf(parent.span) < spans.indexOf(child.span) &&
    parent.start <= child.end &&
    child.start <= parent.end
  );
}

export function lineage(goal: Goal, goals: Goal[]) {
  const path: Goal[] = [];
  let parent = goals.find((g) => g.id === goal.parent);
  while (parent && parent.id !== goal.id && !path.includes(parent)) {
    path.unshift(parent);
    const next = parent.parent;
    parent = goals.find((g) => g.id === next);
  }
  return path;
}

export type GoalMetric = {
  label: string;
  count: number;
  total: number;
};

export function progress(goal: Goal, goals: Goal[], tasks: Map<number, Task>) {
  const linked = goal.tasks.map((id) => tasks.get(id)).filter((t): t is Task => !!t);
  const children = goals.filter((g) => g.parent === goal.id);
  const open = linked.filter((t) => t.status !== "done");
  const done = linked.length - open.length;
  const achieved = children.filter((g) => g.status === "done").length;
  const delivery = goal.collaboration;
  const hasLinks = !!goal.deliveries?.length || !!delivery?.expected;
  const missingTasks = linked.length !== goal.tasks.length;
  const missingDeliveries = hasLinks && !delivery;
  const metrics: GoalMetric[] = [];
  if (children.length) metrics.push({ label: "子目标达成", count: achieved, total: children.length });
  if (linked.length && !missingTasks) metrics.push({ label: "待办完成", count: done, total: linked.length });
  if (delivery?.expected) metrics.push({ label: "交付通过", count: delivery.accepted, total: delivery.expected });
  const unknown = missingTasks || missingDeliveries;
  const summary = [
    children.length && "子目标 " + achieved + "/" + children.length,
    missingTasks ? "待办进度未知" : linked.length && (hasLinks ? "个人待办 " : "待办 ") + done + "/" + linked.length,
    missingDeliveries && "交付进度未知",
    hasLinks && delivery && (delivery.expected
      ? "协作交付已通过 " + delivery.accepted + "/" + delivery.expected
      : "暂无有效交付"),
    delivery?.overdue && delivery.overdue + " 项逾期",
  ]
    .filter(Boolean)
    .join(" · ");
  const prompt =
    goal.status !== "active"
      ? statuses[goal.status]
      : !summary
        ? "尚未拆解"
        : unknown || open.length || children.some((g) => g.status === "active") ||
            (delivery && delivery.accepted < delivery.expected) ||
            (!linked.length && !children.length && !delivery?.expected)
          ? ""
          : achieved < children.length
            ? "子目标已暂缓"
            : "待核验成果";
  return { linked, children, open, done, summary, prompt, metrics, unknown, missingTasks };
}

export function extendsPastGoal(row: Delivery, goal: Goal) {
  return isOpen(row) && !!row.dueDate && row.dueDate > goal.end;
}

export const goalLink = (goal: Goal) => "#/goals?focus=" + goal.id;
