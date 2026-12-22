import dayjs from "dayjs";
import type { Priority } from "../types";

type ParsedLine = {
  title: string;
  dueDate?: string;
  minutes?: number;
  priority?: Priority;
  warnings: string[];
  completed: boolean;
  tokens?: Partial<Record<"dueDate" | "minutes" | "priority", string>>;
};

const listPrefix =
  /^(?:[-+*](?=\s|\[)|[•·●▪]|[（(][\d一二三四五六七八九十]+[）)]|[\d一二三四五六七八九十]+(?:[、)）]|[.．](?!\d)))\s*/;
const dateWord =
  /(?:(?:截止(?:日期|日)?|最迟)[：:]?\s*)?(今天|今日|明天|明日|后天|大后天|(?:本|这|下下|下)?(?:周|星期)[一二三四五六日天末]|(?<![\d#])\d{4}[-/]\d{1,2}[-/]\d{1,2}(?!\d)|(?:\d{4}年)?\d{1,2}月\d{1,2}[日号]|月底|下周|下月)(?:之前|前|截止)?/g;
const timeOfDay =
  /(?:凌晨|早上|上午|中午|下午|晚上|下班前|\d{1,2}[:：]\d{2}|[\d一二三四五六七八九十两]{1,3}点)/;
const duration =
  /(?:(?:预计用时|预计|估时|用时|耗时)[：:]?\s*)?(半小时|(?<![\d.])\d+(?:\.\d+)?\s*(?:小时(?:\s*\d+\s*分钟)?|分钟))/g;
const importance = /[高中低]优先级|优先级[：:]?[高中低]|紧急/g;
const separator = /[\s，,；;]/;

function resolveDate(word: string, today: string) {
  const format = "YYYY-MM-DD";
  const valid = (date: string) => /^\d{4}-\d{2}-\d{2}$/.test(date) && dayjs(date).format(format) === date;
  if (valid(word)) return word;
  if (!valid(today)) return;
  const anchor = dayjs(today);
  if (/^(今天|今日|明天|明日|后天)$/.test(word)) {
    return anchor.add("今明后".indexOf(word[0]), "day").format(format);
  }
  if (/^[本这下](周|星期)[一二三四五六日天]$/.test(word)) {
    const day = Math.min("一二三四五六日天".indexOf(word.slice(-1)), 6);
    const monday = anchor.subtract((anchor.day() + 6) % 7, "day");
    return monday.add(day + (word.startsWith("下") ? 7 : 0), "day").format(format);
  }
}

function resolveMinutes(word: string) {
  if (word === "半小时") return 30;
  const [first, extra] = word.match(/\d+(?:\.\d+)?/g)!.map(Number);
  if (extra !== undefined && (!Number.isInteger(first) || extra >= 60)) return;
  const minutes = word.includes("小时") ? first * 60 + (extra ?? 0) : first;
  if (Number.isInteger(minutes) && minutes >= 1 && minutes <= 1440) return minutes;
}

// 只提取独立标注和句首日期，避免把“核对明天的安排”“30分钟后”改成期限或工时。
export function parseLine(raw: string, today: string): ParsedLine {
  let title = raw.trim().replace(listPrefix, "");
  const check = title.match(/^(?:\[[ xX✓✔]\]|☑|☐|✅)\s*/);
  if (check) title = title.slice(check[0].length);
  const result: ParsedLine = { title, warnings: [], completed: !!check && /[xX✓✔☑✅]/.test(check[0]) };
  function candidate(pattern: RegExp, label: string) {
    const matches = [...title.matchAll(pattern)];
    if (matches.length > 1) result.warnings.push("有多个" + label + "，请手动核对。");
    return matches.length === 1 ? matches[0] : undefined;
  }
  function remove(field: keyof NonNullable<ParsedLine["tokens"]>, match: RegExpMatchArray) {
    const start = match.index!;
    const before = title.slice(0, start).replace(/[\s，,；;]+$/, "");
    const after = title.slice(start + match[0].length).replace(/^[\s，,；;]+/, "");
    if (start && !separator.test(title[start - 1])) return false;
    const leadingDate = field === "dueDate" && !start && !/^(的|以后|起|至|到|或)/.test(after);
    if (after && !leadingDate && !separator.test(title[start + match[0].length])) return false;
    (result.tokens ??= {})[field] = match[0];
    title = [before, after].filter(Boolean).join(" ");
    return true;
  }

  const rank = candidate(importance, "优先级");
  if (rank && remove("priority", rank)) {
    result.priority = rank[0].includes("低") ? "low" : rank[0].includes("中") ? "medium" : "high";
  }
  const span = candidate(duration, "用时");
  if (span) {
    const minutes = resolveMinutes(span[1]);
    if (!minutes) result.warnings.push("请核对用时，应为 1 至 1440 的整分钟数。");
    else if (remove("minutes", span)) result.minutes = minutes;
    else result.warnings.push("用时含义不明确，请手动核对。");
  }
  const date = candidate(dateWord, "日期");
  if (timeOfDay.test(title)) {
    result.warnings.push("原文含具体时段，请核对截止日，时刻保留在标题中。");
  } else if (date) {
    const dueDate = resolveDate(date[1], today);
    if (dueDate && remove("dueDate", date)) result.dueDate = dueDate;
    else result.warnings.push("日期含义不明确，请核对或手动选择。");
  }
  if (!title) result.warnings.push("请补充待办标题。");
  result.title = title;
  return result;
}
