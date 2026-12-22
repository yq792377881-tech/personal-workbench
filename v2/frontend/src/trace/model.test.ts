import { expect, it } from "vitest";
import { destination, impactText, pathText } from "./model";

it("前置和后续均按执行次序排列，不改变接口的路径", () => {
  const edge = { id: 5, via: [7, 9] };
  expect(pathText(2, "upstream", edge)).toBe("#5 → #9 → #7 → #2");
  expect(pathText(2, "downstream", edge)).toBe("#2 → #7 → #9 → #5");
  expect(pathText(2, "upstream", { id: 5, via: [] })).toBe("");
});
it("区分直接解除前置、旁支受阻和间接后续", () => {
  const impact = { ready: [6], missing: [3], blocked: [7], downstream: [6, 7, 9] };
  expect(impactText({ status: "todo", impact })).toBe(
    "还需完成 1 项直接前置，完成本条后可推进 1 项后续，1 项后续仍需等待",
  );
  expect(impactText({ status: "done", impact })).toBe("1 项后续仍需等待");
});
it("定位已结跟进与所属事项，来源原句只在本页查看", () => {
  expect(destination({ kind: "attention", id: 9, closed: true })).toBe("#/attention?focus=9&view=history");
  expect(destination({ kind: "risk", id: 4 })).toBe("#/matters/4");
  expect(destination({ kind: "source", id: 9 })).toBeUndefined();
});
