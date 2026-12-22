import { act, StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { AntdMessage } from "../context";
import { useRoute } from "../router";
import { useCaptureLink } from "./useCaptureLink";

const capture = { current: { task: vi.fn(), focus: vi.fn(), batch: vi.fn(), matter: vi.fn() } };
const message = { info: vi.fn() } as unknown as AntdMessage;
const holder = document.createElement("div");
let root: ReturnType<typeof createRoot>;

function Harness() {
  const { path } = useRoute();
  useCaptureLink(path, capture, message);
  return (
    <section key={path} data-path={path}>
      <textarea />
    </section>
  );
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  document.body.append(holder);
  root = createRoot(holder);
});
afterEach(async () => {
  await act(async () => root.unmount());
  holder.remove();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});
async function start(hash: string) {
  history.replaceState({ position: 42 }, "", hash);
  await act(async () =>
    root.render(
      <StrictMode>
        <Harness />
      </StrictMode>,
    ),
  );
}
async function change(hash: string) {
  await act(async () => {
    history.replaceState(history.state, "", hash);
    window.dispatchEvent(new HashChangeEvent("hashchange"));
  });
}
function calls() {
  return Object.entries(capture.current).flatMap(([name, fn]) => fn.mock.calls.map(() => name));
}

test.each([
  ["task", "task"],
  ["log", "focus"],
  ["batch", "batch"],
] as const)("StrictMode 打开 %s 仅一次，清参并保留路由其他参数，重新加载不再打开", async (kind, method) => {
  await start("#/today?capture=" + kind + "&ref=mac");
  expect(calls()).toEqual([method]);
  expect(capture.current[method]).toHaveBeenCalledWith();
  expect(location.hash).toBe("#/today?ref=mac");
  expect(history.state).toEqual({ position: 42 });
  await act(async () => root.render(null));
  await start(location.hash);
  expect(calls()).toEqual([method]);
});

test("从其他页唤起时等待今日页渲染，重复发起同一入口仍可打开", async () => {
  await start("#/matters/22");
  const page = vi.fn();
  capture.current.task.mockImplementation(() => page(holder.querySelector("section")?.dataset.path));
  await change("#/today?capture=task");
  expect(location.hash).toBe("#/today");
  expect(page).toHaveBeenCalledWith("/today");
  await change("#/today?capture=task");
  await change("#/today?capture=log");
  await change("#/today?capture=batch");
  expect(calls()).toEqual(["task", "task", "focus", "batch"]);
});

test("输入中不切页、不覆盖、不排队；主动再次唤起才打开", async () => {
  await start("#/review?focus=9");
  const input = holder.querySelector("textarea")!;
  input.value = "草稿原文";
  input.focus();
  await change("#/today?capture=log");
  expect(location.hash).toBe("#/review?focus=9");
  expect(document.activeElement).toBe(input);
  expect(input.value).toBe("草稿原文");
  expect(message.info).toHaveBeenCalledOnce();
  input.blur();
  expect(calls()).toEqual([]);
  await change("#/today?capture=log");
  expect(calls()).toEqual(["focus"]);
});

test("已有弹窗时不打断，也不被已隐藏的弹窗阻挡", async () => {
  await start("#/tasks");
  const modal = document.createElement("div");
  modal.className = "ant-modal-wrap";
  holder.querySelector("section")!.append(modal);
  await change("#/today?capture=batch");
  expect(location.hash).toBe("#/tasks");
  expect(calls()).toEqual([]);
  modal.style.display = "none";
  await change("#/today?capture=batch");
  expect(calls()).toEqual(["batch"]);
});

test("非今日路由、重复参数、旧入口及白名单外的操作不能触发任何功能", async () => {
  await start("#/today?capture=matter");
  await change("#/tasks?capture=task");
  await change("#/business?capture=log");
  await change("#/today?capture=task&capture=batch");
  await change("#/today?capture=constructor");
  await change("#/today?capture=focus");
  expect(calls()).toEqual([]);
  expect(location.hash).toBe("#/today");
});
