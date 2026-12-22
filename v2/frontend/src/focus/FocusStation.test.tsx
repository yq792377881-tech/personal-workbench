import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { change, minute, persist, restore, start, timeLeft, timeText, validMinutes } from "./clock";
import { FocusStation } from "./FocusStation";
import { openFocus } from "./launch";

vi.mock("../effort/TimeEditor", () => ({
  TimeEditor: ({ taskId, close }: { taskId: number; close: () => void }) => (
    <button onClick={close}>取消登记 #{taskId}</button>
  ),
}));

afterEach(async () => {
  await unmount?.();
  unmount = undefined;
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  persist(null);
});

it("按真实截止时间校准，暂停不计时，过期无法继续", () => {
  const session = start(42, 1, 1000);
  expect(timeLeft(session, 500)).toBe(minute);
  const paused = change(session, "pause", 2250);
  expect(timeLeft(paused, 60_000)).toBe(58_750);
  const resumed = change(paused, "resume", 70_000);
  expect(timeLeft(resumed, 71_000)).toBe(57_750);
  expect(change(resumed, "pause", 130_000)).toMatchObject({ finished: true, remaining: 0 });
  expect(change(paused, "finish", 130_000).remaining).toBe(58_750);
  expect(timeText(10800)).toBe("180:00");
  expect([0, 1, 1.5, 180, 181].map(validMinutes)).toEqual([false, true, false, true, false]);
});

it("只恢复本页的有效状态，后台过期显示总结，存储不可用时安全退化", () => {
  persist(start(2, 1, Date.now() - 2 * minute));
  expect(restore()).toMatchObject({ taskId: 2, remaining: 0, finished: true });
  persist(start(2, 181, Date.now()));
  expect(restore()).toBeNull();
  vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
    throw new Error("disabled");
  });
  expect(persist(start(2, 1, Date.now()))).toBe(false);
});

const button = (text: string) =>
  [...document.querySelectorAll("button")].find(
    (button) => button.textContent === text || button.getAttribute("aria-label") === text,
  );
const click = (text: string) => act(async () => button(text)!.click());

let unmount: (() => Promise<void>) | undefined;

async function mount() {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.useFakeTimers();
  const container = document.body.appendChild(document.createElement("div"));
  const root = createRoot(container);
  // jsdom 没有原生对话框的顶层布局能力。
  const proto = HTMLDialogElement.prototype;
  const original = { showModal: proto.showModal, close: proto.close };
  Object.assign(proto, { showModal: vi.fn(), close: vi.fn() });
  unmount = async () => {
    await act(async () => root.unmount());
    Object.assign(proto, original);
    container.remove();
  };
  await act(async () => root.render(<FocusStation />));
  return root;
}

it("仅展示就绪待办，跨挂载继续计时，操作不会自动登记工时", async () => {
  const load = vi.fn();
  load
    .mockResolvedValueOnce(
      Response.json({
        results: [
          { id: 2, title: "可用", status: "doing", prerequisites: [{ status: "done" }] },
          { id: 3, title: "已办", status: "done" },
          { id: 4, title: "阻塞", status: "todo", prerequisites: [{ status: "todo" }] },
        ],
      }),
    )
    .mockResolvedValue(Response.json({ id: 2, title: "恢复标题" }));
  vi.stubGlobal("fetch", load);
  const root = await mount();
  expect(load).not.toHaveBeenCalled();
  await act(async () => openFocus(2, 1));
  const select = document.querySelector("select")!;
  expect([...select.options].map((o) => o.value)).toEqual(["", "2"]);
  expect(select.value).toBe("2");
  await click("开始专注");
  expect(document.body.textContent).toContain("01:00");
  await act(async () => vi.advanceTimersByTimeAsync(10_000));
  await click("暂停");
  await click("收起专注");
  await act(async () => root.render(null));
  await act(async () => vi.advanceTimersByTimeAsync(45_000));
  await act(async () => root.render(<FocusStation />));
  expect(document.body.textContent).toContain("00:50");
  await click("移至左侧");
  await act(async () => openFocus(4, 15));
  expect(document.body.textContent).toContain("#2 恢复标题");
  await click("继续");
  await click("收起专注");
  await act(async () => vi.advanceTimersByTimeAsync(50_000));
  expect(document.body.textContent).toContain("专注完成");
  await click("展开专注");
  expect(document.body.textContent).toContain("01:00");
  await click("登记工时");
  await click("取消登记 #2");
  await act(async () => vi.advanceTimersByTimeAsync(30));
  await click("完成");
  expect(restore()).toBeNull();
  expect(load.mock.calls.map(([url]) => url)).toEqual(["/api/tasks/?filter=active", "/api/tasks/2/"]);
});

it("待办加载失败仍可自由专注，不足一分钟结束时隐藏工时登记", async () => {
  vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("offline")));
  await mount();
  await act(async () => openFocus(4, 0));
  expect(document.body.textContent).toContain("待办加载失败");
  expect(document.body.textContent).toContain("请输入 1 至 180");
  await click("15 分");
  expect(button("开始专注")?.disabled).toBe(true);
  const select = document.querySelector("select")!;
  await act(async () => {
    select.value = "";
    select.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await click("开始专注");
  await act(async () => vi.advanceTimersByTimeAsync(59_999));
  await act(async () => {
    document.querySelector("dialog")!.dispatchEvent(new Event("cancel", { cancelable: true }));
  });
  expect(button("展开专注")).toBeDefined();
  await click("展开专注");
  await click("结束");
  expect(document.querySelector(".zen-dial")?.getAttribute("data-phase")).toBe("ended");
  expect(document.body.textContent).toContain("00:59");
  expect(button("登记工时")).toBeUndefined();
  await click("完成");
  expect(restore()).toBeNull();
});

it("秒刻度跨分回零，暂停冻结，胶囊按同一时钟展示剩余比例，到点才显示完成", async () => {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(Response.json({ results: [] })));
  await mount();
  await act(async () => openFocus(undefined, 2));
  const phase = () => document.querySelector(".zen-dial,.zen-capsule")?.getAttribute("data-phase");
  const pointer = () => document.querySelector(".zen-hand")?.getAttribute("transform");
  const offset = () =>
    Number(document.querySelector(".zen-arc,.zen-remainder")?.getAttribute("stroke-dashoffset"));
  expect(phase()).toBe("ready");
  expect(pointer()).toBeUndefined();
  await click("开始专注");
  expect(phase()).toBe("running");
  expect(document.querySelectorAll(".zen-marks path")).toHaveLength(60);
  await act(async () => vi.advanceTimersByTimeAsync(59_000));
  expect(pointer()).toBe("rotate(354)");
  await act(async () => vi.advanceTimersByTimeAsync(1_000));
  expect(pointer()).toBe("rotate(0)");
  expect(offset()).toBe(0.5);
  await click("暂停");
  await act(async () => vi.advanceTimersByTimeAsync(10_000));
  expect(phase()).toBe("paused");
  expect(pointer()).toBe("rotate(0)");
  await click("收起专注");
  expect(phase()).toBe("paused");
  expect(offset()).toBe(0.5);
  await click("展开专注");
  await click("继续");
  await click("收起专注");
  await act(async () => vi.advanceTimersByTimeAsync(30_000));
  expect(phase()).toBe("running");
  expect(offset()).toBe(0.75);
  await act(async () => vi.advanceTimersByTimeAsync(30_000));
  expect(phase()).toBe("complete");
  await click("展开专注");
  expect(phase()).toBe("complete");
  expect(pointer()).toBeUndefined();
  expect(offset()).toBe(0);
});
