import type { Task, TaskRef } from "../types";

export type Relations = {
  id: number;
  status: TaskRef["status"];
  revision: string;
  prerequisites: TaskRef[];
  dependents: TaskRef[];
  options: TaskRef[];
};

export type TaskLinks = Pick<Task, "status" | "prerequisites" | "dependents">;

export function isBlocked(task: TaskLinks) {
  return task.status !== "done" && !!task.prerequisites?.some((t) => t.status !== "done");
}

export function cannotReopen(task: TaskLinks) {
  return task.status === "done" && !!task.dependents?.some((t) => t.status === "done");
}

export function dependencyGroups<T extends TaskLinks>(tasks: T[]) {
  const active = tasks.filter((t) => t.status !== "done");
  return {
    all: tasks,
    ready: active.filter((t) => !isBlocked(t)),
    blocked: active.filter(isBlocked),
    upstream: active.filter((t) => t.dependents?.some((d) => d.status !== "done")),
  };
}

export function readiness(status: TaskRef["status"], tasks: TaskRef[]) {
  const blocked = tasks.filter((item) => item.status !== "done").length;
  if (status === "done") return "本项已完成";
  if (blocked) return "还有 " + blocked + " 项前置未完成";
  return tasks.length ? "前置全部就绪" : "无前置，可并行";
}

export function selectionChange(data: Relations, ids: number[]) {
  const previous = new Set(data.prerequisites.map((t) => t.id));
  const next = new Set(ids);
  const removed = data.prerequisites.filter((t) => !next.has(t.id));
  const selected = data.options.filter((t) => next.has(t.id));
  const added = selected.filter((t) => !previous.has(t.id));
  return { added, removed, selected, changed: !!(added.length || removed.length) };
}
