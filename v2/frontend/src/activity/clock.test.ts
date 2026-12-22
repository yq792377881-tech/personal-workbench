import { test, expect } from "vitest";
import { absolute, later, shanghai, dueKeys } from "./clock";

test("提醒按上海时间从月底跨到下月", () => {
  const now = Date.parse("2026-12-31T15:55:00Z");
  expect(later(now, 15)).toBe("2027-01-01T00:10");
  expect(later(now, "tomorrow")).toBe("2027-01-01T09:00");
  expect(absolute(shanghai(now))).toBe("2026-12-31T15:55:00.000Z");
});

test("无效日和空时间不可作为取消提醒请求", () => {
  for (const value of ["", "2026-02-29T08:00", "2026-13-01T12:00", "2027-01-01"])
    expect(absolute(value)).toBeNull();
});

test("仅返回已到的提醒，调时后的新版本不会沿用旧提醒标记", () => {
  const current = { at: "2026-12-17T16:30:00+08:00", taskId: 7, revision: 5 };
  expect(dueKeys([current], "2026-12-17T08:29:59Z")).toEqual([]);
  expect(dueKeys([current], "2026-12-17T08:30:00Z")).toEqual(["7-5"]);
  expect(dueKeys([{ ...current, revision: 6 }], "2026-12-17T08:31:00Z")).toEqual(["7-6"]);
});
