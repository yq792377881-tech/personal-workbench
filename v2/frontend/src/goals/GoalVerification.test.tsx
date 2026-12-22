import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { GoalVerification } from "./GoalVerification";
import { period, type Goal } from "./model";

vi.mock("../context", () => ({ useWorkbench: () => ({ message: { success: vi.fn() } }) }));
vi.mock("antd", () => ({
  Modal: ({ children, onOk, okText, okButtonProps }: {
    children: ReactNode; onOk: () => void; okText: string; okButtonProps: { disabled: boolean };
  }) => <div role="dialog">{children}<button onClick={onOk} {...okButtonProps}>{okText}</button></div>,
  Input: {
    TextArea: ({ autoSize: _, ...props }: React.ComponentProps<"textarea"> & { autoSize: object }) =>
      <textarea {...props} />,
  },
  Alert: ({ title }: { title: string }) => <div role="alert">{title}</div>,
}));

const goal: Goal = {
  id: 14, parent: 12, status: "active", title: "核对材料", result: "", outcome: "所有材料经复核",
  revision: 5, carriedFrom: null, tasks: [], matters: [8], deliveries: [11, 12, 13],
  collaboration: { expected: 3, received: 3, accepted: 2, overdue: 0 }, ...period("month", "2026-04-10"),
};
const holder = document.createElement("div");
let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  root = createRoot(holder);
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.unstubAllGlobals();
});

test("核验必须记录依据，仅更新本目标，版本冲突保留输入", async () => {
  const saved = vi.fn();
  const send = vi.fn()
    .mockResolvedValueOnce(Response.json({ detail: "目标已发生变化，请刷新" }, { status: 409 }))
    .mockResolvedValueOnce(Response.json({ ...goal, status: "done", revision: 6, result: "复核表" }));
  vi.stubGlobal("fetch", send);
  await act(async () => root.render(
    <GoalVerification goal={goal} goals={[goal]} tasks={new Map()} close={vi.fn()} saved={saved} />,
  ));
  expect(holder.textContent).toContain(goal.outcome);
  expect(holder.textContent).toContain("还有关联工作未完成");
  expect(holder.textContent).toContain("67%");
  expect(holder.querySelector("progress")?.value).toBe(2);
  const confirm = holder.querySelector("button")!;
  const input = holder.querySelector("textarea")!;
  const fill = (value: string) => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  };
  await act(async () => fill("  "));
  expect(confirm.disabled).toBe(true);
  expect(send).not.toHaveBeenCalled();
  await act(async () => fill("  复核表  "));
  await act(async () => confirm.click());
  expect(saved).not.toHaveBeenCalled();
  expect(input.value).toBe("  复核表  ");
  expect(holder.textContent).toContain("请刷新");
  const [path, init] = send.mock.calls[0];
  expect(path).toBe("/api/planning/goals/14/");
  expect(init.method).toBe("PUT");
  expect(JSON.parse(init.body)).toEqual({
    title: goal.title, outcome: goal.outcome, revision: goal.revision, result: "复核表", status: "done",
    parent: goal.parent, span: goal.span, anchor: goal.start, matters: goal.matters, tasks: goal.tasks,
  });
  await act(async () => confirm.click());
  expect(saved).toHaveBeenCalledWith(expect.objectContaining({ status: "done", result: "复核表" }));
});
