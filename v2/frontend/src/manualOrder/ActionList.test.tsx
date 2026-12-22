import { act } from "react";
import { createRoot } from "react-dom/client";
import { ConfigProvider } from "antd";
import { beforeEach, afterEach, expect, test, vi } from "vitest";
import { ActionList } from "../components/ActionList";
import type { Planning } from "../planning/api";
import type { Task } from "../types";
import { defaultPreferences, type HomePreferences } from "../preferences/model";
import { orderKey } from "./order";

const remind = vi.fn();
const edit = vi.fn();
const finish = vi.fn();
let demo: boolean | undefined;
vi.mock("../context", () => ({ useWorkbench: () => ({ demo, remind, today: { date: "2026-12-17" } }) }));

const tasks: Task[] = [1, 2, 3, 4, 5, 6].map((id) => ({
  id,
  number: id,
  title: "第" + id + "项",
  status: "todo",
  priority: "medium",
  dueDate: null,
  matter: id % 2 ? { id: 1, number: 1, title: "交接" } : null,
  notes: "",
  repeat: "none",
  doneAt: null,
  createdAt: "",
  updatedAt: "",
}));
const plan = { today: "2026-12-17", tasks: [] } as unknown as Planning;
let root: ReturnType<typeof createRoot>;
let mount: HTMLElement;
let stored: Map<string, string>;
beforeEach(() => {
  demo = false;
  stored = new Map();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => stored.get(key) ?? null,
    setItem: (key: string, value: string) => stored.set(key, value),
    removeItem: (key: string) => stored.delete(key),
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
function render(filter: number | "all" = "all", sort: HomePreferences["sort"] = "manual", key = 1) {
  return act(async () =>
    root.render(
      <ConfigProvider button={{ autoInsertSpace: false }} theme={{ token: { motion: false } }}>
        <ActionList
          key={key}
          filter={filter}
          setFilter={vi.fn()}
          tasks={tasks}
          plan={plan}
          busy={false}
          preferences={{ ...defaultPreferences, sort, limit: 5 }}
          steps={null}
          partialSteps={false}
          onApplied={vi.fn()}
          onProgress={vi.fn()}
          finish={finish}
          edit={edit}
        />
      </ConfigProvider>,
    ),
  );
}
const grip = (id: number) => mount.querySelector<HTMLButtonElement>('[aria-label="移动 第' + id + '项"]')!;
const titles = () =>
  [...mount.querySelectorAll(".desk-task-main .task-link")].map((b) => b.textContent!.trim());
const press = (id: number, key: string) =>
  act(async () => {
    grip(id).focus();
    grip(id).dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
  });
const click = (entry: string | HTMLElement) =>
  act(async () => {
    const el =
      typeof entry === "string"
        ? [...document.querySelectorAll<HTMLElement>('button,[role="menuitem"]')].find(
            (b) => b.textContent?.trim() === entry,
          )
        : entry;
    if (!el) throw new Error("未找到 " + entry);
    el.click();
  });
test("键盘按可见顺序移动，不触发编辑或完成，刷新后按环境读取", async () => {
  await render(1);
  await press(5, "ArrowUp");
  expect(titles()).toEqual(["第1项", "第5项", "第3项"]);
  expect(stored.get(orderKey(false)!)).toBe("[1,2,5,4,3,6]");
  await render("all", "manual", 2);
  expect(titles()).toEqual(["第1项", "第2项", "第5项", "第4项", "第3项"]);
  await press(3, "ArrowDown");
  expect(stored.get(orderKey(false)!)).toBe("[1,2,5,4,3,6]");
  demo = true;
  await render("all", "manual", 2);
  expect(titles()[2]).toBe("第3项");
  expect(finish).not.toHaveBeenCalled();
  expect(edit).not.toHaveBeenCalled();
});
test("拖动必须从手柄开始，落在清单行时保存，行标题仍支持编辑", async () => {
  await render();
  const dataTransfer = {
    types: [] as string[],
    setData(type: string) {
      this.types.push(type);
    },
  };
  const drag = (control: Element, type: string) =>
    act(async () => {
      control.dispatchEvent(
        Object.assign(new Event(type, { bubbles: true, cancelable: true }), { dataTransfer }),
      );
    });
  const first = grip(1);
  const end = grip(3).closest(".desk-task")!;
  await drag(end, "drop");
  expect(stored.size).toBe(0);
  await drag(first, "dragstart");
  await drag(end, "dragover");
  expect(end.getAttribute("data-order-drop")).toBe("after");
  await drag(end, "drop");
  await drag(first, "dragend");
  expect(stored.get(orderKey(false)!)).toBe("[2,3,1,4,5,6]");
  expect(edit).not.toHaveBeenCalled();
  expect(finish).not.toHaveBeenCalled();
  await click("第1项");
  expect(edit).toHaveBeenCalledWith(tasks[0]);
});
test("方向键可连续移动，焦点跟随同一个任务，多选时隐藏手柄", async () => {
  await render();
  await press(1, "ArrowDown");
  expect(document.activeElement).toBe(grip(1));
  await press(1, "ArrowDown");
  expect(document.activeElement).toBe(grip(1));
  expect(titles().slice(0, 3)).toEqual(["第2项", "第3项", "第1项"]);
  await click("多选");
  expect(grip(1)).toBeNull();
  expect(mount.textContent).not.toContain("重置顺序");
});
test("手柄点按菜单可单步移动，重置需确认，提醒入口仍传递正确待办", async () => {
  await render();
  await click(grip(1));
  await click("下移一位");
  expect(titles()[0]).toBe("第2项");
  await click("重置顺序");
  expect(stored.size).toBe(1);
  await click("确认重置");
  expect(titles()[0]).toBe("第1项");
  expect(stored.size).toBe(0);
  await click(mount.querySelector<HTMLButtonElement>(".action-more")!);
  await click("稍后提醒");
  expect(remind).toHaveBeenCalledWith(tasks[0]);
});
test("默认排序保留，手动切换后存储禁用时仍能操作并提示", async () => {
  const deny = () => {
    throw new Error("拒绝访问");
  };
  vi.stubGlobal("localStorage", { getItem: deny, setItem: deny });
  await render("all", "default");
  expect(grip(1)).toBeNull();
  await click(mount.querySelector<HTMLButtonElement>(".action-order")!);
  await click("手动顺序");
  expect(mount.textContent).toContain("无法读取本机排序");
  await press(1, "ArrowDown");
  expect(titles()[0]).toBe("第2项");
  expect(mount.textContent).toContain("浏览器无法保存排序");
});
