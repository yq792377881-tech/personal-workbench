import dayjs from "dayjs";
import { describe, expect, it } from "vitest";
import {
  buildReportText,
  currentWeekRange,
  describeDay,
  describeDueDate,
  describeTime,
  describeWeek,
  isoWeekInfo,
  weekMonday,
} from "./format";

const now = dayjs("2026-12-16T09:00:00+08:00");

describe("describeDay", () => {
  it("把今天和昨天说成人话", () => {
    expect(describeDay("2026-12-16", now)).toBe("今天");
    expect(describeDay("2026-12-15", now)).toBe("昨天");
  });

  it("同年显示月日和星期，跨年带年份", () => {
    expect(describeDay("2026-12-14", now)).toBe("12月14日 周一");
    expect(describeDay("2025-12-31", now)).toBe("2025年12月31日 周三");
  });
});

describe("describeDueDate", () => {
  it("逾期时给出天数和标红标记", () => {
    expect(describeDueDate("2026-12-13", now)).toEqual({ text: "12月13日 · 逾期 3 天", overdue: true, daysLate: 3 });
  });

  it("今天、明天、本周内和跨年各有说法", () => {
    expect(describeDueDate("2026-12-16", now)?.text).toBe("今天到期");
    expect(describeDueDate("2026-12-17", now)?.text).toBe("明天到期");
    expect(describeDueDate("2026-12-19", now)?.text).toBe("12月19日 周六");
    expect(describeDueDate("2027-01-05", now)?.text).toBe("2027年1月5日");
    expect(describeDueDate(null, now)).toBeNull();
  });
});

describe("currentWeekRange", () => {
  it("周一到周日，周三算出来是 12-14 到 12-20", () => {
    const [monday, sunday] = currentWeekRange(now);
    expect(monday.format("YYYY-MM-DD")).toBe("2026-12-14");
    expect(sunday.format("YYYY-MM-DD")).toBe("2026-12-20");
  });

  it("周日当天仍属于本周", () => {
    const [monday, sunday] = currentWeekRange(dayjs("2026-12-20T23:00:00+08:00"));
    expect(monday.format("YYYY-MM-DD")).toBe("2026-12-14");
    expect(sunday.format("YYYY-MM-DD")).toBe("2026-12-20");
  });
});

describe("describeTime", () => {
  it("输出月日和时分", () => {
    expect(describeTime("2026-12-16T09:30:00+08:00")).toBe("12月16日 09:30");
  });
});

describe("周报相关", () => {
  it("12 月 16 日是 2026 年第 51 周，周一为 12-14", () => {
    expect(isoWeekInfo(dayjs("2026-12-16"))).toEqual({ year: 2026, week: 51 });
    expect(weekMonday(2026, 51).format("YYYY-MM-DD")).toBe("2026-12-14");
    expect(describeWeek(2026, 51)).toBe("12-14 ~ 12-20 · 第 51 周");
  });

  it("按固定模板拼纯文本，空段落写「无」", () => {
    const text = buildReportText("实验室运营周报（12-14 ~ 12-20）", {
      done: "1. 交付时效整改：复核 11 月时效数据\n2. 整理会议纪要",
      ongoing: "1. 交付时效整改 — 出整改方案",
      risks: "",
      next: "1. 12-22 前提交 12 月成本分析",
    });
    expect(text).toBe(
      "实验室运营周报（12-14 ~ 12-20）\n\n" +
        "一、本周完成\n1. 交付时效整改：复核 11 月时效数据\n2. 整理会议纪要\n\n" +
        "二、进行中\n1. 交付时效整改 — 出整改方案\n\n" +
        "三、问题与风险\n无\n\n" +
        "四、下周计划\n1. 12-22 前提交 12 月成本分析",
    );
  });
});
