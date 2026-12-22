import { act } from "react";
import { createRoot } from "react-dom/client";
import { ConfigProvider } from "antd";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { KnowledgePanel, getNoteDraft, clearNoteDraft } from "./KnowledgePanel";

const network = vi.fn();
const success = vi.fn();
vi.mock("../context", () => ({ useWorkbench: () => ({ message: { success } }) }));
let mount: HTMLElement;
let root: ReturnType<typeof createRoot>;

beforeEach(async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  vi.stubGlobal("fetch", network);
  mount = document.body.appendChild(document.createElement("div"));
  root = createRoot(mount);
  await act(async () =>
    root.render(
      <ConfigProvider button={{ autoInsertSpace: false }} theme={{ token: { motion: false } }}>
        <KnowledgePanel />
      </ConfigProvider>,
    ),
  );
  const input = mount.querySelector<HTMLInputElement>('input[type="file"]')!;
  const text = new TextEncoder().encode(
    "# 例会\n先发议程。\n会议结束前复述决定。\n\n先发议程。\n会议结束前复述决定。",
  );
  const file = Object.assign(new File([text], "例会.md"), { arrayBuffer: async () => text.buffer });
  Object.defineProperty(input, "files", { value: [file] });
  await act(async () => {
    input.dispatchEvent(new Event("change", { bubbles: true }));
  });
});
afterEach(async () => {
  await act(async () => root.unmount());
  mount.remove();
  clearNoteDraft();
  window.history.replaceState({}, "", "/");
  vi.resetAllMocks();
  vi.unstubAllGlobals();
});

const click = (name: string) =>
  act(async () => {
    const button = [...document.querySelectorAll("button")].find((b) => b.textContent?.trim() === name);
    if (!button) throw new Error(name);
    button.click();
  });
const ask = (question: string) =>
  act(async () => {
    const input = mount.querySelector('input[aria-label="问题或方法片段"]')!;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, question);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });

test("无依据时说明不确定，引用后使用原有复盘草稿流程，不调用网络", async () => {
  await ask("冷链运输异常如何处理");
  await click("查找依据");
  expect(mount.textContent).toContain("不确定");
  expect(mount.textContent).not.toContain("引用原句");
  await ask("会议结束前怎么做");
  await click("查找依据");
  await click("引用原句");
  expect(mount.querySelector(".kn-quote")?.textContent).toContain("第 3 行");
  expect(getNoteDraft()).toBeNull();
  await click("带入复盘");
  expect(getNoteDraft()).toEqual({ fact: "会议结束前复述决定。", reference: "[[例会#例会]] · 第 3 行" });
  expect(window.location.hash).toBe("#/review?fromNote=1");
  expect(network).not.toHaveBeenCalled();
});

test("手动查重后对照两个出处，引用整段并清除当前索引", async () => {
  await click("段落查重");
  expect(document.querySelector(".kn-pair")?.textContent).toContain("第 2–3 行");
  expect(document.querySelector(".kn-pair")?.textContent).toContain("第 5–6 行");
  await click("引用此段");
  expect(mount.querySelector(".kn-quote")?.textContent).toContain("第 2–3 行");
  await click("清空本次笔记");
  expect(mount.textContent).not.toContain("会议结束前复述决定");
  expect(mount.querySelector(".kn-evidence")).toBeNull();
  expect(getNoteDraft()).toBeNull();
  expect(network).not.toHaveBeenCalled();
});
