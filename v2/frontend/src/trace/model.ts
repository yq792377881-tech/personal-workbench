import type { TaskStatus, Repeat } from "../types";

export type Group = "upstream" | "downstream" | "direct" | "context" | "evidence" | "outcome";
export type Link = {
  kind: "task" | "goal" | "matter" | "project" | "meeting" | "risk" | "attention" | "source" | "outcome";
  id: number;
  title: string;
  relation: string;
  detail: string;
  closed?: boolean;
  via?: number[];
};
export interface Trace {
  taskId: number;
  title: string;
  status: TaskStatus;
  repeat: Repeat;
  impact: { missing: number[]; ready: number[]; blocked: number[]; downstream: number[] };
  groups: { key: Group; title: string; items: Link[] }[];
}
export function destination({ kind, id, closed }: Pick<Link, "kind" | "id" | "closed">) {
  switch (kind) {
    case "matter":
    case "risk":
      return "#/matters/" + id;
    case "goal":
      return "#/goals?focus=" + id;
    case "project":
      return "#/projects?focus=" + id;
    case "meeting":
      return "#/meetings?focus=" + id;
    case "attention":
      return "#/attention?focus=" + id + (closed ? "&view=history" : "");
    case "task":
      return "#/tasks?focus=" + id;
    default:
      return undefined;
  }
}
// 后端从当前待办往外遍历，展示时总按工作先后排列。
export function pathText(root: number, key: Group, link: Pick<Link, "id" | "via">) {
  if (!link.via?.length) return "";
  const path = [root, ...link.via, link.id];
  if (key === "upstream") path.reverse();
  return path.map((id) => "#" + id).join(" → ");
}

export function impactText({ status, impact }: Pick<Trace, "status" | "impact">) {
  const notes = [];
  if (status !== "done") {
    if (impact.missing.length) notes.push("还需完成 " + impact.missing.length + " 项直接前置");
    if (impact.ready.length) notes.push("完成本条后可推进 " + impact.ready.length + " 项后续");
  }
  if (impact.blocked.length) notes.push(impact.blocked.length + " 项后续仍需等待");
  if (!notes.length)
    return impact.downstream.length
      ? "未完成的后续共 " + impact.downstream.length + " 项"
      : "暂无未完成的后续待办";
  return notes.join("，");
}
