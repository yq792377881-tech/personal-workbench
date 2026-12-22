import { describe, expect, test } from "vitest";
import type { Task } from "../types";
import type { Delivery } from "../collaboration/api";
import { period, periodText, validDate, validParent, progress, lineage, extendsPastGoal, type Goal } from "./model";

const month: Goal = {
  id: 1,
  title: "核对金额",
  outcome: "标记差额",
  result: "",
  revision: 1,
  parent: null,
  carriedFrom: null,
  tasks: [],
  matters: [],
  status: "active",
  ...period("month", "2026-12-05"),
};
describe("目标周期和依据", () => {
  test("跨年周两侧的月份都可以作为上级", () => {
    const week = period("week", "2027-01-03");
    expect(periodText(week)).toBe("2026/12/28 – 2027/1/3");
    expect(validParent(month, week)).toBe(true);
    expect(validParent(period("month", "2027-01-01"), week)).toBe(true);
    expect(validParent(period("month", "2027-02-01"), week)).toBe(false);
    expect(validParent(week, week)).toBe(false);
  });
  test("自然季度和闰月按真实日历切分", () => {
    expect(period("quarter", "2024-02-29")).toEqual({
      span: "quarter",
      start: "2024-01-01",
      end: "2024-03-31",
    });
    expect(period("month", "2024-02-07").end).toBe("2024-02-29");
    expect(validDate("2025-02-29")).toBe(false);
    expect(validDate(null)).toBe(false);
  });
  test("任务完成后仍需本人核验，不重复汇总下级待办", () => {
    const goal = { ...month, tasks: [1] };
    const tasks = new Map([[1, { id: 1, status: "done" } as Task]]);
    const child = { ...month, id: 2, parent: 1, tasks: [1], ...period("week", "2026-12-15") };
    expect(progress(goal, [goal, child], tasks).summary).toBe("子目标 0/1 · 待办 1/1");
    expect(progress(goal, [goal], tasks).prompt).toBe("待核验成果");
    expect(progress(month, [month], tasks).prompt).toBe("尚未拆解");
    expect(lineage(child, [child, goal])).toEqual([goal]);
  });
  test("协作交付独立计数，不因待办完成而提示核验，不汇总下级重复交付", () => {
    const goal = {
      ...month, tasks: [1], deliveries: [1, 2, 3],
      collaboration: { expected: 3, received: 2, accepted: 1, overdue: 1 },
    };
    const child = { ...goal, id: 2, parent: 1, status: "done" as const };
    const tasks = new Map([[1, { id: 1, status: "done" } as Task]]);
    const { summary, prompt } = progress(goal, [goal, child], tasks);
    expect(summary).toBe("子目标 1/1 · 个人待办 1/1 · 协作交付已通过 1/3 · 1 项逾期");
    expect(prompt).toBe("");
    const accepted = { ...goal, collaboration: { expected: 3, received: 3, accepted: 3, overdue: 0 } };
    expect(progress(accepted, [], tasks).prompt).toBe("待核验成果");
    const cancelled = { ...goal, tasks: [], collaboration: { expected: 0, received: 0, accepted: 0, overdue: 0 } };
    expect(progress(cancelled, [], tasks)).toMatchObject({ prompt: "", summary: "暂无有效交付" });
  });
  test("跨期只看未结交付的当前截止，日期未知和已结项不提示", () => {
    const row = { dueDate: "2027-01-01", status: "waiting" } as Delivery;
    expect(extendsPastGoal(row, month)).toBe(true);
    expect(extendsPastGoal({ ...row, dueDate: month.end }, month)).toBe(false);
    expect(extendsPastGoal({ ...row, dueDate: null }, month)).toBe(false);
    expect(extendsPastGoal({ ...row, status: "accepted" }, month)).toBe(false);
    expect(extendsPastGoal({ ...row, status: "cancelled" }, month)).toBe(false);
  });
});

describe("核验成果的进度口径", () => {
  const goal = {
    ...month, tasks: [1], deliveries: [8, 9, 10],
    collaboration: { expected: 2, received: 2, accepted: 1, overdue: 0 },
  };
  const child = { ...month, id: 2, parent: goal.id, tasks: [3], status: "paused" as const };
  const tasks = new Map([[1, { id: 1, status: "done" } as Task]]);

  test("暂停子目标仍在分母内，已收待核对不计通过，取消的交付不计入", () => {
    expect(progress(goal, [goal, child], tasks).metrics).toEqual([
      { label: "子目标达成", count: 0, total: 1 },
      { label: "待办完成", count: 1, total: 1 },
      { label: "交付通过", count: 1, total: 2 },
    ]);
  });

  test("没有有效关联、无法读取待办或交付时，不生成虚假的完成比例或待核验提示", () => {
    const cancelled = { ...goal, tasks: [], collaboration: { expected: 0, received: 0, accepted: 0, overdue: 0 } };
    expect(progress(cancelled, [], tasks).metrics).toEqual([]);
    const noTasks = progress({ ...month, tasks: [1, 2] }, [], tasks);
    expect(noTasks).toMatchObject({ summary: "待办进度未知", metrics: [], prompt: "", unknown: true });
    const noDeliveries = progress({ ...goal, collaboration: undefined }, [], tasks);
    expect(noDeliveries).toMatchObject({ prompt: "", unknown: true });
    expect(noDeliveries.metrics).toEqual([{ label: "待办完成", count: 1, total: 1 }]);
  });
});
