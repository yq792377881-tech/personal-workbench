import { expect, test } from "vitest";
import type { Forecast, ForecastItem, Planning, PlanDay, WorkItem } from "./api";
import { firstMissingDay, orderForPreview, previewFits, tryFirst, weekSummary } from "./weekModel";

const today = "2026-12-17";
const task = (id: number, fields: Partial<WorkItem> = {}): WorkItem => ({
  id,
  title: "交接",
  minutes: 60,
  slot: null,
  risk: "",
  priority: "medium",
  latest: null,
  dueDate: today,
  ...fields,
});
const item = (id: number, status: ForecastItem["status"] = "fits"): ForecastItem => ({
  id,
  status,
  day: null,
  start: null,
  end: null,
  reason: "",
  longest: null,
  competing: [],
});

test("保留第一个确定的累计缺口，过期是单独的标记，不重复计为需调整", () => {
  const tasks = [task(1, { dueDate: "2026-12-15" }), task(2, { minutes: null }), task(3), task(4), task(5)];
  const forecast: Forecast = {
    items: [item(1), item(2, "estimate"), item(3, "late"), item(4, "uncertain"), item(5, "scheduled")],
    days: [
      { date: today, available: 35, demand: 60, shortfall: 25, allocated: 0 },
      { date: "2026-12-18", available: 425, demand: 60, shortfall: 0, allocated: 60 },
    ],
  };
  const result = weekSummary(forecast, today, tasks);
  expect(result.firstShortfall?.shortfall).toBe(25);
  expect(result.timing).toBe(1);
  expect(result.missing).toBe(1);
  expect(result.overdue).toBe(1);
  expect(result.unresolved.map((r) => r.task.id)).toEqual([2, 3, 4]);
  expect(result.fits.map((r) => r.task.id)).toEqual([1]);
});
test("试排批次始终只取符合条件的待办，周目标外、锁定、估时未知与已有安排不混入", () => {
  const slot = {
    id: 4,
    date: today,
    taskId: 3,
    start: "09:00",
    end: "10:00",
    locked: true,
    done: false,
    title: "交接",
  };
  const tasks = [
    task(1),
    task(2, { goals: [{ id: 1, title: "完成交接" }] }),
    task(3, { slot }),
    task(4, { minutes: null }),
    task(5),
  ];
  const items = [item(2), item(1), item(3), item(4), item(5, "scheduled"), item(7)];
  expect(previewFits(items, tasks, false)).toEqual([2, 1]);
  expect(previewFits(items, tasks, true)).toEqual([2]);
});
test("更换首项后保留其他待办原相对顺序，使用编号而不是标题", () => {
  const tasks = [task(4), task(3), task(2), task(1)],
    ids = [1, 4, 2];
  const order = orderForPreview(tasks, ids);
  expect(order).toEqual([4, 2, 1]);
  expect(tryFirst(order, 2)).toEqual([2, 4, 1]);
  expect(tryFirst(order, 3)).toEqual([4, 2, 1]);
  expect(orderForPreview(tasks, ids, [1, 2, 4])).toEqual([1, 2, 4]);
  expect(ids).toEqual([1, 4, 2]);
});
test("补时段限定在截止前，跳过已过日期和明确休息日，逾期工作能在今天后补排", () => {
  const day = (date: string, start: string | null): PlanDay => ({
    date,
    start,
    end: start,
    slots: [],
    capacity: null,
    free: null,
    remaining: null,
  });
  const plan: Planning = {
    today,
    days: [day("2026-12-16", null), day(today, "00:00"), day("2026-12-18", null)],
    tasks: [],
    revision: "r",
    canUndo: false,
    forecast: { days: [], items: [] },
  };
  expect(firstMissingDay(plan, task(1))).toBeUndefined();
  expect(firstMissingDay(plan, task(1, { dueDate: "2026-12-18" }))).toBe("2026-12-18");
  expect(firstMissingDay(plan, task(1, { dueDate: "2026-12-16" }))).toBe("2026-12-18");
});
