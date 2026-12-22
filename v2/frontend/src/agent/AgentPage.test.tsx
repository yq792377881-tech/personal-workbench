import { act, useEffect, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { beforeEach, afterEach, expect, test, vi } from "vitest";
import { AgentPage } from "./AgentPage";
import {
  focusId,
  receiptPlan,
  resultLink,
  changesFor,
  selectionFor,
  validPreview,
  methodProblem,
  type Method,
  type Action,
  type Selection,
  type Proposal,
} from "./proposals";
vi.mock("../context", () => ({ useWorkbench: () => ({ refresh: vi.fn(), message: { success: vi.fn() } }) }));
vi.mock("antd", async (original) => {
  const antd = await original<typeof import("antd")>();
  return {
    ...antd,
    Modal: ({
      title,
      children,
      footer,
      open,
      afterClose,
    }: {
      title: ReactNode;
      children: ReactNode;
      footer: ReactNode;
      open: boolean;
      afterClose: () => void;
    }) => {
      useEffect(() => {
        if (!open) afterClose();
      }, [open]);
      return (
        <section role="dialog">
          {title}
          {children}
          {footer}
        </section>
      );
    },
  };
});
const sample: Proposal = {
  id: 2,
  source: "本机助手",
  requestId: "demo",
  createdAt: "2026-12-17T09:10:00+08:00",
  handledAt: null,
  status: "pending",
  actions: [
    { kind: "task", title: "核对材料", priority: "high", plannedDate: "2026-12-18", existingId: 11 },
    { kind: "report", revision: 3, week: "2026-W51", text: "建议正文" },
  ],
  warnings: ["核对日期"],
  results: [],
};
const method: Method = {
  kind: "method",
  title: "校准统计口径",
  fact: "报表差异来自跨月入账",
  decision: "核对实际入账日期",
  method: "先核日期再算差额",
  applicability: "同项目跨月对账",
  reference: "月度核查.md#记录",
  matterId: 9,
  matterTitle: "月度核查",
};
const holder = document.createElement("div");
let root: ReturnType<typeof createRoot>;
const post = vi.fn();
let proposal: Proposal;
let revision = 3;
let conflict = false;
let generation = 0;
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
  vi.stubGlobal("fetch", async (path: string, init: RequestInit) => {
    if (path.startsWith("/api/matters/")) return Response.json({ results: [] });
    if (path === "/api/agent/proposals/") return Response.json({ results: [proposal] });
    if (path === "/api/reports/2026/51/") return Response.json({ text: "原周报正文", revision });
    if (path !== "/api/agent/proposals/2/") throw new Error("意外路径");
    if (init.method !== "POST")
      return Response.json({
        ...proposal,
        token: proposal.status === "pending" ? "review-" + ++generation : null,
      });
    const body = JSON.parse(String(init.body));
    post(body);
    if (conflict) return Response.json({ detail: "内容已变化" }, { status: 409 });
    const selected: Selection[] = body.selection ?? [];
    const review = {
      actions: selected.map((s) => ({ ...proposal.actions[s.index], ...s.changes })),
      warnings: ["最终核对提醒"],
      edited: selected.filter((s) => s.changes).map((s) => s.index),
      indices: selected.map((s) => s.index),
    };
    if (body.decision === "preview") return Response.json({ ...review, previewToken: "signed-preview" });
    proposal = {
      ...proposal,
      status: body.decision === "approve" ? "approved" : "rejected",
      review: body.decision === "approve" ? review : null,
      results: review.actions.map((a) =>
        a.kind === "report"
          ? { kind: "report", id: 4, week: a.week, revision: 4, created: false }
          : { kind: a.kind, id: a.kind === "task_update" ? a.taskId : 11, created: a.kind === "method" },
      ),
    };
    return Response.json(proposal);
  });
  proposal = sample;
  generation = 0;
  revision = 3;
  conflict = false;
  history.replaceState(null, "", "#/agent?focus=2");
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
async function render() {
  await act(async () => root.render(<AgentPage />));
}
test("打开深链只展示来源和周报前后全文，整批显式核对，双击不重复提交", async () => {
  await render();
  expect(holder.querySelector('a[href="#/inbox"]')?.textContent).toContain("从材料整理");
  expect(holder.querySelector(".proposal-plan")).toBeNull();
  expect(holder.textContent).toContain("本机助手");
  expect(holder.querySelector(".proposal-block")?.textContent?.match(/第 1 条/g)).toHaveLength(1);
  expect(holder.textContent).toContain("第 1 条 · 复用待办");
  expect(holder.textContent).toContain("第 2 条 · 覆盖周报");
  expect(holder.textContent).not.toContain("待办调整仅供核对");
  expect(holder.textContent).toContain("原周报正文");
  expect(holder.textContent).toContain("建议正文");
  expect(holder.textContent).not.toContain("review-1");
  await click("预览2项");
  expect(post).toHaveBeenCalledExactlyOnceWith({
    decision: "preview",
    token: "review-1",
    selection: [{ index: 0 }, { index: 1 }],
  });
  expect(holder.textContent).toContain("最终核对提醒");
  expect(holder.textContent).not.toContain("signed-preview");
  expect(button("确认执行2项").disabled).toBe(true);
  await act(async () => holder.querySelector<HTMLInputElement>('input[type="checkbox"]')!.click());
  const approve = button("确认执行2项");
  await act(async () => {
    approve.click();
    approve.click();
  });
  expect(post).toHaveBeenCalledTimes(2);
  expect(post).toHaveBeenLastCalledWith({
    token: "review-1",
    decision: "approve",
    selection: [{ index: 0 }, { index: 1 }],
    previewToken: "signed-preview",
  });
  expect(holder.querySelector('a[href="#/report?week=2026-W51"]')?.textContent).toContain("已更新");
  expect(holder.querySelector(".proposal-result")?.textContent).toContain("已复用待办");
  expect(holder.querySelector(".proposal-footer .proposal-plan")?.getAttribute("href")).toBe(
    "#/plan?pick=11&from=agent&proposal=2",
  );
  expect(button("预览2项")).toBeUndefined();
});
test("已有周报版本不符时关闭执行入口，驳回需再次点击确认", async () => {
  revision = 4;
  await render();
  expect(button("预览2项").disabled).toBe(true);
  expect(holder.textContent).toContain("原周报版本已变化");
  await click("驳回整批");
  expect(post).not.toHaveBeenCalled();
  await click("确认驳回2项");
  expect(post).toHaveBeenCalledExactlyOnceWith({ token: "review-1", decision: "reject" });
  expect(holder.textContent).toContain("未执行");
  expect(holder.querySelector(".proposal-plan")).toBeNull();
});
test("审核冲突保留明细并禁止自动重试，刷新取得新令牌后仍需重新确认", async () => {
  conflict = true;
  await render();
  await click("驳回整批");
  await click("确认驳回2项");
  expect(holder.textContent).toContain("内容已变化");
  expect(holder.textContent).toContain("核对材料");
  expect(button("预览2项")).toBeUndefined();
  await click("重新加载并核对");
  expect(post).toHaveBeenCalledOnce();
  conflict = false;
  await click("驳回整批");
  await click("确认驳回2项");
  expect(post).toHaveBeenLastCalledWith({ token: "review-2", decision: "reject" });
});
test("已处理深链不会再次展示执行按钮，结果只跳工作台内部路由", async () => {
  proposal = { ...sample, status: "approved", results: [{ kind: "matter", id: 16, created: true }] };
  await render();
  expect(button("驳回整批")).toBeUndefined();
  expect(holder.querySelector('a[href="#/matters/16"]')).not.toBeNull();
  expect(holder.querySelector(".proposal-plan")).toBeNull();
  expect(resultLink({ kind: "log", id: 7, created: true })).toBe("#/logs?highlight=7");
  for (const q of ["focus=0", "focus=-2", "focus=x", "focus=2&focus=3", "focus=9007199254740992"])
    expect(focusId(new URLSearchParams(q))).toBe(0);
});

test("排程只采用已执行回执里的安全正整数待办编号，保持原顺序去重", () => {
  const approved: Proposal = {
    ...sample,
    status: "approved",
    results: [
      { kind: "task", id: 91, created: true },
      { kind: "method", id: 44, created: true },
      { kind: "task_update", id: 12, created: false },
      { kind: "task", id: 91, created: false },
      { kind: "matter", id: 13, created: true },
      { kind: "log", id: 45, created: true },
      { kind: "report", id: 10, created: true },
      { kind: "task", id: 7, created: false },
    ],
  };
  expect(receiptPlan(approved)).toEqual({ count: 3, href: "#/plan?pick=91,12,7&from=agent&proposal=2" });
  expect(receiptPlan({ ...approved, status: "pending" })).toBeNull();
  expect(receiptPlan({ ...approved, status: "rejected" })).toBeNull();
  expect(receiptPlan({ ...approved, results: [] })).toBeNull();
  for (const id of [0, -3, 2.1, NaN, Infinity, 2 ** 53, "4", "4&from=other", null] as number[]) {
    expect(receiptPlan({ ...approved, id })).toBeNull();
    expect(receiptPlan({ ...approved, results: [{ kind: "task_update", id, created: false }] })).toBeNull();
  }
});

test("已处理列表和详情均按实际回执显示复用和更新，排程链接不携带提案正文或请求编号", async () => {
  const update: Action = {
    kind: "task_update",
    taskId: 41,
    title: "调整时间",
    expectedUpdatedAt: "2026-12-17",
    before: { priority: "medium", matterId: null, dueDate: null, plannedDate: null },
    changes: { priority: "high" },
  };
  const actions: Action[] = [sample.actions[0], update];
  proposal = {
    ...sample,
    status: "approved",
    actions,
    review: { actions, indices: [0, 1], edited: [], warnings: [] },
    results: [
      { kind: "task", id: 11, created: false },
      { kind: "task_update", id: 41, created: false },
    ],
  };
  await render();
  for (const container of [".proposal-card", '[role="dialog"]']) {
    const area = holder.querySelector(container)!;
    expect(area.textContent).toContain("已复用待办");
    expect(area.textContent).toContain("已更新待办");
    const plan = area.querySelector<HTMLAnchorElement>("a.proposal-plan")!;
    expect(plan.getAttribute("href")).toBe("#/plan?pick=11,41&from=agent&proposal=2");
    expect(plan.textContent).toContain("去排程");
  }
  expect(post).not.toHaveBeenCalled();
});

test("从待核对深链稍后处理时，关闭后焦点回到对应建议", async () => {
  document.body.appendChild(holder);
  try {
    await render();
    await click("稍后处理");
    await act(async () => window.dispatchEvent(new HashChangeEvent("hashchange")));
    expect(holder.querySelector('[role="dialog"]')).toBeNull();
    expect(document.activeElement).toBe(button("核对建议"));
    expect(post).not.toHaveBeenCalled();
  } finally {
    holder.remove();
  }
});

test("示例只复制提示语，不访问记录详情或提交提案，演示模式不提供日常入口", async () => {
  history.replaceState(null, "", "#/agent");
  const writeText = vi.fn().mockResolvedValue(undefined);
  vi.stubGlobal("navigator", { clipboard: { writeText } });
  await render();
  await click("本周总结");
  await click("复制示例");
  expect(writeText).toHaveBeenCalledWith(expect.stringMatching(/^\$lab-workbench .*不写回/));
  await click("提炼方法");
  await click("复制示例");
  expect(writeText).toHaveBeenLastCalledWith(
    expect.stringMatching(/^\$lab-workbench .*我提供的案例和原始出处.*待验证.*不改写原笔记/),
  );
  expect(post).not.toHaveBeenCalled();
  await act(async () => root.render(<AgentPage demo />));
  expect(button("复制示例")).toBeUndefined();
  expect(holder.textContent).toContain("临时演示库");
});

async function setField(label: string, text: string) {
  const input = holder.querySelector<HTMLInputElement | HTMLTextAreaElement>('[aria-label="' + label + '"]')!;
  await act(async () => {
    const prototype =
      input instanceof HTMLInputElement ? HTMLInputElement.prototype : HTMLTextAreaElement.prototype;
    Object.getOwnPropertyDescriptor(prototype, "value")!.set!.call(input, text);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

test("私人方法核对出处、撤销修改、预览与原稿对照，确认后跳转本人复盘", async () => {
  proposal = { ...sample, actions: [method, sample.actions[0]] };
  await render();
  const card = holder.querySelector(".proposal-card")!;
  expect(card.textContent).toContain("私人复盘 · 待验证");
  expect(card.textContent).not.toContain(method.title);
  expect(card.textContent).not.toContain(method.fact);
  expect(holder.textContent).toContain("不会自动进入推荐或周报，也不会改写原笔记");
  expect(holder.querySelector('a[href="#/matters/9"]')?.textContent).toContain(method.matterTitle);
  expect(holder.querySelector(".proposal-block")?.textContent).toContain(method.applicability);
  await click("编辑");
  expect(holder.querySelector('[aria-label="所属领域"]')).not.toBeNull();
  await setField("原始出处", " ");
  expect(button("预览2项").disabled).toBe(true);
  expect(holder.textContent).toContain("第 1 条，请填写原始出处");
  const toggle = async () =>
    act(async () => holder.querySelector<HTMLInputElement>('[aria-label="选择第 1 条"]')!.click());
  await toggle();
  expect(button("预览1项").disabled).toBe(false);
  await toggle();
  await click("撤销修改");
  expect(holder.querySelector<HTMLTextAreaElement>('[aria-label="原始出处"]')?.value).toBe(method.reference);
  await setField("原始出处", "台账.md#十二月");
  await setField("判断依据", "");
  expect(post).not.toHaveBeenCalled();
  await click("预览2项");
  const selection = [{ index: 0, changes: { reference: "台账.md#十二月", decision: "" } }, { index: 1 }];
  expect(post).toHaveBeenCalledExactlyOnceWith({ decision: "preview", selection, token: "review-1" });
  expect(holder.querySelector(".proposal-action")?.textContent).toContain("台账.md#十二月");
  expect(holder.querySelector(".proposal-original")?.textContent).toContain(method.reference);
  await click("确认执行2项");
  expect(post).toHaveBeenLastCalledWith({
    decision: "approve",
    selection,
    token: "review-1",
    previewToken: "signed-preview",
  });
  expect(holder.querySelector('a[href="#/review?focus=11"]')?.textContent).toContain("已新建私人复盘");
});

test("已处理记录按方法类别检索，原稿和确认稿的私人内容均不进入列表或检索", async () => {
  history.replaceState(null, "", "#/agent?view=history");
  proposal = {
    ...sample,
    status: "approved",
    actions: [method],
    review: { indices: [0], edited: [0], actions: [{ ...method, title: "修改后标题" }], warnings: [] },
  };
  await render();
  expect(holder.querySelector(".proposal-card")?.textContent).toContain("私人内容，打开查看");
  expect(holder.textContent).not.toContain(method.title);
  expect(holder.textContent).not.toContain("修改后标题");
  for (const word of [method.title, "修改后标题", method.reference]) {
    await setField("搜索建议", word);
    expect(holder.querySelector(".proposal-card")).toBeNull();
  }
  await setField("搜索建议", "方法");
  expect(button("查看记录")).toBeDefined();
  expect(generation).toBe(0);
});

test("预览不接受缺少出处或内容不全的方法，事项改动只传编号", () => {
  expect(changesFor(method, { ...method, matterId: null, matterTitle: undefined })).toEqual({
    matterId: null,
  });
  expect(methodProblem({ ...method, decision: undefined })).toBe("");
  expect(methodProblem({ ...method, applicability: "甲".repeat(1001) })).toContain("1000");
  for (const key of ["title", "fact", "method", "applicability", "reference"]) {
    const actions = [{ ...method, [key]: " " }];
    expect(
      validPreview(
        { actions, indices: [0], edited: [], warnings: [], previewToken: "signed" },
        [{ index: 0 }],
        [method],
      ),
    ).toBe(false);
  }
});

test("只发送勾选项，按原序取差值，允许清空日期、归属与备注", () => {
  const task: Action = {
    kind: "task",
    title: "准备",
    priority: "medium",
    notes: "备注",
    dueDate: "2026-12-08",
    plannedDate: "2026-12-01",
    matterId: 3,
    matterTitle: "旧事项",
  };
  const log: Action = { kind: "log", content: "日志", date: "2026-12-01" };
  const matter: Action = { kind: "matter", title: "事项", priority: "high", nextStep: "准备" };
  const report: Action = { kind: "report", text: "旧", week: "2026-W43", revision: 8 };
  const edits = new Map<number, Action>([
    [3, { ...report, text: "新", revision: 9 }],
    [2, { ...matter, priority: "medium", nextStep: "" }],
    [1, { ...log, date: "2026-12-02", matterId: 8, matterTitle: "八" }],
    [0, { ...task, matterId: null, dueDate: null, plannedDate: null, notes: "", existingId: 7 }],
  ]);
  expect(selectionFor([task, log, matter, report], new Set([1]), edits)).toEqual([
    { index: 0, changes: { matterId: null, plannedDate: null, dueDate: null, notes: "" } },
    { index: 2, changes: { priority: "medium", nextStep: "" } },
    { index: 3, changes: { text: "新" } },
  ]);
  expect(changesFor(log, edits.get(1))).toEqual({ date: "2026-12-02", matterId: 8 });
  expect(changesFor(task, { ...task, existingId: 13 })).toBeUndefined();
  expect(
    validPreview(
      { indices: [1], edited: [], actions: [task], warnings: [], previewToken: "signed" },
      [{ index: 0 }],
      [task, log],
    ),
  ).toBe(false);
});

test("取消勾选版本冲突的周报后仍可预览其他项，编辑和撤回不写入", async () => {
  revision = 9;
  await render();
  await click("清空");
  expect(button("预览0项").disabled).toBe(true);
  await click("全选");
  expect(button("预览2项").disabled).toBe(true);
  await act(async () => holder.querySelector<HTMLInputElement>('[aria-label="选择第 2 条"]')!.click());
  await click("编辑");
  const input = holder.querySelector<HTMLInputElement>(".proposal-edit input")!;
  async function type(text: string) {
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, text);
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
  }
  await type("第一次修改");
  await click("撤销修改");
  expect(input.value).toBe("核对材料");
  await type("修改后的标题");
  expect(post).not.toHaveBeenCalled();
  await click("预览1项");
  const selection = [{ index: 0, changes: { title: "修改后的标题" } }];
  expect(post).toHaveBeenCalledExactlyOnceWith({ token: "review-1", decision: "preview", selection });
  expect(holder.textContent).toContain("跳过 1 项");
  expect(holder.querySelector(".proposal-original")?.textContent).toContain("核对材料");
  expect(button("确认执行1项").disabled).toBe(false);
  await click("确认执行1项");
  expect(post).toHaveBeenLastCalledWith({
    token: "review-1",
    decision: "approve",
    previewToken: "signed-preview",
    selection,
  });
  expect(holder.querySelector(".proposal-skipped")?.textContent).toContain("已跳过");
  expect(holder.querySelector(".proposal-block")?.textContent).toContain("修改后的标题");
});

test("只读待办调整展示差异，取消前一项后按原编号预览及关联实际结果", async () => {
  const update: Action = {
    kind: "task_update",
    taskId: 97,
    title: "调整日期",
    expectedUpdatedAt: "2026-12-17",
    before: {
      priority: "medium",
      matterId: 3,
      matterTitle: "原事项",
      dueDate: "2026-12-08",
      plannedDate: null,
    },
    changes: { priority: "high", matterId: null, dueDate: null, plannedDate: "2026-12-17" },
  };
  proposal = { ...sample, actions: [sample.actions[0], update] };
  await render();
  expect(holder.querySelectorAll(".proposal-diff>div")).toHaveLength(4);
  expect(holder.querySelector(".proposal-diff")?.textContent).toContain("原事项");
  expect(holder.querySelector(".proposal-diff")?.textContent).toContain("未关联");
  expect(holder.querySelectorAll(".proposal-block")[1].textContent).not.toContain("编辑");
  await act(async () => holder.querySelector<HTMLInputElement>('[aria-label="选择第 1 条"]')!.click());
  await click("预览1项");
  expect(holder.querySelector(".proposal-plan")).toBeNull();
  expect(post).toHaveBeenCalledExactlyOnceWith({
    token: "review-1",
    decision: "preview",
    selection: [{ index: 1 }],
  });
  expect(holder.querySelector(".proposal-block")?.textContent).toContain("第 2 条");
  await click("返回核对");
  expect(button("预览1项")).toBeDefined();
  await click("预览1项");
  await click("确认执行1项");
  expect(holder.querySelector(".proposal-result")?.getAttribute("href")).toBe("#/tasks?focus=97");
  expect(holder.querySelector(".proposal-result")?.textContent).toContain("已更新待办");
  expect(holder.querySelector(".proposal-plan")?.getAttribute("href")).toBe(
    "#/plan?pick=97&from=agent&proposal=2",
  );
  expect(holder.querySelector(".proposal-skipped .proposal-result")).toBeNull();
});
