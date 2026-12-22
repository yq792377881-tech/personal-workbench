import { request } from "../api";

export type Kind = "decision" | "waiting";
export interface AttentionItem {
  id: number;
  title: string;
  kind: Kind;
  date: string | null;
  dueDate: string | null;
  reason: string;
  matter: number | null;
  comparison: number | null;
  improvement: string;
  criterion: string;
  reviewDate: string | null;
  conclusion: string;
  resolved: string | null;
  revision: number;
}
export interface AttentionSummary {
  pending: number;
  clues: { id: number; title: string; source: string }[];
  items: AttentionItem[];
}
export interface Clue {
  id: number;
  title: string;
  quote: string;
  topic: string;
  suggestedDate: string | null;
  dateText: string;
  messageDate: string | null;
  line: number;
  status: "pending" | "ignore" | "link" | "create";
  taskId: number | null;
}
export interface Source {
  id: number;
  name: string;
  created: string;
  sourceDate: string | null;
  content: string;
  logId: number | null;
  clues: Clue[];
}
export interface ImportResult {
  id: number;
  created: boolean;
  count: number;
  signalCount: number;
}
type SignalAction =
  | { action: "keep" }
  | { action: "link"; itemId: number; revision: number }
  | ({ action: "follow" } & Pick<AttentionItem, "kind" | "title" | "date" | "dueDate" | "matter" | "reason">);
export type SignalResult = { action: SignalAction["action"]; itemId: number | null };
export interface Signal {
  sourceId: number;
  key: string;
  category: Kind | "risk" | "progress" | "reference";
  line: number;
  quote: string;
  title: string;
  handled: SignalResult | null;
}
export const getSignals = () => request<{ results: Signal[] }>("/attention/signals/");
export const handleSignal = ({ sourceId, key }: Signal, action: SignalAction) =>
  request<SignalResult>("/attention/signals/", {
    method: "POST",
    body: JSON.stringify({ sourceId, key, ...action }),
  });
export const getAttentionSummary = () => request<AttentionSummary>("/attention/summary/");
export const getInbox = () => request<{ sources: Source[]; groups: number[][] }>("/attention/inbox/");
export const getItems = () =>
  request<{ items: AttentionItem[]; resolved: AttentionItem[]; today: string }>("/attention/items/");
export const saveItem = (item: AttentionItem) =>
  request<AttentionItem>(item.id ? "/attention/items/" + item.id + "/" : "/attention/items/", {
    method: item.id ? "PUT" : "POST",
    body: JSON.stringify(item),
  });
export const importSource = (
  body:
    | { name: string; content: string; sourceDate: string | null; sourceType?: "text" | "file" | "minutes" }
    | { logId: number },
) =>
  request<ImportResult>("/attention/inbox/", {
    method: "POST",
    body: JSON.stringify(body),
  });
export const resolveClue = (
  id: number,
  body: {
    action: string;
    taskId?: number;
    title?: string;
    dueDate?: string | null;
    clueIds: number[];
    minutes?: number | null;
    priority?: string;
    matterId?: number;
    keepDate?: boolean;
  },
) =>
  request<Clue & { changed: boolean }>("/attention/clues/" + id + "/", {
    method: "POST",
    body: JSON.stringify(body),
  });
