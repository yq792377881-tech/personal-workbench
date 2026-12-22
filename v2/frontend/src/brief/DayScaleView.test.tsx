import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { openFocus } from "../focus/launch";
import type { PlanDay, Slot } from "../planning/api";
import { DayScale } from "./DayScale";

vi.mock("../focus/launch", () => ({ openFocus: vi.fn() }));

const meeting: Slot = {
  id: 1,
  date: "2026-12-17",
  title: "例会",
  start: "10:00",
  end: "10:30",
  locked: true,
  taskId: null,
  done: false,
};
const done = { ...meeting, id: 2, title: "交接", taskId: 7, done: true, start: "10:30", end: "11:00" };
const day: PlanDay = {
  date: meeting.date,
  start: "09:00",
  end: "17:00",
  capacity: 480,
  free: 420,
  remaining: 420,
  slots: [done, meeting],
};

const container = document.createElement("div");
let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  document.body.append(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

const render = (now?: string, plan = day) =>
  act(async () => root.render(<DayScale key={plan.date} day={plan} now={now} />));
const button = (selector: string) => container.querySelector<HTMLButtonElement>(selector)!;
const click = (selector: string) => act(async () => button(selector).click());
const text = (selector: string) => container.querySelector(selector)?.textContent;
const press = (key: string) =>
  act(async () => {
    document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true }));
  });

test("按时间排序，已完成的相邻安排仍占用时间，悬停预览不启动专注", async () => {
  await render("10:30");
  const buttons = Array.from(container.querySelectorAll(".day-scale button"));
  expect(buttons.map((node) => node.className)).toEqual(["past", "fixed", "done", "gap"]);
  expect(button(".day-scale .past").style.width).toBe("12.5%");
  expect(button('[aria-current="time"]')).toBe(button(".day-scale .done"));
  await act(async () => {
    button(".day-scale .fixed").dispatchEvent(new MouseEvent("mouseover", { bubbles: true }));
  });
  expect(text(".ribbon-hint")).toContain("10:00–10:30 例会 · 固定占用");
  expect(text(".ribbon-detail")).toBeUndefined();
  await click(".day-scale .done");
  expect(text(".ribbon-detail")).toContain("已完成");
  expect(button(".ribbon-start")).toBeNull();
  expect(openFocus).not.toHaveBeenCalled();
});

test("空档只按剩余时间启动，最长 25 分钟，开始占用时立即移除入口", async () => {
  await render("09:00");
  await click('.day-scale [aria-current="time"]');
  expect(text(".ribbon-detail")).toContain("还剩 60 分钟");
  expect(openFocus).not.toHaveBeenCalled();
  await click(".ribbon-start");
  expect(openFocus).toHaveBeenLastCalledWith(undefined, 25);
  await render("09:59");
  expect(text(".ribbon-detail")).toContain("还剩 1 分钟");
  await click(".ribbon-start");
  expect(openFocus).toHaveBeenLastCalledWith(undefined, 1);
  await render("10:00");
  expect(button(".ribbon-start")).toBeNull();
  await click(".day-scale .gap");
  expect(text(".ribbon-detail")).toContain("11:00–17:00");
  expect(button(".ribbon-start")).toBeNull();
  await render("11:00");
  expect(button(".ribbon-start")).not.toBeNull();
});

test("其他日期、工作前和下班后可以查看空档，均无游标和专注入口", async () => {
  await render(undefined, { ...day, date: "2026-12-18", slots: [], free: 480, remaining: 480 });
  await click(".day-scale .gap");
  expect(text(".ribbon-detail")).toContain("共 480 分钟");
  expect(button(".ribbon-start")).toBeNull();
  expect(container.querySelector(".day-scale i")).toBeNull();
  await render("08:59");
  await click(".day-scale .gap");
  expect(button(".ribbon-start")).toBeNull();
  await render("17:00");
  expect(button(".ribbon-start")).toBeNull();
  expect(container.querySelector(".day-scale i")).toBeNull();
});

test("键盘和详情按钮均可访问短时段，收起后回到选中时段", async () => {
  await render("09:40");
  const current = button('.day-scale [tabindex="0"]');
  await act(async () => current.focus());
  expect(text(".ribbon-hint")).toContain("还剩 20 分钟");
  await press("ArrowRight");
  expect(document.activeElement).toBe(button(".day-scale .fixed"));
  await click(".day-scale .fixed");
  await press("End");
  expect(text(".ribbon-detail")).toContain("11:00–17:00");
  await click('[aria-label="上一时段"]');
  expect(text(".ribbon-detail")).toContain("交接");
  await click('[aria-label="收起时段详情"]');
  expect(document.activeElement).toBe(button(".day-scale .done"));
  await press("Home");
  expect(document.activeElement).toBe(current);
  await click(".day-scale .gap");
  await press("Escape");
  expect(text(".ribbon-detail")).toBeUndefined();
});

test("午夜结束不会滚到下一天，休息日与未设置时间不显示时间轴", async () => {
  await render("23:58", { ...day, end: "24:00" });
  expect(text(".ribbon-ticks time:last-child")).toBe("24:00");
  await click('.day-scale [aria-current="time"]');
  await click(".ribbon-start");
  expect(openFocus).toHaveBeenCalledWith(undefined, 2);
  await render("09:00", { ...day, end: day.start });
  expect(container.childElementCount).toBe(0);
  await render("09:00", { ...day, start: null, end: null });
  expect(container.childElementCount).toBe(0);
});
