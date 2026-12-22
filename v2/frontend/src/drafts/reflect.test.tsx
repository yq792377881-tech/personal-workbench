import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { ReflectPage } from "../pages/ReflectPage";
import { draftKey } from "./session";

const { query, confirm, request } = vi.hoisted(() => ({
  query: new URLSearchParams(),
  confirm: vi.fn(),
  request: vi.fn(),
}));

vi.mock("../api", () => ({
  request,
  useApi: () => ({
    data: {
      rows: [{ key: "done1", group: "done", title: "核对材料", detail: "已办", source: "待办" }],
      start: "2026-12-14",
      end: "2026-12-20",
      today: "2026-12-17",
      revision: "v3",
      saved: [],
    },
  }),
}));
vi.mock("../context", () => ({
  useWorkbench: () => ({ today: { date: "2026-12-17" }, message: { success: vi.fn() }, refresh: vi.fn() }),
}));
vi.mock("../router", () => ({ useRoute: () => ({ query }), navigate: vi.fn() }));
vi.mock("../advisor/Advisor", () => ({ ReviewAdvisor: () => null }));
vi.mock("antd", async (original) => {
  const antd = await original<typeof import("antd")>();
  type Props = { open: boolean; children: ReactNode; onOk: () => void; okText: string };
  return {
    ...antd,
    App: { useApp: () => ({ modal: { confirm } }) },
    Modal: ({ open, children, onOk, okText }: Props) =>
      open && (
        <div>
          {children}
          <button onClick={onOk}>{okText}</button>
        </div>
      ),
  };
});

const holder = document.createElement("div");
let root: ReturnType<typeof createRoot>;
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
  root = createRoot(holder);
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.restoreAllMocks();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

async function render(span: string, date = "2026-12-17") {
  query.set("span", span);
  query.set("date", date);
  await act(async () => root.render(<ReflectPage />));
}
async function click(text: string) {
  const button = Array.from(holder.querySelectorAll("button")).find((button) => button.textContent === text)!;
  await act(async () => button.click());
}
const weekly = draftKey("review", "week2026-12-14");
const monthly = draftKey("review", "month2026-12-01");
const notes = {
  extra: "完成复核",
  decision: "按来源核对",
  method: "保留对照表",
  selected: ["done1", "gone"],
};

test("日周月独立，周草稿恢复保留判断及方法，提示缺失引用，预览确认才提交现有记录", async () => {
  sessionStorage.setItem(weekly, JSON.stringify({ ...notes, unrelated: "忽略多余字段" }));
  sessionStorage.setItem(monthly, JSON.stringify({ ...notes, extra: "月末检查" }));
  await render("day");
  expect(holder.textContent).not.toContain("恢复草稿");
  await render("month");
  expect(holder.textContent).toContain("月末检查");
  await render("week");
  expect(holder.textContent).toContain("完成复核");
  expect(holder.querySelector("textarea")).toBeNull();
  await click("恢复草稿");
  expect(holder.textContent).toContain("1 条原勾选记录已变化");
  expect(holder.querySelector<HTMLInputElement>('[type="checkbox"]')?.checked).toBe(true);
  await render("day");
  await render("week", "2026-12-15");
  expect(Array.from(holder.querySelectorAll("textarea")).map((input) => input.value)).toEqual([
    notes.extra,
    notes.decision,
    notes.method,
  ]);
  expect(request).not.toHaveBeenCalled();
  await click("预览私人复盘");
  request.mockResolvedValueOnce({ created: true, id: 7 });
  await click("保存到私人复盘");
  expect(JSON.parse(request.mock.calls[0][1].body)).toEqual({
    ...notes,
    selected: ["done1"],
    revision: "v3",
  });
  expect(sessionStorage.getItem(weekly)).toBeNull();
  expect(sessionStorage.getItem(monthly)).toContain("月末检查");
});

test("浏览器拒绝暂存时仍可切换日期保留勾选，清空前需确认", async () => {
  vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
    throw new Error("storage disabled");
  });
  await render("day", "2026-12-16");
  const check = () => holder.querySelector<HTMLInputElement>('[type="checkbox"]')!;
  await act(async () => check().click());
  expect(holder.textContent).toContain("无法更新草稿");
  await render("day", "2026-12-15");
  expect(check().checked).toBe(false);
  await render("day", "2026-12-16");
  expect(check().checked).toBe(true);
  await click("清空草稿");
  expect(check().checked).toBe(true);
  await act(async () => confirm.mock.calls[0][0].onOk());
  expect(check().checked).toBe(false);
  expect(holder.textContent).not.toContain("清空草稿");
});
