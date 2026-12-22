import { afterEach, expect, it, vi } from "vitest";
import { change, focusInterval, minute, persist, restore, start } from "./clock";

const now = Date.parse("2026-12-16T16:10:37Z");
const session = start(2, 25, now);

afterEach(() => {
  persist(null);
  vi.useRealTimers();
});

it("上海日内提前结束只带入完整分钟，计时中或未满一分钟不提供时段", () => {
  expect(focusInterval(session)).toBeUndefined();
  expect(focusInterval(change(session, "finish", now + minute - 1))).toBeUndefined();
  expect(focusInterval(change(session, "finish", now + 2 * minute - 1))).toEqual({
    day: "2026-12-17",
    start: "00:10",
    end: "00:11",
  });
});

it("后台到点再恢复，按目标截止时间预填，兼容缺少起点的旧计时", () => {
  vi.useFakeTimers();
  vi.setSystemTime(now + 30 * minute);
  persist(session);
  const finished = restore()!;
  expect(focusInterval(finished)).toEqual({ day: "2026-12-17", start: "00:10", end: "00:35" });
  persist(finished);
  expect(focusInterval(restore()!)).toEqual(focusInterval(finished));
  persist({ ...session, startedAt: undefined });
  expect(focusInterval(restore()!)).toBeUndefined();
});

it("暂停或跨上海午夜时不生成连续时段", () => {
  const paused = change(session, "pause", now + 2 * minute);
  expect(focusInterval(change(paused, "finish", now + 5 * minute))).toBeUndefined();
  const resumed = change(paused, "resume", now + 5 * minute);
  expect(focusInterval(change(resumed, "finish", now + 30 * minute))).toBeUndefined();
  const late = start(undefined, 25, Date.parse("2026-12-17T23:58:40+08:00"));
  expect(focusInterval(change(late, "finish", Date.parse("2026-12-18T00:00:01+08:00")))).toBeUndefined();
});
