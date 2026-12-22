import { expect, test } from "vitest";
import { assess, draftLines, inputLines } from "./batch";
import type { Task } from "../types";
const today = "2026-12-17";
const list = draftLines("核对清单\n核对清单\n登记", today);
const task = {
  title: "核对清单",
  number: 9,
  status: "todo",
  repeat: "none",
  matter: { id: 7 },
  dueDate: null,
} as Task;
test("保留原行号和清单原文，忽略空白行", () => {
  expect(inputLines("  \r\n- [ ] 待办 A\n\n第二件")).toEqual([
    { id: 2, raw: "- [ ] 待办 A" },
    { id: 4, raw: "第二件" },
  ]);
});
test("批内只留第一条选中项，取消后可改用后一条", () => {
  expect(assess(list, [], null).chosen.map((r) => r.id)).toEqual([1, 3]);
  const changed = list.map((t) => ({ ...t, selected: t.id !== 1 }));
  expect(assess(changed, [], null).chosen.map((r) => r.id)).toEqual([2, 3]);
});
test("同事项重复只提示不重建，不覆盖估时，不跨事项和周期", () => {
  expect(assess(list, [task], 7).chosen.map((r) => r.id)).toEqual([3]);
  for (const other of [
    { ...task, repeat: "weekly" as const },
    { ...task, status: "done" as const },
    { ...task, dueDate: today },
  ]) {
    expect(assess(list, [other], 7).chosen.length).toBe(2);
  }
  expect(assess(list, [task], 5).chosen.length).toBe(2);
});
test("部分成功后仅重试剩余，可明确区分未估时和合计", () => {
  const lines = list.map((t) => ({ ...t, minutes: t.id === 1 ? 30 : null }));
  const first = assess(lines, [], null);
  expect([first.minutes, first.missing]).toEqual([30, 1]);
  const done = { ...lines[0], saved: { id: 9, created: true, estimateSaved: true } };
  expect(assess([done, lines[2]], [], null).chosen.map((t) => t.id)).toEqual([3]);
});
test("已完成标记、超长行不预选，错误估时无法提交", () => {
  const rows = draftLines("- [x] 交接\n" + "新".repeat(301), today);
  expect(assess(rows, [], null).canSave).toBe(false);
  expect(assess([{ ...list[0], minutes: 0 }], [], null).canSave).toBe(false);
});
