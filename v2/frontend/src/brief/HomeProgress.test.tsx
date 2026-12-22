import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { Delivery } from "../collaboration/api";
import type { Matter } from "../types";
import { homeLists, matterLines, projectLines, type HomeList, type HomeOverview } from "./progressModel";
import { MatterProgress, PlanningProgress, ProgressLinks, ProjectProgress } from "./HomeProgress";

const today = "2026-12-18";
const state = { error: false, loading: false, retry: vi.fn() };
const next: Delivery = {
  id: 1, groupId: 1, groupTitle: "交接材料", title: "交接材料", partyId: 2, partyName: "设备组",
  partyKind: "unit", status: "waiting", projectId: null, projectTitle: null, matterId: null, milestoneId: null,
  dueDate: "2026-12-21", dueTime: "11:05", dueTentative: false, followUpDate: null, isDueToday: false,
  firstDueDate: null, firstDueTime: null, isFollowUpDue: false, isOverdue: false, taskId: null, revision: 1,
  receivedAt: null, acceptedAt: null, dispatchedAt: today,
};
function list(id: number, overrides: Partial<Delivery> = {}, counts: Partial<HomeList> = {}): HomeList {
  return {
    id, title: "交接材料 " + id, total: 1, open: 1, received: 0, accepted: 0, actionCount: 1, projectId: null,
    projectTitle: null, draft: 0, review: 0, overdue: 0, dueToday: 0, followUp: 0, returned: 0,
    next: { ...next, ...overrides, groupId: id, id: id * 10 }, ...counts,
  };
}
const overview: HomeOverview = { today, projects: [], lists: [
  list(6, {}, { actionCount: 0 }),
  list(5, {status: "draft"}, {draft: 1}),
  list(4, {dueDate: today, isDueToday: true}, {dueToday: 1}),
  list(3, {isFollowUpDue: true, isTentativeDue: true}, {followUp: 1}),
  list(2, {status: "review"}, {total: 3, accepted: 1, received: 2, open: 2, review: 1}),
  list(1, {dueDate: today, isOverdue: true, isFollowUpDue: true}, {overdue: 1, followUp: 1}),
]};
const holder = document.createElement("div");
let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  root = createRoot(holder);
  document.body.append(holder);
});
afterEach(async () => {
  await act(async () => root.unmount());
  holder.remove();
  vi.unstubAllGlobals();
});

test("最新未结即使正常等待也在首位，其他清单按紧急度，点清单和责任方各自回源", async () => {
  expect(homeLists(overview.lists).map((l) => l.id)).toEqual([6, 1, 2, 3, 4, 5]);
  await act(async () => root.render(<ProjectProgress overview={overview} state={state} projects={[]} />));
  const links = (name: string) => Array.from(holder.querySelectorAll(name), (el) => el.getAttribute("href"));
  expect(links(".hp-group")).toEqual(["#/projects?group=6", "#/projects?group=1", "#/projects?group=2"]);
  expect(links(".hp-next")).toEqual(["#/projects?delivery=60", "#/projects?delivery=10", "#/projects?delivery=20"]);
  expect(holder.textContent).toContain("5 份待处理");
  expect(holder.textContent).toContain("待核对");
  expect(holder.textContent).toContain("11:05");
  expect(holder.textContent).toContain("已收 2/3　通过 1/3");
  const more = holder.querySelector<HTMLButtonElement>(".hp-more")!;
  await act(async () => more.click());
  expect(more.getAttribute("aria-expanded")).toBe("true");
  expect(links(".hp-next")).toHaveLength(6);
  for (const label of ["待下发", "今日到期", "核对期限"]) expect(holder.textContent).toContain(label);
  await act(async () => more.click());
  expect(links(".hp-group")).toHaveLength(3);
});

test("新建一份待下发即可看到，全部通过后退出，加载失败不显示为零", async () => {
  const show = async (data: HomeOverview | null) => act(async () => root.render(
    <ProjectProgress overview={data} projects={[]} state={{ ...state, error: !data }} />
  ));
  await show({ ...overview, lists: [overview.lists[1]] });
  expect(holder.textContent).toContain("待下发");
  await show({ ...overview, lists: [] });
  expect(holder.textContent).toContain("暂无未结清单");
  expect(holder.querySelector(".hp-list")).toBeNull();
  await show(null);
  expect(holder.textContent).not.toContain("暂无");
  const retry = holder.querySelector<HTMLButtonElement>('[role="alert"] button')!;
  await act(async () => retry.click());
  expect(state.retry).toHaveBeenCalledOnce();
});

test("已完成里程碑不报警，多个已到期节点按项目汇总，入口定位到原卡片", async () => {
  const early = { title: "核对差异", date: "2026-12-16", done: false };
  const first = { id: 1, title: "年末交接", stage: "推进", targetDate: "2026-12-30", milestones: [{ ...early, done: true }] };
  const projects = projectLines([first, { ...first, id: 2, milestones: [early, {...early, date:today}] },
    { ...first, id: 3, targetDate: today }], today);
  expect(projects.map((p) => p.actionable)).toEqual([true, true, false]);
  expect(projects[0].detail).toContain("2 个里程碑已到期");
  expect(projects[0].href).toBe("#/projects?focus=2");
  expect(projects[2].detail).not.toContain(early.title);
  await act(async () => root.render(<>
    <ProgressLinks overview={overview} projects={projects} planning={null} />
    <ProjectProgress overview={overview} projects={projects} state={state} />
  </>));
  const links = holder.querySelectorAll<HTMLButtonElement>(".hp-links button");
  expect(links[1].textContent).toContain("节点到期 2");
  const anchor = holder.querySelector<HTMLElement>("#home-milestones")!;
  anchor.scrollIntoView = vi.fn();
  await act(async () => links[1].click());
  expect(document.activeElement).toBe(anchor);
  expect(anchor.scrollIntoView).toHaveBeenCalledOnce();
});

test("目标读取失败仍保留规划待跟进，风险领域置顶，无下一步不显示重复占位", async () => {
  const matter: Matter = { id: 1, number: 1, title: "资料核对", nextStep: "", nextWeekPlan: "", status: "active",
    priority: "high", notes: "", targetDate: null, risk: "", riskOpen: false, completedAt: null,
    createdAt: today, updatedAt: today };
  const matters = matterLines([matter, { ...matter, id: 2, riskOpen: true, risk: "记录缺失" }], [], [], today);
  const risk = { ...matters[0], key: "task-4", title: "归档", label: "待重排", href: "#/plan?pick=4" };
  await act(async () => root.render(<>
    <PlanningProgress plan={state} goals={{ ...state, error: true }} planning={{ risks: [risk], goals: [] }} />
    <MatterProgress matters={matters} />
  </>));
  expect(holder.querySelector('[role="alert"]')?.textContent).toContain("目标");
  expect(holder.querySelector('a[href="#/plan?pick=4"]')?.textContent).toContain("待重排");
  expect(holder.querySelector('[aria-label="领域进展"] .hp-line')?.getAttribute("href")).toBe("#/matters/2");
  expect(holder.textContent).not.toContain("补充下一步");
});
