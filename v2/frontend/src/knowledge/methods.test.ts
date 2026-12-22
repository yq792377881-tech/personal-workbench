import { describe, expect, it } from "vitest";
import { matchesReview, reviewMarkdown, reviewPayload, type Review } from "./methods";

const method: Review = {
  id: 5,
  revision: 2,
  title: "例会准备",
  date: "2026-10-17",
  fact: "会议提前结束",
  decision: "将议程提前一天发给自己",
  method: "先列待决定事项",
  applicability: "准备例会",
  validity: "valid",
  validation: "连续两次按时结束",
  validatedOn: "2026-11-01",
  reference: "[[Meeting]]",
  matter: 2,
};

describe("私人复盘方法", () => {
  it("仅改事实不触发重验，允许清空事项，保留版本但不回写服务端管理字段", () => {
    const draft = { ...method, fact: "新事实", matter: null, comparison: 7 };
    const body = reviewPayload(draft, method);
    expect(body).toMatchObject({
      revision: 2,
      matter: null,
      validity: "valid",
      validation: method.validation,
    });
    for (const field of ["comparison", "id", "validatedOn", "date", "revalidate"]) {
      expect(body).not.toHaveProperty(field);
    }
  });
  it("回到待验证时清空旧依据，重新确认修改后的方法时携带核验标记", () => {
    const changed = { ...method, method: "先列紧急问题" };
    const pending = reviewPayload({ ...changed, validity: "pending" }, method);
    expect(pending.validation).toBe("");
    expect(pending.revalidate).toBeUndefined();
    expect(reviewPayload(method, method, true).revalidate).toBe(true);
    expect(reviewPayload(changed, method).revalidate).toBe(true);
    expect(reviewPayload({ ...method, applicability: "专题会" }, method).revalidate).toBe(true);
    expect(reviewPayload({ ...method, validity: "retired", validation: "规则变化" }, method).revalidate).toBe(
      true,
    );
  });
  it("允许按事项、验证依据、适用范围和笔记名查找方法，仅有事实的复盘不参与待验证筛选", () => {
    for (const text of ["团队任务", "两次", "例会", "meeting", "2026-11"]) {
      expect(matchesReview(method, text, "valid", "#1 团队任务")).toBe(true);
    }
    expect(matchesReview(method, "", "retired", "")).toBe(false);
    const incomplete = { ...method, method: "", validity: "pending" as const };
    expect(matchesReview(incomplete, "", "pending", "")).toBe(false);
    expect(matchesReview(incomplete, "", "all", "")).toBe(true);
  });
  it("导出保留出处和核验信息，并区分停用原因与验证依据", () => {
    const result = reviewMarkdown(method, "#1 团队任务");
    for (const text of [
      "#1 团队任务",
      "已验证 · 2026-11-01",
      method.reference,
      method.applicability,
      method.validation,
    ]) {
      expect(result).toContain(text);
    }
    const retired = reviewMarkdown({ ...method, validity: "retired", validation: "不再适用" }, "");
    expect(retired).toContain("## 停用原因\n\n不再适用");
    expect(retired).not.toContain("## 验证依据");
  });
});
