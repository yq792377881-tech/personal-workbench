import { describe, expect, test } from "vitest";
import type { TimeData, TimeEntry } from "./api";
import { checkInterval, clock, minutes } from "./interval";

const today = "2026-12-16";
const row: TimeEntry = {
  id: 17,
  task: 1,
  day: today,
  start: 540,
  end: 600,
  note: "核实口径",
  title: "核对",
  revision: 1,
};
const data: TimeData = { today, now: "10:30", entries: [row] };
const input = { task: 3, day: today, start: "10:00", end: "10:30", note: "  实际登记  " };

describe("实际工时的前端核对", () => {
  test("可输入小时分钟或连写数字，24:00 只能结束", () => {
    expect(minutes("9:05")).toBe(545);
    expect(minutes("09：05")).toBe(545);
    expect(minutes("905")).toBe(545);
    expect(minutes("0905")).toBe(545);
    expect(minutes("00:00")).toBe(0);
    expect(minutes("24:00", true)).toBe(1440);
    expect(minutes("24:00")).toBeNull();
    for (const s of ["", "09", "9:6", "12:60", "9:00:15", "-1:00", "24:01", "25:00", "12.00"])
      expect(minutes(s, true)).toBeNull();
    for (let i = 0; i <= 1440; i++) expect(minutes(clock(i), true)).toBe(i);
  });
  test("相邻记录、当前整分及前日午夜边界可登记", () => {
    expect(checkInterval(input, data).fields).toEqual({ ...input, start: 600, end: 630, note: "实际登记" });
    expect(checkInterval({ ...input, start: "8:30", end: "9:00" }, data).fields?.end).toBe(540);
    expect(
      checkInterval({ ...input, day: "2026-12-15", start: "23:59", end: "24:00" }, data).fields?.end,
    ).toBe(1440);
  });
  test("空时间、零时长、跨午夜、未来时间和无效日期均不能登记", () => {
    for (const fields of [
      { start: "" },
      { end: "" },
      { start: "10:30" },
      { start: "23:30", end: "00:30" },
      { day: "2026-12-17" },
      { day: "2026-02-29" },
      { day: "1899-01-01" },
      { end: "10:31" },
      { end: "24:00" },
      { task: null },
    ]) {
      expect(checkInterval({ ...input, ...fields }, data).error).toBeTruthy();
    }
  });
  test("跨任务重叠必须拦截，不泄露另一条备注", () => {
    for (const [start, end] of [
      ["8:50", "9:01"],
      ["9:59", "10:00"],
      ["9:30", "10:20"],
      ["9:00", "10:00"],
      ["8:00", "10:30"],
    ]) {
      const result = checkInterval({ ...input, start, end }, data);
      expect(result.error).toContain("#17");
      expect(result.error).not.toContain(row.note);
    }
    expect(checkInterval({ ...input, start: "9:30", day: "2026-12-15" }, data).fields).toBeTruthy();
  });
  test("完全相同重试允许向后端确认，不能用新备注覆盖旧记录", () => {
    const same = { ...input, start: "9:00", end: "10:00", task: 1, note: row.note };
    expect(checkInterval(same, data).fields).toBeTruthy();
    expect(checkInterval({ ...same, note: "新内容" }, data).error).toContain("重叠");
  });
  test("修正时允许覆盖自身，但不可换待办或忽略版本变化", () => {
    const edit = { ...input, start: "9:15", task: 1 };
    expect(checkInterval(edit, data, row).fields).toBeTruthy();
    expect(checkInterval(input, data, row).error).toBeTruthy();
    expect(checkInterval(edit, data, { ...row, revision: 2 }).error).toContain("变更");
    expect(checkInterval(edit, { ...data, entries: [] }, row).error).toContain("删除");
    const orphan = { ...row, task: null };
    expect(
      checkInterval({ ...edit, task: null }, { ...data, entries: [orphan] }, orphan).fields?.task,
    ).toBeNull();
  });
});
