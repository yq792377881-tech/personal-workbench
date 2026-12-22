import { test, expect } from "vitest";
import { filterEvidence, appendReceipt, proposedBatch, type Evidence } from "./intake";
const pair = (id: number, quote: string) =>
  ({ source: { name: "材料" + id, id }, clue: { topic: "复核日期", quote } }) as Evidence;
test("本次材料与文字检索均保留整组跨材料证据", () => {
  const first = [pair(1, "周一核实"), pair(2, "周二核实")];
  const rest = [pair(3, "周三核实")];
  expect(filterEvidence([first, rest], 2, "周一")).toEqual([first]);
  expect(filterEvidence([first, rest], 2, "材料3")).toEqual([]);
  expect(filterEvidence([first, rest], undefined, "日期")).toHaveLength(2);
});
test("累积实际关联结果去重，不带入忽略项和无效编号", () => {
  expect(
    [7, null, 4, 7, 0, -1, 1.5, Number.MAX_SAFE_INTEGER + 1].reduce<number[]>(appendReceipt, []),
  ).toEqual([7, 4]);
});
test("只提交候选的原文依据和已核对日期，重试保持批次一致", () => {
  const task = { title: "复查记录", quote: "我负责复查记录", dueDate: null };
  const payload = proposedBatch("周会", "inbox-123456789", [task]);
  expect(payload).toEqual({
    source: "收集箱 · 周会",
    requestId: "inbox-123456789",
    actions: [{ kind: "task", title: "复查记录", notes: "原文依据　我负责复查记录", dueDate: null }],
  });
  expect(proposedBatch("周会", "inbox-123456789", [task])).toEqual(payload);
  expect([...proposedBatch("例".repeat(160), "inbox-123456789", [task]).source]).toHaveLength(120);
});
