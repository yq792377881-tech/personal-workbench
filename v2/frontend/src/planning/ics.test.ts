import { describe, expect, test } from "vitest";
import { overlaps, parseCalendar } from "./ics";
import type { PlanDay } from "./api";

const day: PlanDay = {
  date: "2026-12-16",
  start: "09:00",
  end: "18:00",
  slots: [],
  free: 540,
  capacity: 540,
  remaining: 540,
};
const time = "DTSTART:20261216T010000Z\nDTEND:20261216T020000Z";
const event = (body: string) => "BEGIN:VEVENT\n" + body + "\nEND:VEVENT";
const calendar = (...events: string[]) =>
  "BEGIN:VCALENDAR\n" + events.map(event).join("\n") + "\nEND:VCALENDAR";

describe("本地日历忙闲", () => {
  test("折叠行、上海和 UTC 以北京时间显示，排除敏感字段和提醒", () => {
    const data = calendar(
      'SUMMARY:私密会议\nUID:1234\nDTSTART;TZID="Asia/Shang\n hai":20261216T100000\nDTEND;TZID=Asia/Shanghai:20261216T110000\nBEGIN:VALARM\nDURATION:PT5M\nEND:VALARM',
      time,
      time,
      "DTSTART:20261215T163000Z\nDTEND:20261215T170000Z",
      "DTSTART:20261216T230000Z\nDTEND:20261217T000000Z",
    );
    const result = parseCalendar(data.replaceAll("\n", "\r\n"), [day]);
    expect(result.rows).toEqual([
      { interval: { day: day.date, start: "00:30", end: "01:00" }, reason: "超出工作时段" },
      { interval: { day: day.date, start: "09:00", end: "10:00" }, reason: "" },
      { interval: { day: day.date, start: "10:00", end: "11:00" }, reason: "" },
    ]);
    expect(Object.fromEntries(result.skipped)).toEqual({ 不在所选周: 1, 文件内相同时段: 1 });
  });

  test("不猜测未知时区，不拆解重复事件或补齐缺失时间", () => {
    const data = calendar(
      time + "\nRRULE:FREQ=WEEKLY",
      time + "\nRECURRENCE-ID:20261216T010000Z",
      time + "\nSTATUS:CANCELLED",
      time + "\nTRANSP:TRANSPARENT",
      time + "\nSTATUS:TENTATIVE",
      "DTSTART;VALUE=DATE:20261216",
      "DTSTART:20261216T090000",
      "DTSTART;TZID=America/Los_Angeles:20261216T010000",
      "DTSTART:20261216T010000Z",
      "DTSTART:20260230T010000Z",
      time.replace("020000Z", "160000Z"),
      time.replace("020000Z", "020030Z"),
      time.replace("020000Z", "010000Z"),
    );
    const result = parseCalendar(data, [day]);
    expect(result.rows).toEqual([]);
    expect(Object.fromEntries(result.skipped)).toEqual({
      重复事件或例外: 2,
      已取消: 1,
      不占用时间: 1,
      状态未确定: 1,
      全天事件: 1,
      "浮动时间，未指定时区": 1,
      暂不支持该时区: 1,
      缺少开始或结束时间: 1,
      日期或时间无效: 1,
      跨日事件: 1,
      时间精度小于一分钟: 1,
      结束时间未晚于开始时间: 1,
    });
  });
  test("冲突只提示，不使用已有待办名称，不吞掉相邻的空档", () => {
    const slot = {
      id: 1,
      taskId: 1,
      start: "09:00",
      end: "10:00",
      date: day.date,
      title: "私密",
      locked: false,
      done: false,
    };
    const reason = (override: Partial<PlanDay>) =>
      parseCalendar(calendar(time), [{ ...day, ...override }]).rows[0].reason;
    expect(reason({ slots: [slot] })).toBe("与已排待办冲突");
    expect(reason({ slots: [{ ...slot, taskId: null }] })).toContain("重复");
    expect(reason({ slots: [{ ...slot, taskId: null, end: "09:30" }] })).toContain("固定占用冲突");
    expect(reason({ start: null, end: null })).toContain("设置工作时段");
    expect(reason({ start: "00:00", end: "00:00" })).toBe("休息日");
    const item = { day: day.date, start: "09:00", end: "10:00" };
    expect(overlaps(item, { ...item, start: "10:00", end: "11:00" })).toBe(false);
    expect(overlaps(item, { ...item, start: "09:59", end: "11:00" })).toBe(true);
  });
  test("损坏或取消的日历不生成部分候选", () => {
    expect(() => parseCalendar(calendar(time).replace("END:VEVENT", ""), [day])).toThrow(/日历格式/);
    expect(() =>
      parseCalendar(calendar(time).replace("BEGIN:VEVENT", "METHOD:CANCEL\nBEGIN:VEVENT"), [day]),
    ).toThrow(/已取消/);
  });
});
