import type { Priority } from "../types";
import { request } from "../api";
type MatterRef = { matterId?: number | null; matterTitle?: string };
export const methodFields = [
  ["title", "方法标题", 160],
  ["fact", "事实与结果", 4000],
  ["decision", "判断依据", 2000],
  ["method", "可复用方法与例外", 4000],
  ["applicability", "适用条件", 1000],
  ["reference", "原始出处", 2000],
] as const;
export type Method = MatterRef & {
  kind: "method";
  title: string;
  fact: string;
  decision?: string;
  method: string;
  applicability: string;
  reference: string;
};
export function methodProblem(action: Method) {
  for (const [key, label, limit] of methodFields) {
    const text = action[key] ?? "";
    if (key !== "decision" && !text.trim()) return "请填写" + label + "。";
    if ([...text].length > limit) return label + "最多 " + limit + " 字。";
  }
  return "";
}
type TaskFields = {
  priority: Priority;
  plannedDate: string | null;
  dueDate: string | null;
  matterId: number | null;
};
export type TaskUpdate = {
  kind: "task_update";
  taskId: number;
  expectedUpdatedAt: string;
  title: string;
  before: TaskFields & { matterTitle?: string | null };
  changes: Partial<TaskFields>;
  matterTitle?: string | null;
};
export type Action =
  | TaskUpdate
  | Method
  | (MatterRef & {
      kind: "task";
      title: string;
      dueDate?: string | null;
      plannedDate?: string | null;
      priority: Priority;
      notes?: string;
      existingId?: number;
    })
  | (MatterRef & { kind: "log"; content: string; date: string })
  | { kind: "matter"; title: string; priority: Priority; nextStep?: string }
  | { kind: "report"; week: string; text: string; revision: number };
export type Outcome = {
  kind: Action["kind"];
  id: number;
  created: boolean;
  week?: string;
  revision?: number;
};
type ListedAction = Exclude<Action, Method> | Pick<Method, "title" | "kind">;
export type Proposal<T extends ListedAction = Action> = {
  id: number;
  requestId: string;
  source: string;
  status: "pending" | "approved" | "rejected";
  createdAt: string;
  handledAt: string | null;
  actions: T[];
  warnings: string[];
  results: Outcome[];
  review?: Review<T> | null;
};
export type Review<T extends ListedAction = Action> = {
  indices: number[];
  edited: number[];
  actions: T[];
  warnings: string[];
};
export type Preview = Review & { previewToken: string };
export type Selection = { index: number; changes?: Record<string, string | number | null> };
export type Decision = "approve" | "reject";
export type Detail = Proposal & { token: string | null };
const path = "/agent/proposals/";
export const listProposals = () => request<{ results: Proposal<ListedAction>[] }>(path);
export const detail = (id: number) => request<Detail>(path + id + "/");
export const previewSelection = (id: number, token: string, selection: Selection[]) =>
  request<Preview>(path + id + "/", {
    method: "POST",
    body: JSON.stringify({ decision: "preview", token, selection }),
  });
export const decide = (
  id: number,
  token: string,
  body: { decision: "reject" } | { decision: "approve"; selection: Selection[]; previewToken: string },
) =>
  request<Proposal>(path + id + "/", {
    method: "POST",
    body: JSON.stringify({ ...body, token }),
  });
export const labels = {
  task: "待办",
  task_update: "待办",
  matter: "工作领域",
  log: "日志",
  report: "周报",
  method: "私人复盘",
};
export const statuses = { pending: "待核对", approved: "已执行", rejected: "已驳回" };

// 仅回执包含实际写入或复用的编号。跳过的建议不会出现在 results 中。
export function receiptPlan({ id, status, results }: Pick<Proposal, "id" | "status" | "results">) {
  if (status !== "approved" || !Number.isSafeInteger(id) || id <= 0) return null;
  const ids = new Set<number>();
  for (const row of results) {
    if ((row.kind === "task" || row.kind === "task_update") && Number.isSafeInteger(row.id) && row.id > 0)
      ids.add(row.id);
  }
  if (!ids.size) return null;
  return { count: ids.size, href: "#/plan?pick=" + [...ids].join(",") + "&from=agent&proposal=" + id };
}
export function outcomeName(result: Outcome) {
  const verb = result.created ? "已新建" : result.kind === "task" ? "已复用" : "已更新";
  return verb + labels[result.kind];
}
export function resultLink(result: Outcome) {
  switch (result.kind) {
    case "method":
      return "#/review?focus=" + result.id;
    case "task":
    case "task_update":
      return "#/tasks?focus=" + result.id;
    case "matter":
      return "#/matters/" + result.id;
    case "log":
      return "#/logs?highlight=" + result.id;
    case "report":
      return result.week ? "#/report?week=" + encodeURIComponent(result.week) : "#/report";
  }
}
export function title(action: Action) {
  if (action.kind === "log") return action.content;
  if (action.kind === "report") return action.week + " 周报";
  return action.title;
}
export function actionName(a: ListedAction) {
  if (a.kind === "method") return "私人复盘 · 待验证";
  const verb =
    a.kind === "task_update"
      ? "调整"
      : a.kind === "task" && a.existingId
        ? "复用"
        : a.kind === "report" && a.revision
          ? "覆盖"
          : "新建";
  return verb + labels[a.kind];
}
export function summary(actions: ListedAction[], results?: Outcome[]) {
  const counts = new Map<string, number>();
  const names = results?.length ? results.map(outcomeName) : actions.map(actionName);
  for (const label of names) {
    counts.set(label, (counts.get(label) ?? 0) + 1);
  }
  return [...counts.entries()].map(([label, n]) => label + " " + n + " 项").join(" · ");
}

function fields(a: Action): Record<string, string | number | null> {
  switch (a.kind) {
    case "method":
      return {
        title: a.title,
        fact: a.fact,
        decision: a.decision ?? "",
        method: a.method,
        applicability: a.applicability,
        reference: a.reference,
        matterId: a.matterId ?? null,
      };
    case "task":
      return {
        title: a.title,
        priority: a.priority,
        notes: a.notes ?? "",
        dueDate: a.dueDate ?? null,
        plannedDate: a.plannedDate ?? null,
        matterId: a.matterId ?? null,
      };
    case "matter":
      return { title: a.title, priority: a.priority, nextStep: a.nextStep ?? "" };
    case "log":
      return { content: a.content, date: a.date, matterId: a.matterId ?? null };
    case "report":
      return { text: a.text };
    case "task_update":
      return {};
  }
}
export function changesFor(original: Action, edit?: Action) {
  if (!edit || original.kind !== edit.kind) return;
  const before = fields(original);
  const changes = Object.fromEntries(
    Object.entries(fields(edit)).filter(([key, value]) => value !== before[key]),
  );
  return Object.keys(changes).length ? changes : undefined;
}
export function selectionFor(
  actions: Action[],
  skipped: Set<number>,
  edits: Map<number, Action>,
): Selection[] {
  return actions.flatMap((a, index) => {
    if (skipped.has(index)) return [];
    const changes = changesFor(a, edits.get(index));
    return [changes ? { index, changes } : { index }];
  });
}
export function validPreview(preview: Preview, selection: Selection[], actions: Action[]) {
  return (
    !!preview.previewToken &&
    preview.indices.length === selection.length &&
    preview.actions.length === selection.length &&
    preview.actions.every((a) => a.kind !== "method" || !methodProblem(a)) &&
    selection.every(
      ({ index }, i) => preview.indices[i] === index && preview.actions[i]?.kind === actions[index]?.kind,
    )
  );
}
export function focusId(query: URLSearchParams) {
  const values = query.getAll("focus");
  if (!values.length) return null;
  const value = Number(values[0]);
  return values.length === 1 && /^[1-9]\d*$/.test(values[0]) && Number.isSafeInteger(value) ? value : 0;
}
