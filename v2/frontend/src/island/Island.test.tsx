import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { Island } from "./Island";
import { motionEnabled, setMotion, announceIsland } from "./motion";
import { SelectionMenu } from "./SelectionMenu";
import { askAgent } from "../agent/assistant";

const open = vi.fn();
const model = { status: "idle", title: "问 Agent", visible: false, open, startedAt: 0 };
vi.mock("../agent/assistant", () => ({ askAgent: vi.fn(), useAssistant: () => model }));
vi.mock("../focus/FocusStation", () => ({ FocusStation: () => null }));
const host = document.createElement("div");
let root: ReturnType<typeof createRoot>;
const get = (selector: string) => host.querySelector<HTMLElement>(selector)!;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.useFakeTimers();
  document.body.append(host);
  root = createRoot(host);
  model.status = "idle";
  model.title = "问 Agent";
});
afterEach(() => {
  act(() => root.unmount());
  document.getSelection()?.removeAllRanges();
  host.remove();
  delete document.documentElement.dataset.motion;
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});
test("主岛直接打开请求，快捷入口带入任务类型，Esc 回到展开按钮", () => {
  act(() => root.render(<Island pending={2} />));
  act(() => get(".pulse-ask").click());
  expect(open).toHaveBeenCalledOnce();
  expect(get(".pulse-ask b").textContent).toBe("2");
  act(() => get(".pulse-more").click());
  expect(get(".pulse-menu a[href$=connections]")).toBeTruthy();
  act(() => {
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
  });
  expect(get(".pulse-menu")).toBeNull();
  expect(document.activeElement).toBe(get(".pulse-more"));
  act(() => get(".pulse-more").click());
  act(() => get(".pulse-menu button:nth-child(2)").click());
  expect(askAgent).toHaveBeenCalledWith(expect.objectContaining({ kind: "plan" }));
  expect(get(".pulse-menu")).toBeNull();
});
test("完成反馈不会覆盖模型调用、待查看或出错状态", () => {
  act(() => root.render(<Island />));
  act(() => announceIsland("已排入"));
  expect(get(".pulse-copy").textContent).toContain("已排入");
  for (const status of ["running", "ready", "error"]) {
    model.status = status;
    model.title = status;
    act(() => root.render(<Island />));
    expect(get(".pulse-island").dataset.state).toBe(status);
    expect(get(".pulse-copy").textContent).not.toContain("已排入");
  }
  act(() => {
    vi.advanceTimersByTime(3000);
  });
  model.status = "idle";
  act(() => root.render(<Island />));
  expect(get(".pulse-island").dataset.state).toBe("idle");
});
test("仅选中阅读区材料可触发快捷操作，转待办只预填，不发送请求", () => {
  const create = vi.fn(),
    search = vi.fn();
  act(() =>
    root.render(
      <>
        <div className="workspace">
          <p>选中材料</p>
          <textarea defaultValue="未保存草稿" />
        </div>
        <SelectionMenu create={create} search={search} />
      </>,
    ),
  );
  function select() {
    document.dispatchEvent(new Event("selectionchange"));
    vi.advanceTimersByTime(20);
  }
  act(() => {
    get("textarea").focus();
    (get("textarea") as HTMLTextAreaElement).select();
    select();
  });
  expect(get(".selection-actions")).toBeNull();
  act(() => {
    get("textarea").blur();
    const range = document.createRange();
    range.selectNodeContents(get("p"));
    const selection = document.getSelection()!;
    selection.removeAllRanges();
    selection.addRange(range);
    selection.getRangeAt(0).getBoundingClientRect = () => new DOMRect(50, 60, 100, 20);
    select();
  });
  expect(askAgent).not.toHaveBeenCalled();
  act(() => get(".selection-actions button:nth-child(3)").click());
  expect(create).toHaveBeenCalledWith("选中材料");
  expect(askAgent).not.toHaveBeenCalled();
});
test("系统减少动态优先，用户也能主动关闭", () => {
  let reduce = false;
  vi.stubGlobal("matchMedia", () => ({ matches: reduce }));
  setMotion("rich");
  expect(motionEnabled()).toBe(true);
  setMotion("reduced");
  expect(motionEnabled()).toBe(false);
  reduce = true;
  setMotion("standard");
  expect(motionEnabled()).toBe(false);
  setMotion("rich");
  expect(motionEnabled()).toBe(false);
});
