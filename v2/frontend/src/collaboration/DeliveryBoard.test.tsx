import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { DeliveryBoard } from "./DeliveryBoard";
import type { Collaboration, Delivery } from "./api";
import { groupBy, matchesFilter, ordered, receiptTiming, stats } from "./model";

const { success, error, refresh } = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn(), refresh: vi.fn() }));
vi.mock("../context", () => ({ useWorkbench: () => ({ refresh, message: { success, error } }) }));

const base: Delivery = {
  id: 1, groupId: 5, groupTitle: "核对台账", partyId: 7, partyName: "一组", partyKind: "unit", title: "新增清单",
  matterId: 19, milestoneId: null, projectId: 42, projectTitle: "年度台账", status: "waiting", revision: 3,
  dueDate: "2026-12-18", dueTime: "15:30", dueTentative: false, firstDueDate: "2026-12-17", firstDueTime: "15:30",
  followUpDate: null, isFollowUpDue: false, isDueToday: false, isOverdue: false, dispatchedAt: "2026-12-17T08:11:00+08:00",
  receivedAt: null, acceptedAt: null, taskId: null,
};
const rows: Delivery[] = [
  { ...base, status: "accepted", receivedAt: "2026-12-18T08:00:00+08:00" },
  { ...base, id: 2, partyId: 8, partyName: "二组", status: "review", receivedAt: "2026-12-18" },
  { ...base, id: 3, partyId: 9, partyName: "三组", isOverdue: true, isFollowUpDue: true },
  { ...base, id: 4, partyId: 7, partyName: "一组", title: "取消项", status: "cancelled" },
];
const data: Collaboration = {
  today: "2026-12-18",
  deliveries: rows,
  parties: rows.slice(0,3).map((row) => ({
    id: row.partyId, name: row.partyName, kind: "unit", contact: "", active: true, revision: 1,
  })),
  groups: [{ id: 5, revision: 1, title: "核对台账", description: "核实新增和报废项", projectId: 42,
    matterId: 19, milestoneId: null }],
};

let root: ReturnType<typeof createRoot>;
const holder = document.createElement("div");
beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  root = createRoot(holder);
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.unstubAllGlobals();
});

async function click(label: string) {
  const element = Array.from(holder.querySelectorAll("button")).find((button) =>
    button.textContent.replaceAll(" ", "").startsWith(label));
  if (!element) throw new Error("未找到 " + label);
  await act(async () => element.click());
}

test("区分当前回件、有效应交和原承诺；退回回件离开当前已收到，取消项不进分母", () => {
  expect(stats(rows)).toMatchObject({ total: 3, received: 2, accepted: 1, overdue: 1 });
  expect(stats([rows[3]])).toMatchObject({ total: 0, received: 0, accepted: 0 });
  expect(stats([rows[0], { ...rows[1], status: "returned" }, rows[2]])).toMatchObject({ total: 3, received: 1 });
  expect(receiptTiming(rows[0])).toBe("按时收到");
  expect(receiptTiming(rows[0], true)).toBe("晚交");
  expect(receiptTiming(rows[1])).toBe("时刻待核实");
  expect(receiptTiming({ ...rows[1], dueTime: null })).toBe("按时收到");
  expect(receiptTiming({ ...rows[1], dueTentative: true })).toBe("");
  expect(receiptTiming({ ...rows[1], receivedAt: "2026-12-18T07:30:01Z" })).toBe("晚交");
});

test("暂定期限提醒与到跟进日分别筛选，同日有具体时刻的排在仅有日期之前", () => {
  const tentative = { ...base, dueTentative: true, isFollowUpDue: true, isTentativeDue: true, isScheduledFollowUpDue: false };
  expect(matchesFilter(tentative, "attention")).toBe(true);
  expect(matchesFilter(tentative, "followUp")).toBe(false);
  expect(matchesFilter(tentative, "undated")).toBe(true);
  expect(ordered([{ ...base, id: 2, dueTime: null }, base])[0]).toBe(base);
  expect(groupBy(rows, "partyId").get(7)?.length).toBe(2);
});

test("待我处理按逾期、待核对排序，重叠提醒只出现一次，切换全部可见通过和取消", async () => {
  await act(async () => root.render(<DeliveryBoard data={data} edit={vi.fn()} />));
  expect(holder.querySelector(".collab-counts")?.textContent).toContain("当前已收到 2/3已通过 1/3");
  expect(Array.from(holder.querySelectorAll(".collab-owner strong"), (el) => el.textContent)).toEqual(["三组", "二组"]);
  await click("全部");
  expect(holder.querySelectorAll(".collab-row")).toHaveLength(4);
  await click("按责任方");
  expect(holder.querySelectorAll(".collab-section")).toHaveLength(3);
  expect(holder.querySelector(".collab-closed summary")?.textContent).toContain("2");
});

test("待我处理包含新建待下发和今日到期，按首页提醒优先级去重，不混入未来或已结交付", async () => {
  const deliveries: Delivery[] = [
    ...rows,
    { ...base, id: 5, title: "待下发项", status: "draft", dueDate: null, dueTime: null, dispatchedAt: null },
    { ...base, id: 6, title: "今日截止项", isDueToday: true },
    { ...base, id: 7, title: "到期并需跟进", isDueToday: true, isFollowUpDue: true },
    { ...base, id: 8, title: "等待回件", dueDate: "2026-12-19" },
    { ...base, id: 9, title: "等待补交", status: "returned", dueDate: "2026-12-20" },
  ];
  const visible = () => Array.from(holder.querySelectorAll(".collab-title"), (el) => el.getAttribute("href"));
  await act(async () => root.render(<DeliveryBoard data={{ ...data, deliveries }} edit={vi.fn()} />));
  expect(holder.querySelector(".collab-filters [aria-pressed=true]")?.textContent).toBe("待我处理 5");
  expect(visible()).toEqual([3, 2, 7, 6, 5].map((id) => "#/projects?delivery=" + id));
  await click("全部");
  expect(visible()).toEqual([3, 2, 7, 6, 5, 8, 9, 1, 4].map((id) => "#/projects?delivery=" + id));
});

test("从今日打开清单可读未来回件，打开单条只显示指定交付并保留清单和项目链接", async () => {
  const deliveries = [...rows, { ...base, id: 5, title: "下周回件", dueDate: "2026-12-21" },
    { ...base, id: 6, groupId: 99, title: "其他清单" }];
  const mixed = { ...data, deliveries };
  await act(async () => root.render(<DeliveryBoard key="group" data={mixed} groupId={5} edit={vi.fn()} />));
  expect(holder.querySelectorAll(".collab-row")).toHaveLength(5);
  expect(holder.textContent).toContain("下周回件");
  expect(holder.textContent).not.toContain("其他清单");
  await act(async () => root.render(<DeliveryBoard key="single" data={mixed} deliveryId={5} edit={vi.fn()} />));
  expect(holder.querySelectorAll(".collab-row")).toHaveLength(1);
  expect(holder.querySelector(".collab-title")?.textContent).toBe("下周回件");
  expect(holder.querySelector('a[href="#/projects?group=5"]')?.textContent).toBe("核对台账");
  expect(holder.querySelector('a[href="#/projects?focus=42"]')?.textContent).toBe("年度台账");
});

test("清单只复制交办文字，不自动下发；勾选实际发出的两条才写入带版本的编号", async () => {
  const fetch = vi.fn(async (_url: string, _init: RequestInit) => Response.json({ deliveries: rows.slice(0,2) }));
  vi.stubGlobal("fetch", fetch);
  const writeText = vi.fn().mockResolvedValue(undefined);
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
  const drafts = rows.slice(0,3).map((row) => ({
    ...row, status: "draft" as const, isOverdue: false, isFollowUpDue: false, receivedAt: null, dispatchedAt: null,
  }));
  try {
    await act(async () => root.render(<DeliveryBoard data={{ ...data, deliveries: drafts }} groupId={5} edit={vi.fn()} />));
    await click("复制交办内容");
    expect(writeText).toHaveBeenCalledWith(expect.stringContaining("2026-12-18 15:30"));
    expect(writeText).toHaveBeenCalledWith(expect.stringContaining("核实新增和报废项"));
    expect(fetch).not.toHaveBeenCalled();
    const checks = holder.querySelectorAll<HTMLInputElement>(".collab-row input[type=checkbox]");
    await act(async () => checks[0].click());
    await act(async () => checks[2].click());
    await click("标记已下发（2）");
    expect(fetch).toHaveBeenCalledTimes(1);
    const [url, request] = fetch.mock.calls[0];
    expect(url).toBe("/api/collaboration/dispatch/");
    expect(JSON.parse(String(request.body))).toEqual({ deliveries: [{ id: 1, revision: 3 }, { id: 3, revision: 3 }] });
  } finally {
    Reflect.deleteProperty(navigator, "clipboard");
  }
});

test("项目只展示明确归属的交付；旧版本操作被拒绝时刷新且显示错误", async () => {
  const request = vi.fn(async (_url: string, _init: RequestInit) =>
    Response.json({ detail: "记录已变化，请刷新后重新核对。" }, { status: 409 }));
  vi.stubGlobal("fetch", request);
  const mixed = [...rows, { ...base, partyName: "另一项目组", projectId: 88, id: 33 }];
  await act(async () => root.render(<DeliveryBoard data={{ ...data, deliveries: mixed }} projectId={42} edit={vi.fn()} />));
  expect(holder.textContent).not.toContain("另一项目组");
  await click("记收到");
  const [url, body] = request.mock.calls[0];
  expect(url).toBe("/api/collaboration/deliveries/3/");
  expect(JSON.parse(String(body.body))).toEqual({ action: "receive", revision: 3 });
  expect(success).not.toHaveBeenCalled();
  expect(refresh).toHaveBeenCalledOnce();
  expect(holder.textContent).toContain("记录已变化");
});

test("已删、停用的草稿保留应交数与更换入口，复制和批量下发只包含可用责任方", async () => {
  const drafts = rows.slice(0, 3).map((row) => ({
    ...row, status: "draft" as const, isOverdue: false, isFollowUpDue: false, receivedAt: null, dispatchedAt: null,
  }));
  const parties = data.parties.map((party) => party.id === 7 ? party : {
    ...party, active: false, deleted: party.id === 8, revision: 2,
  });
  const render = (current: Collaboration["parties"]) =>
    act(async () => root.render(<DeliveryBoard data={{ ...data, deliveries: drafts, parties: current }}
      groupId={5} edit={vi.fn()} />));
  const fetch = vi.fn(async (_url: string, _init: RequestInit) => Response.json({ deliveries: drafts.slice(0, 1) }));
  vi.stubGlobal("fetch", fetch);
  const writeText = vi.fn().mockResolvedValue(undefined);
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
  try {
    await render(data.parties);
    await act(async () => holder.querySelector<HTMLInputElement>(".collab-batch input")!.click());
    expect(holder.textContent).toContain("标记已下发（3）");
    await render(parties);
    expect(holder.querySelector(".collab-counts")?.textContent).toContain("当前已收到 0/3");
    expect(holder.querySelectorAll(".collab-row input[type=checkbox]")).toHaveLength(1);
    expect(holder.textContent).toContain("2 项待下发的责任方不可用");
    expect(holder.textContent).toContain("标记已下发（1）");
    expect(holder.querySelectorAll(".collab-row[data-checked=true]")).toHaveLength(1);
    expect(Array.from(holder.querySelectorAll(".collab-buttons button:first-child"), (el) => el.textContent))
      .toEqual(["标记已下发", "更换责任方", "更换责任方"]);
    await click("复制交办内容");
    const text = writeText.mock.calls[0][0];
    expect(text).toContain("一组");
    expect(text).not.toMatch(/二组|三组/);
    await render(data.parties.map((p) => p.id === 7 ? p : { ...p, revision: 3 }));
    expect(holder.querySelectorAll(".collab-row input[type=checkbox]")).toHaveLength(3);
    expect(holder.querySelectorAll(".collab-row[data-checked=true]")).toHaveLength(1);
    await render(parties);
    await click("标记已下发（1）");
    expect(JSON.parse(String(fetch.mock.calls[0][1].body))).toEqual({ deliveries: [{ id: 1, revision: 3 }] });
  } finally {
    Reflect.deleteProperty(navigator, "clipboard");
  }
});

test("唯一勾选的草稿遇到责任方被删除，不自动改为复制全部其他人的交办内容", async () => {
  const deliveries = [base, rows[1]].map((row) => ({
    ...row, status: "draft" as const, dispatchedAt: null, receivedAt: null,
  }));
  const render = (parties: Collaboration["parties"]) =>
    act(async () => root.render(<DeliveryBoard data={{ ...data, deliveries, parties }} groupId={5} edit={vi.fn()} />));
  await render(data.parties);
  await act(async () => holder.querySelector<HTMLInputElement>(".collab-row input")!.click());
  expect(holder.textContent).toContain("复制交办内容（1）");
  await render(data.parties.map((p) => p.id === 7 ? { ...p, active: false, deleted: true, revision: 2 } : p));
  expect(holder.textContent).toContain("请重新勾选");
  expect(holder.textContent).not.toContain("复制交办内容");
  await act(async () => holder.querySelector<HTMLInputElement>(".collab-row input")!.click());
  expect(holder.textContent).toContain("复制交办内容（1）");
});

test("已删责任方仍可按名称筛选并处理已下发交付，全部草稿不可用时不出现批量操作", async () => {
  const parties = data.parties.map((p) => ({ ...p, active: false, deleted: p.id === 9, revision: 2 }));
  const deliveries = [...rows, { ...base, id: 6, status: "draft" as const, dispatchedAt: null }];
  const fetch = vi.fn(async (_url: string, _init: RequestInit) => Response.json(rows[2]));
  vi.stubGlobal("fetch", fetch);
  await act(async () => root.render(<DeliveryBoard data={{ ...data, parties, deliveries }} groupId={5} edit={vi.fn()} />));
  expect(holder.querySelector(".collab-batch")).toBeNull();
  const select = holder.querySelector<HTMLSelectElement>('select[aria-label="筛选责任方"]')!;
  expect(select.textContent).toContain("三组 · 单元 · 已删除");
  expect(select.textContent).toContain("二组 · 单元 · 已停用");
  await act(async () => {
    select.value = "9";
    select.dispatchEvent(new Event("change", { bubbles: true }));
  });
  expect(holder.querySelectorAll(".collab-row")).toHaveLength(1);
  expect(holder.querySelector(".collab-owner")?.textContent).toContain("三组协作单元 · 已删除");
  await click("记收到");
  const [url, body] = fetch.mock.calls[0];
  expect(url).toBe("/api/collaboration/deliveries/3/");
  expect(JSON.parse(String(body.body))).toEqual({ action: "receive", revision: 3 });
});

test("更换责任方弹窗剔除停用或已删人员，已选择的责任方被删除后须重新选择", async () => {
  const deliveries = [{ ...base, status: "draft" as const, dispatchedAt: null }];
  const render = (parties: Collaboration["parties"]) =>
    act(async () => root.render(<DeliveryBoard data={{ ...data, deliveries, parties }} groupId={5} edit={vi.fn()} />));
  const parties = data.parties.map((p) => ({ ...p, active: p.id !== 7, deleted: p.id === 8 }));
  await render(parties);
  await click("更换责任方");
  const submit = document.querySelector<HTMLButtonElement>('.ant-modal-footer button[aria-label="更换责任方"]')!;
  expect(submit.disabled).toBe(true);
  const input = document.querySelector<HTMLInputElement>('input[aria-label="新责任方"]')!;
  await act(async () => input.dispatchEvent(new MouseEvent("mousedown", { bubbles: true })));
  const options = document.querySelectorAll<HTMLElement>(".ant-select-item-option");
  expect(Array.from(options, (el) => el.textContent)).toEqual(["三组 · 协作单元"]);
  await act(async () => options[0].click());
  expect(submit.disabled).toBe(false);
  await render(parties.map((p) => ({ ...p, deleted: p.id !== 8 })));
  expect(submit.disabled).toBe(true);
  expect(document.querySelector(".collab-field small")?.textContent).toContain("已不可用");
});
