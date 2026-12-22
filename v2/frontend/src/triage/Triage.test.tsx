import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { Triage } from "./Triage";
import type { Finding } from "./model";

const today = "2026-12-17";
const refresh = vi.fn();
vi.mock("../context", () => ({ useWorkbench: () => ({ demo: true, refresh }) }));

const meeting: Finding = {
  key: "meeting-1", stamp: "0123456789abcdef", kind: "meeting", level: "suggestion",
  title: "例会", detail: "普通会议决议", date: today, dueDate: null, matter: null, matterTitle: "",
  meeting: 1, task: null, delivery: null, attention: null, missing: [], affected: [],
};
const delivery: Finding = {
  ...meeting, key: "delivery-1", kind: "delivery", level: "risk", meeting: null, delivery: 1,
  title: "资料交付", detail: "逾期未交",
};

const holder = document.createElement("div");
let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  root = createRoot(holder);
  document.body.append(holder);
});
afterEach(async () => {
  await act(async () => root.unmount());
  holder.remove();
  localStorage.removeItem("lab-workbench.triage.v1.demo");
  refresh.mockClear();
  vi.unstubAllGlobals();
});

async function show(results: Finding[], status = 200) {
  vi.stubGlobal("fetch", async () => Response.json({ today, results }, { status }));
  await act(async () => root.render(<Triage date={today} plan={null} />));
}
async function click(label: string) {
  const button = Array.from(document.querySelectorAll("button")).find((b) => b.textContent.startsWith(label));
  expect(button, label).toBeDefined();
  await act(async () => button!.click());
}

test("普通决议不亮角标，风险为空时仍可主动回看建议", async () => {
  await show([meeting]);
  expect(holder.textContent).toBe("风险与提醒");
  await click("风险与提醒");
  expect(document.querySelector(".triage-empty")?.textContent).toContain("当前没有需要处理的风险");
  expect(document.querySelector(".triage-scroll article")).toBeNull();
  await click("查看可选建议");
  expect(document.querySelector('.triage-scroll a[href="#/meetings?focus=1"]')?.textContent).toBe("例会");
});

test("交付、复查和个人跟进定位原记录，今天先略过后可恢复", async () => {
  await show([meeting, delivery,
    { ...delivery, key: "review-2", kind: "review", delivery: null, attention: 2 },
    { ...delivery, key: "followup-3", kind: "followup", delivery: null, attention: 3 },
  ]);
  expect(holder.textContent).toBe("风险与提醒3");
  await click("风险与提醒");
  const links = Array.from(document.querySelectorAll(".triage-scroll h3 a"), (a) => a.getAttribute("href"));
  expect(links).toEqual(["#/projects?delivery=1", "#/attention?focus=2&view=history", "#/attention?focus=3"]);
  await click("协作交付");
  expect(document.querySelectorAll(".triage-scroll article")).toHaveLength(1);
  await click("今天先略过");
  expect(holder.textContent).toBe("风险与提醒2");
  expect(document.querySelectorAll(".triage-scroll article")).toHaveLength(2);
  await click("已略过");
  await click("恢复提示");
  expect(holder.textContent).toBe("风险与提醒3");
});

test("读取失败显示重试入口，不能误报为零风险", async () => {
  await show([], 503);
  await click("风险与提醒读取失败，重试");
  expect(refresh).toHaveBeenCalledOnce();
});
