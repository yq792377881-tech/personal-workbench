import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import type { Task, TaskRef } from "../types";
import { readiness, selectionChange, type Relations } from "./model";
import { TaskDependencies } from "./TaskDependencies";

const first: TaskRef = { id: 1, title: "交接清单", status: "done", dueDate: "2026-12-17" };
const second: TaskRef = { ...first, id: 2, status: "doing" };
const last: TaskRef = { ...first, id: 3, status: "todo", title: "下一项" };
const data: Relations = {
  id: 4,
  status: "todo",
  revision: "a",
  prerequisites: [first, second],
  dependents: [last],
  options: [first, second],
};

it("区分可并行、未解锁、前置满足和已完成", () => {
  expect(readiness("todo", [])).toBe("无前置，可并行");
  expect(readiness("todo", [first, second])).toBe("还有 1 项前置未完成");
  expect(readiness("todo", [first])).toBe("前置全部就绪");
  expect(readiness("done", [first])).toBe("本项已完成");
});

it("同名待办按编号核对，改顺序不保存，清空或替换均显示差异", () => {
  expect(selectionChange(data, [2, 1]).changed).toBe(false);
  expect(selectionChange(data, [])).toEqual({
    added: [],
    removed: [first, second],
    selected: [],
    changed: true,
  });
  expect(selectionChange({ ...data, prerequisites: [second] }, [1])).toEqual({
    added: [first],
    removed: [second],
    selected: [first],
    changed: true,
  });
});

it("仅展开后获取关系，正文有改动时保留当前页，刷新后已完成任务只读", async () => {
  const load = vi
    .fn()
    .mockResolvedValueOnce(Response.json(data))
    .mockResolvedValueOnce(Response.json({ ...data, status: "done", prerequisites: [first] }));
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("fetch", load);
  const holder = document.createElement("div");
  const root = createRoot(holder);
  const task: Task = {
    ...last,
    id: 4,
    number: 4,
    priority: "medium",
    matter: null,
    repeat: "none",
    notes: "",
    doneAt: null,
    createdAt: "",
    updatedAt: "",
    prerequisites: data.prerequisites,
  };
  try {
    await act(async () => root.render(<TaskDependencies task={task} dirty />));
    expect(load).not.toHaveBeenCalled();
    expect(holder.textContent).toContain("1 项前置未完成");
    const toggle = holder.querySelector("button")!;
    await act(async () => toggle.click());
    expect(load).toHaveBeenCalledExactlyOnceWith("/api/tasks/4/dependencies/", expect.anything());
    expect(holder.textContent).toContain("设置前置");
    expect(holder.textContent).toContain("后续待办 · 1");
    for (const id of [1, 2, 3])
      expect(holder.querySelector('a[href="#/tasks?links=1&focus=' + id + '"]')?.getAttribute("target")).toBe(
        "_blank",
      );
    await act(async () => toggle.click());
    await act(async () => toggle.click());
    expect(holder.textContent).not.toContain("设置前置");
    expect(holder.textContent).toContain("已完成的待办不能修改前置");
  } finally {
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
  }
});
