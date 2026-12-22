import { expect, test, vi, afterEach } from "vitest";
import { request } from "../api";
import type { Task } from "../types";
import { applyEdits, changesFor } from "./edits";
vi.mock("../api", () => ({ request: vi.fn() }));
const first = { id: 7, updatedAt: "a", matter: null, priority: "low", dueDate: "2026-12-17" } as Task;
const second = {
  ...first,
  id: 11,
  updatedAt: "b",
  priority: "high",
  matter: { id: 5, title: "交接", number: 5 },
} as Task;
afterEach(() => {
  vi.resetAllMocks();
});
test("空值和不修改分开处理", () => {
  expect(changesFor(second, { matterId: null, priority: "high" })).toEqual({
    changes: { matterId: null },
    before: { matterId: 5 },
  });
  expect(changesFor(first, { dueDate: null, matterId: null })).toEqual({
    changes: { dueDate: null },
    before: { dueDate: first.dueDate },
  });
});
test("全部相同不发送请求", async () => {
  expect(await applyEdits([first], { priority: "low" })).toBeNull();
  expect(request).not.toHaveBeenCalled();
});
test("按任务编号还原各自的旧值和新版本，透传撤销凭据", async () => {
  vi.mocked(request).mockResolvedValueOnce({
    results: [
      { id: 11, updatedAt: "new-b" },
      { id: 7, updatedAt: "new-a" },
    ],
    undoToken: "sample",
  });
  const action = await applyEdits([first, second], { matterId: null, priority: "high" });
  expect(action?.count).toBe(2);
  const body = (i: number) => JSON.parse(vi.mocked(request).mock.calls[i][1]?.body as string);
  expect(body(0)).toEqual({
    items: [
      { id: 7, updatedAt: "a", changes: { priority: "high" } },
      { id: 11, updatedAt: "b", changes: { matterId: null } },
    ],
  });
  await action!.undo();
  expect(body(1)).toEqual({
    undoToken: "sample",
    items: [
      { id: 11, updatedAt: "new-b", changes: { matterId: 5 } },
      { id: 7, updatedAt: "new-a", changes: { priority: "low" } },
    ],
  });
});
