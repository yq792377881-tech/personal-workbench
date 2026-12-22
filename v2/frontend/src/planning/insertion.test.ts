import { expect, test } from "vitest";
import type { PlanDay, Planning, Slot, WorkItem } from "./api";
import {
  affectedDependents,
  asClock,
  asMinute,
  canInsert,
  dropTime,
  freeOptions,
  insertLimit,
} from "./insertion";

const today = "2026-12-16";
const tomorrow = "2026-12-17";
const slot: Slot = {
  id: 1,
  taskId: 1,
  date: today,
  title: "原工作",
  start: "09:30",
  end: "10:30",
  locked: false,
  done: false,
};
const day: PlanDay = {
  date: today,
  start: "09:00",
  end: "11:00",
  capacity: 120,
  free: 60,
  remaining: 60,
  slots: [slot],
};
const task: WorkItem = {
  id: 2,
  title: "加急",
  minutes: 30,
  priority: "high",
  dueDate: today,
  plannedDate: null,
  slot: null,
  risk: "",
  latest: null,
};
const plan: Planning = {
  today,
  days: [day, { ...day, date: tomorrow, slots: [] }],
  canUndo: false,
  forecast: { items: [], days: [] },
  revision: "v",
  tasks: [task],
};

test("试排拖放按工作时段吸附，不会越过边界或跨过午夜", () => {
  expect(dropTime(day, 0.317)).toBe("09:40");
  expect(dropTime(day, -1)).toBe("09:00");
  expect(dropTime(day, 1)).toBe("10:59");
  expect(dropTime({ ...day, start: null }, 0.5)).toBeUndefined();
  expect(dropTime({ ...day, start: "00:00", end: "00:00" }, 0.2)).toBeUndefined();
  expect(asClock(asMinute("24:00"))).toBe("24:00");
});

test("保留完整时长和截止日，严守已锁定、已完成和未完成前置", () => {
  expect(canInsert(task)).toBe(true);
  for (const other of [
    { minutes: null },
    { slot: { ...slot, locked: true } },
    { slot: { ...slot, done: true } },
    { blockedBy: [1] },
  ]) {
    expect(canInsert({ ...task, ...other })).toBe(false);
  }
  expect(insertLimit(day, task, today, "09:01", "09:00")).toContain("已过");
  expect(insertLimit(day, task, today, "09:00", "10:30")).toBe("");
  expect(insertLimit(day, task, today, "09:00", "10:31")).toContain("放不下");
  expect(insertLimit(plan.days[1], task, today, "09:00", "09:45")).toContain("截止日");
});

test("替代空档不会挤占已有时段，已过期任务仍允许安排补做，禁止搬动当前工作", () => {
  expect(freeOptions(plan, task, "09:01")).toEqual([{ day: today, start: "10:30", end: "11:00" }]);
  expect(freeOptions(plan, { ...task, dueDate: "2026-12-15" }, "09:01")).toContainEqual({
    day: tomorrow,
    start: "09:00",
    end: "09:30",
  });
  expect(freeOptions(plan, { ...task, id: 1, slot }, "09:30")).toEqual([]);
  expect(insertLimit(day, { ...task, id: 1, slot }, today, "09:30", "10:30")).toContain("已开始");
});

test("顺延前置时提示后续工作，前后相接、已完成或无关任务无需提示", () => {
  const moves = [{ taskId: 2, title: "加急", date: today, start: "09:00", end: "09:30" }];
  const follower = { ...task, id: 1, slot, blockedBy: [2] };
  expect(affectedDependents([follower], moves)).toEqual([]);
  moves[0].end = "09:31";
  expect(
    affectedDependents(
      [task, follower, { ...follower, slot: { ...slot, done: true } }, { ...follower, blockedBy: [3] }],
      moves,
    ),
  ).toEqual([follower]);
});
