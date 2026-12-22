import dayjs from "dayjs";
import isoWeek from "dayjs/plugin/isoWeek";
import "dayjs/locale/zh-cn";
import type { ReportSectionKey, ReportSections } from "./types";

dayjs.extend(isoWeek);
dayjs.locale("zh-cn");

export function todayString(): string {
  return dayjs().format("YYYY-MM-DD");
}

/** 日志分组标题：「今天」「昨天」「12月14日 周日」「2025年12月31日 周三」。 */
export function describeDay(date: string, now: dayjs.Dayjs = dayjs()): string {
  const day = dayjs(date).startOf("day");
  const today = now.startOf("day");
  if (day.isSame(today, "day")) {
    return "今天";
  }
  if (day.isSame(today.subtract(1, "day"), "day")) {
    return "昨天";
  }
  if (day.year() === today.year()) {
    return `${day.format("M月D日")} ${day.format("ddd")}`;
  }
  return `${day.format("YYYY年M月D日")} ${day.format("ddd")}`;
}

export interface DueDescription {
  text: string;
  overdue: boolean;
  daysLate: number;
}

/** 截止日期的人话说法，逾期时标红用。 */
export function describeDueDate(due: string | null, now: dayjs.Dayjs = dayjs()): DueDescription | null {
  if (!due) {
    return null;
  }
  const day = dayjs(due).startOf("day");
  const today = now.startOf("day");
  const diff = day.diff(today, "day");
  if (diff < 0) {
    return { text: `${day.format("M月D日")} · 逾期 ${-diff} 天`, overdue: true, daysLate: -diff };
  }
  if (diff === 0) {
    return { text: "今天到期", overdue: false, daysLate: 0 };
  }
  if (diff === 1) {
    return { text: "明天到期", overdue: false, daysLate: 0 };
  }
  if (day.year() === today.year()) {
    return { text: `${day.format("M月D日")} ${day.format("ddd")}`, overdue: false, daysLate: 0 };
  }
  return { text: day.format("YYYY年M月D日"), overdue: false, daysLate: 0 };
}

/** 「12月16日 09:30」 */
export function describeTime(iso: string): string {
  return dayjs(iso).format("M月D日 HH:mm");
}

/** 「09:30」 */
export function describeClock(iso: string): string {
  return dayjs(iso).format("HH:mm");
}

/** 本周一到周日，给区间选择器默认值用。 */
export function currentWeekRange(now: dayjs.Dayjs = dayjs()): [dayjs.Dayjs, dayjs.Dayjs] {
  const weekday = (now.day() + 6) % 7; // 周一 = 0
  const monday = now.startOf("day").subtract(weekday, "day");
  return [monday, monday.add(6, "day")];
}

/** 日期输入框显示成「12月20日」。 */
export function formatDateInput(value: dayjs.Dayjs | null): string {
  return value ? value.format("YYYY-MM-DD") : "";
}

// ---------- 周报 ----------

export const REPORT_SECTIONS: Array<[ReportSectionKey, string]> = [
  ["done", "一、本周完成"],
  ["ongoing", "二、进行中"],
  ["risks", "三、问题与风险"],
  ["next", "四、下周计划"],
];

/** 某天属于 ISO 哪一年的第几周（周一到周日）。 */
export function isoWeekInfo(day: dayjs.Dayjs = dayjs()): { year: number; week: number } {
  return { year: day.isoWeekYear(), week: day.isoWeek() };
}

/** ISO 周的周一。ISO 第 1 周总是包含 1 月 4 日。 */
export function weekMonday(year: number, week: number): dayjs.Dayjs {
  const jan4 = dayjs(`${year}-01-04`);
  const mondayOfWeek1 = jan4.subtract((jan4.day() + 6) % 7, "day");
  return mondayOfWeek1.add((week - 1) * 7, "day");
}

/** 「12-14 ~ 12-20 · 第 51 周」 */
export function describeWeek(year: number, week: number): string {
  const monday = weekMonday(year, week);
  const sunday = monday.add(6, "day");
  return `${monday.format("MM-DD")} ~ ${sunday.format("MM-DD")} · 第 ${week} 周`;
}

/** 和后端 build_report_text 一模一样：标题 + 四个固定段落，空段落写「无」。 */
export function buildReportText(title: string, sections: ReportSections): string {
  const blocks = [title.trim()];
  for (const [key, heading] of REPORT_SECTIONS) {
    const lines = (sections[key] ?? "")
      .split("\n")
      .map((line) => line.trim())
      .filter(Boolean);
    blocks.push(`${heading}\n${lines.length > 0 ? lines.join("\n") : "无"}`);
  }
  return blocks.join("\n\n");
}
