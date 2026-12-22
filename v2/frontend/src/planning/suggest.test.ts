import { describe, expect, test } from "vitest";
import type { WorkItem } from "./api";
import { pickedIds, selectionForView, suggestedIds } from "./suggest";

const today = "2026-12-16";

function task(id: number, fields: Partial<WorkItem> = {}): WorkItem {
  return {
    id,
    title: "核对",
    dueDate: null,
    priority: "medium",
    minutes: 60,
    slot: null,
    risk: "",
    latest: null,
    ...fields,
  };
}

describe("今日预选", () => {
  const goals = [{ id: 1, title: "核对月结" }];

  test("周目标在相同截止日和优先级时优先，不抢占更紧急或重要的待办", () => {
    const work = [task(1), task(2, { goals }), task(3, { priority: "high" }), task(4, { dueDate: today })];
    expect(suggestedIds(work, today, "10:00")).toEqual([4, 3, 2]);
    expect(
      suggestedIds([task(1, { dueDate: today }), task(2, { dueDate: today, goals })], today, "10:00"),
    ).toEqual([2, 1]);
    expect(suggestedIds([task(1, { dueDate: "2026-12-17" }), task(2, { goals })], today, "10:00")).toEqual([
      1, 2,
    ]);
  });

  test("筛选周目标时隐藏的已选项不参与建议和预览，切回全部可恢复", () => {
    const work = [task(1), task(2, { goals }), task(3, { goals: [] })];
    const selected = [1, 2, 7];
    const filtered = selectionForView(work, selected, true);
    expect(filtered.visible.map((t) => t.id)).toEqual([2]);
    expect(filtered.chosen.map((t) => t.id)).toEqual([2]);
    expect(filtered.excluded).toEqual([1]);
    const all = selectionForView(work, selected, false);
    expect(all.chosen.map((t) => t.id)).toEqual([1, 2]);
    expect(all.excluded).toEqual([]);
  });

  test("改排入口只预选有效的未锁定待办，保留已有安排和待估时项", () => {
    const slot = {
      id: 1,
      date: today,
      taskId: 7,
      title: "核对",
      start: "09:00",
      end: "10:00",
      locked: false,
      done: false,
    };
    const tasks = [
      task(3, { minutes: null }),
      task(4, { slot: { ...slot, locked: true } }),
      task(7, { slot }),
      task(8),
    ];
    expect(pickedIds(tasks, "3,7,3,4,5,8.0,hello")).toEqual([3, 7]);
  });

  test("先排已到期的承诺，再按重要度挑选，保留原表顺序", () => {
    const tasks = [
      task(1, { dueDate: "2026-12-17" }),
      task(2, { priority: "high" }),
      task(3, { priority: "low", dueDate: today }),
      task(4, { dueDate: "2026-12-15" }),
    ];
    expect(suggestedIds(tasks, today, "10:00")).toEqual([4, 3, 2]);
    expect(tasks.map((t) => t.id)).toEqual([1, 2, 3, 4]);
  });

  test("只预选未排或已过原时段、未锁定、已估时的工作", () => {
    const slot = {
      id: 1,
      date: today,
      taskId: 1,
      title: "核对",
      start: "09:00",
      end: "10:00",
      locked: false,
      done: false,
    };
    const tasks = [
      task(1, { slot }),
      task(2, { slot: { ...slot, locked: true } }),
      task(3, { slot: { ...slot, end: "10:30" } }),
      task(4, { slot: { ...slot, done: true } }),
      task(5, { slot: { ...slot, date: "2026-12-17" } }),
      task(6, { minutes: null }),
      task(7, { slot: { ...slot, date: "2026-12-15" } }),
    ];
    expect(suggestedIds(tasks, today, "10:00")).toEqual([1, 7]);
  });
});

test("前置未完成时，急事建议、手选、周目标和外部预选都排除，全部完成后可排", () => {
  const waiting = task(3, { dueDate: today, blockedBy: [1], goals: [{ id: 1, title: "交接" }] });
  const items = [task(1), waiting];
  expect(suggestedIds(items, today, "10:00")).toEqual([1]);
  expect(pickedIds(items, "1,3")).toEqual([1]);
  expect(selectionForView(items, [1, 3], false).chosen).toEqual([items[0]]);
  expect(selectionForView(items, [1, 3], true).chosen).toEqual([]);
  expect(suggestedIds([{ ...waiting, blockedBy: [] }], today, "10:00")).toEqual([3]);
});
