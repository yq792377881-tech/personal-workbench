import dayjs from "dayjs";
import type { TimeData, TimeEntry, TimeFields } from "./api";

export function clock(minute: number) {
  return String(Math.floor(minute / 60)).padStart(2, "0") + ":" + String(minute % 60).padStart(2, "0");
}

// 手机数字键盘可直接输入 930 或 0930。24:00 只能表示当天的结束边界。
export function minutes(text: string, end = false) {
  const match = /^(\d{1,2})[:：]?([0-5]\d)$/.exec(text.trim());
  if (!match) return null;
  const minute = Number(match[1]) * 60 + Number(match[2]);
  return minute < 1440 || (end && minute === 1440) ? minute : null;
}

type Input = Omit<TimeFields, "start" | "end"> & { start: string; end: string };

export function checkInterval(
  input: Input,
  data: TimeData,
  entry?: TimeEntry,
): { fields: TimeFields; error?: undefined } | { error: string; fields?: undefined } {
  if (entry) {
    const current = data.entries.find((other) => entry.id === other.id);
    if (!current || current.revision !== entry.revision || current.task !== entry.task)
      return { error: "记录已删除或变更，请关闭后重新核对。" };
  }
  if ((!entry && !input.task) || (entry && input.task !== entry.task))
    return { error: "请选择要登记的待办。" };
  const { day } = input;
  if (!day || day < "1900-01-01" || day > data.today || dayjs(day).format("YYYY-MM-DD") !== day)
    return { error: "请选择今天或以前的有效日期。" };
  const start = minutes(input.start);
  const end = minutes(input.end, true);
  if (start === null || end === null) return { error: "请填写实际开始和结束时间，例如 09:30。" };
  if (end <= start) return { error: "结束时间应晚于开始时间。跨日工作请按天分开记录。" };
  if (day === data.today && end > minutes(data.now)!)
    return { error: "结束时间不能晚于当前上海时间 " + data.now + "。" };
  const fields = { ...input, start, end, note: input.note.trim() };
  const collision = data.entries.find(
    (other) => other.id !== entry?.id && day === other.day && start < other.end && end > other.start,
  );
  if (collision) {
    const retry =
      !entry &&
      collision.task === fields.task &&
      collision.start === start &&
      collision.end === end &&
      collision.note === fields.note;
    if (!retry)
      return {
        error:
          "与工时记录 #" +
          collision.id +
          " 的 " +
          clock(collision.start) +
          "–" +
          clock(collision.end) +
          " 重叠，请核对后调整。",
      };
  }
  return { fields };
}
