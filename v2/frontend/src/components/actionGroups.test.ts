import { expect, test } from "vitest";
import { actionGroups, pausedSteps } from "./actionGroups";
import type { Task } from "../types";
import type { Brief } from "../brief/model";
import type { WorkItem, Slot } from "../planning/api";

const today = "2026-12-17";
const matter = { id: 6, number: 6, title: "交接" };
function task(id: number, patch: Partial<Task> = {}): Task {
  return {
    id,
    number: id,
    title: "任务" + id,
    status: "todo",
    priority: "medium",
    matter: null,
    dueDate: null,
    notes: "",
    repeat: "none",
    doneAt: null,
    createdAt: "",
    updatedAt: "",
    ...patch,
  };
}
const tasks = [
  task(1, { dueDate: today, matter }),
  task(2, { dueDate: "2026-12-16", priority: "high" }),
  task(3, { matter }),
  task(4, { status: "done", dueDate: today }),
  task(5, { dueDate: "2026-12-20", priority: "low" }),
  task(6, { prerequisites: [task(2)] }),
];
const slot: Slot = {
  date: today,
  id: 1,
  start: "09:00",
  end: "10:00",
  locked: false,
  done: false,
  taskId: 1,
  title: "工作",
};
const plan = {
  today,
  tasks: tasks.map((t): WorkItem => ({ ...t, slot: null, risk: "", latest: null, minutes: 30 })),
};
plan.tasks[0].slot = slot;
plan.tasks[2].slot = { ...slot, taskId: 3, locked: true };
plan.tasks[2].goals = [{ id: 3, title: "本周" }];
plan.tasks[4].slot = { ...slot, taskId: 5, start: "13:00", end: "14:00" };
plan.tasks[4].blockedBy = [2];
const paused = new Map([
  [3, "第一步"],
  [4, "做完了"],
  [1, "第二步"],
]);
const ids = (list: Task[]) => list.map((t) => t.id);

test("今天要做合并今日排期、逾期和今日到期，去掉完成项和重复命中", () => {
  const { groups } = actionGroups(tasks, plan, "11:00", "all", "default", paused);
  expect(ids(groups.day)).toEqual([1, 2, 3, 5]);
  expect(ids(groups.today)).toEqual([1]);
  expect(ids(groups.paused)).toEqual([3, 1]);
});

test("待安排包含已经过时的未锁定时段，两种前置来源都会阻止安排", () => {
  const { groups } = actionGroups(tasks, plan, "10:00", "all", "default", paused);
  expect(ids(groups.ready)).toEqual([1, 2]);
  expect(ids(groups.blocked)).toEqual([5, 6]);
  expect(ids(actionGroups(tasks, plan, "09:59", "all", "default", paused).groups.ready)).toEqual([2]);
});

test("限定事项后，计数与排序使用同一范围，仍可切换到未关联的工作", () => {
  const { groups, matters } = actionGroups(tasks, plan, "10:00", 6, "weekly", paused);
  expect(ids(groups.day)).toEqual([3, 1]);
  expect(ids(groups.paused)).toEqual([3, 1]);
  expect(matters.get(6)).toBe("交接");
  const free = actionGroups(tasks, plan, "10:00", "none", "priority", paused);
  expect(ids(free.groups.open)).toEqual([2, 6, 5]);
  expect(ids(free.groups.paused)).toEqual([]);
});

test("新建的一批仅在全部分组临时置顶，忽略重复和已完成的编号", () => {
  const { groups } = actionGroups(tasks, plan, "10:00", "all", "priority", paused, [5, 5, 3, 4, 100]);
  expect(ids(groups.open)).toEqual([5, 3, 2, 1, 6]);
  expect(ids(groups.day)).toEqual([2, 1, 3, 5]);
  expect(ids(tasks)).toEqual([1, 2, 3, 4, 5, 6]);
});

test("旧版简报合并本页新进度，升级后以服务端当前暂停记录为准", () => {
  const old: Brief = {
    today,
    yesterday: "2026-12-16",
    carry: [
      { task: 1, reason: "昨日到期", next: "核对" },
      { task: 2, reason: "昨日到期", next: "" },
    ],
    followUps: [],
    stale: [],
    staleDays: 7,
  };
  const changed = new Map([
    [2, "上次"],
    [3, "继续"],
  ]);
  expect([...pausedSteps(old, changed)]).toEqual([
    [3, "继续"],
    [1, "核对"],
  ]);
  expect([...pausedSteps({ ...old, paused: [] }, changed)]).toEqual([]);
  expect([...pausedSteps({ ...old, paused: [{ task: 5, next: "查明" }] }, changed)]).toEqual([[5, "查明"]]);
});
