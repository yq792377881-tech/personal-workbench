import { Button } from "antd";
import type { Planning, WorkItem } from "./api";
import { needsSchedule, shanghaiTime } from "./suggest";

const validId = (text: string) => /^[1-9]\d*$/.test(text) && Number.isSafeInteger(Number(text));

function skipReason(task: WorkItem | undefined, today: string, now: string) {
  if (!task || task.slot?.done) return "已完成或不在待办列表";
  if (task.slot?.locked) return "时段已锁定";
  if (task.blockedBy?.length) return "前置未完成";
  if (!needsSchedule(task, today, now)) return "已有安排";
}

/** 仅从确认记录带入时保留有效时段。普通 pick 和 task 链接仍可主动改排。 */
export function readPlanSource(query: URLSearchParams, { tasks, today }: Planning) {
  const from = query.get("from");
  const pick = query.get("pick");
  if (!pick || (from !== "inbox" && from !== "agent")) return;
  const ids = new Set(
    pick
      .split(",")
      .map((id) => id.trim())
      .filter(validId)
      .map(Number),
  );
  if (!ids.size) return;
  const proposal = query.get("proposal") ?? "";
  const focus = from === "agent" && validId(proposal) ? "focus=" + proposal + "&" : "";
  const byId = new Map(tasks.map((task) => [task.id, task]));
  const now = shanghaiTime();
  const skipped = new Map<number, string>();
  const preselected: number[] = [];
  for (const id of ids) {
    const reason = skipReason(byId.get(id), today, now);
    if (reason) skipped.set(id, reason);
    else preselected.push(id);
  }
  return {
    name: from === "agent" ? "Agent 中心" : "收集箱",
    href: "#/" + from + "?" + focus + "view=history",
    ids,
    preselected,
    skipped,
  };
}

type Props = {
  source: NonNullable<ReturnType<typeof readPlanSource>>;
  chosen: WorkItem[];
  excluded: number[];
  busy: boolean;
  onEstimate: (task: WorkItem) => void;
};

export function PlanSource({ source, chosen, excluded, busy, onEstimate }: Props) {
  const selected = chosen.filter((task) => source.ids.has(task.id));
  const missing = selected.filter((task) => !task.minutes);
  const reasons = new Map<string, number>();
  for (const id of source.ids) {
    if (selected.some((task) => task.id === id)) continue;
    const reason = excluded.includes(id) ? "在筛选外" : (source.skipped.get(id) ?? "未勾选");
    reasons.set(reason, (reasons.get(reason) ?? 0) + 1);
  }
  return (
    <aside className="wp-source" aria-label="带入的待办">
      <div className="wp-bar">
        <strong>
          {source.name}带入 {source.ids.size} 项，已选 {selected.length} 项
          {!!missing.length && <span className="wp-alert"> · {missing.length} 项待估时</span>}
        </strong>
        <a href={source.href}>返回{source.name}</a>
      </div>
      {!!reasons.size && (
        <p>{Array.from(reasons, ([reason, count]) => count + " 项" + reason).join(" · ")}</p>
      )}
      {!!missing.length && (
        <div className="wp-actions">
          {missing.map((task) => (
            <Button
              key={task.id}
              size="small"
              title={task.title}
              disabled={busy}
              onClick={() => onEstimate(task)}
            >
              补估时 · {task.title}
            </Button>
          ))}
        </div>
      )}
      <p>确认应用后才调整所选时段，执行日和截止日保持不变。</p>
    </aside>
  );
}
