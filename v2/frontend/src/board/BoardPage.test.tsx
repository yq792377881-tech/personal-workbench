import { act } from "react";
import { createRoot } from "react-dom/client";
import { ConfigProvider } from "antd";
import { beforeEach, afterEach, test, expect, vi } from "vitest";
import { bump } from "../api";
import type { Task } from "../types";
import { BoardPage } from "./BoardPage";
import {
  eventsByDate,
  eventLabel,
  monthDates,
  transitionIssue,
  inScope,
  readFilter,
  readFavorites,
} from "./model";

const outcome = vi.fn();
const message = { success: vi.fn(), error: vi.fn(), warning: vi.fn() };
const today = "2026-12-31";
vi.mock("../context", () => ({
  useWorkbench: () => ({ refresh: bump, demo: false, today: { date: today }, message, outcome }),
}));
vi.mock("../components/TaskDrawer", () => ({
  TaskDrawer: ({ task }: { task: Task }) => <div data-editor>{task?.title}</div>,
}));

const task: Task = {
  id: 5,
  number: 5,
  title: "复核清单",
  status: "todo",
  dueDate: today,
  priority: "medium",
  matter: { id: 3, number: 3, title: "交接" },
  repeat: "none",
  createdAt: "",
  updatedAt: "version1",
  doneAt: null,
  notes: "",
};
const projects = [{ id: 8, title: "年底", archived: false, matterIds: [3] }];
const other = { ...task, id: 6, number: 6, title: "核对资料", matter: null };
const patch = vi.fn();
let tasks: Task[];
let root: ReturnType<typeof createRoot>;
let mount: HTMLElement;
let storage: Map<string, string>;
const ok = (data: unknown, status = 200) => ({ ok: status < 400, status, json: async () => data });
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  tasks = [task, other];
  storage = new Map();
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => storage.get(k) ?? null,
    setItem: (k: string, v: string) => storage.set(k, v),
  });
  vi.stubGlobal("fetch", async (path: string, init: RequestInit) => {
    if (path === "/api/tasks/?filter=all") return ok({ results: tasks });
    if (path === "/api/projects/") return ok({ results: projects });
    if (path === "/api/tasks/5/" && init.method === "PATCH") return patch(JSON.parse(String(init.body)));
    throw new Error(path);
  });
  patch.mockImplementation((values) => {
    const saved = { ...tasks[0], ...values, updatedAt: "version2" };
    tasks = [saved, ...tasks.slice(1)];
    return ok(saved);
  });
  mount = document.body.appendChild(document.createElement("div"));
  root = createRoot(mount);
});
afterEach(async () => {
  await act(async () => root.unmount());
  mount.remove();
  vi.resetAllMocks();
  vi.unstubAllGlobals();
});
function render(params = "") {
  window.history.replaceState({}, "", "#/board" + params);
  return act(async () =>
    root.render(
      <ConfigProvider button={{ autoInsertSpace: false }} theme={{ token: { motion: false } }}>
        <BoardPage />
      </ConfigProvider>,
    ),
  );
}
const click = (entry: string | HTMLElement) =>
  act(async () => {
    const node =
      typeof entry === "string"
        ? [...document.querySelectorAll<HTMLElement>('button,[role="menuitem"]')].find(
            (el) => el.getAttribute("aria-label") === entry || el.textContent?.trim() === entry,
          )
        : entry;
    if (!node) throw new Error(String(entry));
    node.click();
  });
test("项目与事项同时生效，未知项目不能意外展示全部待办", () => {
  const select = (s: string) => inScope(tasks, projects, readFilter(new URLSearchParams(s)));
  expect(select("project=8")).toEqual([task]);
  expect(select("matter=none")).toEqual([other]);
  expect(select("project=8&matter=none")).toEqual([]);
  expect(select("project=8&matter=3")).toEqual([task]);
  expect(select("project=abc")).toEqual([]);
  expect(select("project=88")).toEqual([]);
});
test("周一起始，跨年和闰月完整覆盖。执行和截止同日不重复", () => {
  const days = monthDates(today);
  expect(days[0]).toBe("2026-11-30");
  expect(days.at(-1)).toBe("2027-01-03");
  expect(monthDates("2024-02-01")).toContain("2024-02-29");
  const same = { ...task, plannedDate: today },
    early = { ...other, plannedDate: "2026-12-30" };
  const entries = eventsByDate([same, early]);
  expect(entries.get(today)).toEqual([same, early]);
  expect(entries.get(early.plannedDate)).toEqual([early]);
  expect(eventLabel(same, today)).toBe("执行及截止");
  expect(eventLabel(early, today)).toBe("截止");
  expect(eventLabel(early, early.plannedDate)).toBe("执行");
});
test("按项目进入看板，收藏只记编号，数据损坏可继续使用", async () => {
  await render("?project=8");
  expect(mount.textContent).toContain(task.title);
  expect(mount.textContent).not.toContain(other.title);
  await click("存为常用");
  expect([...storage.values()]).toEqual(['[{"project":8,"matter":0}]']);
  await click("取消常用");
  expect([...storage.values()]).toEqual(["[]"]);
  storage.set("bad", "[");
  expect(readFavorites("bad")).toEqual([]);
});
test("前置未完成时不允许开始或完成，已完成的后续工作保护上游", async () => {
  const blocked = { ...task, prerequisites: [other] };
  const locked: Task = { ...other, status: "done", dependents: [{ ...task, status: "done" }] };
  tasks = [blocked, locked];
  await render();
  expect(transitionIssue(blocked, "doing")).toContain("前置");
  expect(transitionIssue(blocked, "done")).toContain("前置");
  expect(transitionIssue(locked, "todo")).toContain("后续");
  expect(mount.querySelector(".bd-links a")?.textContent).toContain("#6 核对资料");
  expect(mount.querySelector(".bd-grip")).toBeNull();
  await click("更改状态 复核清单");
  expect(patch).not.toHaveBeenCalled();
});
test("拖动只更新状态和版本，点标题仍打开待办编辑", async () => {
  await render();
  const dataTransfer = {
    types: [] as string[],
    setData(type: string) {
      this.types.push(type);
    },
  };
  const drag = (selector: string, type: string) =>
    act(async () => {
      mount
        .querySelector(selector)!
        .dispatchEvent(Object.assign(new Event(type, { bubbles: true, cancelable: true }), { dataTransfer }));
    });
  await drag(".bd-grip", "dragstart");
  await drag(".bd-column.doing", "dragover");
  await drag(".bd-column.doing", "drop");
  expect(patch).toHaveBeenCalledExactlyOnceWith({ status: "doing", expectedUpdatedAt: "version1" });
  expect(mount.querySelector(".bd-column.doing")?.textContent).toContain(task.title);
  await click(task.title);
  expect(mount.querySelector("[data-editor]")?.textContent).toBe(task.title);
});
test("周期完成先说明下一期，确认后可记录成果", async () => {
  tasks = [{ ...task, repeat: "weekly" }];
  await render();
  await click("更改状态 复核清单");
  await click("移至已完成");
  expect(document.body.textContent).toContain("生成下一期");
  expect(patch).not.toHaveBeenCalled();
  await click("完成本期");
  expect(patch).toHaveBeenCalledExactlyOnceWith({ status: "done", expectedUpdatedAt: "version1" });
  await click("记录成果");
  expect(outcome).toHaveBeenCalledWith(expect.objectContaining({ id: 5, status: "done" }));
});
test("月历允许逾期补做，不更改截止日和真实排期，保存后切到对应月份", async () => {
  await render("?view=month");
  expect(mount.querySelector(".bd-month-head")?.textContent).toContain("2026 年 12 月");
  await click(mount.querySelector<HTMLElement>(".bd-agenda")!);
  await click("明天");
  expect(document.body.textContent).toContain("执行日晚于截止日");
  await click("保存执行日");
  expect(patch).toHaveBeenCalledExactlyOnceWith({ plannedDate: "2027-01-01", expectedUpdatedAt: "version1" });
  expect(mount.querySelector(".bd-month-head")?.textContent).toContain("2027 年 1 月");
  await click("上个月");
  expect(mount.querySelector(".bd-month-head")?.textContent).toContain("2026 年 12 月");
});
test("清除日期遇到版本冲突，保留弹窗显示错误", async () => {
  tasks = [{ ...task, plannedDate: today }];
  patch.mockReturnValueOnce(ok({ detail: "待办已变化，请刷新。" }, 409));
  await render();
  await click("调整执行日 复核清单");
  await click("清除");
  await click("保存执行日");
  expect(patch).toHaveBeenCalledExactlyOnceWith({ plannedDate: null, expectedUpdatedAt: "version1" });
  expect(document.querySelector(".bd-dialog")?.textContent).toContain("待办已变化");
  expect(message.success).not.toHaveBeenCalled();
});
