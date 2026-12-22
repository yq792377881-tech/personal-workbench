import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { WorkbenchContext, type AntdMessage } from "../context";
import { personalRoute } from "../router";
import { MattersPage } from "./MattersPage";

vi.mock("../components/TaskDrawer", () => ({
  TaskDrawer: ({ defaultMatterId }: { defaultMatterId: number }) => <div>添加到 #{defaultMatterId}</div>,
}));
vi.mock("../components/MatterDrawer", () => ({ MatterDrawer: () => null }));

const host = document.createElement("div");
const fetchMock = vi.fn<typeof fetch>();
const refresh = vi.fn();
let root: ReturnType<typeof createRoot>;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("fetch", fetchMock);
  vi.stubGlobal("ResizeObserver", class {
    observe() {}
    unobserve() {}
    disconnect() {}
  });
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.unstubAllGlobals();
  fetchMock.mockReset();
  refresh.mockClear();
});
async function show(query = "") {
  await act(async () => root.render(
    <WorkbenchContext.Provider value={{
      today: null, refresh, openSearch: vi.fn(), focusCapture: vi.fn(), message: {} as AntdMessage,
    }}>
      <MattersPage route={personalRoute("/matters" + query)} />
    </WorkbenchContext.Provider>,
  ));
}
const areas = ["active", "waiting", "not_started", "done", "parked"].map((status, i) => ({
  matter: { id: i + 1, number: i + 1, title: "领域" + (i + 1), status, notes: "" },
  tasks: i === 2 ? [{ id: 17 }] : [], goals: [], followUps: [], lastDate: "2026-12-17",
}));

test("目录默认保留所有在用分类，并兼容旧的状态书签", async () => {
  fetchMock.mockResolvedValueOnce(Response.json({ lines: areas }));
  await show();
  expect(host.querySelectorAll("article")).toHaveLength(3);
  expect(host.textContent).toContain("领域3");
  expect(host.textContent).not.toContain("领域4");
  await show("?status=active");
  expect(host.querySelectorAll("article")).toHaveLength(2);
  await show("?status=not_started");
  expect(host.querySelectorAll("article")).toHaveLength(1);
  expect(host.textContent).toContain("领域3");
  await show("?status=all");
  expect(host.querySelectorAll("article")).toHaveLength(5);
  expect(fetchMock).toHaveBeenCalledOnce();
});

test("按编号查找后，查看待办、展开领域进展与新增待办均使用同一领域", async () => {
  fetchMock.mockResolvedValueOnce(Response.json({ lines: areas }));
  await show();
  const input = host.querySelector("input")!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "#3");
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  expect(host.querySelectorAll("article")).toHaveLength(1);
  expect(host.querySelector('[href="#/tasks?matter=3"]')?.textContent).toContain("未完待办 1");
  expect(host.querySelector('[href="#/worklines?view=all&focus=3"]')).toBeTruthy();
  await act(async () => host.querySelector<HTMLButtonElement>(".area-actions button")!.click());
  expect(host.textContent).toContain("添加到 #3");
});

test("读取失败显示重试入口，避免把未知记录展示为空目录", async () => {
  fetchMock.mockResolvedValueOnce(Response.json({ detail: "稍后再试" }, { status: 503 }));
  await show();
  expect(host.textContent).toContain("工作领域读取失败");
  expect(host.textContent).not.toContain("还没有领域");
  await act(async () => host.querySelector<HTMLButtonElement>(".ant-alert button")!.click());
  expect(refresh).toHaveBeenCalledOnce();
});
