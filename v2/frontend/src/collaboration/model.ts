import type { Delivery, DeliveryAction, DeliveryGroup, DeliveryStatus } from "./api";

export const statuses: Record<DeliveryStatus, string> = {
  draft: "待下发",
  waiting: "待交付",
  review: "待核对",
  returned: "待补交",
  accepted: "已通过",
  cancelled: "已取消",
};
export const actionLabels: Record<DeliveryAction | "create", string> = {
  create: "建立交付",
  dispatch: "标记已下发",
  receive: "记收到",
  receiveAndAccept: "收到并通过",
  accept: "核对通过",
  return: "退回补交",
  reschedule: "调整截止",
  changeParty: "更换责任方",
  cancel: "取消交付",
  reopen: "重新打开",
  undo: "撤销上次操作",
  linkTask: "关联个人待办",
  createTask: "新建个人待办",
  setFollowUp: "设置跟进日",
};
export const filters = [
  ["attention", "待我处理"],
  ["overdue", "逾期未交"],
  ["review", "待核对"],
  ["today", "今日到期"],
  ["followUp", "今日跟进"],
  ["draft", "待下发"],
  ["undated", "期限待定"],
  ["unassigned", "未归项目"],
  ["waiting", "待交付"],
  ["returned", "待补交"],
  ["accepted", "已通过"],
  ["cancelled", "已取消"],
  ["all", "全部"],
] as const;
export type Filter = typeof filters[number][0];

export function isOpen(row: Delivery) {
  return row.status !== "accepted" && row.status !== "cancelled";
}
// 与今日清单的 actionCount 和 next 共用同一处理顺序，重叠提醒只算一次。
function attentionRank(row: Delivery) {
  if (!isOpen(row)) return null;
  if (row.isOverdue) return 0;
  if (row.status === "review") return 1;
  if (row.isFollowUpDue) return 2;
  if (row.isDueToday) return 3;
  return row.status === "draft" ? 4 : null;
}
export function matchesFilter(row: Delivery, filter: Filter) {
  switch (filter) {
    case "attention": return attentionRank(row) !== null;
    case "overdue": return row.isOverdue;
    case "review": return row.status === "review";
    case "today": return row.isDueToday;
    case "followUp": return row.isScheduledFollowUpDue ?? row.isFollowUpDue;
    case "draft": return row.status === "draft";
    case "undated": return isOpen(row) && (!row.dueDate || row.dueTentative);
    case "unassigned": return row.projectId === null;
    case "waiting":
    case "returned":
    case "accepted":
    case "cancelled": return row.status === filter;
    case "all": return true;
  }
}
export function stats(rows: Delivery[]) {
  const active = rows.filter((row) => row.status !== "cancelled");
  return {
    total: active.length,
    received: active.filter((row) => row.status === "review" || row.status === "accepted").length,
    accepted: active.filter((row) => row.status === "accepted").length,
    overdue: active.filter((row) => row.isOverdue).length,
    draft: active.filter((row) => row.status === "draft").length,
    review: active.filter((row) => row.status === "review").length,
  };
}
const rank = (row: Delivery) => attentionRank(row) ?? (isOpen(row) ? 5 : row.status === "accepted" ? 6 : 7);
export function compareDeliveries(a: Delivery, b: Delivery) {
  return rank(a) - rank(b)
    || (a.dueDate ?? "9999").localeCompare(b.dueDate ?? "9999")
    || (a.dueTime ?? "24:00").localeCompare(b.dueTime ?? "24:00") || a.id - b.id;
}
export function ordered(rows: Delivery[]) {
  return [...rows].sort(compareDeliveries);
}
export function deadline({ dueDate, dueTime }: Pick<Delivery, "dueDate" | "dueTime">) {
  return dueDate ? dueDate + (dueTime ? " " + dueTime.slice(0, 5) : "") : "";
}
export function timeText(value?: string | null) {
  if (!value) return "";
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? value : new Intl.DateTimeFormat("sv-SE", {
    timeZone: "Asia/Shanghai", year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  }).format(parsed);
}
export function dispatchText(rows: Delivery[], groups: DeliveryGroup[]) {
  return rows.map((row) => {
    const group = groups.find((item) => item.id === row.groupId);
    const due = deadline(row);
    const title = row.title === row.groupTitle ? row.title : row.groupTitle + " · " + row.title;
    return [
      row.partyName + "，请协助完成「" + title + "」。",
      group?.description?.trim(),
      due ? (row.dueTentative ? "拟定期限 " : "交付截止 ") + due + "（北京时间）" : "交付期限待确认。",
    ].filter(Boolean).join("\n");
  }).join("\n\n");
}

export function firstDeadline(row: Delivery) {
  return deadline({ dueDate: row.firstDueDate, dueTime: row.firstDueTime });
}

/** A date-only receipt on a timed deadline cannot be classified as on time or late. */
export function receiptTiming(row: Delivery, original = false) {
  const target = original ? firstDeadline(row) : row.dueTentative ? "" : deadline(row);
  if (!target || !row.receivedAt) return "";
  const received = timeText(row.receivedAt);
  if (received.slice(0, 10) !== target.slice(0, 10)) return received > target ? "晚交" : "按时收到";
  if (target.length === 10) return "按时收到";
  if (received.length === 10) return "时刻待核实";
  return Date.parse(row.receivedAt) > Date.parse(target.replace(" ", "T") + ":00+08:00") ? "晚交" : "按时收到";
}

export function stateLabel(row: Delivery) {
  if (row.isOverdue) return row.status === "returned" ? "逾期待补交" : "逾期未交";
  return statuses[row.status];
}

export function groupBy(rows: Delivery[], key: "groupId" | "partyId" | "projectId") {
  const grouped = new Map<number, Delivery[]>();
  for (const row of rows) {
    const id = row[key] ?? 0;
    const list = grouped.get(id);
    if (list) list.push(row);
    else grouped.set(id, [row]);
  }
  return grouped;
}
