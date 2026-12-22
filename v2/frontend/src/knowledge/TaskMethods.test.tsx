import { act } from "react";
import { createRoot } from "react-dom/client";
import { App, ConfigProvider } from "antd";
import { expect, it, vi } from "vitest";
import { TaskDrawer } from "../components/TaskDrawer";
import type { Task } from "../types";
import { TaskMethods } from "./TaskMethods";

vi.mock("../context", () => ({ useWorkbench: () => ({ today: { date: "2026-12-17" } }) }));
vi.mock("../components/TaskEvidence", () => ({ TaskEvidence: () => null }));
vi.mock("../components/MatterPicker", () => ({ MatterPicker: () => null }));
vi.mock("../dependencies/TaskDependencies", () => ({ TaskDependencies: () => null }));

const match = {
  id: 9,
  title: "周会备忘",
  reason: "同一事项",
  date: "2026-12-11",
  method: "提前整理议程",
  applicability: "周会前",
  validation: "节约时间",
  validatedOn: "2026-12-14",
  reference: "[[例会]]",
  validity: "valid",
};

it("折叠只取数量，展开才读取方法与匹配原因，收起清屏且再次展开会刷新", async () => {
  const load = vi
    .fn()
    .mockResolvedValueOnce(Response.json({ count: 1 }))
    .mockResolvedValueOnce(Response.json({ items: [match] }))
    .mockResolvedValueOnce(Response.json({ count: 0 }))
    .mockResolvedValueOnce(Response.json({ items: [] }));
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("fetch", load);
  const container = document.createElement("div");
  const root = createRoot(container);
  try {
    await act(async () => root.render(<TaskMethods taskId={11} />));
    expect(load).toHaveBeenCalledExactlyOnceWith(
      "/api/tasks/11/methods/?summary=1",
      expect.not.objectContaining({ method: expect.anything() }),
    );
    const toggle = container.querySelector("button")!;
    expect(toggle.textContent).toContain("已验证 1 条");
    expect(container.textContent).not.toContain(match.reason);
    expect(container.textContent).not.toContain(match.method);
    await act(async () => toggle.click());
    expect(load).toHaveBeenNthCalledWith(
      2,
      "/api/tasks/11/methods/",
      expect.not.objectContaining({ method: expect.anything() }),
    );
    for (const text of [
      match.title,
      match.reason,
      match.method,
      match.applicability,
      match.validation,
      match.reference,
      match.validatedOn,
    ]) {
      expect(container.textContent).toContain(text);
    }
    expect(container.querySelector('a[href="#/review?focus=9"]')).toBeTruthy();
    expect(container.querySelector('a[href="#/templates?review=9"]')).toBeTruthy();
    await act(async () => toggle.click());
    expect(container.textContent).not.toContain(match.method);
    expect(toggle.textContent).toContain("已验证 0 条");
    expect(container.querySelector("a")).toBeNull();
    await act(async () => toggle.click());
    expect(load.mock.calls.map(([path]) => path)).toEqual([
      "/api/tasks/11/methods/?summary=1",
      "/api/tasks/11/methods/",
      "/api/tasks/11/methods/?summary=1",
      "/api/tasks/11/methods/",
    ]);
    expect(container.textContent).toContain("暂无匹配的方法");
  } finally {
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
  }
});

it("数量读取失败时不误报为零，仍允许展开查阅原接口", async () => {
  const load = vi
    .fn()
    .mockResolvedValueOnce(Response.json({ detail: "暂时不可用" }, { status: 503 }))
    .mockResolvedValueOnce(Response.json({ items: [] }));
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("fetch", load);
  const container = document.createElement("div");
  const root = createRoot(container);
  try {
    await act(async () => root.render(<TaskMethods taskId={12} />));
    const toggle = container.querySelector("button")!;
    expect(toggle.textContent).toBe("可复用的方法");
    expect(load).toHaveBeenCalledTimes(1);
    await act(async () => toggle.click());
    expect(container.textContent).toContain("暂无匹配的方法");
    expect(container.querySelector('a[href="#/review"]')).toBeTruthy();
  } finally {
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
  }
});

it("待办已编辑时，查看复盘和转为模板使用新标签页，原表单保留", async () => {
  const task: Task = {
    id: 11,
    number: 11,
    title: "安排周会",
    status: "todo",
    priority: "medium",
    repeat: "none",
    matter: null,
    dueDate: null,
    doneAt: null,
    notes: "",
    createdAt: "",
    updatedAt: "",
  };
  const load = vi
    .fn()
    .mockResolvedValueOnce(Response.json({ count: 1 }))
    .mockResolvedValueOnce(Response.json({ items: [match] }));
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("fetch", load);
  vi.stubGlobal("matchMedia", () => ({
    matches: false,
    addListener() {},
    removeListener() {},
    addEventListener() {},
    removeEventListener() {},
  }));
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  const root = createRoot(document.createElement("div"));
  try {
    await act(async () =>
      root.render(
        <ConfigProvider theme={{ token: { motion: false } }}>
          <App>
            <TaskDrawer open task={task} onClose={vi.fn()} />
          </App>
        </ConfigProvider>,
      ),
    );
    await act(async () => document.querySelector<HTMLButtonElement>(".task-methods > button")!.click());
    const title = document.querySelector<HTMLInputElement>("#edit-task_title")!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(title, "更新周会议程");
      title.dispatchEvent(new Event("input", { bubbles: true }));
    });
    const links = document.querySelectorAll<HTMLAnchorElement>(".method-links a");
    expect(links).toHaveLength(2);
    for (const link of links) {
      link.addEventListener("click", (e) => e.preventDefault());
      await act(async () => link.click());
      expect(link.target).toBe("_blank");
      expect(link.rel).toBe("noopener");
    }
    expect(title.value).toBe("更新周会议程");
    expect(load).toHaveBeenCalledTimes(2);
  } finally {
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
  }
});
