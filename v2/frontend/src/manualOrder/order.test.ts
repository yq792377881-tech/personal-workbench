import { afterEach, expect, test, vi } from "vitest";
import { activeOrder, moveVisible, orderKey, readOrder, saveOrder } from "./order";

afterEach(() => {
  vi.unstubAllGlobals();
});

test("只换筛选可见位置，未展开或被隐藏的任务保持原位，向上和向下都可还原", () => {
  const full = [1, 2, 3, 4, 5, 6, 7];
  const filtered = [1, 4, 6];
  const next = moveVisible(full, filtered, 1, 6);
  expect(next).toEqual([4, 2, 3, 6, 5, 1, 7]);
  expect(moveVisible(next, [4, 6, 1], 1, 4)).toEqual(full);
  expect(moveVisible(full, filtered, 1, 2)).toBe(full);
  expect(moveVisible(full, filtered, 2, 4)).toBe(full);
  expect(moveVisible(full, filtered, 4, 4)).toBe(full);
  expect(filtered).toEqual([1, 4, 6]);
});

test("恢复活动排序时去除旧编号，新任务不影响已有顺序，刚手动移动的不会重新置顶", () => {
  expect(activeOrder([1, 2, 3, 4], [], [3, 3])).toEqual([3, 1, 2, 4]);
  expect(activeOrder([1, 2, 3, 4], [4, 1, 99, 1], [1, 3])).toEqual([3, 4, 1, 2]);
});

test("路径、演示与日常隔离，存储损坏时安全降级，未确认环境不读取", () => {
  const store = new Map<string, string>();
  const getItem = vi.fn((key: string) => store.get(key) ?? null);
  vi.stubGlobal("localStorage", {
    getItem,
    setItem: (key: string, value: string) => store.set(key, value),
    removeItem: (key: string) => store.delete(key),
  });
  expect(readOrder(orderKey(undefined)).warning).toContain("暂时无法确认");
  expect(getItem).not.toHaveBeenCalled();
  const key = orderKey(false, "/")!;
  saveOrder(key, [2, 1]);
  expect(readOrder(orderKey(true, "/")).ids).toEqual([]);
  expect(readOrder(orderKey(false, "/other")).ids).toEqual([]);
  expect(readOrder(key).ids).toEqual([2, 1]);
  store.set(key, '[7,"7",-1,0,null,7,1.3,99999999999999999]');
  expect(readOrder(key).ids).toEqual([7]);
  store.set(key, "[");
  expect(readOrder(key).warning).toContain("无法读取");
  expect(store.get(key)).toBe("[");
  saveOrder(key, []);
  expect(store.has(key)).toBe(false);
});
