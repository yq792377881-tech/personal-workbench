import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, test, vi } from "vitest";
import { FirstDay } from "./FirstDay";

const container = document.createElement("div");
let root: ReturnType<typeof createRoot>;

async function render(hasMatter: boolean, hasHours: boolean) {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const actions = { onHours: vi.fn(), onTask: vi.fn(), onBatch: vi.fn(), onMatter: vi.fn() };
  root = createRoot(container);
  await act(async () => root.render(<FirstDay {...actions} hasMatter={hasMatter} hasHours={hasHours} />));
  return actions;
}

afterEach(async () => {
  await act(async () => root.unmount());
  vi.unstubAllGlobals();
});

test("没有领域和时段也可直接选择单条或批量录入", async () => {
  const { onTask, onBatch, onMatter, onHours } = await render(false, false);
  const buttons = [...container.querySelectorAll("button")];
  for (const [label, callback] of [
    ["记一件待办", onTask],
    ["粘贴多条待办", onBatch],
    ["新建工作领域", onMatter],
    ["设置工作时段", onHours],
  ] as const) {
    expect(callback).not.toHaveBeenCalled();
    await act(async () => buttons.find((button) => button.textContent === label)!.click());
    expect(callback).toHaveBeenCalledOnce();
  }
});

test.each([
  [false, true],
  [true, false],
  [true, true],
])("根据已有领域 %s 和已有时段 %s 分别移除相应提示", async (hasMatter, hasHours) => {
  await render(hasMatter, hasHours);
  expect(container.textContent).toContain("记一件待办");
  expect(container.textContent).toContain("粘贴多条待办");
  expect(container.textContent?.includes("新建工作领域")).toBe(!hasMatter);
  expect(container.textContent?.includes("设置工作时段")).toBe(!hasHours);
});
