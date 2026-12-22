import { act, useEffect, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { Planning, Slot, WorkItem } from "../planning/api";
import type { Task } from "../types";
import { DayFocus } from "./DayFocus";
import { focusOptions } from "./model";

vi.mock("antd", () => ({
  Modal: ({
    children,
    footer,
    open,
    afterClose,
  }: {
    children: ReactNode;
    footer: ReactNode;
    open: boolean;
    afterClose: () => void;
  }) => {
    useEffect(() => {
      if (!open) afterClose();
    }, [open]);
    return (
      <div role="dialog">
        {children}
        {footer}
      </div>
    );
  },
  Button: ({ children, onClick }: { children: ReactNode; onClick: () => void }) => (
    <button onClick={onClick}>{children}</button>
  ),
}));
vi.mock("../components/TaskDrawer", () => ({
  TaskDrawer: ({ task, onClose }: { task: Task | null; onClose: () => void }) =>
    task && (
      <button className="editor" onClick={onClose}>
        编辑 #{task.id}
      </button>
    ),
}));

const today = "2026-12-17";
const slot: Slot = {
  id: 1,
  date: today,
  title: "整理交接清单",
  taskId: 3,
  start: "16:00",
  end: "17:00",
  locked: false,
  done: false,
};
const before: WorkItem = {
  id: 7,
  title: "核对日期",
  minutes: 20,
  priority: "high",
  dueDate: today,
  slot: null,
  risk: "",
  latest: null,
};
const plan: Planning = {
  today,
  tasks: [before, { ...before, id: 3, title: slot.title, slot, blockedBy: [7] }],
  days: [
    { date: today, slots: [slot], start: "09:00", end: "18:00", capacity: 540, free: 480, remaining: 60 },
  ],
  revision: "test",
  canUndo: false,
  forecast: { items: [], days: [] },
};

const fetchMock = vi.fn<typeof fetch>();
const container = document.createElement("div");
let root: ReturnType<typeof createRoot>;
beforeEach(async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("fetch", fetchMock);
  document.body.append(container);
  root = createRoot(container);
  await act(async () =>
    root.render(
      <DayFocus
        plan={plan}
        upcoming={[slot]}
        now="16:30"
        waiting={new Set([3])}
        options={focusOptions(plan.tasks, [7], [{ from: "17:00", to: "18:00", length: 60 }])}
        message=""
        longest={60}
        missing={0}
        onHours={vi.fn()}
        onApplied={vi.fn()}
      />,
    ),
  );
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  fetchMock.mockReset();
  vi.unstubAllGlobals();
});

function click(selector: string) {
  return act(async () => container.querySelector<HTMLButtonElement>(selector)!.click());
}

test("当前工作列出未完成前置，建议标出受影响的待办和原时段", () => {
  expect(container.querySelector(".focus-now")?.textContent).toContain("还需先完成「核对日期」");
  expect(container.querySelector(".focus-choice")?.textContent).toContain(
    "原定 16:00–17:00 的「整理交接清单」需重排",
  );
  expect(container.querySelector(".focus-when")?.textContent).toContain("17:00–17:20");
  expect(container.querySelector('a[href*="/tasks"]')).toBeNull();
});

test("原地核对前置，读取失败可重试，关闭前置详情后仍能返回原入口", async () => {
  fetchMock
    .mockResolvedValueOnce(new Response(null, { status: 503 }))
    .mockResolvedValueOnce(Response.json({ id: 7, title: "核对日期" }));
  await click(".focus-wait");
  expect(container.querySelector('[role="dialog"]')?.textContent).toContain("尚未安排");
  expect(fetchMock).not.toHaveBeenCalled();
  await click(".today-prerequisites button");
  expect(container.querySelector('[role="alert"]')?.textContent).toContain("重试");
  await click(".today-prerequisites button");
  expect(fetchMock.mock.calls.map(([url, options]) => [url, options?.method ?? "GET"])).toEqual([
    ["/api/tasks/7/", "GET"],
    ["/api/tasks/7/", "GET"],
  ]);
  expect(container.querySelector(".editor")?.textContent).toBe("编辑 #7");
  await click(".editor");
  expect(container.querySelector(".today-prerequisites")).not.toBeNull();
  await click('[role="dialog"] > button');
  expect(container.querySelector('[role="dialog"]')).toBeNull();
  expect(document.activeElement).toBe(container.querySelector(".focus-wait"));
});
