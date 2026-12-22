import { act, useEffect, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { openFocus } from "../focus/launch";
import type { PlanDay, Planning, Slot, WorkItem } from "../planning/api";
import { tentativePosition } from "./DayScale";
import { dayGaps, focusOptions } from "./model";
import { dayReadout, OrbitWeek } from "./OrbitClock";

vi.mock("../focus/launch", () => ({ openFocus: vi.fn() }));
vi.mock("antd", () => ({
  Modal({ open, children, afterClose }: { open: boolean; children: ReactNode; afterClose: () => void }) {
    useEffect(() => {
      if (!open) afterClose();
    }, [open]);
    return open ? children : null;
  },
}));

const today = "2026-12-17";
const meeting: Slot = {
  date: today,
  id: 1,
  title: "例会",
  taskId: null,
  start: "10:00",
  end: "11:00",
  locked: true,
  done: false,
};
const day: PlanDay = {
  date: today,
  start: "09:00",
  end: "13:00",
  slots: [meeting],
  capacity: 240,
  free: 180,
  remaining: 135,
};
const task: WorkItem = {
  id: 2,
  title: "核对口径",
  minutes: 60,
  dueDate: today,
  priority: "high",
  slot: null,
  latest: null,
  risk: "",
};

test("今日合计剩余空档，当前段不合并会议后的时间，其他日期按全天计算", () => {
  expect(dayReadout(day, today, "09:45")).toMatchObject({
    active: { from: "09:45", to: "10:00", length: 15 },
    available: 135,
    caption: "剩余空档",
  });
  expect(dayReadout(day, today, "10:00")).toMatchObject({ active: undefined, available: 120 });
  expect(dayReadout(day, today, "11:00").active?.length).toBe(120);
  for (const [date, caption] of [
    ["2026-12-16", "当天空档"],
    ["2026-12-18", "全天空档"],
  ]) {
    const another = { ...day, date, slots: [{ ...meeting, date }] };
    expect(dayReadout(another, today, "09:00")).toMatchObject({ active: undefined, available: 180, caption });
  }
});

test("未设置、休息日、已下班与有效时段排满的零空档分开显示", () => {
  expect(dayReadout({ ...day, start: null, end: null }, today, "09:00")).toMatchObject({
    status: "未设置时段",
    available: null,
  });
  expect(dayReadout({ ...day, end: day.start }, today, "09:00")).toMatchObject({
    status: "休息日",
    available: null,
  });
  expect(dayReadout(day, today, "13:00")).toMatchObject({ status: "工作时段已结束", available: null });
  expect(dayReadout({ ...day, end: meeting.end }, today, "10:00")).toMatchObject({
    status: null,
    available: 0,
    active: undefined,
  });
});

test("建议投影跳过不够长的首段空档，按全天比例绘制，其他日期及已被占用的旧建议不绘制", () => {
  const [option] = focusOptions([task], [task.id], dayGaps(day, "09:45"));
  expect(tentativePosition(day, "09:45", option)).toEqual({ left: 50, width: 25 });
  expect(tentativePosition(day, undefined, option)).toBeNull();
  expect(tentativePosition({ ...day, slots: [{ ...meeting, end: "11:15" }] }, "09:45", option)).toBeNull();
  expect(tentativePosition(day, "11:01", option)).toBeNull();
  const [noFit] = focusOptions([task], [task.id], dayGaps(day, "12:01"));
  expect(tentativePosition(day, "12:01", noFit)).toBeNull();
});

describe("日程时钟", () => {
  const yesterday = { ...day, date: "2026-12-16", slots: [], free: 240, remaining: 240 };
  const tomorrow = { ...yesterday, date: "2026-12-18" };
  const plan: Planning = {
    today,
    days: [yesterday, day, tomorrow],
    tasks: [task],
    revision: "test",
    canUndo: false,
    forecast: { items: [], days: [] },
  };
  const container = document.createElement("div");
  const onClose = vi.fn();
  const onHours = vi.fn();
  let root: ReturnType<typeof createRoot>;
  const render = (now: string) =>
    act(async () => root.render(<OrbitWeek plan={plan} now={now} onClose={onClose} onHours={onHours} />));
  const button = (selector: string) => container.querySelector<HTMLButtonElement>(selector)!;
  const press = (key: string) =>
    act(async () => {
      document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true }));
    });
  beforeEach(async () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    document.body.append(container);
    root = createRoot(container);
    await render("09:45");
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    vi.clearAllMocks();
    vi.unstubAllGlobals();
  });

  test("方向键移动选中日和焦点，不越过首尾日期，过去日期仅可查看", async () => {
    const selected = () => button('[aria-pressed="true"]');
    expect(selected().getAttribute("aria-label")).toBe("日程 " + today);
    selected().focus();
    await press("ArrowLeft");
    await press("ArrowLeft");
    expect(document.activeElement).toBe(selected());
    expect(selected().getAttribute("aria-label")).toBe("日程 " + yesterday.date);
    expect(button('[aria-label="前一天"]').disabled).toBe(true);
    expect(button(".orbit-actions button")).toBeNull();
    await press("ArrowRight");
    await press("ArrowRight");
    await press("ArrowRight");
    expect(document.activeElement).toBe(selected());
    expect(selected().getAttribute("aria-label")).toBe("日程 " + tomorrow.date);
    expect(button('[aria-label="后一天"]').disabled).toBe(true);
    expect(button(".orbit-primary")).toBeNull();
    expect(container.querySelector(".orbit-actions a")?.getAttribute("href")).toBe(
      "#/plan?week=" + tomorrow.date,
    );
    await act(async () => button(".orbit-actions button").click());
    expect(onClose).toHaveBeenCalledBefore(onHours);
    expect(onHours).toHaveBeenCalledWith(tomorrow.date);
    expect(openFocus).not.toHaveBeenCalled();
  });

  test("跨过会议开始时移除专注入口，会议结束后单次最多预设 25 分钟", async () => {
    expect(button(".orbit-primary").textContent).toContain("15 分钟");
    await render("10:00");
    expect(button(".orbit-primary")).toBeNull();
    await render("11:00");
    expect(openFocus).not.toHaveBeenCalled();
    await act(async () => button(".orbit-primary").click());
    expect(onClose).toHaveBeenCalledBefore(vi.mocked(openFocus));
    expect(openFocus).toHaveBeenCalledExactlyOnceWith(undefined, 25);
  });

  test("选择时段会联动高亮弧段，再按一次恢复剩余空档，换日清空选中", async () => {
    const readout = () => container.querySelector(".orbit-readout")?.textContent;
    const booking = button(".orbit-booking");
    await act(async () => booking.click());
    expect(container.querySelector(".orbit-edge")).toBeTruthy();
    expect(readout()).toContain("例会10:00–11:0060 分钟");
    expect(booking.getAttribute("aria-pressed")).toBe("true");
    await act(async () => booking.click());
    expect(readout()).toContain("135剩余空档");
    await act(async () => button(".orbit-gaps button").click());
    expect(readout()).toContain("09:45–10:00");
    await act(async () => button('[aria-label="后一天"]').click());
    expect(container.querySelector(".orbit-edge")).toBeNull();
    expect(readout()).toContain("240全天空档");
  });

  test("专注准备时长不超过当前短空档", async () => {
    await render("09:59");
    await act(async () => button(".orbit-primary").click());
    expect(openFocus).toHaveBeenCalledExactlyOnceWith(undefined, 1);
  });
});
