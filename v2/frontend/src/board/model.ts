import dayjs from "dayjs";
import { cannotReopen, isBlocked } from "../dependencies/model";
import type { Task, TaskStatus } from "../types";

export type Project = {
  id: number;
  title: string;
  archived: boolean;
  matterIds: number[];
  matters?: { id: number; title: string }[];
};
export type Filter = { project: number; matter: number };
export const states: TaskStatus[] = ["todo", "doing", "done"];

export function readFilter(query: URLSearchParams): Filter {
  function id(value: string | null) {
    if (value === null) return 0;
    return /^[1-9]\d*$/.test(value) && Number.isSafeInteger(Number(value)) ? Number(value) : -2;
  }
  return {
    project: id(query.get("project")),
    matter: query.get("matter") === "none" ? -1 : id(query.get("matter")),
  };
}

export function inScope(tasks: Task[], projects: Project[], filter: Filter) {
  const project = projects.find((p) => p.id === filter.project);
  const allowed = new Set(project?.matterIds);
  return tasks.filter(
    (task) =>
      (!filter.project || (!!task.matter && allowed.has(task.matter.id))) &&
      (!filter.matter || (task.matter?.id ?? -1) === filter.matter),
  );
}

export function transitionIssue(task: Task, status: TaskStatus) {
  if (status === task.status) return "";
  if (cannotReopen(task)) return "请先撤销后续待办的完成状态。";
  if (isBlocked(task) && status !== "todo") return "请先完成前置待办。";
  return "";
}

export function monthDates(day: string) {
  const first = dayjs(day).startOf("month");
  const leading = (first.day() + 6) % 7;
  const start = first.subtract(leading, "day");
  return Array.from({ length: Math.ceil((first.daysInMonth() + leading) / 7) * 7 }, (_, i) =>
    start.add(i, "day").format("YYYY-MM-DD"),
  );
}

export function eventsByDate(tasks: Task[]) {
  const dates = new Map<string, Task[]>();
  for (const task of tasks) {
    for (const date of new Set([task.plannedDate, task.dueDate])) {
      if (!date) continue;
      const list = dates.get(date) ?? [];
      list.push(task);
      dates.set(date, list);
    }
  }
  return dates;
}

export function eventLabel(task: Task, date: string) {
  if (task.dueDate !== date) return "执行";
  return task.plannedDate === date ? "执行及截止" : "截止";
}

export const sameFilter = (a: Filter, b: Filter) => a.project === b.project && a.matter === b.matter;
export function readFavorites(key: string | null): Filter[] {
  if (!key) return [];
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(key) ?? "[]");
    if (!Array.isArray(raw)) return [];
    const list: Filter[] = [];
    for (const entry of raw) {
      if (
        !entry ||
        !Number.isSafeInteger(entry.project) ||
        entry.project < 0 ||
        !Number.isSafeInteger(entry.matter) ||
        entry.matter < -1 ||
        (!entry.project && !entry.matter) ||
        (entry.project && entry.matter === -1) ||
        list.some((item) => sameFilter(item, entry))
      )
        continue;
      list.push({ project: entry.project, matter: entry.matter });
    }
    return list;
  } catch {
    return [];
  }
}
