import { expect, test } from "vitest";
import { parseLine } from "./parse";

const today = "2026-12-17";

test("清单的序号、日期、估时和优先级可以一起核对", () => {
  expect(parseLine("1. 明天整理培训签到表 25分钟 高优先级", today)).toEqual({
    title: "整理培训签到表",
    dueDate: "2026-12-18",
    minutes: 25,
    priority: "high",
    tokens: { dueDate: "明天", minutes: "25分钟", priority: "高优先级" },
    completed: false,
    warnings: [],
  });
  expect(parseLine("（二）下周一 核对交接清单 1小时", today)).toMatchObject({
    title: "核对交接清单",
    dueDate: "2026-12-21",
    minutes: 60,
    warnings: [],
  });
});

test("已勾选的 Markdown 清单单独标记", () => {
  expect(parseLine("- [X] 归档", today)).toMatchObject({ title: "归档", completed: true });
  expect(parseLine("☑ 归档", today)).toMatchObject({ title: "归档", completed: true });
  expect(parseLine("* [ ] 归档", today)).toMatchObject({ title: "归档", completed: false });
  expect(parseLine("3、[x] 归档", today)).toMatchObject({ title: "归档", completed: true });
});

test("以传入的上海日期为准，按自然周跨年，周日归入本周", () => {
  for (const [word, expected] of [
    ["今天", today],
    ["后天", "2026-12-19"],
    ["本周五", "2026-12-18"],
    ["这周日", "2026-12-20"],
    ["下星期天", "2026-12-27"],
    ["2028-02-29", "2028-02-29"],
  ]) {
    expect(parseLine(word + " 填表", today)).toMatchObject({ title: "填表", dueDate: expected });
  }
  expect(parseLine("本周一 填表", "2027-01-03").dueDate).toBe("2026-12-28");
  expect(parseLine("下周一 填表", "2026-12-31").dueDate).toBe("2027-01-04");
  expect(parseLine("明天 填表", "2028-02-28").dueDate).toBe("2028-02-29");
  expect(parseLine("明天 填表", "").dueDate).toBeUndefined();
});

test("小时、分钟和优先级标签可放在不同位置", () => {
  for (const [word, expected] of [
    ["半小时", 30],
    ["1.5小时", 90],
    ["1小时30分钟", 90],
    ["估时15 分钟", 15],
    ["24小时", 1440],
  ]) {
    expect(parseLine("低优先级，准备议程，" + word, today)).toMatchObject({
      title: "准备议程",
      minutes: expected,
      priority: "low",
    });
  }
  expect(parseLine("紧急 核对交接 截止明天", today)).toMatchObject({
    title: "核对交接",
    dueDate: "2026-12-18",
    priority: "high",
  });
  expect(parseLine("核对交接 截止： 明天 预计用时 45分钟", today)).toMatchObject({
    title: "核对交接",
    dueDate: "2026-12-18",
    minutes: 45,
  });
  expect(parseLine("核对交接 优先级中", today).priority).toBe("medium");
});

test("多日期、时间点、无效或不完整的日期保留原文，明示待核", () => {
  for (const raw of [
    "明天或后天排班",
    "明天 15:30 开会",
    "本周五下午开会",
    "2026-02-29 交接",
    "周一 例会",
    "核对明天的安排",
    "明天的安排",
    "明天起整理材料",
    "下周检查",
    "3月8日 访谈",
    "明天或2027/1/3",
  ]) {
    const parsed = parseLine(raw, today);
    expect(parsed.dueDate, raw).toBeUndefined();
    expect(parsed.title, raw).toBe(raw);
    expect(parsed.warnings.length, raw).toBeGreaterThan(0);
  }
});

test("用时不明确或超限不写入用时，保留输入", () => {
  for (const raw of [
    "整理 0分钟",
    "整理 1.1分钟",
    "整理 1441分钟",
    "整理 1小时90分钟",
    "整理 30分钟 45分钟",
    "30分钟后 核对",
    "核对30分钟内的记录",
    "整理 -30分钟",
  ]) {
    const parsed = parseLine(raw, today);
    expect(parsed.minutes, raw).toBeUndefined();
    expect(parsed.title, raw).toBe(raw);
    expect(parsed.warnings.length, raw).toBeGreaterThan(0);
  }
});

test("不按编号、日期片段、事项名或其他业务数字推断", () => {
  for (const raw of [
    "#3/4 汇总 12 月共 30 份，金额 1.5 万",
    "每100份减少15分钟成本",
    "核对 3/4 表单",
    "非紧急问题清单",
    "紧急联系人核实",
    "2026.12.29版本变更 20%",
  ]) {
    const parsed = parseLine(raw, today);
    expect(parsed.title).toBe(raw);
    expect(parsed.tokens).toBeUndefined();
  }
});

test("冲突优先级不选任何一个，空标题提示补充", () => {
  const parsed = parseLine("核对记录 高优先级 低优先级", today);
  expect(parsed.priority).toBeUndefined();
  expect(parsed.warnings.length).toBeGreaterThan(0);
  expect(parseLine("今天 30分钟", today).warnings).toContain("请补充待办标题。");
});
