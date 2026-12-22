import { useEffect, useState, useSyncExternalStore } from "react";
import type {
  LogEntry,
  Matter,
  MatterFilter,
  Meta,
  Priority,
  Repeat,
  Report,
  ReportListItem,
  ReportSections,
  SearchResults,
  Task,
  TaskFilter,
  TaskStatus,
  TodayData,
  TimelineEntry,
} from "./types";

export class ApiError extends Error {
  status: number;
  body: unknown;

  constructor(status: number, body: unknown) {
    super(describe(status, body));
    this.status = status;
    this.body = body;
  }
}

function describe(status: number, body: unknown): string {
  if (body && typeof body === "object" && "detail" in body && typeof body.detail === "string") {
    return body.detail;
  }
  const first = Object.values((body ?? {}) as Record<string, unknown>).flat()[0];
  if (typeof first === "string") {
    return first;
  }
  return `请求失败（${status}）`;
}

async function requestWithStatus<T>(path: string, init?: RequestInit): Promise<{ value: T; status: number }> {
  const response = await fetch(`/api${path}`, {
    headers: { "Content-Type": "application/json" },
    ...init,
  });
  if (!response.ok) {
    throw new ApiError(
      response.status,
      response.status === 204 ? null : await response.json().catch(() => null),
    );
  }
  const value = response.status === 204 ? (undefined as T) : ((await response.json()) as T);
  return { value, status: response.status };
}

export async function request<T>(path: string, init?: RequestInit): Promise<T> {
  return (await requestWithStatus<T>(path, init)).value;
}

const json = (method: string, body?: unknown): RequestInit => ({
  method,
  body: body === undefined ? undefined : JSON.stringify(body),
});

function query(params: Record<string, string | number | null | undefined>): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null && value !== "") {
      search.set(key, String(value));
    }
  }
  const text = search.toString();
  return text ? `?${text}` : "";
}

export interface MatterInput {
  title: string;
  status?: Matter["status"];
  priority?: Priority;
  targetDate?: string | null;
  nextStep?: string;
  nextWeekPlan?: string;
  risk?: string;
  riskOpen?: boolean;
  notes?: string;
}

export interface TaskInput {
  title: string;
  plannedDate?: string | null;
  expectedUpdatedAt?: string;
  status?: TaskStatus;
  dueDate?: string | null;
  priority?: Priority;
  matterId?: number | null;
  repeat?: Repeat;
  notes?: string;
}

export interface LogInput {
  content: string;
  date?: string;
  matterId?: number | null;
}

export const api = {
  meta: () => request<Meta>("/meta/"),
  today: () => request<TodayData>("/today/"),
  search: (q: string) => request<SearchResults>(`/search/${query({ q, related: 1 })}`),

  matters: {
    list: (status: MatterFilter = "active") =>
      request<{ results: Matter[] }>(`/matters/${query({ status })}`),
    create: (body: MatterInput) => request<Matter>("/matters/", json("POST", body)),
    get: (id: number) => request<Matter>(`/matters/${id}/`),
    update: (id: number, body: Partial<MatterInput>) =>
      request<Matter>(`/matters/${id}/`, json("PATCH", body)),
    remove: (id: number) => request<void>(`/matters/${id}/`, json("DELETE")),
    timeline: (id: number) => request<{ results: TimelineEntry[] }>(`/matters/${id}/timeline/`),
  },

  tasks: {
    list: (filter: TaskFilter = "active", matterId?: number) =>
      request<{ results: Task[] }>(`/tasks/${query({ filter, matter: matterId })}`),
    create: (body: TaskInput) => request<Task>("/tasks/", json("POST", body)),
    createWithStatus: (body: TaskInput) => requestWithStatus<Task>("/tasks/", json("POST", body)),
    get: (id: number) => request<Task>(`/tasks/${id}/`),
    update: (id: number, body: Partial<TaskInput>) => request<Task>(`/tasks/${id}/`, json("PATCH", body)),
    remove: (id: number) => request<void>(`/tasks/${id}/`, json("DELETE")),
  },

  logs: {
    list: (params: { start?: string; end?: string; matter?: number | "unassigned"; q?: string } = {}) =>
      request<{ results: LogEntry[] }>(`/logs/${query({ ...params, matter: params.matter })}`),
    create: (body: LogInput) => request<LogEntry>("/logs/", json("POST", body)),
    update: (id: number, body: Partial<LogInput>) => request<LogEntry>(`/logs/${id}/`, json("PATCH", body)),
    remove: (id: number) => request<void>(`/logs/${id}/`, json("DELETE")),
  },

  reports: {
    list: () => request<{ results: ReportListItem[] }>("/reports/"),
    get: (year: number, week: number) => request<Report>(`/reports/${year}/${week}/`),
    save: (year: number, week: number, body: { title: string; sections: ReportSections; revision: number }) =>
      request<Report>(`/reports/${year}/${week}/`, json("PUT", body)),
    generate: (year: number, week: number, revision?: number) =>
      request<Report>(
        `/reports/${year}/${week}/generate/`,
        json("POST", revision === undefined ? {} : { revision }),
      ),
  },
};

// ---------- 改动之后让所有页面重新取数 ----------

let version = 0;
const listeners = new Set<() => void>();

/** 任何写操作成功后调用一次，所有 useApi 都会重新取数。 */
export function bump() {
  version += 1;
  listeners.forEach((notify) => notify());
}

function subscribe(notify: () => void) {
  listeners.add(notify);
  return () => {
    listeners.delete(notify);
  };
}

export function useApi<T>(loader: () => Promise<T>, deps: unknown[] = []) {
  const current = useSyncExternalStore(subscribe, () => version);
  const [state, setState] = useState<{ data: T | null; error: string | null }>({ data: null, error: null });

  useEffect(() => {
    let alive = true;
    loader().then(
      (data) => alive && setState({ data, error: null }),
      (error: unknown) =>
        alive && setState({ data: null, error: error instanceof Error ? error.message : String(error) }),
    );
    return () => {
      alive = false;
    };
    // deps 由调用方决定；current 变化意味着有数据被改过。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [current, ...deps]);

  return state;
}
