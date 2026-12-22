import { test, expect } from "vitest";
import {
  availability,
  dayGaps,
  dayComplete,
  dueForToday,
  earlierDependents,
  focusOptions,
  priorities,
  followUpLabel,
  type Brief,
} from "./model";
import type { PlanDay, Slot, WorkItem } from "../planning/api";

const today = "2026-12-16",
  yesterday = "2026-12-15";
const day: PlanDay = {
  date: today,
  start: "09:00",
  end: "18:00",
  free: null,
  capacity: null,
  remaining: null,
  slots: [],
};
const slot: Slot = {
  start: "10:00",
  end: "10:30",
  taskId: null,
  done: false,
  locked: true,
  title: "例会",
  id: 2,
  date: today,
};
const brief: Brief = {
  today,
  yesterday,
  carry: [{ task: 1, reason: "昨日到期", next: "核对" }],
  followUps: [],
  stale: [],
  staleDays: 7,
};
function task(id: number, fields: Partial<WorkItem> = {}): WorkItem {
  return {
    id,
    title: "交接",
    priority: "high",
    minutes: 45,
    dueDate: today,
    risk: "",
    slot: null,
    latest: null,
    ...fields,
  };
}

test("未设工作时段、休息、工作结束和排满分别提示", () => {
  expect(availability({ ...day, start: null, end: null }, "09:00").longest).toBeNull();
  expect(availability({ ...day, end: day.start }, "10:00").message).toContain("休息");
  expect(availability(day, "18:00").message).toContain("结束");
  expect(availability({ ...day, slots: [{ ...slot, end: "18:30" }] }, "11:00").message).toContain("排满");
});
test("从当前分钟开始，下一空档和最长空档可以不同，完成项仍占用时段", () => {
  const slots = [
    { ...slot, start: "11:00", end: "12:00", done: true, taskId: 2 },
    slot,
    { ...slot, start: "10:25", end: "10:45" },
  ];
  expect(availability({ ...day, slots }, "09:45")).toEqual({
    message: "下一段空闲 09:45–10:00，共 15 分钟",
    longest: 360,
  });
  expect(availability({ ...day, slots }, "10:00").message).toContain("10:45–11:00");
  expect(availability({ ...day, slots }, "08:00").message).toContain("09:00–10:00");
  expect(slots[0].start).toEqual("11:00");
});
test("相接占用没有空档，工作时间支持到 24:00", () => {
  const slots = [slot, { ...slot, start: "10:30", end: "12:00" }];
  expect(availability({ ...day, end: "24:00", slots }, "10:20")).toEqual({
    message: "下一段空闲 12:00–24:00，共 720 分钟",
    longest: 720,
  });
});
test("紧急、昨日遗留和建议共用一条待办，保留下一步，缺估时或锁定时不预选", () => {
  const { picks, rows, missing } = priorities(
    [
      task(4, { minutes: null }),
      task(1, { dueDate: yesterday }),
      task(2, { slot: { ...slot, taskId: 2 } }),
      task(3),
    ],
    brief,
    "11:00",
  );
  expect(picks).toEqual([1, 3]);
  expect(rows.map((r) => r.task.id)).toEqual([1, 3, 4, 2]);
  expect(rows[0].carry?.next).toEqual("核对");
  expect(missing).toBe(1);
});
test("保留将来的安排，原时段已过的可建议重排，最多三项", () => {
  const scheduled = { ...slot, locked: false, taskId: 1 };
  const work = [task(1, { slot: scheduled }), task(2), task(3), task(4), task(5)];
  expect(priorities(work, brief, "10:29").picks).toEqual([2, 3, 4]);
  expect(priorities(work, brief, "10:30").picks).toEqual([1, 2, 3]);
  expect(priorities([task(1, { slot: { ...scheduled, date: "2026-12-17" } })], brief, "13:00").picks).toEqual(
    [],
  );
});
test("缺回看日、交付截止和已结复查使用不同时间", () => {
  const item: Brief["followUps"][number] = {
    id: 7,
    title: "跟进",
    date: null,
    dueDate: yesterday,
    reviewDate: today,
    resolved: false,
    kind: "waiting",
    reason: "",
  };
  expect(followUpLabel(item, today)).toEqual("等反馈 · 未设回看日 · 12-15 截止");
  expect(followUpLabel({ ...item, resolved: true }, today)).toEqual("已结复查 · 今天");
});

test("等待前置的昨日遗留和到期项保留提醒，不进入建议或补估时数量", () => {
  const data = priorities(
    [task(1, { blockedBy: [4] }), task(2, { blockedBy: [4], minutes: null }), task(4)],
    brief,
    "10:00",
  );
  expect(data.picks).toEqual([4]);
  expect(data.missing).toBe(0);
  expect(data.rows.map((row) => [row.task.id, row.rank])).toEqual([
    [4, 1],
    [1, 0],
    [2, 0],
  ]);
  expect(data.rows[1].carry?.next).toBe("核对");
});

test("当前空档太短时明确下一段实际能放下的时刻，不会跨越固定占用", () => {
  const gaps = dayGaps({ ...day, slots: [slot] }, "09:50");
  const list = focusOptions([task(1), task(2, { minutes: 10 }), task(3, { minutes: 451 })], [1, 2, 3], gaps);
  expect(list.map((a) => a.time)).toEqual(["10:30–11:15", "09:50–10:00", null]);
});
test("预估仅统计可直接解锁的后续，多个前置未满足不计", () => {
  const tasks = [
    task(1),
    task(2, { blockedBy: [1] }),
    task(3, { blockedBy: [1, 4] }),
    task(4, { minutes: null }),
  ];
  const list = focusOptions(tasks, [1, 2, 3, 4], []);
  expect(list).toEqual([{ task: tasks[0], releases: 1, time: null, end: null }]);
});
test("检查未完成后续的原时段，排除首尾相接、未来、无时段及已完成项", () => {
  const follow = (id: number, fields: Partial<Slot>) =>
    task(id, { blockedBy: [1, 99], slot: { ...slot, taskId: id, ...fields } });
  const tasks = [
    task(1),
    follow(2, {}),
    follow(3, { done: true }),
    follow(4, { date: yesterday }),
    follow(5, { date: "2026-12-17" }),
    task(6, { blockedBy: [1] }),
    task(7, { blockedBy: [2], slot: { ...slot, taskId: 7 } }),
  ];
  const before = yesterday + " 10:00–10:30 的「交接」（已锁定）";
  expect(earlierDependents({ today, tasks }, 1, "10:00")).toEqual([before]);
  expect(earlierDependents({ today, tasks }, 1, "10:01")).toEqual([
    "10:00–10:30 的「交接」（已锁定）",
    before,
  ]);
});
test("分别比较每个候选，末班可以刚好到午夜，每项都不抢占空档", () => {
  const gaps = dayGaps({ ...day, end: "24:00" }, "23:15");
  expect(focusOptions([task(1), task(2)], [1, 2], gaps).map((a) => a.time)).toEqual([
    "23:15–24:00",
    "23:15–24:00",
  ]);
  expect(dayGaps({ ...day, start: null }, "09:30")).toEqual([]);
  expect(dayGaps({ ...day, start: "00:00", end: "00:00" }, "09:30")).toEqual([]);
});

test("收工按当天实际完成和全量未结记录判断，未来待办不自动补排", () => {
  const stats = { ...brief, carry: [], completedToday: 2 };
  const future = [task(4, { dueDate: "2026-12-17" }), task(5, { dueDate: null, plannedDate: "2026-12-18" })];
  expect(dayComplete([], { ...stats, completedToday: 0 })).toBe(false);
  expect(dayComplete(future, stats)).toBe(true);
  expect(priorities(future, { ...stats, completedToday: 0 }, "11:00").picks).toEqual([]);
  expect(dayComplete([...future, task(6)], stats)).toBe(false);
  expect(dayComplete([task(1, { dueDate: null, slot: { ...slot, done: true } })], stats)).toBe(true);
  expect(dayComplete([task(2, { dueDate: null, plannedDate: today })], stats)).toBe(false);
  expect(dayComplete([task(3, { dueDate: null, slot: { ...slot, date: yesterday } })], stats)).toBe(false);
  expect(dueForToday(task(7, { dueDate: null, plannedDate: yesterday, slot: { ...slot, date: "2026-12-18" } }), today)).toBe(false);
  expect(dueForToday(task(8, { dueDate: yesterday, plannedDate: "2026-12-18" }), today)).toBe(true);
});
