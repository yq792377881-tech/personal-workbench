import { useSyncExternalStore } from "react";
import { request } from "../api";
import type { WorkItem } from "../planning/api";
import type { Extraction } from "../attention/intake";

export const modes = { ask: "问答", plan: "智能排序", inbox: "提取待办", review: "提炼方法" } as const;
export type Kind = keyof typeof modes;
export type AskInput = {
  title?: string;
  text?: string;
  instruction?: string;
  kind?: Kind;
  taskId?: number;
  day?: string;
  source?: string;
  planIds?: number[];
  // 复盘表单可能一直开着。确认时只允许追加到原表单。
  append?: (method: string) => boolean;
  readFact?: () => string;
};
export type Connection = {
  id: string;
  name: string;
  transport: "stdio" | "http";
  target: string;
  tool: string;
  input: string;
  kinds: Kind[];
  enabled: boolean;
  builtin: boolean;
  revision: string;
};
export type Directory = {
  defaultId: string;
  connections: Connection[];
  localServers: string[];
  command: string;
  commandArgs?: string[];
  registry: string;
  registryWarning?: string;
};
export type AgentTool = { name: string; description: string; inputs: string[] };
export type Packet = { ticket: string; prompt: string };
export type Result =
  | { text: string }
  | Extraction
  | { reason: string; watch: string; method: string }
  | { reason: string; watch: string; order: number[] };
export type AgentDraft = AskInput & {
  kind: Kind;
  ids?: number[];
  titles?: boolean;
  revision?: string;
  selected?: Pick<WorkItem, "id" | "title">[];
};
export const directAgents = {
  "local-codex": { name: "Codex · 本机配置", short: "Codex", status: "localCodex" },
  zcode: { name: "ZCode CLI · 本机配置", short: "ZCode", status: "zcode" },
} as const;
export type DirectAgent = keyof typeof directAgents;
export type Channel = Connection | DirectAgent | "cli" | "manual";
export function isDirectAgent(value: unknown): value is DirectAgent {
  return value === "local-codex" || value === "zcode";
}
export function channelName(channel: Channel) {
  return typeof channel !== "string"
    ? channel.name
    : isDirectAgent(channel)
      ? directAgents[channel].name
      : channel === "cli"
        ? "Codex CLI · OpenAI"
        : "已有对话";
}
type RunStatus = "running" | "ready" | "error" | "done" | "cancelled";
export type Run = {
  id: string;
  startedAt: number;
  endedAt?: number;
  channel: string;
  transport: string;
  via: string;
  manualRetry?: { packet: Packet; answer: string };
  status: RunStatus;
  task: AgentDraft;
  prompt: string;
  result?: Result;
  error?: string;
  proposal?: number;
  acknowledged?: boolean;
  submitting?: boolean;
};
type State = {
  dialog?: { key: number; input?: AskInput; runId?: string; via?: string; manualRetry?: Run["manualRetry"] };
  runs: Run[];
};
export const statusText: Record<RunStatus, string> = {
  running: "正在处理",
  ready: "待查看",
  error: "调用失败",
  done: "已查看",
  cancelled: "已取消",
};

export const postAdvisor = <T>(path: string, body: unknown, signal?: AbortSignal) =>
  request<T>("/advisor/" + path + "/", { method: "POST", body: JSON.stringify(body), signal });
export const getDirectory = () => request<Directory>("/advisor/connections/");
export type LocalChannelStatus = { ready: boolean; message: string };
export type LocalChannels = {
  ready: boolean;
  message: string;
  localCodex: LocalChannelStatus;
  zcode: LocalChannelStatus;
};
export const getLocalChannels = () => request<LocalChannels>("/advisor/status/");
export const errorMessage = (error: unknown) =>
  error instanceof Error && !(error instanceof TypeError) ? error.message : "未能连接本机服务，请重试。";

const AUTO_CONFIRM_KEY = "personal-workbench:agent-auto-confirm:v1";
const DEFAULT_AGENT_KEY = "personal-workbench:agent-default-direct:v1";
const AGENT_PREFS_EVENT = "personal-agent-preferences";
function getPreference(key: string) {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}
function setPreference(key: string, value: string | null) {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
    window.dispatchEvent(new Event(AGENT_PREFS_EVENT));
    return true;
  } catch {
    return false;
  }
}
function onPreferenceChange(listener: () => void) {
  window.addEventListener(AGENT_PREFS_EVENT, listener);
  window.addEventListener("storage", listener);
  return () => {
    window.removeEventListener(AGENT_PREFS_EVENT, listener);
    window.removeEventListener("storage", listener);
  };
}
export function useQuickSend() {
  return useSyncExternalStore(onPreferenceChange, () => getPreference(AUTO_CONFIRM_KEY) !== "off");
}
export function setAutoConfirm(enabled: boolean) {
  return setPreference(AUTO_CONFIRM_KEY, enabled ? "on" : "off");
}
export function useDefaultDirectAgent() {
  return useSyncExternalStore(onPreferenceChange, () => {
    const value = getPreference(DEFAULT_AGENT_KEY);
    return isDirectAgent(value) ? value : null;
  });
}
export function setDefaultDirectAgent(value: DirectAgent | null) {
  return setPreference(DEFAULT_AGENT_KEY, value);
}

// 非持久化。切页不打断调用，不把签名、正文或回复写进浏览器存储。
let state: State = { runs: [] };
let serial = 0;
const calls = new Map<string, { controller: AbortController; ticket: string; manual: boolean }>();
const listeners = new Set<() => void>();
function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
function publish(next: State) {
  state = next;
  for (const listener of listeners) listener();
}
export function useAgentState() {
  return useSyncExternalStore(subscribe, () => state);
}
export function askAgent(input: AskInput = {}, via?: DirectAgent) {
  publish({ ...state, dialog: { key: ++serial, input, via } });
}
export function retryRun(run: Run) {
  const input = {
    ...run.task,
    planIds: run.task.ids,
    revision: run.manualRetry ? run.task.revision : undefined,
  };
  publish({ ...state, dialog: { key: ++serial, input, via: run.via, manualRetry: run.manualRetry } });
}
export function inspectRun(id: string) {
  if (state.runs.some((run) => run.id === id)) publish({ ...state, dialog: { key: ++serial, runId: id } });
}
export function hideAgent() {
  publish({ ...state, dialog: undefined });
}
export function forgetRun(id: string) {
  if (calls.has(id) || state.runs.some((r) => r.id === id && r.submitting)) return;
  publish({
    dialog: state.dialog?.runId === id ? undefined : state.dialog,
    runs: state.runs.filter((run) => run.id !== id),
  });
}
function updateRun(id: string, change: Partial<Run>) {
  publish({ ...state, runs: state.runs.map((run) => (run.id === id ? { ...run, ...change } : run)) });
}
export function submitting(id: string, value: boolean) {
  updateRun(id, { submitting: value });
}
export function acknowledge(id: string, proposal?: number) {
  const run = state.runs.find((r) => r.id === id);
  if (!run || run.status === "running") return;
  updateRun(id, {
    status: run.status === "ready" ? "done" : run.status,
    acknowledged: true,
    proposal: proposal ?? run.proposal,
  });
}
export function cancelRun(id: string) {
  const job = calls.get(id);
  if (!job) return;
  calls.delete(id);
  job.controller.abort();
  updateRun(id, { status: "cancelled", endedAt: Date.now() });
  if (!job.manual)
    void postAdvisor("cancel", { ticket: job.ticket }).catch(() =>
      updateRun(id, { error: "已停止等待，但无法确认远端是否已停止。" }),
    );
}

export function buildRequest(task: AgentDraft, channel: Channel) {
  const common =
    typeof channel === "string"
      ? channel === "manual" || channel === "cli"
        ? {}
        : { channel }
      : { connectionId: channel.id, connectionRevision: channel.revision };
  const { kind, day, ids, revision, titles, instruction: goal, text: excerpt } = task;
  if (kind === "plan") return { ...common, kind, day, ids, revision, titles, goal };
  if (kind === "inbox") return { ...common, kind, day: day || undefined, excerpt };
  return { ...common, kind, excerpt, goal };
}

export function beginRun(task: AgentDraft, packet: Packet, channel: Channel, answer?: string) {
  if (
    !packet.ticket ||
    !packet.prompt ||
    Array.from(calls.values()).some((job) => job.ticket === packet.ticket)
  )
    return;
  if (typeof channel !== "string" && (!channel.enabled || !channel.kinds.includes(task.kind))) return;
  const manual = channel === "manual";
  if (!manual && [...calls.values()].some((call) => !call.manual)) return;
  const id = crypto.randomUUID();
  const startedAt = Date.now();
  const job = { controller: new AbortController(), ticket: packet.ticket, manual };
  calls.set(id, job);
  const run: Run = {
    id,
    startedAt,
    status: "running",
    task,
    prompt: packet.prompt,
    channel:
      typeof channel === "string"
        ? manual
          ? "已有对话"
          : channel === "zcode"
            ? "ZCode CLI"
            : channel === "local-codex"
              ? "Codex · 本机配置"
              : "Codex CLI"
        : channel.name,
    transport:
      typeof channel === "string"
        ? manual
          ? "手动校验"
          : channel === "zcode"
            ? "本机 ZCode"
            : "本机 CLI"
        : "MCP · " + channel.tool,
    via: typeof channel === "string" ? channel : "mcp-" + channel.id,
  };
  const body = manual
    ? { ...packet, answer }
    : {
        ...packet,
        consent: true,
        ...(typeof channel === "string"
          ? channel === "local-codex" || channel === "zcode"
            ? { channel }
            : {}
          : { connectionId: channel.id, revision: channel.revision }),
      };
  publish({ runs: [run, ...state.runs], dialog: { key: ++serial, runId: id } });
  void postAdvisor<Result>(manual ? "receive" : "run", body, job.controller.signal).then(
    (result) => {
      if (!calls.delete(id)) return;
      updateRun(id, { status: "ready", result, endedAt: Date.now() });
    },
    (e) => {
      if (!calls.delete(id)) return;
      updateRun(id, {
        status: "error",
        error: errorMessage(e),
        endedAt: Date.now(),
        manualRetry: manual ? { packet, answer: answer ?? "" } : undefined,
      });
    },
  );
  return id;
}

export function getAgentPlan(id: string) {
  const run = state.runs.find((run) => run.id === id);
  if (!run?.result || !("order" in run.result) || !run.task.day || !run.task.revision) return;
  return { date: run.task.day, revision: run.task.revision, order: run.result.order };
}
export function getAgentMethod(id: string) {
  const run = state.runs.find((run) => run.id === id);
  if (!run?.result || !("method" in run.result)) return;
  return { fact: run.task.text ?? "", method: run.result.method + "\n适用性核查　" + run.result.watch };
}
export function useAssistant() {
  const snapshot = useAgentState();
  const active =
    snapshot.runs.find((r) => r.status === "running") ??
    snapshot.runs.find((r) => r.status === "ready" || (r.status === "error" && !r.acknowledged));
  const latest = snapshot.runs[0];
  const done = latest?.status === "done" ? latest : undefined;
  const current = active ?? done;
  const status =
    active?.status === "running"
      ? "running"
      : active?.status === "error"
        ? "error"
        : active
          ? "ready"
          : done
            ? "done"
            : "idle";
  const pending = current?.result && "tasks" in current.result ? current.result.tasks.length : 0;
  const title =
    status === "error"
      ? "调用失败"
      : status === "ready"
        ? pending
          ? pending + " 条建议待核对"
          : "结果待查看"
        : status === "running"
          ? { ask: "正在整理", inbox: "正在提取待办", plan: "正在排序", review: "正在提炼" }[
              current!.task.kind
            ]
          : status === "done"
            ? "已查看"
            : "问 Agent";
  return {
    status: status as "idle" | "running" | "ready" | "error" | "done",
    title,
    startedAt: current?.startedAt,
    visible: Boolean(snapshot.dialog),
    open: () => (active ? inspectRun(active.id) : askAgent()),
    cancel: () => {
      if (active) cancelRun(active.id);
    },
  };
}
