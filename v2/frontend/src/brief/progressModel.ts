import type { Delivery } from "../collaboration/api";
import type { Milestone, Project } from "../projects/model";
import type { Matter, Task } from "../types";
import { compareDeliveries } from "../collaboration/model";
import type { Brief } from "./model";

export type HomeLine = {
  key: string;
  title: string;
  label: string;
  detail: string;
  href: string;
  tone: "danger" | "warn" | "accent" | "muted";
  actionable: boolean;
};

export type HomeList = {
  id: number;
  title: string;
  projectId: number | null;
  projectTitle: string | null;
  total: number;
  received: number;
  accepted: number;
  open: number;
  actionCount: number;
  draft: number;
  overdue: number;
  review: number;
  dueToday: number;
  followUp: number;
  returned: number;
  next: Delivery;
};
type HomeProject = Pick<Project, "id" | "title" | "stage" | "targetDate"> & {
  milestones: Pick<Milestone, "id" | "date" | "title" | "done">[];
};
export type HomeOverview = { today: string; lists: HomeList[]; projects: HomeProject[] };

// 接口按新建倒序返回。最新未结清单保留首位，防止被大量旧提醒挤掉。
export function homeLists(lists: HomeList[]) {
  if (lists.length < 2) return lists;
  return [lists[0], ...lists.slice(1).sort((a, b) => compareDeliveries(a.next, b.next))];
}

export function shortDate(date: string, today: string) {
  return date === today ? "今天" : date.startsWith(today.slice(0, 4)) ? date.slice(5).replace("-", "/") : date;
}

export function projectLines(projects: HomeProject[], today: string): HomeLine[] {
  return projects.map((project) => {
    const { id, title, targetDate, milestones, stage } = project;
    const pending = milestones.filter((m) => !m.done)
      .sort((a, b) => (a.date ?? "9999").localeCompare(b.date ?? "9999"));
    const due = pending.filter((m) => m.date && m.date <= today);
    const next = pending[0];
    const date = [targetDate, next?.date].filter((d): d is string => !!d).sort()[0];
    const actionable = !!date && date <= today;
    const label = !actionable ? stage : date === today ? "今日到期"
      : date === targetDate ? "已过目标日" : "里程碑逾期";
    const detail = [
      next && [next.date && shortDate(next.date, today), next.title].filter(Boolean).join(" "),
      targetDate && "目标日 " + shortDate(targetDate, today),
      due.length > 1 ? due.length + " 个里程碑已到期" : milestones.length > 0 &&
        "里程碑 " + (milestones.length - pending.length) + "/" + milestones.length,
    ].filter(Boolean).join(" · ");
    const line: HomeLine = {
      key: "project-" + id, title, actionable, label, detail, href: "#/projects?focus=" + id,
      tone: actionable ? date < today ? "danger" : "warn" : "muted",
    };
    return { date: date ?? "9999", line };
  }).sort((a, b) => a.date.localeCompare(b.date)).map(({ line }) => line);
}

export function matterLines(matters: Matter[], tasks: Task[], stale: Brief["stale"], today: string): HomeLine[] {
  const days = new Map(stale.map((m) => [m.id, m.days]));
  const open = new Map<number, number>();
  for (const task of tasks) {
    if (task.matter && task.status !== "done") open.set(task.matter.id, (open.get(task.matter.id) ?? 0) + 1);
  }
  return matters.map((m) => {
    const overdue = m.targetDate && m.targetDate < today;
    const due = m.targetDate === today;
    const waiting = m.status === "waiting";
    const idle = days.get(m.id);
    const rank = overdue ? 0 : m.riskOpen ? 1 : due ? 2 : idle ? 3 : open.has(m.id) ? 4 : 5;
    const label = overdue ? "已过目标日" : m.riskOpen ? "有风险" : due ? "今日到期"
      : idle ? idle + " 天未更新" : waiting ? "等待中" : open.has(m.id) ? "有待办" : "暂无待办";
    const detail = [
      m.targetDate && !due && "目标日 " + shortDate(m.targetDate, today),
      m.riskOpen && m.risk, m.nextStep, open.has(m.id) && open.get(m.id) + " 项待办",
    ].filter(Boolean).join(" · ");
    const line: HomeLine = {
      key: "matter-" + m.id, title: m.title, label, detail, href: "#/matters/" + m.id,
      tone: rank <= 1 ? "danger" : rank <= 3 ? "warn" : "muted", actionable: rank < 4,
    };
    return { rank, line };
  }).sort((a, b) => a.rank - b.rank).map(({ line }) => line);
}
