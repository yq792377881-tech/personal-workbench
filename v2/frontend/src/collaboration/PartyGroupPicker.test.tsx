import { ConfigProvider } from "antd";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { bump } from "../api";
import type { Party, PartyGroup } from "./api";
import { DeliveryCreate } from "./DeliveryCreate";
import { planGroupAddition } from "./PartyGroupPicker";

const { success, refresh } = vi.hoisted(() => ({ success: vi.fn(), refresh: vi.fn() }));
vi.mock("../context", () => ({ useWorkbench: () => ({ refresh, message: { success } }) }));

const parties: Party[] = ["生化组", "张三", "免疫组", "停用", "已删除"].map((name, index) => ({
  id: index + 1, name, kind: index === 1 ? "person" : "unit", contact: "", active: index < 3,
  deleted: index === 4, revision: 1,
}));
const all: PartyGroup = { id: 1, name: "全部负责人", memberIds: [1, 2, 3, 4, 5], active: true, revision: 1 };
const partial = { ...all, id: 2, name: "周报组", memberIds: [1, 2] };
const group = { id: 3, title: "台账 A", description: "", matterId: null, milestoneId: null, projectId: null, revision: 1 };
const directory = new Map(parties.map((party) => [party.id, party]));
const fetchMock = vi.fn<typeof fetch>();
let root: ReturnType<typeof createRoot>;
const holder = document.createElement("div");
const saved = vi.fn();
const visibleRows = () => [...document.querySelectorAll("fieldset legend")].map((el) => el.textContent);
const rowTitle = ".dc-row input";
const submit = ".dc-dialog .ant-modal-footer .ant-btn-primary";
const nameField = "input[placeholder='例如，各专业组负责人']";

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  vi.stubGlobal("fetch", fetchMock);
  document.body.appendChild(holder);
  root = createRoot(holder);
});
afterEach(async () => {
  await act(async () => root.unmount());
  holder.remove();
  vi.resetAllMocks();
  vi.unstubAllGlobals();
});

async function render(edit = false, initialPartyIds?: number[]) {
  await act(async () => root.render(
    <ConfigProvider theme={{ token: { motion: false } }}>
      <DeliveryCreate projects={[]} initialPartyIds={initialPartyIds} group={edit ? group : undefined}
        onSaved={saved} onClose={vi.fn()} />
    </ConfigProvider>,
  ));
}
function respond(entries = parties) {
  fetchMock.mockResolvedValueOnce(Response.json({
    parties: entries,
    partyGroups: [all, partial, { ...all, id: 3, active: false }, { ...all, id: 4, deleted: true }],
    deliveries: [
      { partyId: 1, title: "台账 ａ", groupId: 3, status: "accepted" },
      { partyId: 2, title: "台账 A", groupId: 3, status: "cancelled" },
      { partyId: 3, title: "台账 B", groupId: 3, status: "waiting" },
    ],
  })).mockResolvedValueOnce(Response.json({ results: [] }));
}
function type(selector: string, text: string) {
  return act(async () => {
    const input = document.querySelector<HTMLInputElement>(selector)!;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, text);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
function click(label: string) {
  const button = Array.from(document.querySelectorAll("button")).find((el) => el.textContent.replaceAll(" ", "") === label);
  expect(button).toBeDefined();
  return act(async () => button!.click());
}
async function selectGroup(name: string) {
  await act(async () => {
    document.querySelector(".dc-groups .ant-select")!.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
  });
  const options = Array.from(document.querySelectorAll<HTMLElement>(".dc-group-option strong"));
  expect(options.map((node) => node.textContent)).toEqual(["全部负责人", "周报组"]);
  await act(async () => options.find((el) => el.textContent === name)!.click());
}

test("整个群组扣除已选、已有相同交付和不可用成员后计算容量，超限不截断", () => {
  const limited = planGroupAddition(all, directory, [1], new Set(), 49);
  expect(limited.added).toEqual([]);
  expect(limited.warning).toBe(true);
  expect(limited.note).toContain("还可添加 1 项");
  const fits = planGroupAddition(all, directory, [1], new Set([2]), 49);
  expect(fits.added).toEqual([parties[2]]);
  expect(fits.note).toContain("1 位已选 · 1 位已有相同交付 · 2 位已停用或删除");
});

test("叠加群组保留手改行，继承统一时间，移除后可重新添加且清单提交独立交付", async () => {
  respond();
  await render();
  await type("input[placeholder='例如，收齐各单元设备台账']", "周报");
  await selectGroup("周报组");
  await type(rowTitle, "成本详情");
  await type(".dc-row input[type=date]", "2026-12-19");
  await type(".dc-batch input[type=date]", "2026-12-20");
  await type(".dc-batch input[type=time]", "17:00");
  await selectGroup("全部负责人");
  expect(visibleRows()).toEqual(["1. 生化组", "2. 张三", "3. 免疫组"]);
  expect(document.body.textContent).toContain("新增 1 项 · 2 位已选 · 2 位已停用或删除");
  await act(async () => document.querySelector<HTMLButtonElement>("button[aria-label='移除第 2 项']")!.click());
  await selectGroup("周报组");
  fetchMock.mockResolvedValueOnce(Response.json({ group, deliveries: [] }));
  await click("创建清单");
  expect(saved).toHaveBeenCalledOnce();
  const [url, init] = fetchMock.mock.calls.at(-1)!;
  expect(url).toEqual("/api/collaboration/groups/");
  expect(JSON.parse(String(init!.body)).deliveries).toEqual([
    { partyId: 1, title: "成本详情", dueDate: "2026-12-19", dueTime: null },
    { partyId: 3, title: "周报", dueDate: "2026-12-20", dueTime: "17:00" },
    { partyId: 2, title: "周报", dueDate: "2026-12-20", dueTime: "17:00" },
  ]);
});

test("追加时忽略已有同内容交付，允许同人不同交付、已取消后再交办", async () => {
  respond();
  await render(true);
  await selectGroup("全部负责人");
  expect(visibleRows()).toEqual(["1. 张三", "2. 免疫组"]);
  expect(document.body.textContent).toContain("1 位已有相同交付");
});

test("从名录带入后存为群组按成员去重，失败可重试，刷新和删除不覆盖清单草稿", async () => {
  respond();
  await render(false, [1, 2, 1]);
  await type("input[placeholder='例如，收齐各单元设备台账']", "周报");
  await type(rowTitle, "手改要求");
  await click("再加一份");
  await click("存为群组");
  await type(nameField, "月报组");
  fetchMock.mockResolvedValueOnce(Response.json({ detail: "已有同名群组" }, { status: 409 }));
  await click("保存群组");
  expect(document.body.textContent).toContain("已有同名群组");
  expect(document.querySelector<HTMLInputElement>(nameField)!.value).toBe("月报组");
  await type(nameField, "  季报组  ");
  fetchMock.mockResolvedValueOnce(Response.json({ ...partial, name: "季报组" }));
  await click("保存群组");
  const [url, init] = fetchMock.mock.calls.at(-1)!;
  expect(url).toEqual("/api/collaboration/party-groups/");
  expect(JSON.parse(String(init!.body))).toEqual({ memberIds: [1, 2], name: "季报组" });
  expect(refresh).toHaveBeenCalledOnce();
  expect(saved).not.toHaveBeenCalled();
  respond(parties.map((party) => party.id === 2 ? { ...party, active: false, deleted: true } : party));
  await act(async () => bump());
  expect(visibleRows()).toEqual(["1. 生化组", "2. 生化组", "3. 张三（不可用）"]);
  expect(document.querySelector<HTMLButtonElement>(submit)!.disabled).toBe(true);
  await click("移除不可用成员");
  expect(visibleRows()).toEqual(["1. 生化组", "2. 生化组"]);
  expect(document.querySelector<HTMLInputElement>(rowTitle)!.value).toBe("手改要求");
  expect(document.querySelector<HTMLButtonElement>(submit)!.disabled).toBe(false);
});

test("名录加载失败时保留带入的成员并阻止保存，重试后可继续编辑", async () => {
  fetchMock.mockResolvedValueOnce(Response.json({ detail: "名录暂不可用" }, { status: 503 }))
    .mockResolvedValueOnce(Response.json({ results: [] }));
  await render(false, [1]);
  await type("input[placeholder='例如，收齐各单元设备台账']", "周报");
  expect(document.querySelector<HTMLButtonElement>(submit)!.disabled).toBe(true);
  respond();
  await act(async () => bump());
  expect(visibleRows()).toEqual(["1. 生化组"]);
  expect(document.querySelector<HTMLButtonElement>(submit)!.disabled).toBe(false);
});

test("清单内管理群组可直接选入，保留已写内容，区分同名人员和协作单元", async () => {
  const entries = parties.map((party) => party.id === 2 ? { ...party, name: "生化组" } : party);
  respond(entries);
  await render(false, [1]);
  await type(rowTitle, "手动修订");
  fetchMock.mockResolvedValueOnce(Response.json({ parties: entries, partyGroups: [partial], deliveries: [] }));
  await click("管理群组");
  await click("选入清单");
  expect(visibleRows()).toEqual(["1. 生化组 · 协作单元", "2. 生化组 · 人员"]);
  expect(document.querySelector<HTMLInputElement>(rowTitle)!.value).toBe("手动修订");
  expect(document.querySelector(".pd-modal")).toBeNull();
});
