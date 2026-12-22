import { act } from "react";
import { createRoot } from "react-dom/client";
import { App, ConfigProvider } from "antd";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { bump } from "../api";
import { MeetingsPage } from "./MeetingsPage";
import { combine, nextDay, priorMeeting, type Meeting } from "./meetingPrep";

const message = { success: vi.fn(), error: vi.fn() };
vi.mock("../context", () => ({ useWorkbench: () => ({ message, refresh: bump }) }));
const sample: Meeting = {
  id: 42,
  day: "2026-12-17",
  series: "每周例会",
  minutes: "之前原文",
  decisions: "上次决议",
  progress: "上次进展",
  nextAgenda: "核对上周待议",
  tasks: [1, 2],
  items: [1, 2, 3, 4],
  linked: [1, 3],
  pending: 2,
  revision: 4,
};
const before = {
  ...sample,
  day: "2026-12-10",
  id: 41,
  tasks: [4],
  items: [],
  linked: [],
  nextAgenda: "较早的议题",
};
const other = { ...before, series: "交接", id: 12, day: "2026-12-12", nextAgenda: "交接专用" };
const tasks = [1, 2, 3, 4].map((id) => ({ id, title: "任务" + id, status: id === 2 ? "done" : "todo" }));
const items = [1, 2, 3, 4].map((id) => ({
  id,
  title: "跟进" + id,
  kind: id === 4 ? "decision" : "waiting",
  resolved: id === 2 ? "yes" : null,
  comparison: id === 3 ? 8 : null,
}));
const write = vi.fn();
const reply = (value: unknown, status = 200) => ({ status, ok: status < 400, json: async () => value });
let root: ReturnType<typeof createRoot>;
let records: Meeting[];
beforeEach(() => {
  records = [sample, other, before];
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    if (init.method) return write(url, init.method, JSON.parse(String(init.body)));
    if (url === "/api/tasks/?filter=all") return reply({ results: tasks });
    if (url === "/api/attention/items/")
      return reply({ items: items.filter((i) => !i.resolved), resolved: items.filter((i) => i.resolved) });
    if (url === "/api/attention/meetings/") return reply({ today: sample.day, meetings: records });
    throw new Error(url);
  });
  write.mockImplementation((_url, _verb, data) => reply({ ...data, id: 99 }));
  root = createRoot(document.body.appendChild(document.createElement("div")));
});
afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});
const render = () =>
  act(async () =>
    root.render(
      <ConfigProvider button={{ autoInsertSpace: false }} theme={{ token: { motion: false } }}>
        <App>
          <MeetingsPage />
        </App>
      </ConfigProvider>,
    ),
  );
function button(text: string) {
  const b = [...document.querySelectorAll("button")].find((el) => el.textContent?.trim() === text);
  if (!b) throw new Error(text);
  return b;
}
const click = (text: string) => act(async () => button(text).click());
const input = (label: string) =>
  document.querySelector<HTMLInputElement | HTMLTextAreaElement>(
    '.meeting-dialog [aria-label="' + label + '"]',
  )!;
const change = (label: string, value: string) =>
  act(async () => {
    const el = input(label);
    const proto = el instanceof HTMLInputElement ? HTMLInputElement.prototype : HTMLTextAreaElement.prototype;
    Object.getOwnPropertyDescriptor(proto, "value")!.set!.call(el, value);
    el.dispatchEvent(new Event("input", { bubbles: true }));
  });
const candidates = () => document.querySelector(".meeting-candidates")?.textContent;
test("系列和日期共同定位上次会议，乱序记录、日期跨年和空日期不串会", () => {
  expect(priorMeeting([before, other, sample], { series: " 每周例会 ", day: "2026-12-20" })).toBe(sample);
  expect(priorMeeting(records, sample)).toBe(before);
  expect(priorMeeting(records, { series: "每周例会", day: "" })).toBeUndefined();
  expect(nextDay([{ ...sample, day: "2026-12-31" }], sample.series, sample.day)).toBe("2027-01-01");
  expect(nextDay([before], sample.series, sample.day)).toBe(sample.day);
});
test("合并去重且区分同编号待办和跟进，撤销候选不会移除本场手选", () => {
  const option = { id: 1, title: "任务1", source: "原关联待办" };
  expect(
    combine(
      { tasks: [1, 4], items: [5] },
      { tasks: [1, 3], items: [1, 2] },
      { tasks: [option], items: [option] },
    ),
  ).toEqual({ tasks: [1, 4], items: [5, 1] });
});
test("登记下次会议只带入未结工作，原文与待议不会写入新场次，来源线索和原关联去重", async () => {
  await render();
  await click("登记下次会议");
  expect(input("会议日期").value).toBe("2026-12-18");
  expect(document.querySelector(".meeting-prep")?.textContent).toContain("核对上周待议");
  expect(candidates()).toContain("原关联及纪要线索");
  expect(candidates()).toContain("任务3");
  expect(candidates()).not.toContain("任务2");
  expect(candidates()).not.toContain("跟进2");
  expect(candidates()).not.toContain("跟进3");
  expect(document.querySelectorAll(".meeting-candidates input")).toHaveLength(4);
  await click("全部带入");
  expect(write).not.toHaveBeenCalled();
  await click("保存会议");
  expect(write).toHaveBeenCalledExactlyOnceWith("/api/attention/meetings/", "POST", {
    series: sample.series,
    day: "2026-12-18",
    minutes: "",
    decisions: "",
    progress: "",
    nextAgenda: "",
    revision: 0,
    tasks: [1, 3],
    items: [1, 4],
  });
});
test("逐项点选后变更日期与系列，清除旧带入且保留本场新写的纪要", async () => {
  await render();
  await click("登记下次会议");
  await change("纪要原文", "这次的记录");
  await act(async () => document.querySelector<HTMLInputElement>(".meeting-candidates input")!.click());
  expect(document.querySelector(".meeting-prep")?.textContent).toContain("已关联 1 / 4");
  await change("会议日期", "2026-12-14");
  expect(candidates()).toContain("任务4");
  expect(candidates()).not.toContain("任务1");
  await click("全部带入");
  await change("会议系列", "交接");
  expect(document.querySelector(".meeting-prep")?.textContent).toContain("交接专用");
  expect(input("纪要原文").value).toBe("这次的记录");
  await click("保存会议");
  expect(write.mock.calls[0][2]).toMatchObject({
    series: "交接",
    day: "2026-12-14",
    minutes: "这次的记录",
    tasks: [],
    items: [],
  });
});
test("补充会议时带入后允许撤回，保留原关联及版本号", async () => {
  await render();
  await click("补充记录");
  expect(input("会议日期").disabled).toBe(true);
  expect(input("会议系列").disabled).toBe(true);
  await click("全部带入");
  await click("撤回带入");
  await click("保存会议");
  expect(write).toHaveBeenCalledWith(
    "/api/attention/meetings/42/",
    "PUT",
    expect.objectContaining({
      revision: 4,
      minutes: sample.minutes,
      tasks: sample.tasks,
      items: sample.items,
    }),
  );
});
test("同日重复禁止保存，查看已有会议后返回草稿，不丢失文字", async () => {
  await render();
  await click("登记会议");
  await change("纪要原文", "未交的草稿");
  await change("会议系列", "每周例会");
  expect(button("保存会议").disabled).toBe(true);
  await click("查看已有会议");
  expect(document.querySelector(".meeting-preview")?.textContent).toContain(sample.minutes);
  await click("返回草稿");
  expect(input("纪要原文").value).toBe("未交的草稿");
  await click("取消");
  await click("继续编辑");
  expect(input("纪要原文").value).toBe("未交的草稿");
  expect(write).not.toHaveBeenCalled();
});
test("保存失败不关闭，也不丢失已选关联和本次正文", async () => {
  write.mockReturnValueOnce(reply({ detail: "版本冲突" }, 409));
  await render();
  await click("登记下次会议");
  await click("全部带入");
  await change("本次决议", "确认到期日");
  await click("保存会议");
  expect(message.error).toHaveBeenCalledWith("版本冲突");
  expect(input("本次决议").value).toBe("确认到期日");
  expect(document.querySelector(".meeting-prep")?.textContent).toContain("已关联 4 / 4");
});
test("本场纪要已有的待办不再重复带入为手选关联", async () => {
  records = [{ ...sample, linked: [4] }, before];
  await render();
  await click("补充记录");
  expect(candidates()).toBeUndefined();
  await click("保存会议");
  expect(write).toHaveBeenCalledWith(
    "/api/attention/meetings/42/",
    "PUT",
    expect.objectContaining({ tasks: sample.tasks }),
  );
});
