import { ConfigProvider } from "antd";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, test, vi } from "vitest";
import { WorkbenchContext, type AntdMessage } from "../context";
import type { Planning, WorkItem } from "./api";
import { PlanningPage } from "./PlanningPage";
import { readPlanSource } from "./PlanSource";

const today = "2026-12-16";
const slot = {
  id: 1,
  taskId: 2,
  title: "已有安排",
  date: "2026-12-17",
  start: "09:00",
  end: "10:00",
  locked: false,
  done: false,
};

function task(id: number, fields: Partial<WorkItem> = {}): WorkItem {
  return {
    id,
    title: "核对" + id,
    priority: "medium",
    dueDate: "2026-12-18",
    plannedDate: today,
    slot: null,
    minutes: 60,
    risk: "",
    latest: null,
    ...fields,
  };
}

const plan: Planning = {
  today,
  days: [14, 15, 16, 17, 18, 19, 20].map((day) => ({
    date: "2026-12-" + day,
    start: null,
    end: null,
    capacity: null,
    free: null,
    remaining: null,
    slots: [],
  })),
  revision: "first",
  tasks: [
    task(1, { minutes: null }),
    task(2, { slot }),
    task(3, { slot: { ...slot, taskId: 3, locked: true } }),
    task(4, { blockedBy: [1] }),
    task(5, { slot: { ...slot, taskId: 5, date: "2026-12-15" }, goals: [{ id: 1, title: "本周" }] }),
  ],
  forecast: { days: [], items: [] },
  canUndo: false,
};

test("只接受来源白名单、有效待办号和正整数提案号", () => {
  const read = (query: string) => readPlanSource(new URLSearchParams(query), plan);
  expect(read("task=2&from=inbox")).toBeUndefined();
  expect(read("pick=2&from=other")).toBeUndefined();
  expect(read("pick=0,-1,2.0,a&from=agent")).toBeUndefined();
  expect(read("pick=1&from=agent&proposal=9")?.href).toBe("#/agent?focus=9&view=history");
  for (const invalid of ["", "0", "-1", "8.0", "3%26view%3Dpending", "9007199254740992"]) {
    expect(read("pick=1&from=agent&proposal=" + invalid)?.href).toBe("#/agent?view=history");
  }
});

const request = vi.fn<typeof fetch>();
const container = document.createElement("div");
let root: ReturnType<typeof createRoot> | undefined;
afterEach(async () => {
  await act(async () => root?.unmount());
  root = undefined;
  container.remove();
  window.history.replaceState(null, "", "/");
  vi.resetAllMocks();
  vi.unstubAllGlobals();
});

async function open(query: string) {
  window.history.replaceState(null, "", "#/plan?" + query);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("fetch", request.mockResolvedValueOnce(Response.json(plan)));
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  const context = {
    today: null,
    refresh: vi.fn(),
    openSearch: vi.fn(),
    focusCapture: vi.fn(),
    message: {} as AntdMessage,
  };
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () =>
    root!.render(
      <ConfigProvider theme={{ token: { motion: false } }}>
        <WorkbenchContext.Provider value={context}>
          <PlanningPage />
        </WorkbenchContext.Provider>
      </ConfigProvider>,
    ),
  );
}

const checkbox = (id: number) =>
  container.querySelector<HTMLInputElement>('[aria-label="安排 核对' + id + '"]')!;

test("收集箱按最新待办去重预选，说明跳过原因，补估时直接打开原弹窗且不自动写入", async () => {
  await open("pick=1,2,3,4,5,6,1,1.0&from=inbox&proposal=9");
  const source = container.querySelector(".wp-source")!;
  expect(source.querySelector("a")?.getAttribute("href")).toBe("#/inbox?view=history");
  expect(source.textContent).toContain("收集箱带入 6 项，已选 2 项 · 1 项待估时");
  for (const reason of ["已有安排", "时段已锁定", "前置未完成", "已完成或不在待办列表"]) {
    expect(source.textContent).toContain("1 项" + reason);
  }
  expect([1, 2, 3, 4, 5].map((id) => checkbox(id).checked)).toEqual([true, false, false, false, true]);
  await act(async () => source.querySelector("button")!.click());
  expect(document.querySelector(".wp-form strong")?.textContent).toBe("核对1");
  expect(document.querySelector('[aria-label="预计分钟数"]')).toBeTruthy();
  expect(request.mock.calls).toEqual([["/api/planning/", undefined]]);
});

test("只统计本批当前可见的勾选，手动改排与周目标筛选照常生效", async () => {
  await open("pick=1,2,5&from=agent&proposal=9");
  const source = container.querySelector(".wp-source")!;
  expect(source.textContent).toContain("Agent 中心带入 3 项，已选 2 项");
  await act(async () => checkbox(2).click());
  expect(source.textContent).toContain("已选 3 项");
  expect(source.textContent).not.toContain("已有安排");
  await act(async () => container.querySelector<HTMLInputElement>('.wp-bar input[type="checkbox"]')!.click());
  expect(source.textContent).toContain("已选 1 项");
  expect(source.textContent).toContain("2 项在筛选外");
  expect(source.querySelector("button")).toBeNull();
  expect(request).toHaveBeenCalledOnce();
});

test("普通 pick 改排仍可选有有效时段的待办", async () => {
  await open("pick=2");
  expect(container.querySelector(".wp-source")).toBeNull();
  expect(checkbox(2).checked).toBe(true);
});
