import { act } from "react";
import { createRoot } from "react-dom/client";
import { ConfigProvider } from "antd";
import { beforeEach, afterEach, expect, test, vi } from "vitest";
import { WorkbenchContext, type AntdMessage } from "../context";
import { HomeHours } from "./HomeHours";
import type { Planning, PlanDay } from "./api";

function plan(): Planning {
  const days: PlanDay[] = [14, 15, 16, 17, 18, 19, 20].map((n) => ({
    date: "2026-12-" + n,
    start: null,
    end: null,
    capacity: null,
    free: null,
    remaining: null,
    slots: [],
  }));
  Object.assign(days[2], { start: "08:15", end: "16:30" });
  Object.assign(days[3], { start: "00:00", end: "00:00" });
  return {
    today: "2026-12-15",
    days,
    revision: "one",
    tasks: [],
    canUndo: false,
    forecast: { days: [], items: [] },
  };
}

const request = vi.fn<typeof fetch>();
const refresh = vi.fn();
const onClose = vi.fn();
const container = document.createElement("div");
let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("fetch", request);
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.resetAllMocks();
  vi.unstubAllGlobals();
});

async function render(data = plan(), date?: string) {
  const context = {
    today: null,
    refresh,
    openSearch: vi.fn(),
    focusCapture: vi.fn(),
    message: { success: vi.fn(), info: vi.fn() } as unknown as AntdMessage,
  };
  await act(async () =>
    root.render(
      <ConfigProvider theme={{ token: { motion: false } }}>
        <WorkbenchContext.Provider value={context}>
          <HomeHours plan={data} date={date} onClose={onClose} />
        </WorkbenchContext.Provider>
      </ConfigProvider>,
    ),
  );
}
const submit = () => document.querySelector<HTMLButtonElement>(".home-hours .ant-btn-primary")!;
const save = () => act(async () => submit().click());
const toggle = (index: number) =>
  act(async () =>
    document.querySelectorAll<HTMLInputElement>('.home-hours input[type="checkbox"]')[index].click(),
  );
const body = (index = 0) => JSON.parse(String(request.mock.calls[index][1]?.body));
const fields = () =>
  Array.from(document.querySelectorAll<HTMLInputElement>('.home-hours input[type="time"]'), (e) => e.value);

test("首次打开只预览当天，确认后才提交示例时段", async () => {
  request.mockResolvedValueOnce(Response.json({}));
  await render();
  expect(document.body.textContent).toContain("当前 · 未设置");
  expect(request).not.toHaveBeenCalled();
  await save();
  expect(body()).toEqual({
    action: "hours",
    days: ["2026-12-15"],
    start: "09:00",
    end: "18:00",
    revision: "one",
  });
  expect(refresh).toHaveBeenCalledOnce();
  expect(onClose).toHaveBeenCalledOnce();
});

test("加选只含剩余未设的周一至周五，保留其他已设置的时段、休息日和过去日期", async () => {
  request.mockResolvedValueOnce(Response.json({}));
  await render();
  await toggle(1);
  expect(document.body.textContent).toContain("将应用到 2 天");
  await save();
  expect(body().days).toEqual(["2026-12-15", "2026-12-18"]);
});

test("休息日准确识别，切换至休息日不会沿用此前勾选的额外日期", async () => {
  request.mockResolvedValueOnce(Response.json({}));
  await render(plan(), "2026-12-17");
  expect(document.body.textContent).toContain("当前 · 休息日");
  expect(fields()).toEqual([]);
  await toggle(0);
  await toggle(1);
  await toggle(0);
  await save();
  expect(body()).toMatchObject({ days: ["2026-12-17"], start: "00:00", end: "00:00" });
});

test("保留已有时段，发现已有安排时禁止直接改成休息日", async () => {
  const data = plan();
  data.days[2].slots.push({
    id: 1,
    title: "例会",
    date: "2026-12-16",
    start: "10:00",
    end: "11:00",
    locked: true,
    taskId: null,
    done: false,
  });
  await render(data, "2026-12-16");
  expect(fields()).toEqual(["08:15", "16:30"]);
  await toggle(0);
  expect(submit().disabled).toBe(true);
  expect(document.body.textContent).toContain("已有安排超出所选时段");
  expect(request).not.toHaveBeenCalled();
});

test("冲突后重新核对不直接写入，再次确认使用最新版本并移除额外选择", async () => {
  const newer = plan();
  newer.revision = "two";
  Object.assign(newer.days[1], { start: "10:00", end: "17:00" });
  request
    .mockResolvedValueOnce(Response.json({}, { status: 409 }))
    .mockResolvedValueOnce(Response.json(newer))
    .mockResolvedValueOnce(Response.json({}));
  await render();
  await toggle(1);
  await save();
  expect(submit().textContent).toContain("重新核对");
  await save();
  expect(request.mock.calls[1][1]).toBeUndefined();
  expect(document.body.textContent).toContain("当前 · 10:00–17:00");
  expect(onClose).not.toHaveBeenCalled();
  await save();
  expect(body(2)).toMatchObject({ revision: "two", days: ["2026-12-15"], start: "09:00", end: "18:00" });
});

test("网络故障时保留输入和额外日期，再次确认可重试", async () => {
  request.mockRejectedValueOnce(new Error("网络中断")).mockResolvedValueOnce(Response.json({}));
  await render();
  await toggle(1);
  await save();
  expect(document.body.textContent).toContain("网络中断");
  expect(onClose).not.toHaveBeenCalled();
  expect(refresh).not.toHaveBeenCalled();
  await save();
  expect(body(1)).toEqual(body());
  expect(onClose).toHaveBeenCalledOnce();
});
