import { describe, expect, test } from "vitest";
import { causeDraft, readCause, savedCause, type ExplanationLog } from "./causeFollowUp";

const query = (raw: string) => readCause(new URLSearchParams(raw));
const ref = { comparison: 8, revision: 1, cause: 1 };
const cause = {
  title: "耗材单价变动",
  status: "pending" as const,
  amount: null,
  support: "表一",
  counter: "",
  decision: "核查两期入库台账",
};
const log: ExplanationLog = {
  revision: 2,
  items: [{ ...cause, status: "confirmed", amount: "0.00", decision: "同批次单价一致" }],
  history: [{ revision: 1, items: [cause] }],
};

describe("从原因核查登记跟进", () => {
  test("普通跟进不带引用，核查链接验证三个编号", () => {
    expect(query("comparison=8")).toBeNull();
    expect(query("comparison=8&revision=1&cause=1")).toEqual(ref);
    for (const bad of [
      "revision=1",
      "comparison=8&cause=1",
      "comparison=8&revision=1&cause=1&cause=2",
      "comparison=8&revision=1&cause=31",
      "comparison=8&revision=1e2&cause=1",
      "comparison=8&revision=1&cause=0",
    ])
      expect(() => query(bad)).toThrow();
  });
  test("指定历史版本，不沿用新版结论和金额", () => {
    const draft = causeDraft(log, ref, "2026-11");
    expect(Object.keys(draft).sort()).toEqual(["reason", "title"]);
    expect(draft.reason).toContain("待核，暂不归因");
    expect(draft.reason).toContain("核查两期入库台账");
    expect(draft.reason).not.toContain("同批次单价一致");
    const now = causeDraft(log, { ...ref, revision: 2 }, "2026-11");
    expect(now.reason).toContain("已核实金额 0.00 元");
  });
  test("原因不存在时不回落到最新版本", () => {
    expect(() => causeDraft(log, { ...ref, cause: 2 }, "2026-11")).toThrow();
    expect(() => causeDraft(log, { ...ref, revision: 3 }, "2026-11")).toThrow();
  });
  test("编辑正文后保留原比较版本，缺少或错配的引用不生成链接", () => {
    const { reason } = causeDraft(log, ref, "2026-11");
    const link = savedCause(8, reason);
    expect(link?.href).toBe("#/causes?focus=8&revision=1");
    expect(savedCause(8, link?.line + "\n修改后的核查依据")?.body).toBe("修改后的核查依据");
    expect(savedCause(7, reason)).toBeNull();
    expect(savedCause(null, reason)).toBeNull();
    expect(savedCause(8, "普通备注\n" + reason)).toBeNull();
  });
});
