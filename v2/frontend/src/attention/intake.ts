import type { Clue, Source } from "./api";

export type Suggestion = { title: string; dueDate: string | null; quote: string };
export type Extraction = { request: string; tasks: Suggestion[]; watch: string };
export type Material = { source: string; text: string; date?: string };
export function proposedBatch(source: string, requestId: string, tasks: Suggestion[]) {
  return {
    requestId,
    source: [...("收集箱 · " + source)].slice(0, 120).join(""),
    actions: tasks.map((t) => ({
      kind: "task" as const,
      title: t.title,
      dueDate: t.dueDate,
      notes: "原文依据　" + t.quote,
    })),
  };
}

export type Evidence = { source: Source; clue: Clue };
// 按整组展示证据，避免因筛选一份材料而遗漏同一承诺的另一处日期。
export function filterEvidence<T extends Evidence[]>(
  groups: T[],
  sourceId: number | undefined,
  search: string,
) {
  const term = search.trim().toLowerCase();
  return groups.filter(
    (group) =>
      (!sourceId || group.some((x) => x.source.id === sourceId)) &&
      (!term ||
        group.some(({ source, clue }) =>
          [clue.topic, clue.quote, source.name].some((s) => s.toLowerCase().includes(term)),
        )),
  );
}
export function appendReceipt(current: number[], taskId: number | null) {
  return taskId && Number.isSafeInteger(taskId) && taskId > 0 && !current.includes(taskId)
    ? [...current, taskId]
    : current;
}
