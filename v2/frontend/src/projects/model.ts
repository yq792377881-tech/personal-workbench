import { request } from "../api";
import type { MatterStatus, Priority, TaskStatus } from "../types";

export interface Milestone {
  id?: number;
  title: string;
  date: string | null;
  criterion: string;
  result: string;
  done: boolean;
}
interface Action {
  id: number;
  title: string;
  priority: Priority;
  status: TaskStatus;
  dueDate: string | null;
  outcome: { result: string; evidence: string } | null;
  clues: { id: number; sourceId: number; source: string; line: number; quote: string }[];
}
interface RelatedMatter {
  id: number;
  title: string;
  status: MatterStatus;
  targetDate: string | null;
  nextStep: string;
  risk: string;
  riskOpen: boolean;
  tasks: Action[];
  items: {
    id: number;
    title: string;
    kind: "decision" | "waiting";
    date: string | null;
    dueDate: string | null;
    resolved: boolean;
    conclusion: string;
  }[];
  logs: { id: number; date: string; content: string }[];
}
export interface ProjectFields {
  title: string;
  stage: string;
  targetDate: string | null;
  deliverable: string;
  criterion: string;
  favorite: boolean;
  archived: boolean;
  matterIds: number[];
}
export interface Project extends ProjectFields {
  id: number;
  revision: number;
  milestones: Milestone[];
  matters: RelatedMatter[];
}
export function fields(project: Project | null): ProjectFields {
  return {
    title: project?.title ?? "",
    stage: project?.stage ?? "筹备",
    deliverable: project?.deliverable ?? "",
    targetDate: project?.targetDate ?? null,
    criterion: project?.criterion ?? "",
    matterIds: project?.matterIds ?? [],
    favorite: project?.favorite ?? false,
    archived: project?.archived ?? false,
  };
}
export const getProjects = () => request<{ results: Project[] }>("/projects/");
export function saveProject(
  project: Project | null,
  changes: Partial<ProjectFields> & { milestones?: Milestone[] },
) {
  return request<Project>(project ? "/projects/" + project.id + "/" : "/projects/", {
    method: project ? "PUT" : "POST",
    body: JSON.stringify(
      project ? { ...changes, revision: project.revision } : { ...changes, milestones: [] },
    ),
  });
}
export function milestonesAfter(list: Milestone[], draft: Milestone, remove = false) {
  const original = draft.id ? list.find((m) => m.id === draft.id) : undefined;
  if (draft.id && !original) throw new Error("里程碑已变化，请重新打开。");
  if (remove) {
    if (!original || original.done || original.result.trim())
      throw new Error("已完成或有结果的里程碑不能移除。");
    return list.filter((m) => m.id !== draft.id);
  }
  if (!draft.title.trim()) throw new Error("请填写里程碑名称。");
  if (original?.result.trim() && !draft.result.trim()) throw new Error("已记录的结果不能清空。");
  const next = { ...draft, title: draft.title.trim() };
  return draft.id ? list.map((m) => (m.id === draft.id ? next : m)) : [...list, next];
}
export function groupWork(matters: RelatedMatter[]) {
  const tasks = matters.flatMap((m) => m.tasks.map((task) => ({ matter: m, task })));
  const risks = matters.filter((m) => m.riskOpen);
  const followUps = matters.flatMap((m) => m.items.map((item) => ({ matter: m, item })));
  const logs = matters
    .flatMap((m) => m.logs.map((log) => ({ matter: m, log })))
    .sort((a, b) => b.log.date.localeCompare(a.log.date) || b.log.id - a.log.id);
  const outcomes = tasks.filter(({ task }) => task.outcome);
  const sources = tasks.filter(({ task }) => task.clues.length);
  return { tasks, risks, followUps, logs, outcomes, sources };
}
