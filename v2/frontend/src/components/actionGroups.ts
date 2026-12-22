import type { Task } from "../types";
import type { Planning } from "../planning/api";
import { dueForToday, type Brief } from "../brief/model";
import type { HomePreferences } from "../preferences/model";
import { needsSchedule } from "../planning/suggest";
import { isBlocked } from "../dependencies/model";

export type MatterChoice = number | "all" | "none";
const rank = { high: 0, medium: 1, low: 2 };

// 旧服务的简报只能提供昨日遗留。新服务一次查询就能列出所有仍暂停的待办。
export function pausedSteps(brief: Brief, changed: Map<number, string>) {
  if (brief.paused) return new Map(brief.paused.map(({ task, next }) => [task, next]));
  const steps = new Map(changed);
  for (const { task, next } of brief.carry) {
    if (next) steps.set(task, next);
    else steps.delete(task);
  }
  return steps;
}

export function actionGroups(
  tasks: Task[],
  plan: Pick<Planning, "today" | "tasks">,
  now: string,
  filter: MatterChoice,
  sort: HomePreferences["sort"],
  steps: Map<number, string>,
  recent: number[] = [],
) {
  const byId = new Map(plan.tasks.map((t) => [t.id, t]));
  const active = tasks.filter((t) => t.status !== "done");
  const matters = new Map<number, string>();
  for (const t of active) if (t.matter) matters.set(t.matter.id, t.matter.title);
  const items = active.filter((t) => filter === "all" || (t.matter?.id ?? "none") === filter);
  const weekly = (t: Task) => Number(!!byId.get(t.id)?.goals?.length);
  if (sort === "priority") items.sort((a, b) => rank[a.priority] - rank[b.priority]);
  if (sort === "weekly") items.sort((a, b) => weekly(b) - weekly(a));

  const waiting = (t: Task) => isBlocked(t) || !!byId.get(t.id)?.blockedBy?.length;
  const canPlan = (t: Task) => {
    const item = byId.get(t.id);
    return item && !item.slot?.locked && !waiting(t) && needsSchedule(item, plan.today, now);
  };
  const byTask = new Map(items.map((t) => [t.id, t]));
  const fromIds = (ids: Iterable<number>) => Array.from(ids).flatMap((id) => byTask.get(id) ?? []);
  const latest = new Set(recent);
  const groups = {
    open: [...fromIds(latest), ...items.filter((t) => !latest.has(t.id))],
    day: items.filter((t) => dueForToday({ ...t, slot: byId.get(t.id)?.slot ?? null }, plan.today)),
    today: items.filter((t) => t.dueDate === plan.today),
    ready: items.filter(canPlan),
    blocked: items.filter(waiting),
    paused: sort === "default" ? fromIds(steps.keys()) : items.filter((t) => steps.has(t.id)),
  };
  return { groups, matters, byId, latest, waiting, canPlan };
}
