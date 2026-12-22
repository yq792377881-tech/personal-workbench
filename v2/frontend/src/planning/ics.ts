import type { PlanDay } from "./api";

export type Interval = { day: string; start: string; end: string };
export type BusyPreview = {
  rows: { interval: Interval; reason: string }[];
  skipped: Map<string, number>;
};
type Field = { params: string[]; value: string };
type EventFields = Map<string, Field>;

const invalid = "日历格式不完整，请重新导出 .ics 文件。";
const clock = new Intl.DateTimeFormat("sv-SE", {
  timeZone: "Asia/Shanghai",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

function dateTime(field?: Field): string | { day: string; time: string } {
  if (!field) return "缺少开始或结束时间";
  const { params, value } = field;
  if (params.includes("VALUE=DATE") || /^\d{8}$/.test(value)) return "全天事件";
  const match = /^(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)(\d\d)(Z?)$/.exec(value);
  if (!match) return "时间格式不完整";
  const [, year, month, day, hour, minute, second, z] = match;
  const text = year + "-" + month + "-" + day + "T" + hour + ":" + minute;
  const instant = new Date(text + ":00Z");
  if (!Number.isFinite(+instant) || !instant.toISOString().startsWith(text)) return "日期或时间无效";
  if (second !== "00") return "时间精度小于一分钟";
  const zones = params.filter((param) => param.startsWith("TZID="));
  if (zones.length > 1 || (zones.length && z)) return "时区标记冲突";
  const zone = zones[0]?.slice(5).replace(/^"([^"]+)"$/, "$1");
  if (!zone && !z) return "浮动时间，未指定时区";
  if (z || zone === "UTC" || zone === "ETC/UTC") {
    const parts = Object.fromEntries(clock.formatToParts(instant).map((p) => [p.type, p.value]));
    return { day: parts.year + "-" + parts.month + "-" + parts.day, time: parts.hour + ":" + parts.minute };
  }
  if (zone !== "ASIA/SHANGHAI") return "暂不支持该时区";
  return { day: text.slice(0, 10), time: text.slice(11) };
}

function eventInterval(fields: EventFields): string | Interval {
  const status = fields.get("STATUS")?.value;
  const transparency = fields.get("TRANSP")?.value;
  if (status === "CANCELLED") return "已取消";
  if (transparency === "TRANSPARENT") return "不占用时间";
  if (status && status !== "CONFIRMED") return "状态未确定";
  if (transparency && transparency !== "OPAQUE") return "忙闲状态不明";
  if (["RRULE", "RDATE", "EXDATE", "EXRULE", "RECURRENCE-ID"].some((key) => fields.has(key)))
    return "重复事件或例外";
  if (fields.has("DUPLICATE") || (fields.has("DTEND") && fields.has("DURATION"))) return "时间或状态字段冲突";
  const start = dateTime(fields.get("DTSTART"));
  if (typeof start === "string") return start;
  const end = dateTime(fields.get("DTEND"));
  if (typeof end === "string") return end;
  if (start.day !== end.day) return "跨日事件";
  if (start.time >= end.time) return "结束时间未晚于开始时间";
  return { day: start.day, start: start.time, end: end.time };
}

function conflict(day: PlanDay, item: Interval) {
  if (!day.start || !day.end) return "请先设置工作时段";
  if (day.start === day.end) return "休息日";
  if (item.start < day.start || item.end > day.end) return "超出工作时段";
  const slot = day.slots.find((s) => s.start < item.end && item.start < s.end);
  if (!slot) return "";
  if (slot.taskId) return "与已排待办冲突";
  if (item.start === slot.start && item.end === slot.end) return "已占用，跳过重复导入";
  return "与固定占用冲突";
}

export function overlaps(a: Interval, b: Interval) {
  return a.day === b.day && a.start < b.end && a.end > b.start;
}

export function parseCalendar(input: string, days: PlanDay[]): BusyPreview {
  // 只保留忙闲所需字段。文件内容和事件标识都不进入预览结果。
  const lines = input
    .trim()
    .replace(/\r\n?/g, "\n")
    .replace(/\n[ \t]/g, "")
    .split("\n");
  const rows: BusyPreview["rows"] = [];
  const skipped = new Map<string, number>();
  const seen = new Set<string>();
  const stack: string[] = [];
  let fields: EventFields = new Map();
  let cancelled = false;
  const skip = (reason: string) => skipped.set(reason, (skipped.get(reason) ?? 0) + 1);
  function collect() {
    const interval = eventInterval(fields);
    if (typeof interval === "string") return skip(interval);
    const day = days.find((d) => d.date === interval.day);
    if (!day) return skip("不在所选周");
    const key = [interval.day, interval.start, interval.end].join("/");
    if (seen.has(key)) return skip("文件内相同时段");
    seen.add(key);
    rows.push({ interval, reason: conflict(day, interval) });
  }
  if (lines[0].toUpperCase() !== "BEGIN:VCALENDAR" || lines.at(-1)?.toUpperCase() !== "END:VCALENDAR")
    throw new Error(invalid);
  for (const raw of lines) {
    const index = raw.indexOf(":");
    if (index < 0) continue;
    const [name, ...params] = raw.slice(0, index).toUpperCase().split(";");
    if (name === "BEGIN" || name === "END") {
      const component = raw
        .slice(index + 1)
        .trim()
        .toUpperCase();
      if (name === "BEGIN") {
        if (component === "VEVENT") {
          if (stack.length !== 1 || stack[0] !== "VCALENDAR") throw new Error(invalid);
          fields = new Map();
        }
        stack.push(component);
      } else {
        if (stack.pop() !== component) throw new Error(invalid);
        if (component === "VEVENT") collect();
      }
    } else if (
      stack.length === 1 &&
      name === "METHOD" &&
      raw
        .slice(index + 1)
        .trim()
        .toUpperCase() === "CANCEL"
    ) {
      cancelled = true;
    } else if (
      stack.at(-1) === "VEVENT" &&
      /^(DTSTART|DTEND|DURATION|TRANSP|STATUS|RRULE|RDATE|EXDATE|EXRULE|RECURRENCE-ID)$/.test(name)
    ) {
      const field = {
        params,
        value: raw
          .slice(index + 1)
          .trim()
          .toUpperCase(),
      };
      if (fields.has(name)) fields.set("DUPLICATE", field);
      fields.set(name, field);
    }
  }
  if (stack.length) throw new Error(invalid);
  if (cancelled) throw new Error("已取消的日历通知，无需导入。");
  rows.sort(
    (a, b) =>
      a.interval.day.localeCompare(b.interval.day) || a.interval.start.localeCompare(b.interval.start),
  );
  return { rows, skipped };
}
