import { act, useState } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, test, vi } from "vitest";
import { ConfigProvider } from "antd";
import { WorkbenchContext, type AntdMessage } from "../context";
import type { Matter } from "../types";
import { MatterMultiPicker, MatterPicker } from "./MatterPicker";

const fetchMock = vi.fn<typeof fetch>();
const existing = [
  { id: 2, number: 2, title: "例会", status: "active" },
  { id: 4, number: 4, title: "例会", status: "done" },
] as Matter[];
let root: ReturnType<typeof createRoot>;
const container = document.createElement("div");
const created = { id: 5, number: 5, title: "本周交接", status: "active" };

async function render(multiple = false) {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("fetch", fetchMock);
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
  const changed = vi.fn();
  const refresh = vi.fn();
  const context = {
    today: null,
    refresh,
    openSearch: vi.fn(),
    focusCapture: vi.fn(),
    message: { success: vi.fn() } as unknown as AntdMessage,
  };
  function Controlled() {
    const [id, pick] = useState<number>();
    return multiple ? (
      <MatterMultiPicker matters={existing} value={[2]} onChange={changed} />
    ) : (
      <MatterPicker
        value={id}
        onChange={(v) => {
          pick(v);
          changed(v);
        }}
        matters={existing}
      />
    );
  }
  await act(async () =>
    root.render(
      <ConfigProvider theme={{ token: { motion: false } }}>
        <WorkbenchContext.Provider value={context}>
          <Controlled />
        </WorkbenchContext.Provider>
      </ConfigProvider>,
    ),
  );
  return { changed, refresh };
}

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  fetchMock.mockReset();
  vi.unstubAllGlobals();
});

function click(selector: string) {
  return act(async () => document.querySelector<HTMLButtonElement>(selector)!.click());
}
function setInput(selector: string, title: string) {
  return act(async () => {
    const input = document.querySelector<HTMLInputElement>(selector)!;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, title);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
const add = 'button[aria-label="新建工作领域"]';
const field = 'input[aria-label="领域名称"]';
const submit = ".ant-modal-footer .ant-btn-primary";

test("同名领域逐个显示编号，选择已有记录不写入", async () => {
  const { changed } = await render();
  await click(add);
  await setInput(field, " 例会 ");
  expect(document.querySelector<HTMLButtonElement>(submit)!.disabled).toBe(true);
  expect(document.querySelectorAll(".matter-matches button")).toHaveLength(2);
  await click(".matter-matches button:last-child");
  expect(changed).toHaveBeenCalledWith(4);
  expect(fetchMock).not.toHaveBeenCalled();
});

test("回填新编号，刷新期间已能看到刚创建的标题", async () => {
  fetchMock.mockResolvedValueOnce(Response.json(created));
  const { changed, refresh } = await render();
  await click(add);
  await setInput(field, " 本周交接 ");
  expect(fetchMock).not.toHaveBeenCalled();
  await click(submit);
  expect(changed).toHaveBeenCalledWith(5);
  expect(refresh).toHaveBeenCalledOnce();
  expect(container.textContent).toContain("#5 本周交接");
  expect(JSON.parse(String(fetchMock.mock.calls[0][1]?.body))).toEqual({
    title: "本周交接",
    status: "active",
  });
});

test("多选新建失败时保留文本，重试仅追加一个编号", async () => {
  fetchMock
    .mockResolvedValueOnce(Response.json({ detail: "暂时无法保存" }, { status: 409 }))
    .mockResolvedValueOnce(Response.json(created));
  const { changed } = await render(true);
  await click(add);
  await setInput(field, "本周交接");
  await click(submit);
  expect(changed).not.toHaveBeenCalled();
  expect(document.querySelector<HTMLInputElement>(field)!.value).toBe("本周交接");
  await click(submit);
  expect(changed).toHaveBeenCalledExactlyOnceWith([2, 5]);
});

test("在下拉框中搜索没有的领域，可以带入搜索词新建，取消不会提交", async () => {
  const { changed } = await render();
  await setInput("input[role=combobox]", "未找到的领域");
  const createOption = Array.from(document.querySelectorAll<HTMLElement>(".ant-select-item-option")).find(
    (e) => e.textContent?.includes("新建"),
  );
  expect(createOption).toBeTruthy();
  await act(async () => createOption!.click());
  expect(document.querySelector<HTMLInputElement>(field)!.value).toBe("未找到的领域");
  await click(".ant-modal-footer button");
  expect(changed).not.toHaveBeenCalled();
  expect(fetchMock).not.toHaveBeenCalled();
});
