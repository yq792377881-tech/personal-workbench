import { it, expect } from "vitest";
import { combine, sections, skipped, updateSkips, canPlan, readSkips, type Finding } from "./model";
import type { WorkItem } from "../planning/api";
const today = "2026-12-17";
const item: Finding = {
  task: 1,
  key: "blocker-1",
  stamp: "0123456789abcdef",
  kind: "blocker",
  missing: [],
  matter: 2,
  matterTitle: "交付",
  level: "suggestion",
  attention: null,
  delivery: null,
  detail: "依据",
  title: "核对",
  meeting: null,
  date: null,
  dueDate: null,
  affected: [],
};
const missed: Finding = { ...item, kind: "missed", key: "missed-1", level: "risk", stamp: "abcdef9876543210" };
it("同一待办合并为一条风险，交付与待办不串号", () => {
  const delivery: Finding = { ...item, kind: "delivery", key: "delivery-1", task: null, delivery: 1, level: "risk" };
  const rows = combine([missed, delivery, item]);
  expect(rows.length).toBe(2);
  expect(rows[0].record.kind).toBe("blocker");
  expect(rows[0].reasons.length).toBe(2);
  expect(sections([missed, delivery, item], {})).toEqual({ risk: rows, later: [], suggestion: [] });
  expect(sections([item, delivery], { "delivery-1": delivery.stamp })).toEqual({
    risk: [], suggestion: combine([item]), later: combine([delivery]),
  });
});
it("略过一项保留所有判断条件，任一变化即重新提示，可单独恢复", () => {
  const rows = [item, missed];
  const [group] = combine(rows);
  const skips = updateSkips(rows, {}, group, true);
  expect(skipped(group, skips)).toBe(true);
  expect(skipped(combine([item, { ...missed, stamp: "new" }])[0], skips)).toBe(false);
  expect(updateSkips(rows, skips, group, false)).toEqual({});
  const raw = JSON.stringify({ today, rows: skips });
  expect(readSkips(raw, today)).toEqual(skips);
  expect(raw).not.toContain("交付");
  expect(readSkips(raw, "2026-12-18")).toEqual({});
});
it("拒绝损坏与未知格式的本机偏好", () => {
  expect(readSkips("bad", today)).toEqual({});
  expect(
    readSkips(JSON.stringify({ today, rows: { "blocker-1": "明文", notes: item.stamp } }), today),
  ).toEqual({});
});
it("已安排、锁定、不满足前置时不引导试排", () => {
  const t = { id: 1, slot: null } as WorkItem;
  const check = (patch: Partial<WorkItem>) => canPlan(item, { ...t, ...patch }, today, "11:30");
  expect(check({})).toBe(true);
  expect(check({ blockedBy: [7] })).toBe(false);
  expect(check({ slot: { date: today, end: "12:00" } as WorkItem["slot"] })).toBe(false);
  expect(check({ slot: { date: "2026-12-10", locked: true } as WorkItem["slot"] })).toBe(false);
  expect(canPlan({ ...item, missing: [1] }, t, today, "09:00")).toBe(false);
});
