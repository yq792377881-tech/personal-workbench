import { act } from "react";
import { createRoot } from "react-dom/client";
import { ConfigProvider } from "antd";
import { afterEach, expect, test, vi } from "vitest";
import { HomeSettings } from "./HomeSettings";
import { defaultPreferences } from "./model";

const container = document.createElement("div");
let root: ReturnType<typeof createRoot>;

async function render() {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  const value = { ...defaultPreferences, goals: false, view: "day" as const };
  const onSave = vi.fn();
  const onClose = vi.fn();
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () =>
    root.render(
      <ConfigProvider theme={{ token: { motion: false } }}>
        <HomeSettings value={value} onClose={onClose} onSave={onSave} />
      </ConfigProvider>,
    ),
  );
  return { onSave, onClose, value };
}
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});
function click(selector: string) {
  return act(async () => document.querySelector<HTMLElement>(".home-settings " + selector)!.click());
}

test("更改密度、条数和区块后取消，不提交也不改变原偏好", async () => {
  const { onSave, onClose, value } = await render();
  await click('input[value="compact"]');
  await click('input[value="12"]');
  await click('input[type="checkbox"]');
  await click(".home-settings-actions button:nth-child(2)");
  expect(onClose).toHaveBeenCalledOnce();
  expect(onSave).not.toHaveBeenCalled();
  expect(value).toEqual({ ...defaultPreferences, goals: false, view: "day" });
});

test("仅在点击保存时提交草稿，条数保持数字类型", async () => {
  const { onSave, value } = await render();
  await click('input[value="compact"]');
  await click('input[value="5"]');
  await click('input[type="checkbox"]');
  expect(onSave).not.toHaveBeenCalled();
  await click(".home-settings-actions button:last-child");
  expect(onSave).toHaveBeenCalledExactlyOnceWith({
    ...value,
    density: "compact",
    limit: 5,
    attention: false,
  });
});

test("恢复默认仅更改草稿，等待保存", async () => {
  const { onSave, onClose } = await render();
  await click(".home-settings-actions button:first-child");
  expect(onClose).not.toHaveBeenCalled();
  expect(onSave).not.toHaveBeenCalled();
  await click(".home-settings-actions button:last-child");
  expect(onSave).toHaveBeenCalledExactlyOnceWith(defaultPreferences);
});
