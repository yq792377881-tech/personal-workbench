import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { MatterDeliveries } from "./DeliverySummary";
import { createDeliveryHref, type Collaboration, type Delivery } from "./api";

vi.mock("../context", () => ({ useWorkbench: () => ({ refresh: vi.fn() }) }));

const base: Delivery = {
  id: 19, groupId: 3, partyId: 11, partyName: "设备组", partyKind: "unit", matterId: 28,
  projectId: null, milestoneId: null, projectTitle: null, groupTitle: "台账汇总", title: "核实新增设备",
  dueDate: "2026-12-18", dueTime: "11:05", dueTentative: false, followUpDate: "2026-12-18",
  firstDueDate: "2026-12-18", firstDueTime: "11:05", isFollowUpDue: true, isOverdue: true,
  status: "waiting", isDueToday: false, dispatchedAt: "2026-12-15T09:00:00+08:00", revision: 2,
  acceptedAt: null, receivedAt: null, taskId: null,
};
const data: Collaboration = {
  today: "2026-12-18", total: 7, parties: [],
  groups: [{ id: 3, projectId: null, matterId: 28, milestoneId: null, title: base.groupTitle, description: "", revision: 2 }],
  deliveries: [base,
    { ...base, id: 20, partyName: "一组", status: "review", isOverdue: false },
    { ...base, id: 21, partyName: "二组", isOverdue: false },
    { ...base, id: 22, partyName: "三组", isOverdue: false }],
};
let root: ReturnType<typeof createRoot>;
const holder = document.createElement("div");

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  root = createRoot(holder);
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.unstubAllGlobals();
});

test("工作线按事项获取协作摘要，取消不计，交办只预填来源事项", async () => {
  const read = vi.fn(async () => Response.json({ ...data, deliveries: [
    base, data.deliveries[1], { ...base, id: 21, status: "accepted", isOverdue: false, isFollowUpDue: false },
    { ...base, id: 22, status: "cancelled", isOverdue: false, isFollowUpDue: false },
  ] }));
  vi.stubGlobal("fetch", read);
  await act(async () => root.render(<MatterDeliveries compact matterId={28} />));
  expect(read).toHaveBeenCalledWith("/api/collaboration/?matterId=28", expect.anything());
  expect(holder.textContent).toContain("已收到 2/3 · 已通过 1/3 · 逾期 1");
  expect(holder.querySelector('a[href="#/projects?group=3"]')?.textContent).toBe("台账汇总");
  expect(holder.querySelector('a[href="#/projects?delivery=19"]')?.textContent).toContain("设备组");
  expect(holder.querySelector("a")?.getAttribute("href")).toBe("#/projects?create=delivery&matter=28");
  expect(createDeliveryHref({ goalId: 9 })).toBe("#/projects?create=delivery&goal=9");
});

test("事项读取失败时提示重试，不显示零进度", async () => {
  vi.stubGlobal("fetch", async () => Response.json({}, { status: 500 }));
  await act(async () => root.render(<MatterDeliveries matterId={28} />));
  expect(holder.querySelector('[role="alert"]')?.textContent).toContain("重试");
  expect(holder.textContent).not.toContain("暂无");
});
