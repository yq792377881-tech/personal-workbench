import { expect, test } from "vitest";
import { defaultEvidence, reviseTitle, similarTopics } from "./evidenceSelection";

const original = { clue: { topic: "核对交接清单" } };
const other = { clue: { topic: "复核交接清单" } };

test("同题材料仍可一起处理，相近措辞由人逐条确认", () => {
  expect(defaultEvidence([original, original])).toHaveLength(2);
  expect(defaultEvidence([original, other])).toEqual([original]);
  expect(similarTopics([original, other])).toBe(true);
  expect(similarTopics([original, original])).toBe(false);
  expect(defaultEvidence([])).toEqual([]);
});

test("换选证据时联动原题，保留手动编辑或清空的标题", () => {
  expect(reviseTitle(original.clue.topic, false, [other])).toBe(other.clue.topic);
  expect(reviseTitle(original.clue.topic, false, [])).toBe("");
  expect(reviseTitle("人工确认的标题", true, [other])).toBe("人工确认的标题");
  expect(reviseTitle("", true, [original])).toBe("");
});
