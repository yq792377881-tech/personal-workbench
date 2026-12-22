import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, test, vi } from "vitest";
import { fields, milestonesAfter, saveProject, type Milestone, type Project } from "./model";
import { ProjectsPage } from "./ProjectsPage";

vi.mock("../context", () => ({ useWorkbench: () => ({ refresh: vi.fn(), message: { success: vi.fn() } }) }));
const milestone: Milestone = {
  id: 5,
  title: "说明书复核",
  criterion: "确认版本",
  result: "",
  date: null,
  done: false,
};
const project: Project = {
  ...fields(null),
  id: 31,
  revision: 6,
  title: "试行项目",
  stage: "小范围试用",
  matterIds: [28],
  milestones: [milestone],
  matters: [
    {
      id: 28,
      title: "交付准备",
      status: "active",
      targetDate: null,
      nextStep: "按清单检查",
      risk: "说明书待更新",
      riskOpen: true,
      tasks: [
        {
          id: 47,
          title: "交付样稿",
          status: "done",
          priority: "high",
          dueDate: null,
          outcome: { result: "已交付", evidence: "验收单" },
          clues: [{ id: 1, sourceId: 6, source: "例会纪要", line: 3, quote: "我负责交付样稿。" }],
        },
      ],
      items: [
        {
          id: 8,
          title: "确认版本",
          kind: "waiting",
          date: null,
          dueDate: null,
          resolved: true,
          conclusion: "已确认",
        },
      ],
      logs: [{ id: 9, date: "2026-12-17", content: "完成交付" }],
    },
  ],
};
afterEach(() => vi.unstubAllGlobals());

test("项目写入仅包含设置、关联编号和原版本，收藏不会覆盖项目明细", async () => {
  const request = vi.fn(async (_url: string, _init: RequestInit) => Response.json(project));
  vi.stubGlobal("fetch", request);
  await saveProject(null, fields(project));
  await saveProject(project, { favorite: true });
  const [[url, post], [detail, put]] = request.mock.calls;
  expect(url).toBe("/api/projects/");
  expect(post.method).toBe("POST");
  expect(JSON.parse(String(post.body))).toEqual({ ...fields(project), milestones: [] });
  expect(detail).toBe("/api/projects/31/");
  expect(put.method).toBe("PUT");
  expect(JSON.parse(String(put.body))).toEqual({ revision: 6, favorite: true });
});
test("编辑单条里程碑保留其他编号及顺序，新增不提交空编号", () => {
  const other = { ...milestone, id: 6, title: "另一个目标" };
  const draft = { title: "  验收 ", criterion: "", date: null, done: false, result: "" };
  const list = milestonesAfter([milestone, other], draft);
  expect(list).toEqual([milestone, other, { ...draft, title: "验收" }]);
  expect(milestonesAfter([milestone, other], { ...milestone, done: true })).toEqual([
    { ...milestone, done: true },
    other,
  ]);
  expect(milestonesAfter([milestone, other], milestone, true)).toEqual([other]);
});
test("保护已有结果和已完成的里程碑", () => {
  const saved = { ...milestone, result: "验收通过" };
  expect(() => milestonesAfter([saved], milestone)).toThrow("不能清空");
  expect(() => milestonesAfter([saved], milestone, true)).toThrow("不能移除");
  expect(() => milestonesAfter([{ ...milestone, done: true }], milestone, true)).toThrow("不能移除");
  expect(() => milestonesAfter([], milestone)).toThrow("重新打开");
});
test("深链定位归档项目，按关联事项查看行动、风险、跟进、日志、成果和来源", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("fetch", async () =>
    Response.json({
      results: [
        { ...project, id: 30, title: "其他项目", matters: [] },
        { ...project, archived: true },
      ],
    }),
  );
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  history.replaceState(null, "", "#/projects?focus=31");
  const holder = document.createElement("div");
  const root = createRoot(holder);
  async function tab(name: string) {
    const button = Array.from(
      holder.querySelectorAll<HTMLButtonElement>(".project-details .project-filters button"),
    ).find((b) => b.textContent.startsWith(name))!;
    await act(async () => button.click());
  }
  try {
    await act(async () => root.render(<ProjectsPage />));
    expect(holder.querySelector("h2")?.textContent).toBe("试行项目");
    expect(holder.querySelector('a[href="#/board?project=31"]')).not.toBeNull();
    expect(holder.querySelector('a[href="#/tasks?focus=47"]')?.textContent).toContain("交付样稿");
    await tab("风险");
    expect(holder.textContent).toContain("说明书待更新");
    await tab("跟进");
    expect(holder.querySelector('a[href="#/attention?focus=8&view=history"]')).not.toBeNull();
    await tab("日志");
    expect(holder.querySelector('a[href="#/logs?highlight=9"]')).not.toBeNull();
    await tab("成果");
    expect(holder.textContent).toContain("验收单");
    await tab("来源");
    expect(holder.textContent).toContain("例会纪要 · 第 3 行");
    expect(holder.textContent).toContain("我负责交付样稿。");
  } finally {
    await act(async () => root.unmount());
  }
});
