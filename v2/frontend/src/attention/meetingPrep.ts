import dayjs from "dayjs";
import type { Task } from "../types";
import type { AttentionItem } from "./api";

export interface Meeting {
  id: number;
  series: string;
  day: string;
  minutes: string;
  decisions: string;
  progress: string;
  nextAgenda: string;
  tasks: number[];
  items: number[];
  linked: number[];
  pending: number;
  revision: number;
}

type Identity = Pick<Meeting, "series" | "day">;
export function priorMeeting(meetings: Meeting[], identity: Identity) {
  const series = identity.series.trim();
  let last: Meeting | undefined;
  for (const meeting of meetings)
    if (meeting.series === series && meeting.day < identity.day && (!last || last.day < meeting.day))
      last = meeting;
  return last;
}

// 保留今天作为默认日期。如果当日或以后已有同系列会议，建议最新一场的次日。
export function nextDay(meetings: Meeting[], series: string, today: string) {
  const latest = meetings.reduce((day, m) => (m.series === series && m.day > day ? m.day : day), "");
  return latest < today ? today : dayjs(latest).add(1, "day").format("YYYY-MM-DD");
}

export type Links = Pick<Meeting, "tasks" | "items">;
export function suggestions(previous: Meeting | undefined, tasks: Task[], items: AttentionItem[]) {
  const saved = new Set(previous?.tasks);
  const linked = new Set(previous?.linked);
  const follow = new Set(previous?.items);
  return {
    tasks: tasks
      .filter((t) => t.status !== "done" && (saved.has(t.id) || linked.has(t.id)))
      .map((t) => ({
        id: t.id,
        title: t.title,
        source: linked.has(t.id) ? (saved.has(t.id) ? "原关联及纪要线索" : "纪要线索") : "原关联待办",
      })),
    items: items
      .filter((i) => follow.has(i.id) && !i.resolved && i.comparison == null)
      .map((i) => ({
        id: i.id,
        title: i.title,
        source: i.kind === "decision" ? "待决策" : "等反馈",
      })),
  };
}

export function combine(manual: Links, added: Links, available: ReturnType<typeof suggestions>): Links {
  function merge(key: keyof Links) {
    const valid = new Set(available[key].map((row) => row.id));
    return [...new Set([...manual[key], ...added[key].filter((id) => valid.has(id))])];
  }
  return { tasks: merge("tasks"), items: merge("items") };
}
