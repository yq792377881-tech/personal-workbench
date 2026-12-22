export type Priority = "high" | "medium" | "low";
export type MatterStatus = "not_started" | "active" | "waiting" | "done" | "parked";
export type TaskStatus = "todo" | "doing" | "done";
export type Repeat = "none" | "daily" | "weekly" | "monthly" | "quarterly" | "yearly";

export interface Option<T extends string = string> {
  value: T;
  label: string;
}

export interface Meta {
  matterStatuses: Option<MatterStatus>[];
  taskStatuses: Option<TaskStatus>[];
  priorities: Option<Priority>[];
  repeats: Option<Repeat>[];
}

export interface MatterLink {
  id: number;
  number: number;
  title: string;
}

export interface Matter extends MatterLink {
  status: MatterStatus;
  priority: Priority;
  targetDate: string | null;
  nextStep: string;
  nextWeekPlan: string;
  risk: string;
  riskOpen: boolean;
  notes: string;
  completedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export type TaskRef = Pick<Task, "id" | "title" | "status" | "dueDate">;

export interface Task {
  plannedDate?: string | null;
  prerequisites?: TaskRef[];
  dependents?: TaskRef[];
  id: number;
  number: number;
  title: string;
  status: TaskStatus;
  dueDate: string | null;
  priority: Priority;
  matter: MatterLink | null;
  repeat: Repeat;
  notes: string;
  doneAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface LogEntry {
  id: number;
  number: number;
  date: string;
  content: string;
  matter: MatterLink | null;
  createdAt: string;
  updatedAt: string;
}

export interface TodayData {
  date: string;
  stats: { overdue: number; today: number; week: number };
  tasks: { overdue: Task[]; today: Task[]; restOfWeek: Task[] };
  matters: Matter[];
}

export interface ChangeEntry {
  kind: "change";
  id: number;
  field: string;
  oldValue: string | null;
  newValue: string | null;
  text: string;
  createdAt: string;
}

export type TimelineEntry = ChangeEntry | ({ kind: "task" } & Task) | ({ kind: "log" } & LogEntry);

export interface SearchResults {
  related?: {
    kind: "project" | "milestone" | "follow" | "goal" | "meeting" | "outcome";
    id: number;
    title: string;
    hint: string;
    closed: boolean;
  }[];
  matters: Matter[];
  tasks: Task[];
  logs: LogEntry[];
}

export type MatterFilter = "active" | "not_started" | "done" | "parked" | "all";
export type TaskFilter = "active" | "overdue" | "today" | "week" | "done" | "all";

export type ReportSectionKey = "done" | "ongoing" | "risks" | "next";
export type ReportSections = Record<ReportSectionKey, string>;

export interface Report {
  year: number;
  week: number;
  title: string;
  sections: ReportSections;
  revision: number;
  exists: boolean;
  generatedAt: string | null;
  updatedAt: string | null;
  text: string;
}

export interface ReportListItem {
  year: number;
  week: number;
  title: string;
  revision: number;
  updatedAt: string | null;
}
