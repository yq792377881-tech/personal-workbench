import { App, Input, theme } from "antd";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { AppearanceSwitch, initializeTheme, ThemeProvider } from "./theme";

const key = "lab-workbench.theme.v1";
const holder = document.createElement("div");
let root: ReturnType<typeof createRoot>;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  document.body.append(holder);
  root = createRoot(holder);
});

afterEach(async () => {
  await act(async () => root.unmount());
  holder.remove();
  delete document.documentElement.dataset.theme;
  vi.unstubAllGlobals();
  localStorage.removeItem(key);
});

function Editor() {
  const { token } = theme.useToken();
  return (
    <form data-primary={token.colorPrimary}>
      <Input />
      <AppearanceSwitch />
    </form>
  );
}

async function mount() {
  const initial = initializeTheme();
  expect(document.documentElement.dataset.theme).toBe(initial);
  await act(async () =>
    root.render(
      <ThemeProvider initial={initial}>
        <App>
          <Editor />
        </App>
      </ThemeProvider>,
    ),
  );
  return holder.querySelector<HTMLButtonElement>("button.appearance-switch")!;
}

test("默认极光，切换后保留编辑内容、焦点和地址，重新进入时恢复松绿偏好", async () => {
  const button = await mount();
  expect(button.type).toBe("button");
  expect(button.title).toBe("切换到松绿主题");
  expect(holder.querySelector("form")?.dataset.primary).toBe("#5646dc");
  const input = holder.querySelector("input")!;
  const url = location.href;
  await act(async () => {
    input.focus();
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "还没保存");
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  const down = new MouseEvent("mousedown", { bubbles: true, cancelable: true });
  button.dispatchEvent(down);
  expect(down.defaultPrevented).toBe(true);
  await act(async () => button.click());
  expect(holder.querySelector("input")).toBe(input);
  expect(document.activeElement).toBe(input);
  expect(input.value).toBe("还没保存");
  expect(location.href).toBe(url);
  expect(document.documentElement.dataset.theme).toBe("classic");
  expect(holder.querySelector("form")?.dataset.primary).toBe("#116759");
  expect(button.getAttribute("aria-label")).toBe("切换到极光主题");
  expect(localStorage.getItem(key)).toBe("classic");
  await act(async () => root.render(null));
  const restored = await mount();
  expect(restored.title).toBe("切换到极光主题");
  restored.focus();
  await act(async () => restored.click());
  expect(document.activeElement).toBe(restored);
  expect(document.documentElement.dataset.theme).toBe("aurora");
  expect(localStorage.getItem(key)).toBe("aurora");
});

test("无效偏好回退到极光，初始化不写入存储", () => {
  localStorage.setItem(key, "unknown");
  expect(initializeTheme()).toBe("aurora");
  expect(localStorage.getItem(key)).toBe("unknown");
});

test("浏览器禁止存储时仍可在当前页往返切换", async () => {
  const deny = () => {
    throw new Error("denied");
  };
  vi.stubGlobal("localStorage", { getItem: deny, setItem: deny });
  const button = await mount();
  expect(document.documentElement.dataset.theme).toBe("aurora");
  await act(async () => button.click());
  expect(document.documentElement.dataset.theme).toBe("classic");
  expect(document.body.textContent).toContain("浏览器未能保存偏好");
  await act(async () => button.click());
  expect(document.documentElement.dataset.theme).toBe("aurora");
});
