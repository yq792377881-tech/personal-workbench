import { act } from "react";
import { createRoot } from "react-dom/client";
import { ConfigProvider } from "antd";
import { beforeEach, afterEach, expect, test, vi } from "vitest";
import type { Task } from "../types";
import { BulkDialog } from "./BulkDialog";

vi.mock("../components/MatterPicker", () => ({
  MatterPicker: ({ onChange, disabled }: { onChange: (id: number) => void; disabled: boolean }) => (
    <button disabled={disabled} onClick={() => onChange(3)}>
      选用例会
    </button>
  ),
}));

const selected: Task = {
  id: 1,
  number: 1,
  title: "安排交接",
  status: "todo",
  dueDate: "2026-12-20",
  priority: "medium",
  matter: { id: 3, number: 3, title: "例会" },
  repeat: "none",
  notes: "",
  doneAt: null,
  createdAt: "",
  updatedAt: "",
};
const another = { ...selected, id: 2, number: 2, title: "核对材料", matter: null, dueDate: null };
const onSubmit = vi.fn();
const onClose = vi.fn();
let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  root = createRoot(document.createElement("div"));
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.resetAllMocks();
  vi.unstubAllGlobals();
});
async function render(tasks: Task[] = [selected, another], today = "2026-12-20") {
  await act(async () =>
    root.render(
      <ConfigProvider button={{ autoInsertSpace: false }} theme={{ token: { motion: false } }}>
        <BulkDialog tasks={tasks} today={today} onClose={onClose} onSubmit={onSubmit} />
      </ConfigProvider>,
    ),
  );
}
function control(label: string) {
  const el = [...document.querySelectorAll<HTMLElement>(".bulk-dialog button,.bulk-dialog label")].find(
    (el) => el.textContent === label,
  );
  if (!el) throw new Error(label);
  return el;
}
const click = (label: string) => act(async () => control(label).click());
const disabled = () =>
  document.querySelector<HTMLButtonElement>(".bulk-dialog .ant-modal-footer .ant-btn-primary")!.disabled;

test("默认保留原值，预览只统计实际变化的待办", async () => {
  await render();
  expect(disabled()).toBe(true);
  expect(document.body.textContent).toContain("安排交接");
  expect(document.body.textContent).toContain("核对材料");
  await click("中");
  expect(disabled()).toBe(true);
  await click("不改");
  await click("今天");
  await click("选用例会");
  expect(onSubmit).not.toHaveBeenCalled();
  await click("确认修改 1 项");
  expect(onSubmit).toHaveBeenCalledWith({ dueDate: "2026-12-20", matterId: 3 });
});

test("显式清空日期与事项，保留未选的优先级", async () => {
  await render();
  await click("清除日期");
  await click("解除关联");
  await click("确认修改 1 项");
  expect(onSubmit).toHaveBeenCalledWith({ dueDate: null, matterId: null });
});

test("重复待办不可清除截止日期，取消清除后可以改优先级", async () => {
  await render([{ ...selected, repeat: "monthly" }, another]);
  await click("清除日期");
  await click("高");
  expect(disabled()).toBe(true);
  expect(document.body.textContent).toContain("重复待办必须保留截止日期");
  await click("清除日期");
  await click("确认修改 2 项");
  expect(onSubmit).toHaveBeenCalledWith({ priority: "high" });
});

test.each([
  ["2026-12-20", "2026-12-21"],
  ["2026-12-21", "2026-12-28"],
])("下周一按上海日期 %s 计算，失败后保留草稿可重试", async (today, next) => {
  onSubmit.mockRejectedValueOnce(new Error("保存失败")).mockResolvedValueOnce(undefined);
  await render([selected], today);
  await click("下周一");
  await click("低");
  await click("确认修改 1 项");
  expect(onClose).not.toHaveBeenCalled();
  expect(document.body.textContent).toContain("保存失败");
  await click("确认修改 1 项");
  expect(onSubmit.mock.calls).toEqual([
    [{ dueDate: next, priority: "low" }],
    [{ dueDate: next, priority: "low" }],
  ]);
});

test("选择超过 100 项不能提交", async () => {
  await render(Array.from({ length: 101 }, (_, i) => ({ ...selected, id: i + 1, number: i + 1 })));
  await click("明天");
  expect(disabled()).toBe(true);
  expect(onSubmit).not.toHaveBeenCalled();
});
