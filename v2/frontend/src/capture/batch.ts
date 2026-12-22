import { parseLine } from "./parse";
import type { Priority, Task } from "../types";

export type Line = {
  id: number;
  raw: string;
  title: string;
  dueDate: string | null;
  priority: Priority;
  minutes: number | null;
  selected: boolean;
  warnings: string[];
  completed: boolean;
  error?: string;
  saved?: { id: number; created: boolean; estimateSaved: boolean };
};

export function inputLines(text: string) {
  return text
    .split(/\r\n?|\n/)
    .map((raw, i) => ({ id: i + 1, raw: raw.trim() }))
    .filter((l) => l.raw);
}

export function draftLines(text: string, today: string): Line[] {
  return inputLines(text).map(({ id, raw }) => {
    const t = parseLine(raw, today);
    return {
      id,
      raw,
      title: t.title,
      dueDate: t.dueDate ?? null,
      priority: t.priority ?? "medium",
      minutes: t.minutes ?? null,
      completed: t.completed,
      warnings: t.warnings,
      selected: !t.completed && !t.warnings.length && !!t.title.trim() && t.title.length <= 300,
    };
  });
}

// 与服务端相同，仅检查同一领域下、截止日相同、没有重复规则的未完成待办。
export function assess(lines: Line[], existing: Task[], matterId: number | null) {
  const key = (t: { title: string; dueDate: string | null }) => JSON.stringify([t.title.trim(), t.dueDate]);
  const known = new Map(
    existing
      .filter((t) => t.status !== "done" && t.repeat === "none" && (t.matter?.id ?? null) === matterId)
      .map((t) => [key(t), t.number]),
  );
  const first = new Map<string, number>();
  const rows = lines.map((line) => {
    const k = key(line);
    let skip = "";
    if (line.saved) skip = "已处理";
    else if (line.completed) skip = "原文已勾选，跳过";
    else if (known.has(k)) skip = "已有待办 #" + known.get(k);
    else if (first.has(k)) skip = "与第 " + first.get(k) + " 行重复";
    if (!skip && line.selected) first.set(k, line.id);
    const invalid = !line.title.trim()
      ? "请填写标题"
      : line.title.length > 300
        ? "请将标题缩短到 300 字以内"
        : line.minutes !== null &&
            (!Number.isInteger(line.minutes) || line.minutes < 1 || line.minutes > 1440)
          ? "预计用时应为 1 至 1440 分钟"
          : "";
    return { line, skip, invalid, checked: !skip && line.selected };
  });
  const picked = rows.filter((r) => r.checked);
  const chosen = picked.map((r) => r.line);
  return {
    rows,
    chosen,
    canSave: !!chosen.length && !picked.some((r) => r.invalid),
    duplicateCount: rows.filter((r) => r.skip.startsWith("已有") || r.skip.startsWith("与第")).length,
    minutes: chosen.reduce((sum, l) => sum + (l.minutes ?? 0), 0),
    missing: chosen.filter((l) => l.minutes == null).length,
  };
}
