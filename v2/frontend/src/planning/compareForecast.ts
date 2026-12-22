import type { ForecastItem, Proposal, WorkItem } from "./api";

const order = { lost: 0, tighter: 1, reason: 2, shifted: 3, gained: 4, longer: 5 };
export type ForecastChange = {
  kind: keyof typeof order;
  task: WorkItem;
  before: ForecastItem;
  after: ForecastItem;
};

function blocked(item: ForecastItem) {
  return ["capacity", "fragmented", "uncertain"].includes(item.status);
}

function changed(before: ForecastItem, after: ForecastItem): ForecastChange["kind"] | null {
  if (before.status === "fits" && blocked(after)) return "lost";
  if (blocked(before) && after.status === "fits") return "gained";
  if (before.status === "fits" && after.status === "fits") {
    return before.day !== after.day || before.start !== after.start || before.end !== after.end
      ? "shifted"
      : null;
  }
  // 两次都没排入时，只比较确有记录的连续空档。未知时段不能按零处理。
  if (blocked(before) && blocked(after) && before.longest !== null && after.longest !== null) {
    if (before.longest > after.longest) return "tighter";
    if (before.longest < after.longest) return "longer";
  }
  if (blocked(before) && blocked(after) && before.status !== after.status) return "reason";
  return null;
}

export function compareForecast(preview: Proposal, tasks: WorkItem[]) {
  const { beforeForecast: previous, forecast: next, moves, missed } = preview;
  if (!previous?.days.length || !next?.days.length || missed.length || !moves.length) return null;
  const selected = new Set(moves.map((move) => move.taskId));
  const byId = new Map(tasks.map((t) => [t.id, t]));
  const prior = new Map(previous.items.map((i) => [i.id, i]));
  const changes: ForecastChange[] = [];
  let relieved = 0;
  let unchecked = 0;
  let unselected = 0;
  for (const after of next.items) {
    const before = prior.get(after.id);
    const task = byId.get(after.id);
    if (!before || !task || after.status === "prior") continue;
    if (selected.has(task.id)) {
      if (after.status === "scheduled" && (blocked(before) || ["late", "short"].includes(before.status)))
        relieved++;
      continue;
    }
    unselected++;
    if (after.status !== "fits" && after.status !== "scheduled") unchecked++;
    const kind = changed(before, after);
    if (kind) changes.push({ kind, task, before, after });
  }
  if (!unselected && !relieved) return null;
  // 同类变化保留后端的交付顺序，优先展示失去可用时间的未选工作。
  changes.sort((a, b) => order[a.kind] - order[b.kind]);
  return { changes, relieved, unchecked, unselected, start: next.days[0].date };
}
