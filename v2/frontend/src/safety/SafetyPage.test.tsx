import { act } from "react";
import { createRoot } from "react-dom/client";
import { ConfigProvider } from "antd";
import { beforeEach, afterEach, expect, test, vi } from "vitest";
import { bump } from "../api";
import { SafetyPage } from "./SafetyPage";

const success = vi.fn();
vi.mock("../context", () => ({
  useWorkbench: () => ({ refresh: bump, message: { success } }),
}));

const deletedAt = "2026-12-17T01:15:00Z";
const task = {
  id: 31,
  kind: "task",
  number: 7,
  title: "复核库存",
  deletedAt,
  details: ["所属领域 #2", "1 条排期"],
};
const matter = { id: 32, kind: "matter", number: 2, title: "库存盘点", deletedAt, details: [] };
const backup = {
  name: "auto-20261217-091500-abcdefgh.sqlite3",
  kind: "auto",
  createdAt: deletedAt,
  size: 2048,
};
const write = vi.fn();
let entries: (typeof task)[];
let backups: { demo: boolean; automatic: boolean; error: string | null; results: (typeof backup)[] };
let root: ReturnType<typeof createRoot>;
let mount: HTMLElement;
const response = (body: unknown, status = 200) => ({ ok: status < 400, status, json: async () => body });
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
  entries = [task, matter];
  backups = { demo: false, automatic: true, error: null, results: [backup] };
  vi.stubGlobal("fetch", async (path: string, init: RequestInit) => {
    if (init.method === "POST") return write(path, JSON.parse(String(init.body)));
    if (path === "/api/recycle/") return response({ results: entries });
    if (path === "/api/backups/") return response(backups);
    throw new Error(path);
  });
  mount = document.body.appendChild(document.createElement("div"));
  root = createRoot(mount);
});
afterEach(async () => {
  await act(async () => root.unmount());
  mount.remove();
  vi.resetAllMocks();
  vi.unstubAllGlobals();
});
async function render() {
  await act(async () =>
    root.render(
      <ConfigProvider button={{ autoInsertSpace: false }} theme={{ token: { motion: false } }}>
        <SafetyPage />
      </ConfigProvider>,
    ),
  );
}
function button(name: string) {
  const el = [...document.querySelectorAll("button")].find(
    (b) => (b.getAttribute("aria-label") ?? b.textContent) === name,
  );
  if (!el) throw new Error(name);
  return el;
}
const click = (name: string) => act(async () => button(name).click());
const search = (value: string) =>
  act(async () => {
    const input = mount.querySelector("input")!;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });

test("标题与编号可叠加分类筛选，取消恢复不会写入", async () => {
  await render();
  await click("领域");
  expect(mount.textContent).not.toContain(task.title);
  await search("#7");
  expect(mount.textContent).toContain("找不到匹配的记录");
  await click("全部");
  expect(mount.textContent).toContain(task.title);
  expect(mount.textContent).not.toContain(matter.title);
  await search("盘点");
  await click("恢复领域 #2");
  expect(document.querySelector(".ant-modal-body")?.textContent).toContain(matter.title);
  await click("取消");
  expect(write).not.toHaveBeenCalled();
});

test("先展示关联再确认，恢复冲突保留弹窗，重试成功后刷新并显示未恢复的关联", async () => {
  write.mockResolvedValueOnce(response({ detail: "编号已占用" }, 409)).mockImplementationOnce(() => {
    entries = [matter];
    return response({ kind: "task", number: 7, warnings: ["原排期未恢复"] });
  });
  await render();
  await click("恢复待办 #7");
  const dialog = () => document.querySelector(".ant-modal-body")?.textContent;
  expect(dialog()).toContain("所属领域 #2");
  expect(dialog()).toContain("1 条排期");
  expect(dialog()).toContain("现有记录不会被覆盖");
  expect(write).not.toHaveBeenCalled();
  await click("确认恢复");
  expect(dialog()).toContain("编号已占用");
  await click("确认恢复");
  expect(write.mock.calls).toEqual([
    ["/api/recycle/31/restore/", {}],
    ["/api/recycle/31/restore/", {}],
  ]);
  expect(dialog()).toBeUndefined();
  expect(mount.textContent).toContain("已恢复待办 #7");
  expect(mount.textContent).toContain("原排期未恢复");
  expect(mount.querySelector("a")?.getAttribute("href")).toBe("#/tasks?filter=all&focus=7");
  expect(mount.textContent).not.toContain(task.title);
});

test("演示模式禁用手动备份并隐藏日常备份", async () => {
  backups.demo = true;
  entries = [];
  await render();
  expect(mount.textContent).toContain("回收站为空");
  expect(mount.textContent).toContain("演示模式已停用自动和手动备份");
  expect(mount.textContent).not.toContain(backup.name);
  expect(button("立即备份").disabled).toBe(true);
  await click("立即备份");
  expect(write).not.toHaveBeenCalled();
});

test("上海时间和保留策略可见，手动备份后显示已校验文件", async () => {
  const manual = { ...backup, name: "manual-20261217-100000-abcdefgh.sqlite3", kind: "manual" };
  write.mockImplementationOnce(() => {
    backups.results.unshift(manual);
    return response({ name: manual.name }, 201);
  });
  await render();
  expect(mount.textContent).toContain("09:15");
  expect(mount.textContent).toContain("2.0 KB");
  expect(mount.textContent).toContain("每 15 分钟");
  expect(mount.textContent).toContain("最近 14 份");
  await click("立即备份");
  expect(write).toHaveBeenCalledWith("/api/backups/", {});
  expect(success).toHaveBeenCalledWith("已创建并校验本机备份");
  expect(mount.textContent).toContain(manual.name);
  expect(mount.textContent).toContain("校验通过");
});

test("校验失败后显示出错文件，允许再次操作并清除旧错误", async () => {
  write
    .mockResolvedValueOnce(response({ detail: "文件已损坏" }, 409))
    .mockResolvedValueOnce(response({ ok: true }));
  await render();
  await click("校验 " + backup.name);
  expect(mount.textContent).toContain("文件已损坏");
  expect(mount.textContent).not.toContain("校验通过");
  await click("校验 " + backup.name);
  expect(write).toHaveBeenCalledWith("/api/backups/verify/", { name: backup.name });
  expect(mount.textContent).toContain("校验通过");
  expect(mount.textContent).not.toContain("文件已损坏");
});

test("备份目录不可读时保留错误提示，回收站仍然可用", async () => {
  backups = { demo: false, automatic: false, results: [], error: "无法列出本机备份" };
  await render();
  expect(mount.textContent).toContain("当前未启用自动备份");
  expect(mount.textContent).toContain("无法列出本机备份");
  expect(mount.textContent).not.toContain("还没有本机备份");
  await click("恢复待办 #7");
  expect(document.querySelector(".ant-modal-body")?.textContent).toContain(task.title);
  await click("取消");
});

test("空库的手动备份失败后允许重试", async () => {
  write.mockResolvedValueOnce(response({ detail: "还没有工作记录" }, 400));
  backups.results = [];
  await render();
  await click("立即备份");
  expect(mount.textContent).toContain("还没有工作记录");
  expect(success).not.toHaveBeenCalled();
  expect(button("立即备份").disabled).toBe(false);
});
