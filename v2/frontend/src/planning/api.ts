import { ApiError } from "../api";
import type { Task } from "../types";

export type Slot = {
  id: number;
  date: string;
  start: string;
  end: string;
  locked: boolean;
  taskId: number | null;
  title: string;
  done: boolean;
};

export type PlanDay = {
  date: string;
  start: string | null;
  end: string | null;
  capacity: number | null;
  free: number | null;
  remaining: number | null;
  slots: Slot[];
};

export type WorkItem = Pick<Task, "id" | "title" | "dueDate" | "priority" | "plannedDate"> & {
  blockedBy?: number[];
  goals?: { id: number; title: string }[];
  minutes: number | null;
  slot: Slot | null;
  risk: string;
  latest: string | null;
};

export type ForecastItem = {
  id: number;
  status:
    | "blocked"
    | "scheduled"
    | "fits"
    | "capacity"
    | "fragmented"
    | "uncertain"
    | "estimate"
    | "locked"
    | "late"
    | "short"
    | "prior";
  reason: string;
  day: string | null;
  start: string | null;
  end: string | null;
  longest: number | null;
  competing: number[];
};

export type Forecast = {
  days: {
    date: string;
    available: number | null;
    demand: number;
    shortfall: number | null;
    allocated: number;
  }[];
  items: ForecastItem[];
};

export type Planning = {
  today: string;
  days: PlanDay[];
  tasks: WorkItem[];
  revision: string;
  canUndo: boolean;
  forecast: Forecast;
};

export type Proposal = {
  forecastRevision?: string;
  beforeForecast?: Forecast;
  forecast?: Forecast;
  remaining: number | null;
  moves: { taskId: number; title: string; date: string; start: string; end: string }[];
  missed: { title: string; reason: string }[];
};

async function call<T>(week: string, body?: object): Promise<T> {
  const response = await fetch(
    "/api/planning/" + (week ? "?date=" + encodeURIComponent(week) : ""),
    body
      ? {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        }
      : undefined,
  );
  if (!response.ok) throw new ApiError(response.status, await response.json().catch(() => null));
  return response.json();
}

export const getPlanning = (week = "") => call<Planning>(week);
export const changePlanning = (week: string, revision: string, body: object) =>
  call<Planning>(week, { ...body, revision });
export const previewPlanning = (week: string, revision: string, body: object) =>
  call<Proposal>(week, { ...body, revision, action: "preview" });

export const movePlanning = (
  week: string,
  revision: string,
  move: { slotId: number; taskId: number; day: string; start: string; end: string },
) => call<Planning>(week, { ...move, revision, action: "move" });
