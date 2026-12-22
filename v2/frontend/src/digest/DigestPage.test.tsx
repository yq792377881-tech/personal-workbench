import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, test, vi } from "vitest";
import { DigestPage } from "./DigestPage";
import { period, pathFor, markdown, selectedRows, type Digest, type Fact } from "./model";
vi.mock("../context", () => ({
  useWorkbench: () => ({ today: { date: "2026-01-07" }, message: { success: vi.fn() }, refresh: vi.fn() }),
}));
vi.mock("antd", async (original) => {
  const antd = await original<typeof import("antd")>();
  return {
    ...antd,
    Modal: ({ children, footer }: { children: ReactNode; footer: ReactNode }) => (
      <section role="dialog">
        {children}
        {footer}
      </section>
    ),
  };
});
const fact: Fact = {
  key: "t12",
  title: "核对交付清单",
  date: "2026-03-10",
  group: "done",
  task: 12,
  matter: 4,
  project: 7,
  verified: false,
  warnings: ["请核对数字"],
  detail: "个人结果",
  evidence: "私人证据",
};
const ongoing: Fact = {
  ...fact,
  key: "t13",
  task: 13,
  group: "ongoing",
  title: "协调反馈",
  detail: "",
  evidence: "",
  date: null,
};
const data: Digest = {
  start: "2026-01-01",
  end: "2026-03-31",
  today: "2026-12-17",
  nextStart: "2026-04-01",
  nextEnd: "2026-06-30",
  projects: [{ id: 7, title: "试点", archived: false, matterIds: [4] }],
  matters: [{ id: 4, title: "手册" }],
  results: [fact, ongoing],
};
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

test("按自然月份、季度、年度计算含首尾日期，兼顾闰年和跨年", () => {
  expect(period("month", "2024-02-01")).toEqual({ start: "2024-02-01", end: "2024-02-29" });
  expect(period("quarter", "2026-12-31")).toEqual({ start: "2026-10-01", end: "2026-12-31" });
  expect(period("year", "2026-12-31")).toEqual({ start: "2026-01-01", end: "2026-12-31" });
  expect(pathFor({ ...period("quarter", "2026-01-07"), project: 7, matter: 4 })).toBe(
    "/digest/?start=2026-01-01&end=2026-03-31&project=7&matter=4",
  );
});
test("默认不外带成果和依据，期内事实与当前状态分开，分别选择个人字段", () => {
  const md = markdown(data, "专题", "事项范围", [{ fact }, { fact: ongoing }]);
  expect(md).toContain("期内完成");
  expect(md).toContain("待办 #12");
  expect(md).toContain("当前状态 · 2026-12-17");
  expect(md).toContain("当前未完成");
  expect(md).not.toContain("进行中");
  expect(md).not.toContain("个人结果");
  expect(md).not.toContain("私人证据");
  const chosen = markdown(data, "专题", "", [{ fact, detail: true }]);
  expect(chosen).toContain("个人结果");
  expect(chosen).not.toContain("私人证据");
  expect(chosen).not.toContain("协调反馈");
});
test("同编号记录内容变化后排除旧勾选，避免将新内容带入汇报", () => {
  const choices = new Map([[fact.key, { fact, detail: true, evidence: true }]]);
  expect(selectedRows({ ...data, results: [{ ...fact }] }, choices)).toHaveLength(1);
  expect(selectedRows({ ...data, results: [{ ...fact, evidence: "新依据" }] }, choices)).toHaveLength(0);
});
test("计划日期和里程碑目标不计入历史完成，默认不带入里程碑结果", () => {
  const output = markdown(data, "专题", "", [
    { fact: { ...ongoing, group: "milestone", date: "2026-03-30", detail: "个人结果" } },
    { fact: { ...ongoing, group: "next", date: "2026-04-08", dateKind: "截止" } },
  ]);
  expect(output).toContain("当前进度 · 2026-12-17 · 目标 2026-03-30");
  expect(output).toContain("下期安排（按 2026-12-17 记录） · 截止 2026-04-08");
  expect(output).not.toContain("下期计划");
  expect(output).not.toContain("期内完成");
  expect(output).not.toContain("个人结果");
});
test("勾选后预览仅带入事实，编辑后复制最终内容，全程仅请求一次只读素材", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  const fetch = vi.fn(async () => Response.json(data));
  vi.stubGlobal("fetch", fetch);
  const copy = vi.fn();
  vi.stubGlobal("navigator", { clipboard: { writeText: copy } });
  const holder = document.createElement("div");
  const root = createRoot(holder);
  function button(text: string) {
    return Array.from(holder.querySelectorAll("button")).find((b) => b.textContent === text)!;
  }
  try {
    history.replaceState(null, "", "#/digest?project=7");
    await act(async () => root.render(<DigestPage />));
    expect(button("预览汇报").disabled).toBe(true);
    await act(async () =>
      holder.querySelector<HTMLInputElement>('[aria-label="选取 核对交付清单"]')!.click(),
    );
    await act(async () => button("预览汇报").click());
    const body = holder.querySelector<HTMLTextAreaElement>('[aria-label="汇报正文"]')!;
    expect(body.value).toContain("核对交付清单");
    expect(body.value).not.toContain("私人证据");
    const note = holder.querySelector<HTMLDetailsElement>('[role="dialog"] details')!;
    expect(note.open).toBe(false);
    await act(async () => note.querySelector("summary")!.click());
    expect(note.open).toBe(true);
    expect(note.textContent).toContain("待办 #12");
    expect(note.textContent).toContain("请核对数字");
    expect(note.textContent).not.toContain("私人证据");
    expect(body.value).not.toContain("请核对数字");
    expect(copy).not.toHaveBeenCalled();
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(body, "编辑后正文");
      body.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => button("复制全文").click());
    expect(copy).toHaveBeenCalledWith("编辑后正文");
    expect(fetch).toHaveBeenCalledExactlyOnceWith(
      "/api/digest/?start=2026-01-01&end=2026-01-31&project=7",
      expect.objectContaining({ headers: expect.anything() }),
    );
  } finally {
    await act(async () => root.unmount());
  }
});
