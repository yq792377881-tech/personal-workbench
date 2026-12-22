import type { ForecastItem, Proposal, WorkItem } from "./api";
import { compareForecast, type ForecastChange } from "./compareForecast";
import "./forecastDiff.css";

const labels = {
  lost: "失去空档",
  tighter: "空档缩短",
  reason: "受限原因变化",
  shifted: "试排变动",
  gained: "可排入",
  longer: "空档增加",
};

function windowText(item: ForecastItem) {
  if (item.status === "fits" && item.day && item.start && item.end)
    return item.day.slice(5) + " " + item.start + "–" + item.end;
  if (item.longest === null) return "空档未知";
  return "最长 " + item.longest + " 分钟";
}

function ChangeRow({ change, start }: { change: ForecastChange; start: string }) {
  const { kind, task, before, after } = change;
  return (
    <div className="wp-impact-row">
      <div>
        <b className={kind}>{labels[kind]}</b> {task.title} <span>#{task.id}</span>
      </div>
      <small>
        {task.dueDate && (task.dueDate < start ? "原定 " + task.dueDate : task.dueDate.slice(5)) + " 截止 · "}
        {task.minutes !== null && task.minutes + " 分钟 · "}
        {kind === "reason"
          ? before.reason + " → " + after.reason
          : windowText(before) + " → " + windowText(after)}
      </small>
      {kind !== "reason" && after.status !== "fits" && <small>{after.reason}</small>}
    </div>
  );
}

export function ForecastDiff({ preview, tasks }: { preview: Proposal; tasks: WorkItem[] }) {
  const diff = compareForecast(preview, tasks);
  if (!diff) return null;
  const { changes, relieved, unselected, unchecked, start } = diff;
  const render = (change: ForecastChange) => <ChangeRow key={change.task.id} change={change} start={start} />;
  return (
    <section className="wp-impact" aria-label="周交付影响">
      <strong>周交付影响</strong> <small>截至周日到期，含已逾期工作</small>
      {relieved > 0 && <p>所选工作中，有 {relieved} 项原有的排期风险得到缓解。</p>}
      {unselected > 0 && (
        <p>
          {changes.length
            ? unselected + " 项未选待办中有 " + changes.length + " 项试排变化"
            : unselected + " 项未选待办的试排没有变化"}
          {unchecked > 0 && "，共 " + unchecked + " 项需核对"}。确认只调整所选待办。
        </p>
      )}
      {changes.slice(0, 2).map(render)}
      {changes.length > 2 && (
        <details>
          <summary>另有 {changes.length - 2} 项试排变化</summary>
          {changes.slice(2).map(render)}
        </details>
      )}
    </section>
  );
}
