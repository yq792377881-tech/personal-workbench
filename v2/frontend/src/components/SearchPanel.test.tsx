import { ConfigProvider } from "antd";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { SearchPanel } from "./SearchPanel";

const onClose = vi.fn();
const onCapture = vi.fn();
const request = vi.fn<typeof fetch>();
const container = document.createElement("div");
let root: ReturnType<typeof createRoot>;
let input: HTMLInputElement;

beforeEach(async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("fetch", request);
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  vi.useFakeTimers();
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () =>
    root.render(
      <ConfigProvider theme={{ token: { motion: false } }}>
        <SearchPanel onCapture={onCapture} onClose={onClose} />
      </ConfigProvider>,
    ),
  );
  input = document.querySelector<HTMLInputElement>('input[role="combobox"]')!;
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  request.mockReset();
  vi.clearAllMocks();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  window.location.hash = "";
});

const active = () => document.querySelector('[role="option"][aria-selected="true"]');
async function key(key: string, init: KeyboardEventInit = {}) {
  await act(async () => {
    input.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...init }));
  });
}
async function type(value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
async function settle() {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(310);
  });
}

test("空输入直接展示操作，按上下键循环选择并执行，无需接口请求", async () => {
  expect(active()?.textContent).toContain("新建待办");
  await key("ArrowUp");
  expect(active()?.textContent).toContain("汇报与成果");
  await key("ArrowDown");
  await key("ArrowDown");
  expect(active()?.id).toBe(input.getAttribute("aria-activedescendant"));
  await key("Enter");
  expect(onCapture).toHaveBeenCalledWith("matter");
  expect(onClose).toHaveBeenCalledOnce();
  expect(request).not.toHaveBeenCalled();
});
test("中文选词和长按回车不会触发命令", async () => {
  await key("ArrowDown", { isComposing: true });
  await key("Enter", { isComposing: true });
  await key("Enter", { keyCode: 229 });
  await key("Enter", { repeat: true });
  expect(onCapture).not.toHaveBeenCalled();
  expect(active()?.textContent).toContain("新建待办");
});
test("按名称查找命令，可用键盘直达对应页面", async () => {
  await type("跟进");
  await key("Enter");
  expect(window.location.hash).toBe("#/attention");
  expect(onClose).toHaveBeenCalledOnce();
});
test("原待办和日志搜索结果仍可打开，无匹配时按回车不会使用上次结果", async () => {
  request.mockResolvedValueOnce(
    Response.json({
      matters: [],
      tasks: [{ id: 7, number: 7, title: "核对排班" }],
      logs: [{ id: 5, number: 5, content: "**排班**", date: "2026-12-17" }],
    }),
  );
  await type("排班");
  await settle();
  expect(active()?.textContent).toContain("核对排班");
  await key("ArrowDown");
  await key("Enter");
  expect(window.location.hash).toBe("#/logs?highlight=5");
  await act(async () => document.querySelector<HTMLButtonElement>('[role="option"]')!.click());
  expect(window.location.hash).toBe("#/tasks?filter=all&focus=7&highlight=7");
  await type("空值测试");
  await key("Enter");
  expect(onClose).toHaveBeenCalledTimes(2);
  expect(active()).toBeNull();
});
test("接口失败不阻断本地操作，重新搜索后可打开事项", async () => {
  request
    .mockResolvedValueOnce(Response.json({}, { status: 500 }))
    .mockResolvedValueOnce(
      Response.json({ matters: [{ id: 12, number: 12, title: "培训会" }], tasks: [], logs: [] }),
    );
  await type("会议");
  await settle();
  expect(active()?.textContent).toContain("会议");
  await act(async () => document.querySelector<HTMLButtonElement>('[role="alert"] button')!.click());
  await settle();
  await key("ArrowDown");
  await key("Enter");
  expect(window.location.hash).toBe("#/matters/12");
});

const scope = (name: string) =>
  [...document.querySelectorAll<HTMLButtonElement>(".command-scopes button")].find(
    (n) => n.textContent === name,
  )!;

test("命令模式不会查询记录，键盘切换范围保留关键词并重置选中项", async () => {
  await key("1", { code: "Digit2", altKey: true, isComposing: true });
  expect(scope("全部").getAttribute("aria-pressed")).toBe("true");
  await key("2", { code: "Digit2", altKey: true });
  await type("会议");
  await settle();
  expect(request).not.toHaveBeenCalled();
  expect(active()?.textContent).toBe("会议");
  request.mockResolvedValueOnce(
    Response.json({ matters: [], tasks: [{ id: 5, number: 5, title: "会议简报" }], logs: [] }),
  );
  await act(async () => scope("记录").click());
  expect(document.activeElement).toBe(input);
  expect(active()).toBeNull();
  expect(document.querySelector(".desk-results")?.getAttribute("data-pending")).toBe("true");
  await settle();
  expect(active()?.textContent).toContain("会议简报");
  await act(async () => scope("全部").click());
  expect(input.value).toBe("会议");
  expect(active()?.textContent).toBe("会议");
  expect(document.querySelector(".command-status")?.textContent).toContain("1 命令 · 1 记录");
  await settle();
  expect(request).toHaveBeenCalledOnce();
});

test("专注时长命令仅打开设置，超出范围时回车不会执行", async () => {
  const launch = vi.fn();
  window.addEventListener("workbench:focus", launch);
  try {
    await act(async () => scope("命令").click());
    for (const invalid of ["专注 0", "专注 181 分钟", "focus 0.5m"]) {
      await type(invalid);
      expect(active()).toBeNull();
      expect(document.querySelector(".command-empty")?.textContent).toContain("180");
      await key("Enter");
    }
    expect(onClose).not.toHaveBeenCalled();
    await type("FoCus 37min");
    expect(active()?.textContent).toContain("37 分钟");
    await key("Enter");
    await settle();
    expect(launch).toHaveBeenCalledOnce();
    expect(launch.mock.calls[0][0].detail).toEqual({ minutes: 37, taskId: undefined });
    expect(request).not.toHaveBeenCalled();
  } finally {
    window.removeEventListener("workbench:focus", launch);
  }
});

test("记录范围不会运行同名命令，过期失败可不影响本地命令", async () => {
  await act(async () => scope("记录").click());
  await key("Enter");
  expect(request).not.toHaveBeenCalled();
  expect(onCapture).not.toHaveBeenCalled();
  let reject!: (error: Error) => void;
  request.mockImplementationOnce(
    () =>
      new Promise((_, bad) => {
        reject = bad;
      }),
  );
  await type("专注 30");
  await settle();
  expect(active()).toBeNull();
  await act(async () => scope("命令").click());
  await act(async () => reject(new Error("offline")));
  expect(active()?.textContent).toContain("专注 30 分钟");
  expect(document.querySelector('[role="alert"]')).toBeNull();
  expect(document.querySelector(".desk-results")?.getAttribute("data-pending")).toBe("false");
});
