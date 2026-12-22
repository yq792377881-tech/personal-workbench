import { describe, expect, test } from "vitest";
import { minutes, visibleTasks, type Activity } from "./summary";
const base: Activity = {
  task: 1,
  matter: null,
  title: "核对",
  planned: 45,
  actual: null,
  delays: 1,
  dates: [],
  missing: true,
};
const data = [
  base,
  { ...base, matter: 3, task: 2, actual: 35, missing: false, delays: 2 },
  { ...base, task: null, matter: -1, missing: false, delays: 0 },
];
describe("投入明细", () => {
  test("未登记和真实零不同", () => {
    expect(minutes(null)).toBe("未登记");
    expect(minutes(0)).toBe("0 分钟");
    expect(minutes(143)).toBe("2 小时 23 分");
  });
  test("反复推迟从两次开始，筛选不改源数据", () => {
    expect(visibleTasks(data, "delays", undefined)).toEqual([data[1]]);
    expect(visibleTasks(data, "all", undefined)[0].task).toBe(2);
    expect(data[0]).toBe(base);
  });
  test("没有归属、已删除与缺失工时独立", () => {
    expect(visibleTasks(data, "all", null)).toEqual([base]);
    expect(visibleTasks(data, "missing", undefined)).toEqual([base]);
    expect(visibleTasks(data, "all", -1)).toEqual([data[2]]);
  });
});
