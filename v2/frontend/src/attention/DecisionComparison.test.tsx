import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { DecisionComparison, DecisionDate, DecisionReason } from "./DecisionComparison";
import { AttentionPage } from "./AttentionPage";
import {
  appendChoice,
  applyPlans,
  emptyPlan,
  emptyPlans,
  problem,
  readPlans,
  reasonParts,
  type Plans,
} from "./decisionPlans";

const confirm = vi.hoisted(() => vi.fn());
vi.mock("../context", () => ({
  useWorkbench: () => ({ message: { success: vi.fn(), warning: vi.fn(), error: vi.fn() }, refresh: vi.fn() }),
}));
vi.mock("../components/MatterPicker", () => ({ MatterPicker: () => null }));
vi.mock("antd", async (original) => {
  const antd = await original<typeof import("antd")>();
  return {
    ...antd,
    App: { useApp: () => ({ modal: { confirm } }) },
    Modal: ({
      children,
      footer,
      onCancel,
      onOk,
    }: {
      children: ReactNode;
      footer?: ReactNode;
      onCancel: () => void;
      onOk: () => void;
    }) => (
      <section role="dialog">
        {children}
        {footer ?? (
          <>
            <button onClick={onCancel}>取消外层</button>
            <button onClick={onOk}>确认外层</button>
          </>
        )}
      </section>
    ),
  };
});
const value: Plans = {
  plans: [
    {
      ...emptyPlan(),
      name: "延后",
      收益: "稳妥",
      风险: "可能延期",
      依据: "预算表\n　　多行原文\n方案 2　另一句",
    },
    { ...emptyPlan(), name: "按期", 约束: "按原定时间", 成本: "加班", 缺口: "还需核对交付" },
  ],
  preferred: 1,
  why: "基于现有记录\n仍需确认执行时间",
};

test("多行字段可再编辑，替换只触及独立比较区段，保留前文、空白和后续引用", () => {
  const reason = "原始判断  \n引用来源原句\n";
  const inserted = applyPlans(reason, reason, value);
  expect(inserted.startsWith(reason)).toBe(true);
  expect(readPlans(inserted)?.value).toEqual(value);
  const suffix = "\n\n原句　等待补充结果。\n出处　会议纪要 · 第 4 行";
  const latest = inserted + suffix;
  const next = { ...value, preferred: null, why: "重新考虑" };
  const updated = applyPlans(latest, latest, next);
  expect(updated).toBe(applyPlans(reason, reason, next) + suffix);
  expect(readPlans(updated)?.value).toEqual(next);
  expect(() => applyPlans(inserted, latest, next)).toThrow("变更");
});

test("遇到缺字段、重复区段、额外未知行、版本不匹配或标记嵌入引文均拒绝覆盖", () => {
  const block = applyPlans("", "", value);
  for (const text of [
    block + block,
    block.slice(0, -2),
    block.replace("风险", "其他"),
    block.replace("收益", "附加原文\n收益"),
    block.replace("v1", "v2"),
    "原句　" + block,
    block + "后缀",
  ]) {
    expect(() => applyPlans(text, text, value)).toThrow("已保留原文");
  }
  expect(problem({ ...value, why: "【个人方案比较 · v1】" })).toContain("标记");
  expect(readPlans("以前的判断\n方案一 · 临时方案")).toBeNull();
});

test("两到四个名称必须明确，倾向由用户选择，追加结论不覆盖旧文也不重复", () => {
  expect(problem(emptyPlans())).toContain("名称");
  expect(problem({ ...value, plans: [value.plans[0], value.plans[0]] })).toContain("不同");
  expect(
    problem({
      ...value,
      plans: [...value.plans, { ...emptyPlan(), name: "丙" }, { ...emptyPlan(), name: "丁" }],
    }),
  ).toBe("");
  expect(problem({ ...value, plans: Array(5).fill(value.plans[0]) })).toContain("2 至 4");
  expect(() => appendChoice("原结论", { ...value, preferred: null })).toThrow("先选择");
  const text = appendChoice("原结论  ", value);
  expect(text).toBe("原结论  \n\n选择方案　按期\n判断理由　" + value.why);
  expect(appendChoice(text, value)).toBe(text);
});

const holder = document.createElement("div");
let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  root = createRoot(holder);
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});
function button(text: string) {
  return Array.from(holder.querySelectorAll("button")).find(
    (b) => b.textContent.replaceAll(" ", "") === text,
  )!;
}
async function click(text: string) {
  await act(async () => button(text).click());
}
async function name(index: number, text: string) {
  const input = holder.querySelector<HTMLInputElement>('[aria-label="方案 ' + index + ' 名称"]')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, text);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
test("比较弹窗明确选倾向，点击同时带入才返回草稿", async () => {
  const apply = vi.fn();
  await act(async () =>
    root.render(
      <DecisionComparison reason="此前判断" conclusion="已写内容" finish busy={false} apply={apply} />,
    ),
  );
  await click("方案比较");
  await name(1, "甲");
  await name(2, "乙");
  expect(button("同时带入结论").disabled).toBe(true);
  await click("倾向此方案");
  expect(apply).not.toHaveBeenCalled();
  await click("同时带入结论");
  expect(apply).toHaveBeenCalledOnce();
  const [reason, result] = apply.mock.calls[0];
  expect(reason.startsWith("此前判断")).toBe(true);
  expect(readPlans(reason)?.value.preferred).toBe(0);
  expect(result).toBe("已写内容\n\n选择方案　甲");
});
test("新建阶段不带入结论，取消未应用编辑前确认，移除已填写方案先确认", async () => {
  const apply = vi.fn();
  await act(async () =>
    root.render(<DecisionComparison reason="原文" conclusion="" finish={false} busy={false} apply={apply} />),
  );
  await click("方案比较");
  expect(button("同时带入结论")).toBeUndefined();
  await name(1, "方案甲");
  await click("新增方案");
  await click("移除");
  expect(confirm.mock.calls[0][0].title).toContain("移除方案 1");
  await click("取消");
  expect(confirm.mock.calls[1][0].title).toContain("放弃未带入");
  expect(apply).not.toHaveBeenCalled();
  expect(holder.querySelector('[role="dialog"]')).not.toBeNull();
  await act(async () => confirm.mock.calls[1][0].onOk());
  expect(holder.querySelector('[role="dialog"]')).toBeNull();
});
test("快捷日期按工作台日期跨年，点击前不替用户设置", async () => {
  const change = vi.fn();
  await act(async () =>
    root.render(<DecisionDate label="决定日" value={null} today="2026-12-31" change={change} />),
  );
  expect(change).not.toHaveBeenCalled();
  await click("明天");
  await click("一周后");
  expect(change.mock.calls).toEqual([["2027-01-01"], ["2027-01-07"]]);
});

test("比较区段只给个人决策，带入后先保护外层草稿，最终确认才提交带版本的原文", async () => {
  const original = {
    id: 3,
    revision: 4,
    title: "本次如何交付",
    kind: "decision",
    comparison: null,
    reason: "原始判断\n会议第 5 行原句",
    conclusion: "",
    resolved: null,
    dueDate: null,
    date: null,
    reviewDate: null,
    matter: null,
  };
  const write = vi.fn();
  vi.stubGlobal("fetch", async (path: string, init: RequestInit) => {
    if (path === "/api/attention/items/")
      return Response.json({
        today: "2026-12-17",
        items: [original, { ...original, id: 5, comparison: 12 }],
        resolved: [],
      });
    if (path === "/api/attention/items/3/" && init.method === "PUT") {
      write(JSON.parse(String(init.body)));
      return Response.json({ ...original, resolved: "2026-12-17" });
    }
    if (path.startsWith("/api/matters/")) return Response.json({ results: [] });
    throw new Error("未知请求");
  });
  await act(async () => root.render(<AttentionPage />));
  await click("新建跟进");
  expect(button("方案比较")).toBeUndefined();
  await click("取消外层");
  await click("记录验证结果");
  expect(button("方案比较")).toBeUndefined();
  await click("取消外层");
  await click("记录决定");
  await click("方案比较");
  await name(1, "分批");
  await name(2, "一次交付");
  await click("倾向此方案");
  await click("同时带入结论");
  expect(write).not.toHaveBeenCalled();
  await click("取消外层");
  expect(confirm.mock.calls[0][0].title).toBe("放弃未保存的修改？");
  await click("确认外层");
  expect(write).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ revision: 4, conclusion: "选择方案　分批" }),
  );
  expect(write.mock.calls[0][0].reason.startsWith(original.reason)).toBe(true);
  expect(readPlans(write.mock.calls[0][0].reason)?.value.preferred).toBe(0);
});

test("自由判断、补充引用和原始空行分别保留，区段不能被普通输入替换", () => {
  const before = "判断\r\n原有文字\n";
  const suffix = "\n\n原句\n\n出处";
  const original = applyPlans(before, before, value) + suffix;
  const parts = reasonParts(original)!;
  expect(parts.before).toBe(before);
  expect(parts.after).toBe("原句\n\n出处");
  expect(parts.update("before", before)).toBe(original);
  expect(parts.update("after", parts.after)).toBe(original);
  expect(parts.update("before", "新判断")).toBe(applyPlans("新判断", "新判断", value) + suffix);
  expect(parts.update("after", "新附注")).toBe(applyPlans(before, before, value) + "\n\n新附注");
  expect(() => parts.update("before", "【个人方案比较 · v1】")).toThrow("保留");
});
test("列表与编辑不展示标记、空字段，异常区段仍可查看完整原文", async () => {
  const reason = applyPlans("判断", "判断", value) + "\n\n附加原句";
  await act(async () =>
    root.render(
      <DecisionComparison reason={reason} conclusion="" finish={false} busy={false} apply={vi.fn()} />,
    ),
  );
  expect(Array.from(holder.querySelectorAll("textarea")).map((t) => t.value)).toEqual(["判断", "附加原句"]);
  expect(holder.textContent).not.toContain("【个人方案比较");
  await act(async () => root.render(<DecisionReason reason={reason} />));
  expect(holder.textContent).toContain("倾向 按期");
  expect(holder.textContent).toContain("附加原句");
  expect(holder.textContent).not.toContain("【个人方案比较");
  expect(holder.querySelector(".decision-summary>div")?.textContent).not.toContain("约束");
  expect(holder.querySelector(".decision-summary>div")?.textContent).toContain("预算表");
  await act(async () =>
    root.render(
      <DecisionComparison
        reason={reason + reason}
        conclusion=""
        finish={false}
        busy={false}
        apply={vi.fn()}
      />,
    ),
  );
  expect(holder.querySelector("textarea")?.value).toBe(reason + reason);
  expect(button("方案比较")).toBeUndefined();
});
