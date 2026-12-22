import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, test, vi } from "vitest";
import { DayReplay } from "./DayReplay";

const date = "2026-12-15";
const events = [
  { kind: "created", time: "09:00", source: "待办 #1", title: "先登记" },
  {
    kind: "placed",
    time: "09:00",
    source: "排程 #2 / 待办 #1",
    title: "再安排",
    detail: "未排期 → 09:30–10:00",
  },
  { kind: "plan", time: "09:30", end: "10:00", source: "排期 #3", title: "计划时段" },
];
const container = document.createElement("div");
let root: ReturnType<typeof createRoot>;
const append = vi.fn();
const fetcher = vi.fn<typeof fetch>();
async function open(rows = events) {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal(
    "fetch",
    fetcher.mockResolvedValueOnce(
      Response.json({ date, planned: 30, actual: null, events: rows, pending: [] }),
    ),
  );
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => root.render(<DayReplay date={date} extra="" append={append} />));
}
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.resetAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});
const button = (label: string) => container.querySelector<HTMLButtonElement>('[aria-label="' + label + '"]')!;

test("日程回放仅按日读取，未登记保留未知，同一分钟可用方向键逐条查看", async () => {
  await open();
  expect(fetcher.mock.calls[0][0]).toBe("/api/planning/replay/?date=" + date);
  expect(container.textContent).toContain("工时 未登记");
  const range = container.querySelector("input")!;
  expect(range.getAttribute("aria-valuetext")).toContain("先登记");
  await act(async () => {
    range.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
  });
  expect(range.getAttribute("aria-valuetext")).toContain("再安排");
  expect(append).not.toHaveBeenCalled();
  await act(async () => container.querySelector<HTMLButtonElement>(".replay-current button")!.click());
  const line = append.mock.calls[0][0];
  expect(line).toContain("排程 #2 / 待办 #1");
  expect(line).toContain("未排期 → 09:30–10:00");
  await act(async () => root.render(<DayReplay date={date} extra={line} append={append} />));
  expect(container.querySelector<HTMLButtonElement>(".replay-current button")!.disabled).toBe(true);
  expect(fetcher).toHaveBeenCalledTimes(1);
});

test("只有按播放才前进，暂停、重播及跳转不会写入复盘", async () => {
  await open();
  vi.useFakeTimers();
  await act(async () => vi.advanceTimersByTime(5000));
  expect(button("上一条记录").disabled).toBe(true);
  await act(async () => button("播放回放").click());
  await act(async () => vi.advanceTimersByTime(2800));
  await act(async () => button("暂停回放").click());
  await act(async () => vi.advanceTimersByTime(5000));
  expect(button("下一条记录").disabled).toBe(false);
  await act(async () => button("下一条记录").click());
  expect(button("下一条记录").disabled).toBe(true);
  await act(async () => button("重新播放").click());
  expect(button("上一条记录").disabled).toBe(true);
  expect(append).not.toHaveBeenCalled();
  expect(fetcher).toHaveBeenCalledTimes(1);
});

test("无记录的日期不展示空播放器", async () => {
  await open([]);
  expect(container.querySelector(".day-replay")).toBeNull();
});
