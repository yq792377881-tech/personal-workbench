import { expect, test } from "vitest";
import { evidenceFor, comparePassages } from "./evidence";
import { passages } from "./notes";

test("中文问题返回匹配的原句和实际行号，不用标题和路径冒充正文依据", () => {
  const rows = passages(
    "交接/样本.md",
    "# 样本交接\r\n\r\n先查看记录。\r\n到场后签字。样本交接时要核对编号和数量。\r\n\r\n外出前登记。",
  );
  expect(evidenceFor(rows, "样本交接要核对哪些信息？").map((r) => r.quote)).toEqual([
    { reference: "[[交接/样本#样本交接]] · 第 4 行", fact: "样本交接时要核对编号和数量。" },
  ]);
  expect(evidenceFor([rows[1]], "样本交接")).toEqual([]);
  expect(evidenceFor(rows, "请问怎么做？")).toEqual([]);
});

test("多行方法保留执行条件和上下文，片段中的数字与英文须完整匹配", () => {
  const rows = passages(
    "方法.md",
    "# 保存\n按 SOP 核对温度。\n超过 15 分钟登记异常。\n\n超过 150 分钟登记异常。",
  );
  expect(evidenceFor(rows, "核对温度 登记异常")[0].quote).toEqual({
    reference: "[[方法#保存]] · 第 2–3 行",
    fact: rows[0].text,
  });
  expect(evidenceFor(rows, "１５ 分钟登记异常").map((r) => r.quote.fact)).toEqual(["超过 15 分钟登记异常。"]);
  expect(evidenceFor(rows, "sop")[0].quote.fact).toBe("按 SOP 核对温度。");
  expect(evidenceFor(rows, "OP")).toEqual([]);
});

test("完全相同和措辞相近分组显示，不把否定或数值改变视为同一原文", () => {
  const rows = [
    ...passages("甲.md", "交接后必须在 24 小时内核对标签与样本数量。"),
    ...passages("乙.md", "交接后必须在 24 小时内核对标签与样本数量。"),
    ...passages("丙.md", "交接后不必在 48 小时内核对标签与样本数量。"),
    ...passages("丁.md", "会议资料整理。"),
  ];
  const results = comparePassages(rows);
  expect(results).toHaveLength(2);
  expect(results[0]).toMatchObject({ left: rows[0], right: rows[1], equal: true });
  expect(results[1]).toMatchObject({ right: rows[2], equal: false });
  expect(comparePassages(rows, rows[2]).map((p) => p.right)).toEqual([rows[0], rows[1]]);
  expect(comparePassages(rows, rows[3])).toEqual([]);
});

test("相同段落再多也只对照首段，限制问答结果数量", () => {
  const rows = passages("示例.md", Array(500).fill("先核对交接记录。").join("\n\n"));
  expect(comparePassages(rows)).toHaveLength(499);
  expect(evidenceFor(rows, "交接记录")).toHaveLength(8);
});
