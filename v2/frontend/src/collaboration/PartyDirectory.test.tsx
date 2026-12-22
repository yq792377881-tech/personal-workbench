import { ConfigProvider } from "antd";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { Collaboration, Party, PartyGroup } from "./api";
import { DirectoryPanel } from "./PartyDirectory";

const { refresh, success } = vi.hoisted(() => ({ refresh: vi.fn(), success: vi.fn() }));
vi.mock("../context", () => ({ useWorkbench: () => ({ refresh, message: { success } }) }));
const A: Party = { id: 1, name: "设备科", kind: "unit", contact: "王工", revision: 7, active: true };
const B: Party = { ...A, id: 2, name: "周宁", kind: "person", contact: "" };
const C: Party = { ...A, id: 3, name: "旧单元", active: false, deleted: true };
const group: PartyGroup = { id: 1, name: "材料收集", memberIds: [2, 3, 1], active: true, revision: 4 };
const archived: PartyGroup = { ...group, id: 2, name: "旧名单", deleted: true, active: false };
const data: Collaboration = { parties: [A, B, C], partyGroups: [group, archived],
  deliveries: [], groups: [], today: "2026-12-18" };
const holder = document.createElement("div");
let root: ReturnType<typeof createRoot>;
const fetchMock = vi.fn<typeof fetch>();
const onCreate = vi.fn();
beforeEach(async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  vi.stubGlobal("fetch", fetchMock);
  document.body.appendChild(holder);
  root = createRoot(holder);
  await act(async () => root.render(<ConfigProvider theme={{ token: { motion: false } }}>
    <DirectoryPanel data={data} onCreate={onCreate} />
  </ConfigProvider>));
});
afterEach(async () => {
  await act(async () => root.unmount());
  holder.remove();
  vi.resetAllMocks();
  vi.unstubAllGlobals();
});
function button(label: string, container: ParentNode = document) {
  const target = Array.from(container.querySelectorAll("button")).find((el) =>
    el.getAttribute("aria-label") === label || el.textContent.replaceAll(" ", "") === label);
  if (!target) throw new Error("未找到 " + label);
  return act(async () => target.click());
}
function type(selector: string, text: string) {
  return act(async () => {
    const input = document.querySelector<HTMLInputElement>(selector)!;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, text);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
test("搜索联络人可同时定位协作单元和所属群组，按原顺序只带入可用成员", async () => {
  expect(holder.textContent).not.toContain("旧名单");
  expect(holder.textContent).not.toContain("旧单元");
  await type("[aria-label='搜索责任方名录']", "王工");
  expect(holder.querySelectorAll(".pd-row")).toHaveLength(2);
  await button("用此群组交办");
  expect(onCreate).toHaveBeenCalledWith([2, 1]);
  expect(fetchMock).not.toHaveBeenCalled();
});
test("删除先说明影响，取消无写入，失败保留错误，恢复用独立类型与版本", async () => {
  await button("删除协作单元 设备科");
  expect(document.body.textContent).toContain("关联的 1 个群组");
  await button("取消");
  expect(fetchMock).not.toHaveBeenCalled();
  await button("删除群组 材料收集");
  fetchMock.mockResolvedValueOnce(Response.json({ detail: "该群组已变化" }, { status: 409 }));
  await button("确认删除");
  expect(document.body.textContent).toContain("该群组已变化");
  expect(fetchMock.mock.calls[0]).toMatchObject(["/api/collaboration/party-groups/1/",
    { method: "DELETE", body: '{"revision":4}' }]);
  await button("取消");
  await button("已删除2");
  expect(holder.querySelectorAll(".pd-row")).toHaveLength(2);
  fetchMock.mockResolvedValueOnce(Response.json({ ...C, deleted: false }));
  await button("恢复", holder.querySelector('[aria-label="协作单元 旧单元"]')!);
  expect(fetchMock.mock.calls[1]).toMatchObject(["/api/collaboration/parties/3/",
    { method: "PATCH", body: '{"revision":7,"deleted":false}' }]);
  expect(success).toHaveBeenCalledWith(expect.objectContaining({ content: expect.stringContaining("仍为停用") }));
});
test("编辑群组可以移除已删除成员，保留原顺序和编号", async () => {
  await button("编辑", holder.querySelector('[aria-label="群组 材料收集"]')!);
  expect(document.body.textContent).toContain("已选 3 / 50");
  await type('input[aria-label="查找群组成员"]', "旧单元");
  await act(async () => document.querySelector<HTMLInputElement>(".pd-members input")!.click());
  fetchMock.mockResolvedValueOnce(Response.json(group));
  await button("保存群组");
  expect(JSON.parse(String(fetchMock.mock.calls[0][1]!.body))).toEqual({
    revision: 4, name: "材料收集", active: true, memberIds: [2, 1],
  });
});
test("从单元页新建群组并全选，保存失败不丢选择，新建后可立即看到群组", async () => {
  await button("协作单元1");
  await button("新建群组");
  await type("input[placeholder='例如，每月上报单位']", "例会");
  await button("全选当前结果");
  expect(document.body.textContent).toContain("已选 2 / 50");
  fetchMock.mockResolvedValueOnce(Response.json({ detail: "同名群组" }, { status: 409 }));
  await button("保存群组");
  expect(document.body.textContent).toContain("同名群组");
  expect(document.body.textContent).toContain("已选 2 / 50");
  fetchMock.mockResolvedValueOnce(Response.json(group));
  await button("保存群组");
  expect(holder.querySelector('.pd-tabs [aria-pressed="true"]')?.textContent).toContain("群组");
  expect(JSON.parse(String(fetchMock.mock.calls[1][1]!.body))).toEqual({ name: "例会", memberIds: [1, 2] });
});
