import type { WorkItem } from "../planning/api";
import { needsSchedule } from "../planning/suggest";

export const labels = {
  overdue: "待办逾期",
  missed: "错过安排",
  delivery: "协作交付",
  followup: "个人跟进",
  review: "到期复查",
  blocker: "跨领域依赖",
  meeting: "会后行动",
};
export type Kind = keyof typeof labels;
export interface Finding {
  key: string;
  stamp: string;
  kind: Kind;
  level: "risk" | "suggestion";
  title: string;
  detail: string;
  task: number | null;
  matter: number | null;
  matterTitle: string;
  meeting: number | null;
  attention: number | null;
  delivery: number | null;
  date: string | null;
  dueDate: string | null;
  missing: number[];
  affected: {
    id: number;
    title: string;
    matter: number;
    matterTitle: string;
    dueDate: string | null;
    ready: boolean;
    missing: number[];
    cycle: boolean;
  }[];
}
export interface Checks {
  today: string;
  results: Finding[];
}
export type Group = { id: string; record: Finding; reasons: Finding[] };
export type Skips = Record<string, string>;

export function combine(rows: Finding[]): Group[] {
  const grouped = new Map<string, Group>();
  for (const r of rows) {
    const id = r.task ? "task-" + r.task : r.key;
    const group = grouped.get(id);
    if (!group) grouped.set(id, { id, record: r, reasons: [r] });
    else {
      group.reasons.push(r);
      if (r.kind === "blocker") group.record = r;
    }
  }
  return [...grouped.values()];
}
export function skipped(g: Group, skips: Skips) {
  return g.reasons.every((r) => skips[r.key] === r.stamp);
}
export function sections(rows: Finding[], skips: Skips) {
  const groups: Record<"risk" | "suggestion" | "later", Group[]> = { risk: [], suggestion: [], later: [] };
  for (const g of combine(rows)) {
    if (skipped(g, skips)) groups.later.push(g);
    else if (g.reasons.some((r) => r.level === "risk")) groups.risk.push(g);
    else groups.suggestion.push(g);
  }
  return groups;
}
export function readSkips(raw: string | null, today: string): Skips {
  try {
    const state = JSON.parse(raw || "null");
    if (!state || state.today !== today || !state.rows || typeof state.rows !== "object") return {};
    return Object.fromEntries(
      Object.entries(state.rows).filter(
        ([k, v]) =>
          /^(blocker|missed|overdue|meeting|followup|review|delivery)-[1-9]\d*$/.test(k) &&
          typeof v === "string" &&
          /^[a-f0-9]{16}$/.test(v),
      ),
    ) as Skips;
  } catch {
    return {};
  }
}
export function updateSkips(rows: Finding[], skips: Skips, group: Group, skip: boolean) {
  const next: Skips = {};
  for (const row of rows) if (skips[row.key] === row.stamp) next[row.key] = row.stamp;
  for (const row of group.reasons) {
    if (skip) next[row.key] = row.stamp;
    else delete next[row.key];
  }
  return next;
}
export function canPlan(r: Finding, t: WorkItem | undefined, today: string, now: string) {
  return (
    !!t &&
    r.task === t.id &&
    !r.missing.length &&
    !r.affected.some((a) => a.cycle) &&
    !t.slot?.locked &&
    needsSchedule(t, today, now)
  );
}
