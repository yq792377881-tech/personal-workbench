import { act, useEffect, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, test, vi } from "vitest";
import { WorkbenchContext, type AntdMessage } from "../context";
import type { Planning, WorkItem } from "../planning/api";
import { QuickPlan } from "./QuickPlan";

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
      <>
        {children}
        {footer}
      </>
    );
  },
  Button: ({ children, onClick }: { children: ReactNode; onClick: () => void }) => (
    <button onClick={onClick}>{children}</button>
  ),
  Alert: ({ title, description }: { title: string; description?: ReactNode }) => (
    <div>
      {title}
      {description}
    </div>
  ),
}));

const today = "2026-12-17";
const task: WorkItem = {
  id: 7,
  title: "核对",
  dueDate: "2026-12-16",
  minutes: 20,
  priority: "high",
  risk: "",
  latest: null,
  slot: {
    id: 2,
    taskId: 7,
    title: "核对",
    date: "2026-12-10",
    start: "09:30",
    end: "09:50",
    locked: false,
    done: false,
  },
};
const plan: Planning = {
  today,
  revision: "original",
  tasks: [task],
  days: [],
  forecast: { items: [], days: [] },
  canUndo: false,
};
const move = { taskId: task.id, title: task.title, date: today, start: "10:30", end: "10:50" };
const saved = { ...plan, tasks: [{ ...task, slot: { ...task.slot, ...move } }] };
const proposal = { moves: [move], missed: [], forecastRevision: "forecast" };
const container = document.createElement("div");
let root: ReturnType<typeof createRoot>;
const fetchMock = vi.fn<typeof fetch>();

async function open(current = plan) {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("fetch", fetchMock);
  root = createRoot(container);
  const onApplied = vi.fn(),
    onClose = vi.fn();
  const context = {
    today: null,
    refresh: vi.fn(),
    openSearch: vi.fn(),
    focusCapture: vi.fn(),
    message: { success: vi.fn() } as unknown as AntdMessage,
  };
  await act(async () =>
    root.render(
      <WorkbenchContext.Provider value={context}>
        <QuickPlan plan={current} task={task} onApplied={onApplied} onClose={onClose} />
      </WorkbenchContext.Provider>,
    ),
  );
  return { onApplied, onClose, refresh: context.refresh };
}
function click(text: string) {
  const button = Array.from(container.querySelectorAll("button")).find((b) => b.textContent === text)!;
  return act(async () => button.click());
}
function body(index: number) {
  return JSON.parse(String(fetchMock.mock.calls[index][1]?.body));
}
afterEach(async () => {
  await act(async () => root.unmount());
  fetchMock.mockReset();
  vi.unstubAllGlobals();
});

test("仅在确认后提交这项预览，保留周预测校验码与原日程版本", async () => {
  fetchMock.mockResolvedValueOnce(Response.json(proposal)).mockResolvedValueOnce(Response.json(saved));
  const { onApplied, refresh } = await open();
  expect(fetchMock).toHaveBeenCalledTimes(1);
  expect(body(0)).toEqual({ action: "preview", revision: "original", day: today, ids: [7] });
  expect(container.textContent).toContain("不能一键撤销");
  expect(container.textContent).toContain("今天 10:30–10:50");
  await click("确认排入今天");
  expect(body(1)).toEqual({
    action: "apply",
    revision: "original",
    day: today,
    ids: [7],
    moves: [move],
    forecastRevision: "forecast",
  });
  expect(onApplied).toHaveBeenCalledOnce();
  expect(onApplied).toHaveBeenCalledWith({ id: 7, title: "核对", start: "10:30", end: "10:50" });
  expect(refresh).toHaveBeenCalledOnce();
});
test("回执没有对应时段时提示核对日程，不报告成功", async () => {
  fetchMock.mockResolvedValueOnce(Response.json(proposal)).mockResolvedValueOnce(Response.json(plan));
  const { onApplied, refresh } = await open();
  await click("确认排入今天");
  expect(onApplied).not.toHaveBeenCalled();
  expect(refresh).toHaveBeenCalledOnce();
  expect(container.textContent).toContain("重新读取日程核对");
  expect(container.textContent).not.toContain("确认排入今天");
});
test("按服务端预览时段提示先后冲突，取消保留原有安排", async () => {
  const follow = {
    ...task,
    id: 8,
    title: "交接清单",
    blockedBy: [7, 9],
    slot: { ...task.slot!, id: 3, taskId: 8, date: today, start: "09:30", end: "10:30" },
  };
  fetchMock.mockResolvedValueOnce(Response.json(proposal));
  const { onApplied, onClose } = await open({ ...plan, tasks: [task, follow] });
  expect(container.textContent).toContain("后续待办需另行重排");
  expect(container.textContent).toContain("09:30–10:30 的「交接清单」");
  await click("取消");
  expect(fetchMock).toHaveBeenCalledTimes(1);
  expect(onClose).toHaveBeenCalledOnce();
  expect(onApplied).not.toHaveBeenCalled();
});
test.each([
  { ...proposal, moves: [{ ...move, date: "2026-12-18" }] },
  { moves: [], missed: [{ title: "核对", reason: "缺少空档" }] },
])("未排入今天时不能直接保存", async (data) => {
  fetchMock.mockResolvedValueOnce(Response.json(data));
  const { onClose } = await open();
  expect(container.textContent).not.toContain("确认排入今天");
  expect(container.textContent).toContain("去完整规划");
  await click("取消");
  expect(onClose).toHaveBeenCalledOnce();
  expect(fetchMock).toHaveBeenCalledTimes(1);
});
test("确认冲突后重新读取日程，新前置未完成时阻止旧预览再次提交", async () => {
  fetchMock
    .mockResolvedValueOnce(Response.json(proposal))
    .mockResolvedValueOnce(Response.json({ detail: "排程已变" }, { status: 409 }))
    .mockResolvedValueOnce(Response.json({ ...plan, revision: "new", tasks: [{ ...task, blockedBy: [2] }] }));
  const { onApplied } = await open();
  await click("确认排入今天");
  expect(container.textContent).toContain("排程已变");
  await click("重新预览");
  expect(container.textContent).toContain("前置待办未完成");
  expect(container.textContent).not.toContain("确认排入今天");
  expect(fetchMock).toHaveBeenCalledTimes(3);
  expect(onApplied).not.toHaveBeenCalled();
});
