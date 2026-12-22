import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { bump } from "../api";
import { SignalList } from "./SignalList";
import type { Signal, Source } from "./api";

vi.mock("../context", () => ({ useWorkbench: () => ({ refresh: bump }) }));
vi.mock("../components/MatterPicker", () => ({
  MatterPicker: ({ onChange }: { onChange: (value: number) => void }) => (
    <button onClick={() => onChange(15)}>选择新事项</button>
  ),
}));
vi.mock("antd", async (original) => {
  const antd = await original<typeof import("antd")>();
  type Dialog = {
    children: ReactNode;
    onOk: () => void;
    okText: string;
    okButtonProps: { disabled: boolean };
  };
  type Options = {
    value?: number | string;
    "aria-label": string;
    options: { label: string; value: string | number }[];
    onChange: (value: string | number) => void;
  };
  return {
    ...antd,
    Modal: ({ children, onOk, okText, okButtonProps }: Dialog) => (
      <section role="dialog">
        {children}
        <button onClick={onOk} disabled={okButtonProps.disabled}>
          {okText}
        </button>
      </section>
    ),
    Select: ({ options, value, onChange, ...props }: Options) => (
      <select
        aria-label={props["aria-label"]}
        value={value ?? ""}
        onChange={(e) => onChange(options.find((o) => String(o.value) === e.target.value)!.value)}
      >
        <option value="" />
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    ),
  };
});
const source: Source = {
  id: 9,
  name: "例会纪要",
  created: "",
  sourceDate: "2026-12-16",
  content: "纪要原文",
  logId: null,
  clues: [],
};
const signal: Signal = {
  sourceId: 9,
  line: 4,
  quote: "待决定：如何调整排班。",
  key: "key-4",
  category: "decision",
  title: "调整排班",
  handled: null,
};
const holder = document.createElement("div");
const showSource = vi.fn();
const post = vi.fn();
let root: ReturnType<typeof createRoot>;
let revision = 2;
beforeEach(() => {
  vi.stubGlobal("ResizeObserver", class {
    observe() {}
    unobserve() {}
    disconnect() {}
  });
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  revision = 2;
  vi.stubGlobal("fetch", async (path: string, init: RequestInit) => {
    if (path === "/api/attention/items/") {
      const item = { id: 8, revision, kind: "waiting", title: "跟进排班", resolved: null, comparison: null };
      return Response.json({
        items: [item, { ...item, id: 7, comparison: 4 }],
        resolved: [{ ...item, id: 6, resolved: "完成" }],
      });
    }
    if (path !== "/api/attention/signals/" || init.method !== "POST") throw new Error("unexpected request");
    const payload = JSON.parse(String(init.body));
    post(payload);
    return Response.json({ action: payload.action, itemId: payload.action === "keep" ? null : 8 });
  });
  root = createRoot(holder);
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});
async function render(signals = [signal]) {
  await act(async () =>
    root.render(
      <SignalList signals={signals} sources={[source]} showSource={showSource} showHistory={vi.fn()} />,
    ),
  );
}
function button(name: string) {
  return [...holder.querySelectorAll("button")].find((b) => b.textContent === name)!;
}
async function click(name: string) {
  await act(async () => button(name).click());
}
async function choose(name: string, value: string) {
  const select = holder.querySelector<HTMLSelectElement>('select[aria-label="' + name + '"]')!;
  await act(async () => {
    select.value = value;
    select.dispatchEvent(new Event("change", { bubbles: true }));
  });
}
test("按分类核对来源，确认新建只发送引用键和本人选择的跟进字段", async () => {
  await render([signal, { ...signal, key: "other", quote: "资料原文", category: "reference" }]);
  await choose("线索类别", "decision");
  expect(holder.textContent).not.toContain("资料原文");
  await click("例会纪要 · 2026-12-16 · 第 4 行 · 查看原文");
  expect(showSource).toHaveBeenCalledWith(source);
  await click("新建跟进");
  expect(holder.querySelector('[role="dialog"]')?.textContent).toContain(signal.quote);
  await click("选择新事项");
  expect(post).not.toHaveBeenCalled();
  await click("确认新建");
  expect(post).toHaveBeenCalledExactlyOnceWith({
    sourceId: 9,
    key: "key-4",
    action: "follow",
    kind: "decision",
    title: "调整排班",
    date: null,
    dueDate: null,
    matter: 15,
    reason: "",
  });
});
test("只补充到未结个人跟进，版本变化后要求重新确认", async () => {
  await render();
  await click("补充到跟进");
  expect(holder.querySelectorAll('select[aria-label="选择未结跟进"] option')).toHaveLength(2);
  expect(button("确认补充").disabled).toBe(true);
  await choose("选择未结跟进", "8");
  revision = 3;
  await act(async () => bump());
  expect(button("确认补充").disabled).toBe(true);
  await choose("选择未结跟进", "8");
  await click("确认补充");
  expect(post).toHaveBeenCalledExactlyOnceWith({
    sourceId: 9,
    key: "key-4",
    action: "link",
    itemId: 8,
    revision: 3,
  });
});
test("仅留资料先确认，原文可回看，历史跟进可定位到已结列表", async () => {
  await render();
  await click("仅留资料");
  expect(post).not.toHaveBeenCalled();
  await click("确认留作资料");
  expect(post).toHaveBeenCalledExactlyOnceWith({ sourceId: 9, key: "key-4", action: "keep" });
  await render([{ ...signal, handled: { action: "link", itemId: 6 } }]);
  expect(holder.textContent).toContain(signal.quote);
  await click("查看跟进 #6");
  expect(location.hash).toBe("#/attention?focus=6&view=history");
});
