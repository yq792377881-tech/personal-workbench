import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test } from "vitest";
import type { ForecastItem, Proposal, WorkItem } from "./api";
import { compareForecast } from "./compareForecast";
import { ForecastDiff } from "./ForecastDiff";

const today = "2026-12-17";
const days = [{ date: today, available: 60, demand: 90, allocated: 60, shortfall: 30 }];
function task(id: number, dueDate = today): WorkItem {
  return { id, dueDate, title: "交接", priority: "high", minutes: 30, slot: null, risk: "", latest: null };
}
function item(id: number, status: ForecastItem["status"], longest: number | null = 10): ForecastItem {
  return {
    id,
    status,
    longest,
    reason: status === "uncertain" ? "有一天未设置时段" : "试排依据",
    day: status === "fits" ? today : null,
    start: status === "fits" ? "09:00" : null,
    end: status === "fits" ? "09:30" : null,
    competing: [],
  };
}
function preview(before: ForecastItem[], after: ForecastItem[]): Proposal {
  return {
    remaining: 60,
    missed: [],
    moves: [{ taskId: 1, title: "交接", date: today, start: "09:00", end: "09:30" }],
    beforeForecast: { days, items: before },
    forecast: { days, items: after },
  };
}
function markup(p: Proposal, tasks: WorkItem[]) {
  return renderToStaticMarkup(createElement(ForecastDiff, { preview: p, tasks }));
}

describe("本次排程对周交付的影响", () => {
  test("按编号对照同名待办，优先显示失去试排时段的临期工作，区分已选工作风险缓解", () => {
    const p = preview(
      [item(1, "capacity"), item(2, "fits"), item(3, "fits")],
      [{ ...item(3, "fits"), start: "09:30", end: "10:00" }, item(2, "fragmented"), item(1, "scheduled")],
    );
    const tasks = [task(1), task(2), task(3)];
    const diff = compareForecast(p, tasks);
    expect(diff).toMatchObject({ relieved: 1, unselected: 2, unchecked: 1 });
    expect(diff?.changes.map((c) => [c.task.id, c.kind])).toEqual([
      [2, "lost"],
      [3, "shifted"],
    ]);
    const html = markup(p, tasks);
    expect(html).toContain("12-17 截止");
    expect(html).toContain("#2");
    expect(html).toContain("09:00–09:30 → 12-17 09:30–10:00");
  });
  test("逾期工作可补排时保留原期限，排在原期限后仍属于逾期", () => {
    const tasks = [task(1, "2026-12-12"), task(2, "2026-12-10")];
    const p = preview([item(1, "capacity"), item(2, "capacity")], [item(1, "late"), item(2, "fits")]);
    expect(compareForecast(p, tasks)).toMatchObject({ relieved: 0, changes: [{ kind: "gained" }] });
    expect(markup(p, tasks)).toContain("原定 2026-12-10 截止");
  });
  test("缺估时和锁定过时的未选工作保留待核数，截止早于所选周的未逾期项不计入", () => {
    const tasks = [{ ...task(2), minutes: null }, task(3), task(4)];
    const pending = [item(2, "estimate"), item(3, "locked"), item(4, "prior")];
    const p = preview(pending, pending);
    expect(compareForecast(p, tasks)).toMatchObject({ unchecked: 2, unselected: 2, changes: [] });
    expect(markup(p, tasks)).toContain("2 项需核对");
  });
  test("连续空档变短或增加都有提示，未知时段不能变成零", () => {
    const p = preview(
      [item(2, "capacity", 10), item(3, "fragmented", 25), item(4, "fits")],
      [item(2, "capacity", 15), item(3, "fragmented", 15), item(4, "uncertain", null)],
    );
    const tasks = [task(2), task(3), task(4)];
    expect(compareForecast(p, tasks)?.changes.map((c) => c.kind)).toEqual(["lost", "tighter", "longer"]);
    const html = markup(p, tasks);
    expect(html).toContain("空档未知");
    expect(html).toContain("另有 1 项试排变化");
    expect(html).not.toContain("最长 0 分钟");
  });
  test("已有可用时段未变时不报告波动，缺少前后预测或排程不完整时不显示", () => {
    const p = preview([item(2, "fits", 60)], [item(2, "fits", 30)]);
    const tasks = [task(2)];
    expect(markup(p, tasks)).toContain("试排没有变化");
    expect(markup({ ...p, missed: [{ title: "例会", reason: "待估时" }] }, tasks)).toBe("");
    expect(markup({ ...p, beforeForecast: undefined }, tasks)).toBe("");
    expect(markup({ ...p, forecast: { days: [], items: [] } }, tasks)).toBe("");
    expect(markup({ ...p, moves: [] }, tasks)).toBe("");
  });
});
