import { Tag } from "antd";
import type { MatterLink, MatterStatus, Priority, Repeat, TaskStatus } from "./types";

export const PRIORITY_LABELS: Record<Priority, string> = { high: "高", medium: "中", low: "低" };
export const PRIORITY_COLORS: Record<Priority, string> = { high: "red", medium: "orange", low: "default" };

export const MATTER_STATUS_LABELS: Record<MatterStatus, string> = {
  not_started: "待启动",
  active: "进行中",
  waiting: "等待中",
  done: "已完成",
  parked: "搁置",
};
export const MATTER_STATUS_COLORS: Record<MatterStatus, string> = {
  not_started: "default",
  active: "processing",
  waiting: "warning",
  done: "success",
  parked: "default",
};

export const TASK_STATUS_LABELS: Record<TaskStatus, string> = { todo: "待办", doing: "进行中", done: "已完成" };

export const REPEAT_LABELS: Record<Repeat, string> = {
  none: "不重复",
  daily: "每天",
  weekly: "每周",
  monthly: "每月",
  quarterly: "每季度",
  yearly: "每年",
};

export const PRIORITY_OPTIONS = (Object.keys(PRIORITY_LABELS) as Priority[]).map((value) => ({
  value,
  label: PRIORITY_LABELS[value],
}));

export const REPEAT_OPTIONS = (Object.keys(REPEAT_LABELS) as Repeat[]).map((value) => ({
  value,
  label: REPEAT_LABELS[value],
}));

export const MATTER_STATUS_OPTIONS = (Object.keys(MATTER_STATUS_LABELS) as MatterStatus[]).map((value) => ({
  value,
  label: MATTER_STATUS_LABELS[value],
}));

export function PriorityTag({ priority }: { priority: Priority }) {
  return <Tag color={PRIORITY_COLORS[priority]}>{PRIORITY_LABELS[priority]}</Tag>;
}

export function MatterStatusTag({ status }: { status: MatterStatus }) {
  return <Tag color={MATTER_STATUS_COLORS[status]}>{MATTER_STATUS_LABELS[status]}</Tag>;
}

/** 事项标签统一写成「#12 事项标题」，点击直达详情。放在任何可点击的行里要先阻止冒泡。 */
export function MatterTag({ matter }: { matter: MatterLink | null }) {
  if (!matter) {
    return null;
  }
  return (
    <a
      className="matter-tag"
      href={`#/matters/${matter.id}`}
      onClick={(event) => event.stopPropagation()}
      title={`事项 #${matter.number} ${matter.title}`}
    >
      #{matter.number} {matter.title}
    </a>
  );
}

export function NumberMark({ id, before = false }: { id: number; before?: boolean }) {
  return <span className="num">{before ? `#${id}` : ` #${id}`}</span>;
}
