import { expect, test } from "vitest";
import { period, type Goal } from "../goals/model";
import type { ForecastItem, Planning, Slot, WorkItem } from "../planning/api";
import { homePlanning } from "./homePlanning";

const today = "2026-12-18";
const now = "10:00";
const task = (id: number, fields: Partial<WorkItem> = {}): WorkItem => ({
  id, title: "核对 " + id, minutes: 60, slot: null, risk: "", priority: "medium",
  latest: null, dueDate: null, ...fields,
});
const slot = (fields: Partial<Slot> = {}): Slot => ({
  id: 1, date: today, start: "09:00", end: now, title: "核对", taskId: 1,
  locked: false, done: false, ...fields,
});
const forecast = (id: number, status: ForecastItem["status"], reason = ""): ForecastItem => ({
  id, status, reason, day: null, start: null, end: null, longest: null, competing: [],
});
const plan = (tasks: WorkItem[] = [], items: ForecastItem[] = []): Planning => ({
  today, days: [], tasks, revision: "r", canUndo: false, forecast: { days: [], items },
});
const goal = (id: number, fields: Partial<Goal> = {}): Goal => ({
  id, title: "核清差异", outcome: "复核凭证", result: "", revision: 1, status: "active",
  parent: null, carriedFrom: null, tasks: [], matters: [], ...period("week", today), ...fields,
});

test("到期、过时、前置和预测异常同一待办只出现一次，保留可执行入口", () => {
  const data = plan([
    task(5, { plannedDate: today, minutes: null }),
    task(4, { dueDate: "2026-12-19" }),
    task(3, { blockedBy: [9], dueDate: "2026-12-21" }),
    task(2, { dueDate: today, slot: slot({ end: "10:10" }) }),
    task(1, { dueDate: today, slot: slot() }),
    task(6, { dueDate: "2026-12-17", slot: slot(), blockedBy: [7, 8] }),
  ], [forecast(6, "blocked"), forecast(4, "fragmented", "最长空档仅 30 分钟")]);
  const { risks } = homePlanning(data, [], today, now);
  expect(risks.map((row) => row.label)).toEqual([
    "已逾期", "待重排", "今日到期", "等待前置", "空档过碎", "待排时段",
  ]);
  expect(risks[0]).toMatchObject({ tone: "danger", href: "#/tasks?links=1&focus=6" });
  expect(risks[0].detail).toContain("2 项前置未完成");
  expect(risks[1].href).toBe("#/plan?pick=1");
  expect(risks[2].href).toBe("#/tasks?focus=2");
  expect(risks[4]).toMatchObject({ detail: "12/19 截止 · 最长空档仅 30 分钟", href: "#/plan?forecast=1&pick=4" });
  expect(risks[5]).toMatchObject({ detail: "今天 执行 · 补估时后安排", href: "#/plan?pick=5" });
});

test("无截止时仍按分钟识别过时时段，锁定回原周，已完成和正常未来计划不打扰", () => {
  const data = plan([
    task(1, { slot: slot() }),
    task(2, { slot: slot({ locked: true, date: "2026-12-10" }) }),
    task(3, { slot: slot({ done: true }), dueDate: today }),
    task(4, { slot: slot({ end: "10:01" }) }),
    task(5, { plannedDate: "2026-12-19" }),
    task(6, { dueDate: "2026-12-19" }),
    task(7, { slot: slot({ date: "2026-12-20" }), dueDate: "2026-12-20" }),
    task(8, { risk: "估时超过已排时段", slot: slot({ date: "2026-12-24" }) }),
    task(9, { slot: slot({ date: "2026-12-25" }), dueDate: "2026-12-24" }),
  ], [forecast(6, "fits"), forecast(7, "scheduled")]);
  const { risks } = homePlanning(data, [], today, now);
  expect(risks.map((row) => row.key)).toEqual(["task-1", "task-2", "task-8", "task-9"]);
  expect(risks[1]).toMatchObject({ href: "#/plan?week=2026-12-10", detail: "12/10 10:00 时段已过 · 需先解锁" });
  expect(risks[2].label).toBe("时长不足");
  expect(risks[3].label).toBe("晚于截止");
});

test("仅关联交付的目标区分待核对、已通过、全部取消和逾期，全部通过仍由本人核验", () => {
  const delivery = { expected: 2, received: 2, accepted: 1, overdue: 0 };
  const { goals } = homePlanning(null, [
    goal(1, { deliveries: [1, 2], collaboration: delivery }),
    goal(2, { deliveries: [3, 4], collaboration: { ...delivery, accepted: 2 } }),
    goal(3, { deliveries: [5], collaboration: { expected: 0, received: 0, accepted: 0, overdue: 0 } }),
    goal(4, { deliveries: [6, 7], collaboration: { ...delivery, received: 1, overdue: 1 } }),
  ], today, now);
  expect(goals[0]).toMatchObject({ key: "goal-4", tone: "danger", actionable: true });
  expect(goals[0].detail).toContain("交付逾期 1 项");
  expect(goals[1]).toMatchObject({ detail: "待核对 1 项 · 已收 2/2 · 通过 1/2", actionable: true });
  expect(goals[2].detail).toContain("待核验成果");
  expect(goals[3]).toMatchObject({ detail: "暂无有效交付", actionable: false });
});

test("规划未返回或已跨日，不推断关联待办已全部完成，不展现旧提醒", () => {
  const linked = goal(1, { tasks: [2] });
  for (const source of [null, { ...plan([task(1, { dueDate: today })]), today: "2026-12-17" }]) {
    const result = homePlanning(source, [linked], today, now);
    expect(result.risks).toEqual([]);
    expect(result.goals[0]).toMatchObject({ detail: "待办进度未知", actionable: false });
  }
  expect(homePlanning(plan(), [linked], today, now).goals[0].detail).toBe("待核验成果 · 待办 1/1");
});

test("下一步按规划顺序跳过被阻塞项，子目标进度和待办进度分开", () => {
  const data = plan([task(3, { blockedBy: [2] }), task(2), task(1)]);
  const { goals } = homePlanning(data, [
    goal(1, { ...period("month", today), tasks: [1, 2, 3, 4] }),
    goal(2, { parent: 1, status: "done" }),
    goal(3, { parent: 1, tasks: [3] }),
  ], today, now);
  expect(goals[0]).toMatchObject({ label: "周目标", actionable: true, href: "#/goals?focus=3" });
  expect(goals[0].detail).toContain("等待前置");
  expect(goals[1]).toMatchObject({ detail: "子目标 1/2 · 待办 1/4 · 下一步 核对 2", actionable: false });
});

test("纳入各周期和未结转的过期目标，排除未来、已结转、暂停、已达成", () => {
  const { goals } = homePlanning(null, [
    goal(1, period("year", today)), goal(2, period("month", today)), goal(3, period("quarter", today)),
    goal(4, period("week", "2026-12-11")), goal(5, { carriedFrom: 4 }),
    goal(6, period("week", "2026-12-04")), goal(7, period("week", "2026-12-21")),
    goal(8, { status: "paused" }), goal(9, { status: "done" }),
  ], today, now);
  expect(goals.map((row) => row.key)).toEqual(["goal-6", "goal-5", "goal-1", "goal-2", "goal-3"]);
  expect(goals[0]).toMatchObject({ detail: "12/06 已到期", actionable: true, tone: "danger" });
});

test("远期阻塞、未估时、已顺延的时段不催办，硬截止仍保留", () => {
  const data = plan([
    task(1, { blockedBy: [9], dueDate: "2026-12-22" }),
    task(2, { plannedDate: "2026-12-22", slot: slot() }),
    task(3, { minutes: null, dueDate: "2026-12-20" }),
    task(4, { dueDate: "2026-12-17", plannedDate: "2026-12-22", slot: slot() }),
    task(5, { blockedBy: [9] }),
  ], [forecast(1, "blocked"), forecast(3, "estimate")]);
  const result = homePlanning(data, [goal(1, { ...period("month", today), tasks: [1] })], today, now);
  expect(result.risks.map((row) => row.key)).toEqual(["task-4"]);
  expect(result.goals[0]).toMatchObject({ actionable: false, tone: "muted" });
});
