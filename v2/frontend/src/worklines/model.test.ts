import { expect, test } from "vitest";
import type { ForecastItem } from "../planning/api";
import { assess, dueReminder, matches, reminderLink, type Line, type Lines, type Reminder } from "./model";

const today = "2026-12-17";
const reminder: Reminder = {
  id: 3,
  title: "交付反馈",
  kind: "waiting",
  resolved: false,
  date: "2026-12-18",
  dueDate: null,
  reviewDate: null,
};
function line(id: number, changes: Partial<Line["matter"]> = {}): Line {
  return {
    matter: {
      id,
      number: id,
      title: "交接",
      status: "active",
      priority: "medium",
      nextStep: "盘点",
      nextWeekPlan: "",
      notes: "",
      riskOpen: false,
      risk: "",
      targetDate: null,
      completedAt: null,
      createdAt: today,
      updatedAt: today,
      ...changes,
    },
    lastDate: today,
    lastKind: "创建领域",
    inactiveDays: 0,
    hasDueWork: false,
    tasks: [],
    goals: [],
    followUps: [],
  };
}
const lines = (...rows: Line[]): Lines => ({
  today,
  staleDays: 7,
  lines: rows,
  unassigned: { tasks: 0, followUps: 0 },
});
const task = { id: 1, title: "填写记录", priority: "high" as const, dueDate: today, status: "todo" as const };
test("等待、未设回看日、交付先到和已结复查互相区分", () => {
  expect(dueReminder(reminder, today)).toBe(false);
  expect(dueReminder({ ...reminder, date: null }, today)).toBe(false);
  expect(dueReminder({ ...reminder, date: null, dueDate: "2026-12-18" }, today)).toBe(false);
  expect(dueReminder({ ...reminder, date: null, dueDate: today }, today)).toBe(true);
  expect(dueReminder({ ...reminder, dueDate: today }, today)).toBe(true);
  const past = { ...reminder, resolved: true, reviewDate: today };
  expect(dueReminder(past, today)).toBe(true);
  expect(dueReminder({ ...past, reviewDate: "2026-12-18", dueDate: today }, today)).toBe(false);
  expect(reminderLink(past)).toBe("#/attention?focus=3&view=history");
  const [row] = assess(lines({ ...line(1), followUps: [past] }), new Map());
  expect(row.flags.review).toBe(true);
  expect(row.flags.waiting).toBe(false);
});
test("停滞只计算进行中，严格超过七天；已完成或搁置仍可核对遗漏", () => {
  for (const status of ["waiting", "done", "active", "not_started", "parked"] as const) {
    const [row] = assess(lines({ ...line(1, { status }), inactiveDays: 8, hasDueWork: true, tasks: [task] }), new Map());
    expect(row.flags.stale).toBe(status === "active");
    expect(row.flags.left).toBe(["done", "parked"].includes(status));
  }
  expect(assess(lines({ ...line(1), inactiveDays: 7, hasDueWork: true, tasks: [task] }), new Map())[0].flags.stale).toBe(false);
});
test("未估时和未知不直接判为排程风险，同一事项不同原因只占一行", () => {
  const source = lines({ ...line(1), tasks: [task] });
  for (const status of [
    "fragmented",
    "capacity",
    "short",
    "late",
    "locked",
    "uncertain",
    "estimate",
    "scheduled",
    "fits",
  ] as const) {
    const item: ForecastItem = {
      id: 1,
      status,
      day: null,
      start: null,
      end: null,
      reason: "",
      longest: null,
      competing: [],
    };
    const [row] = assess(source, new Map([[1, item]]));
    expect(row.flags.risk).toBe(["fragmented", "capacity", "short", "late", "locked"].includes(status));
  }
});
test("先逾期后跟进，再看未解除风险，标题相同仍按编号分开，搜索含关联目标与跟进", () => {
  const rows = assess(
    lines(
      line(3, { riskOpen: true }),
      { ...line(2), followUps: [{ ...reminder, date: today }] },
      {
        ...line(1),
        tasks: [{ ...task, dueDate: "2026-12-16" }],
        goals: [{ id: 1, title: "本周验收", outcome: "验收条件" }],
      },
    ),
    new Map(),
  );
  expect(rows.map((r) => r.matter.id)).toEqual([1, 2, 3]);
  for (const q of ["  本周验收 ", "填写", "盘点", "#1"]) expect(matches(rows[0], q)).toBe(true);
  expect(matches(rows[1], "交付反馈")).toBe(true);
  expect(matches(rows[2], "交付反馈")).toBe(false);
});

test("无截止日也能核对跨事项的前置，等待前置与等反馈分开，解除后不再标记", () => {
  const source = lines({ ...line(1), tasks: [{ ...task, dueDate: null }] });
  const [row] = assess(source, new Map(), [
    { ...task, blockedBy: [7, 9], slot: null },
    { id: 7, title: "核对材料", slot: null },
  ]);
  expect(row.flags).toMatchObject({ blocked: true, waiting: false, risk: false });
  expect(row.signals).toEqual(["1 项等待前置"]);
  expect(row.tasks[0].blockers).toEqual([
    { id: 7, title: "核对材料" },
    { id: 9, title: undefined },
  ]);
  expect(matches(row, "核对材料")).toBe(true);
  expect(matches(row, "#9")).toBe(true);
  const [clear] = assess(source, new Map(), [{ ...task, blockedBy: [], slot: null }]);
  expect(clear.flags.blocked).toBe(false);
  expect(clear.signals).toEqual([]);
});

test("本周预测与清单同时标记只计一次，单一来源也能识别前置风险", () => {
  const source = lines({ ...line(1), tasks: [task], followUps: [reminder] });
  const item: ForecastItem = {
    id: task.id,
    status: "blocked",
    day: null,
    start: null,
    end: null,
    reason: "等待前置",
    longest: null,
    competing: [],
  };
  const planned = [{ ...task, blockedBy: [4], slot: null }];
  const forecast = new Map([[task.id, item]]);
  for (const [row] of [
    assess(source, forecast),
    assess(source, forecast, planned),
    assess(source, new Map([[task.id, { ...item, status: "fits" as const }]]), planned),
  ]) {
    expect(row.flags).toMatchObject({ blocked: true, waiting: true, risk: true });
    expect(row.signals.filter((s) => s.includes("前置"))).toEqual(["1 项等待前置"]);
    expect(row.tasks[0].blocked).toBe(true);
  }
});

test("空领域、未来计划与正常等待不会因缺少下一步或长时间无更新报警", () => {
  const area = { ...line(1, { nextStep: "" }), inactiveDays: 28 };
  for (const source of [
    area,
    { ...area, tasks: [{ ...task, dueDate: null }] },
    { ...area, tasks: [{ ...task, dueDate: "2026-12-29" }] },
    { ...area, followUps: [{ ...reminder, date: null }] },
    { ...area, followUps: [reminder] },
  ]) {
    const [row] = assess(lines(source), new Map());
    expect(row.flags).toMatchObject({ review: false, stale: false, risk: false });
    expect(row.signals).toEqual([]);
  }
  // 有任务进行中，但已改排到未来时以服务端核对的执行日和截止日为准。
  for (const hasDueWork of [true, false]) {
    const [active] = assess(lines({ ...area, hasDueWork, tasks: [{ ...task, status: "doing", dueDate: null }] }), new Map());
    expect(active.flags.stale).toBe(hasDueWork);
  }
});

test("阻塞保留在工作线中，跨过三天期限才进入风险", () => {
  for (const [deadline, risk] of [["2026-12-20", true], ["2026-12-21", false]] as const) {
    const source = lines({ ...line(1), tasks: [{ ...task, dueDate: deadline }] });
    const [row] = assess(source, new Map(), [{ ...task, slot: null, blockedBy: [2] }]);
    expect(row.flags).toMatchObject({ blocked: true, risk });
  }
});
