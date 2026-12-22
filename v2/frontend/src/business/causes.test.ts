import { expect, test } from "vitest";
import { amount, version, candidate, describeFinding, type Findings } from "./causes";
const row = candidate({ title: "核对单价", check: "查报价" });
const v1 = {
  revision: 1,
  created: null,
  items: [row],
  confirmedAmount: "0.00",
  residual: "210.00",
  warnings: [],
};
const current: Findings = { ...v1, revision: 2, items: [], history: [v1] };
test("人工选择旧版，不回退到新版本", () => {
  expect(version(current, "1")).toBe(v1);
  expect(version(current, "17")).toBeUndefined();
  expect(version(current, null)).toBe(current);
});
test("保留分和负数", () => {
  expect(amount("-12345678912345.01")).toEqual("-12,345,678,912,345.01");
  expect(amount("0.00")).toBe("0.00");
  expect(amount(null)).toBe("待核");
});
test("建议只是思路，没有证据或金额", () => {
  expect(row.status).toBe("pending");
  expect(row.support).toBe("");
  expect(row.amount).toBeNull();
  expect(describeFinding(v1)).toContain("核查思路　查报价");
  expect(describeFinding(v1)).toContain("未解释差额 210.00");
});
