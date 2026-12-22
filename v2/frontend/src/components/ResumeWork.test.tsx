import { act } from "react";
import { createRoot } from "react-dom/client";
import { App, ConfigProvider } from "antd";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { WorkbenchContext, type AntdMessage } from "../context";
import { ResumeDialog, ResumeWork } from "./ResumeWork";

const request = vi.fn<typeof fetch>();
const refresh = vi.fn();
const onSaved = vi.fn();
const onClose = vi.fn();
const container = document.createElement("div");
let root: ReturnType<typeof createRoot>;
const snapshot = {
  title: "核对清单",
  checkpoint: {
    progress: "已检查前两项",
    nextStep: "核对第三项",
    location: "",
    filename: "",
    fingerprint: "",
    revision: 3,
    paused: true,
  },
};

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
  request.mockReset();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

async function render(blocked = false, trigger = false) {
  const context = {
    today: null,
    refresh,
    openSearch: vi.fn(),
    focusCapture: vi.fn(),
    message: { success: vi.fn() } as unknown as AntdMessage,
  };
  const props = { taskId: 7, blocked, onSaved };
  await act(async () =>
    root.render(
      <ConfigProvider theme={{ token: { motion: false } }} button={{ autoInsertSpace: false }}>
        <App>
          <WorkbenchContext.Provider value={context}>
            {trigger ? <ResumeWork {...props} /> : <ResumeDialog {...props} onClose={onClose} />}
          </WorkbenchContext.Provider>
        </App>
      </ConfigProvider>,
    ),
  );
}
function button(label: string) {
  const found = Array.from(document.querySelectorAll("button")).find((b) => b.textContent === label);
  expect(found).toBeDefined();
  return found!;
}
function click(label: string) {
  return act(async () => button(label).click());
}

test("从原按钮按需读取，失败后可重试，恢复后同步并关闭", async () => {
  request
    .mockResolvedValueOnce(Response.json({}, { status: 503 }))
    .mockResolvedValueOnce(Response.json(snapshot))
    .mockResolvedValueOnce(Response.json({ revision: 4 }));
  await render(false, true);
  expect(request).not.toHaveBeenCalled();
  await click("暂停 / 恢复");
  expect(document.body.textContent).toContain("未能读取进度");
  await click("重试");
  expect(request.mock.calls[1][0]).toBe("/api/tasks/7/checkpoint/");
  await click("恢复工作");
  expect(JSON.parse(String(request.mock.calls[2][1]?.body))).toMatchObject({ revision: 3, paused: false });
  expect(onSaved).toHaveBeenCalledWith(7, null);
  expect(refresh).toHaveBeenCalledOnce();
  expect(document.querySelector('[role="dialog"]')).toBeNull();
});

test("前置未完成仍能记录下一步，冲突保留原输入，取消需确认", async () => {
  request
    .mockResolvedValueOnce(Response.json(snapshot))
    .mockResolvedValueOnce(Response.json({ detail: "进度已更新" }, { status: 409 }));
  await render(true);
  expect(button("恢复工作").disabled).toBe(true);
  const next = document.querySelector<HTMLTextAreaElement>('textarea[maxlength="500"]')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(
      next,
      "检查第三项附件",
    );
    next.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await click("更新进度");
  expect(document.body.textContent).toContain("进度已更新");
  expect(next.value).toBe("检查第三项附件");
  expect(refresh).not.toHaveBeenCalled();
  expect(onSaved).not.toHaveBeenCalled();
  await click("取消");
  expect(onClose).not.toHaveBeenCalled();
  await click("继续编辑");
  expect(next.value).toBe("检查第三项附件");
});

test("保存暂停后仅传递已确认的下一步，刷新后再关闭", async () => {
  request
    .mockResolvedValueOnce(
      Response.json({
        ...snapshot,
        checkpoint: { ...snapshot.checkpoint, paused: false, nextStep: " 核对第三项 " },
      }),
    )
    .mockResolvedValueOnce(Response.json({ revision: 4 }));
  await render();
  expect(onSaved).not.toHaveBeenCalled();
  await click("保存并暂停");
  expect(onSaved).toHaveBeenCalledWith(7, "核对第三项");
  expect(refresh).toHaveBeenCalledBefore(onClose);
});
