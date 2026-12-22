import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { draftKey } from "../drafts/session";
import { QuickCapture } from "./QuickCapture";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { WorkbenchContext, type AntdMessage } from "../context";
import { TaskDrawer } from "./TaskDrawer";
import { MatterDrawer } from "./MatterDrawer";
import { api } from "../api";
import { createTask } from "./createTask";
import type { Matter, Task, TodayData } from "../types";

vi.mock("./createTask", () => ({ createTask: vi.fn() }));
vi.mock("./MatterPicker", () => ({
  MatterPicker: ({ value, onChange }: { value?: number; onChange?: (id: number) => void }) => (
    <button type="button" onClick={() => onChange?.(5)}>
      选择事项 {value}
    </button>
  ),
}));

const confirm = vi.hoisted(() => vi.fn());
vi.mock("antd", async (importOriginal) => {
  const antd = await importOriginal<typeof import("antd")>();
  return {
    ...antd,
    App: { useApp: () => ({ modal: { confirm } }) },
    Modal: ({ children, footer }: { children: ReactNode; footer?: ReactNode }) => (
      <>
        {children}
        {footer}
      </>
    ),
  };
});
const holder = document.createElement("div");
let root: ReturnType<typeof createRoot>;
const onClose = vi.fn();
const message = { warning: vi.fn(), success: vi.fn(), error: vi.fn() };
const task = { number: 5 } as Task;
const entry = vi.mocked(createTask);
const original: Task = {
  id: 81,
  number: 73,
  title: "培训签到复核",
  notes: "按名单复核",
  priority: "high",
  matter: { id: 22, number: 16, title: "资料核对" },
  status: "done",
  dueDate: "2026-12-10",
  repeat: "monthly",
  prerequisites: [{ id: 76, title: "整理名单", status: "done", dueDate: null }],
  doneAt: "2026-12-09",
  createdAt: "2026-12-08",
  updatedAt: "2026-12-09",
};

beforeEach(() => {
  sessionStorage.clear();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  root = createRoot(holder);
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.restoreAllMocks();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

async function render(
  matter = false,
  onBatch?: (raw: string, matterId: number | null) => void,
  custom?: ReactNode,
) {
  const value = {
    today: { date: "2026-12-17" } as TodayData,
    refresh: vi.fn(),
    openSearch: vi.fn(),
    focusCapture: vi.fn(),
    message: message as unknown as AntdMessage,
  };
  await act(async () =>
    root.render(
      <WorkbenchContext.Provider value={value}>
        {custom ??
          (matter ? (
            <MatterDrawer open matter={null} onClose={onClose} />
          ) : (
            <TaskDrawer open task={null} onClose={onClose} onBatch={onBatch} />
          ))}
      </WorkbenchContext.Provider>,
    ),
  );
}
function field(name: string) {
  return holder.querySelector<HTMLInputElement>('[id$="_' + name + '"]')!;
}
async function type(name: string, value: string) {
  const input = field(name);
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
async function click(name: string) {
  const button = Array.from(holder.querySelectorAll("button")).find(
    (b) => b.textContent.replaceAll(" ", "") === name,
  );
  expect(button).toBeDefined();
  await act(async () => button!.click());
}

test.each([
  ["Win32", "Ctrl+K", "Control+K"],
  ["MacIntel", "⌘ K", "Meta+K"],
])("搜索入口按 %s 平台显示并标注快捷键", async (platform, label, shortcut) => {
  vi.spyOn(navigator, "platform", "get").mockReturnValue(platform);
  await render(false, undefined, <QuickCapture matterId={null} onCreated={vi.fn()} />);
  const search = holder.querySelector(".desk-search")!;
  expect(search.querySelector("kbd")?.textContent).toBe(label);
  expect(search.getAttribute("aria-keyshortcuts")).toBe(shortcut);
});

test("已完成的重复待办只复制四项正文属性，确认前不创建，保存时沿用新建校验", async () => {
  const update = vi.spyOn(api.tasks, "update");
  const created = vi.fn();
  entry.mockResolvedValue({ task: { ...task, id: 85 }, created: true, estimateSaved: true });
  await render(false, undefined, <TaskDrawer open task={original} onCreated={created} onClose={onClose} />);
  await click("复制为新待办");
  expect(field("title").value).toBe(original.title);
  expect(field("notes").value).toBe(original.notes);
  expect(holder.textContent).toContain("选择事项 22");
  expect(holder.querySelector<HTMLInputElement>('input[value="high"]')?.checked).toBe(true);
  expect(field("dueDate").value).toBe("");
  expect(field("minutes").value).toBe("");
  expect(holder.textContent).not.toContain("前置与后续");
  expect(holder.textContent).not.toContain("登记工时");
  await type("title", "新一轮签到复核");
  await act(async () => {
    field("title").dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", keyCode: 13, bubbles: true }));
  });
  expect(entry).not.toHaveBeenCalled();
  await click("保存为新待办");
  expect(entry).toHaveBeenCalledExactlyOnceWith(
    {
      title: "新一轮签到复核",
      notes: original.notes,
      matterId: 22,
      priority: "high",
      dueDate: null,
      repeat: "none",
    },
    null,
  );
  expect(created).toHaveBeenCalledOnce();
  expect(update).not.toHaveBeenCalled();
  expect(onClose).toHaveBeenCalledOnce();
  expect(sessionStorage.length).toBe(0);
});

test("原待办未保存时阻止复制，原文和编辑状态保持不变", async () => {
  await render(false, undefined, <TaskDrawer open task={original} onClose={onClose} />);
  await type("title", "保留原待办修改");
  await click("复制为新待办");
  expect(message.warning).toHaveBeenCalledWith(expect.stringContaining("请先保存"));
  expect(field("title").value).toBe("保留原待办修改");
  expect(field("dueDate").value).toBe(original.dueDate);
  expect(holder.textContent).toContain("登记工时");
  expect(entry).not.toHaveBeenCalled();
  expect(onClose).not.toHaveBeenCalled();
});

test("复制冲突时保留独立草稿，再次从原待办恢复及放弃均不触碰同事项的新建草稿", async () => {
  entry.mockResolvedValue({ task: original, created: false, estimateSaved: true });
  await render(false, undefined, <TaskDrawer open task={null} defaultMatterId={22} onClose={onClose} />);
  await type("title", "普通新建的草稿");
  const key = draftKey("task", 22);
  const saved = sessionStorage.getItem(key);
  expect(saved).toContain("普通新建的草稿");
  const editor = <TaskDrawer open task={original} defaultMatterId={22} onClose={onClose} />;
  await render(false, undefined, editor);
  await click("复制为新待办");
  expect(field("title").value).toBe(original.title);
  await type("title", "副本修改");
  await click("保存为新待办");
  expect(field("title").getAttribute("aria-invalid")).toBe("true");
  expect(sessionStorage.getItem(key)).toBe(saved);
  await act(async () => root.render(null));
  await render(false, undefined, editor);
  await click("复制为新待办");
  expect(holder.textContent).toContain("副本修改");
  await click("恢复草稿");
  expect(field("title").value).toBe("副本修改");
  await click("返回原待办");
  expect(confirm).toHaveBeenCalledOnce();
  await act(async () => confirm.mock.calls[0][0].onOk());
  expect(field("title").value).toBe(original.title);
  expect(field("dueDate").value).toBe(original.dueDate);
  expect(sessionStorage.getItem(key)).toBe(saved);
  expect(sessionStorage.length).toBe(1);
  expect(onClose).not.toHaveBeenCalled();
});

test("保存并继续只沿用事项，日期与估时重置，中文组词回车不触发创建", async () => {
  entry.mockResolvedValue({ task, created: true, estimateSaved: true });
  await render();
  await type("title", "例会交接");
  await act(async () => {
    field("title").dispatchEvent(
      new KeyboardEvent("keydown", { key: "Enter", keyCode: 13, bubbles: true, isComposing: true }),
    );
  });
  expect(entry).not.toHaveBeenCalled();
  await click("选择事项");
  await click("明天");
  await type("minutes", "30");
  await click("保存并继续");
  expect(entry).toHaveBeenCalledWith(
    expect.objectContaining({ title: "例会交接", matterId: 5, dueDate: "2026-12-18" }),
    30,
  );
  expect(field("title").value).toBe("");
  expect(field("minutes").value).toBe("");
  expect(field("dueDate").value).toBe("");
  expect(holder.textContent).toContain("选择事项 5");
  expect(onClose).not.toHaveBeenCalled();
});
test("已建待办的估时写入失败时提示补填，不能误导为整条失败", async () => {
  entry.mockResolvedValue({ task, created: true, estimateSaved: false });
  await render();
  await type("title", "检查");
  await type("minutes", "20");
  await click("保存");
  expect(entry).toHaveBeenCalledOnce();
  expect(message.warning).toHaveBeenCalledWith(expect.stringContaining("估时未保存"), 6);
  expect(onClose).toHaveBeenCalledOnce();
});
test("遇到相同待办不关闭，保留原始输入，取消前需确认", async () => {
  entry.mockResolvedValue({ task, created: false, estimateSaved: true });
  await render();
  await type("title", "核对");
  await click("保存");
  expect(field("title").value).toBe("核对");
  expect(field("title").getAttribute("aria-invalid")).toBe("true");
  await click("取消");
  expect(confirm).toHaveBeenCalledOnce();
  expect(onClose).not.toHaveBeenCalled();
});
test("新领域只填写名称即可使用，计划和风险默认收起", async () => {
  const create = vi
    .spyOn(api.matters, "create")
    .mockResolvedValue({} as Awaited<ReturnType<typeof api.matters.create>>);
  await render(true);
  expect(holder.querySelector("details")?.open).toBe(false);
  await type("title", "周例会");
  await click("保存");
  expect(create).toHaveBeenCalledWith(
    expect.objectContaining({ title: "周例会", status: "active", priority: "medium", riskOpen: false }),
  );
  expect(onClose).toHaveBeenCalledOnce();
});

test("改领域名称仅提交改动，不覆盖已有的状态、计划和风险标记", async () => {
  const original: Matter = {
    id: 15, number: 15, title: "培训", priority: "high", status: "waiting", notes: "保留原说明",
    nextStep: "核实签到", nextWeekPlan: "安排测验", risk: "", riskOpen: true, targetDate: "2026-12-30",
    completedAt: null, createdAt: "2026-12-01", updatedAt: "2026-12-10",
  };
  const update = vi.spyOn(api.matters, "update").mockResolvedValue(original);
  await render(true, undefined, <MatterDrawer open matter={original} onClose={onClose} />);
  expect(holder.querySelector("details")?.open).toBe(true);
  await act(async () => holder.querySelector("summary")!.click());
  await type("title", "培训管理");
  await click("保存");
  expect(update).toHaveBeenCalledExactlyOnceWith(15, { title: "培训管理" });
});

const sample = "明天整理培训签到表 25分钟 高优先级";
test("确认填入后更改估时再撤回，保留新估时及原始标题", async () => {
  await render();
  await type("title", sample);
  expect(field("dueDate").value).toBe("");
  expect(holder.textContent).toContain("2026-12-18 截止");
  await click("填入");
  expect(field("title").value).toBe("整理培训签到表");
  expect(field("dueDate").value).toBe("2026-12-18");
  expect(field("minutes").value).toBe("25");
  expect(holder.querySelector<HTMLInputElement>('input[value="high"]')?.checked).toBe(true);
  await type("minutes", "40");
  await click("撤回");
  expect(field("title").value).toBe(sample);
  expect(field("dueDate").value).toBe("");
  expect(field("minutes").value).toBe("40");
  expect(holder.querySelector<HTMLInputElement>('input[value="medium"]')?.checked).toBe(true);
  expect(entry).not.toHaveBeenCalled();
});

test("手填截止和估时不被替换，冲突原词保留，保存并继续后重置", async () => {
  entry.mockResolvedValue({ task, created: true, estimateSaved: true });
  await render();
  await type("title", sample);
  await click("今天");
  await type("minutes", "35");
  await click("填入");
  await click("保存并继续");
  expect(entry).toHaveBeenCalledWith(
    expect.objectContaining({ title: "明天整理培训签到表 25分钟", dueDate: "2026-12-17", priority: "high" }),
    35,
  );
  await type("title", sample);
  await click("填入");
  expect(field("dueDate").value).toBe("2026-12-18");
  expect(field("minutes").value).toBe("25");
});

test("直接回车按原文保存，不采用未确认的识别字段", async () => {
  entry.mockResolvedValue({ task, created: true, estimateSaved: true });
  await render();
  await type("title", sample);
  await act(async () => {
    field("title").dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", keyCode: 13, bubbles: true }));
  });
  expect(entry).toHaveBeenCalledWith(
    expect.objectContaining({ title: sample, dueDate: null, priority: "medium" }),
    null,
  );
});

test("已勾选或日期冲突的清单不改标题，也不提供一键填入", async () => {
  await render();
  for (const raw of ["[x] 明天核对 30分钟", "今天或明天 核对 20分钟"]) {
    await type("title", raw);
    expect(field("title").value).toBe(raw);
    expect(holder.querySelector(".record-suggestion button")).toBeNull();
  }
});

test("空标题粘贴多行保留完整原文和所属事项，手动打开可带上已写的标题", async () => {
  const onBatch = vi.fn();
  await render(false, onBatch);
  await click("选择事项");
  const raw = sample + "\r\n" + "复核".repeat(200) + "\n";
  const paste = () =>
    Object.assign(new Event("paste", { bubbles: true, cancelable: true }), {
      clipboardData: { getData: () => raw },
    });
  const event = paste();
  await act(async () => {
    field("title").dispatchEvent(event);
  });
  expect(event.defaultPrevented).toBe(true);
  expect(onBatch).toHaveBeenCalledWith(raw, 5, true);
  await type("title", sample);
  await act(async () => {
    field("title").dispatchEvent(paste());
  });
  expect(onBatch).toHaveBeenCalledOnce();
  await click("批量录入");
  expect(onBatch).toHaveBeenLastCalledWith(sample, 5, true);
  expect(entry).not.toHaveBeenCalled();
});

test("重新打开待办先核对，保留智能填入、手动改值和撤回，保存成功即清除", async () => {
  entry.mockResolvedValue({ task, created: true, estimateSaved: true });
  await render();
  await type("title", sample);
  await click("选择事项");
  await click("填入");
  await type("minutes", "40");
  await act(async () => root.render(null));
  await render();
  expect(holder.textContent).toContain("此标签页有未保存的草稿");
  expect(field("title").value).toBe("");
  expect(entry).not.toHaveBeenCalled();
  await click("恢复草稿");
  expect(field("title").value).toBe("整理培训签到表");
  expect(field("dueDate").value).toBe("2026-12-18");
  expect(field("minutes").value).toBe("40");
  expect(holder.textContent).toContain("选择事项 5");
  await click("撤回");
  expect(field("title").value).toBe(sample);
  expect(field("dueDate").value).toBe("");
  expect(field("minutes").value).toBe("40");
  await click("保存并继续");
  expect(sessionStorage.length).toBe(0);
});

test("待办冲突后保留草稿，按打开时的事项隔离，明确确认放弃才清除", async () => {
  entry.mockResolvedValue({ task, created: false, estimateSaved: true });
  await render();
  await type("title", "复核材料");
  await click("保存");
  const key = draftKey("task", null);
  expect(sessionStorage.getItem(key)).toContain("复核材料");
  await act(async () => root.render(null));
  await render(false, undefined, <TaskDrawer open task={null} defaultMatterId={7} onClose={onClose} />);
  expect(holder.textContent).not.toContain("恢复草稿");
  await type("title", "另一个事项");
  await act(async () => root.render(null));
  await render();
  await click("放弃草稿");
  expect(sessionStorage.getItem(key)).toContain("复核材料");
  await act(async () => confirm.mock.calls.at(-1)![0].onOk());
  expect(sessionStorage.getItem(key)).toBeNull();
  expect(sessionStorage.getItem(draftKey("task", 7))).toContain("另一个事项");
  expect(field("title").value).toBe("");
});

test("暂存内容损坏或容量不足时不会阻止正常编辑和提交", async () => {
  sessionStorage.setItem(draftKey("task", null), "{");
  vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
    throw new Error("quota");
  });
  entry.mockResolvedValue({ task, created: true, estimateSaved: true });
  await render();
  expect(holder.textContent).not.toContain("恢复草稿");
  await type("title", "照常添加");
  expect(holder.textContent).toContain("无法更新草稿");
  await click("保存");
  expect(entry).toHaveBeenCalledWith(expect.objectContaining({ title: "照常添加" }), null);
  expect(sessionStorage.length).toBe(0);
});

test("连续录入时筛选变化不影响原草稿，关闭再开才读取新入口，取消确认后清空", async () => {
  const drawer = (open: boolean, id: number) =>
    render(false, undefined, <TaskDrawer open={open} task={null} defaultMatterId={id} onClose={onClose} />);
  await drawer(true, 11);
  await type("title", "入口一");
  await drawer(true, 12);
  await type("title", "入口一更新");
  expect(sessionStorage.getItem(draftKey("task", 11))).toContain("入口一更新");
  expect(sessionStorage.getItem(draftKey("task", 12))).toBeNull();
  await drawer(false, 12);
  await drawer(true, 12);
  expect(field("title").value).toBe("");
  await drawer(false, 12);
  await drawer(true, 11);
  await click("恢复草稿");
  expect(field("title").value).toBe("入口一更新");
  await click("取消");
  expect(sessionStorage.length).toBe(1);
  await act(async () => confirm.mock.calls[0][0].onOk());
  expect(sessionStorage.length).toBe(0);
});

test("快速日志刷新后恢复文本和所属事项，提交失败保留，保存并继续只保留事项", async () => {
  const save = vi
    .spyOn(api.logs, "create")
    .mockRejectedValueOnce(new Error("离线"))
    .mockResolvedValueOnce({} as Awaited<ReturnType<typeof api.logs.create>>);
  const log = <QuickCapture matterId={null} onCreated={vi.fn()} />;
  await render(false, undefined, log);
  await click("记日志N");
  const input = () => holder.querySelector<HTMLTextAreaElement>("#log-content")!;
  const content = "核对结果\n留待复查";
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(input(), content);
    input().dispatchEvent(new Event("input", { bubbles: true }));
  });
  await click("选择事项");
  await act(async () => root.render(null));
  await render(false, undefined, log);
  await click("记日志N");
  expect(input()).toBeNull();
  await click("恢复草稿");
  expect(input().value).toBe(content);
  expect(holder.textContent).toContain("选择事项 5");
  await click("保存日志");
  expect(sessionStorage.getItem(draftKey("log", null))).toContain("留待复查");
  await click("保存并继续");
  expect(save).toHaveBeenLastCalledWith({ content, matterId: 5 });
  expect(input().value).toBe("");
  expect(holder.textContent).toContain("选择事项 5");
  expect(sessionStorage.length).toBe(0);
});
