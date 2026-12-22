import type { Forecast, ForecastItem, Planning, WorkItem } from "./api";

export const labels: Record<ForecastItem["status"], string> = {
  blocked: "等待前置",
  fits: "可试排",
  scheduled: "已有安排",
  fragmented: "空档过碎",
  capacity: "时间不足",
  uncertain: "日程不全",
  estimate: "待估时",
  locked: "过时且锁定",
  late: "晚于截止",
  short: "时长不足",
  prior: "早于本周",
};

export function weekSummary(forecast: Forecast, today: string, tasks: WorkItem[]) {
  const index = new Map(tasks.map((t) => [t.id, t]));
  const rows = forecast.items.flatMap((item) => {
    const task = index.get(item.id);
    return task ? [{ task, item }] : [];
  });
  const fits = rows.filter((r) => r.item.status === "fits");
  const scheduled = rows.filter((r) => r.item.status === "scheduled");
  const unresolved = rows.filter((r) => !["scheduled", "fits"].includes(r.item.status));
  const timing = unresolved.filter(
    (r) => !["prior", "estimate", "uncertain", "blocked"].includes(r.item.status),
  ).length;
  const overdue = rows.filter((r) => r.task.dueDate && r.task.dueDate < today).length;
  const missing = rows.filter((r) => r.item.status === "estimate").length;
  const firstShortfall = forecast.days.find((d) => d.shortfall !== null && d.shortfall > 0);
  return { index, rows, unresolved, fits, scheduled, timing, overdue, missing, firstShortfall };
}

export function firstMissingDay(plan: Planning, task: WorkItem) {
  return plan.days.find(
    (d) =>
      d.date >= plan.today &&
      d.start === null &&
      (!task.dueDate || task.dueDate < plan.today || d.date <= task.dueDate),
  )?.date;
}

// 优先试排只改变本批次顺序。列表顺序与服务端默认排程一致。
export function orderForPreview(tasks: WorkItem[], ids: number[], order?: number[]) {
  const chosen = new Set(ids);
  return order ?? tasks.filter((t) => chosen.has(t.id)).map((t) => t.id);
}

export function tryFirst(order: number[], id: number) {
  if (!order.includes(id)) return order;
  return [id, ...order.filter((value) => value !== id)];
}

export function previewFits(fits: ForecastItem[], tasks: WorkItem[], goalsOnly: boolean) {
  const byId = new Map(tasks.map((task) => [task.id, task]));
  return fits.flatMap((item) => {
    const task = byId.get(item.id);
    if (
      item.status !== "fits" ||
      !task ||
      task.blockedBy?.length ||
      task.slot?.locked ||
      task.slot?.done ||
      !task.minutes ||
      (goalsOnly && !task.goals?.length)
    )
      return [];
    return [task.id];
  });
}
