import { expect, test } from "vitest";
import { dayScale } from "./DayScale";
import type { PlanDay, Slot } from "../planning/api";

const day: PlanDay = {
  date: "2026-12-17",
  start: "09:00",
  end: "17:00",
  capacity: 480,
  free: 480,
  remaining: 480,
  slots: [],
};
const slot: Slot = {
  id: 1,
  date: day.date,
  title: "例会",
  start: "08:30",
  end: "10:00",
  locked: true,
  taskId: null,
  done: false,
};

test("未设置时段、休息日都不绘制占用条", () => {
  expect(dayScale({ ...day, start: null, end: null })).toBeNull();
  expect(dayScale({ ...day, end: day.start })).toBeNull();
});
test("占用条裁剪到工作时间，区分固定会议和已完成待办", () => {
  const slots = [
    slot,
    { ...slot, id: 2, taskId: 4, start: "15:00", end: "18:00", done: true },
    { ...slot, id: 3, start: "17:00", end: "17:15" },
  ];
  expect(dayScale({ ...day, slots }, "13:00")).toEqual({
    cursor: 50,
    bars: [
      { id: 1, left: 0, width: 12.5, fixed: true, done: false },
      { id: 2, left: 75, width: 25, fixed: false, done: true },
    ],
  });
});
test("只有今日有效工作时间显示游标，包含开始不含结束", () => {
  expect(dayScale(day)?.cursor).toBeNull();
  expect(dayScale(day, "08:59")?.cursor).toBeNull();
  expect(dayScale(day, "09:00")?.cursor).toBe(0);
  expect(dayScale(day, "17:00")?.cursor).toBeNull();
});
