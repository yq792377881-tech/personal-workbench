import { CornerDownRight, Hourglass } from "lucide-react";
import type { Task, TaskRef } from "../types";
import { cannotReopen, dependencyGroups } from "./model";
import "./sequence.css";

const modes = [
  ["all", "不限"],
  ["ready", "可推进"],
  ["blocked", "等待前置"],
  ["upstream", "影响后续"],
] as const;

type Groups = ReturnType<typeof dependencyGroups<Task>>;
export function SequenceFilter({
  groups,
  view,
  change,
}: {
  groups: Groups;
  view: keyof Groups;
  change: (view: keyof Groups) => void;
}) {
  return (
    <div className="sequence-filter">
      <div role="group" aria-label="按前置关系筛选">
        {modes.map(([value, label]) => (
          <button key={value} type="button" aria-pressed={view === value} onClick={() => change(value)}>
            {label} <b>{groups[value].length}</b>
          </button>
        ))}
      </div>
      <small>
        {view === "blocked"
          ? "点击下方前置待办，查看还要先做什么。"
          : view === "upstream"
            ? "其他工作在等这些待办完成，部分待办也有前置。"
            : "可推进的待办已满足前置条件，空闲时间请看规划。"}
      </small>
    </div>
  );
}

export function SequenceNote({ task, link }: { task: Task; link: (id: number) => string }) {
  const blocked = task.prerequisites?.filter((t) => t.status !== "done") ?? [];
  const after = task.dependents?.filter((t) => t.status !== "done") ?? [];
  function links(items: TaskRef[]) {
    return (
      <>
        {items.slice(0, 2).map((t) => (
          <a href={link(t.id)} key={t.id}>
            #{t.id} {t.title}
          </a>
        ))}
        {items.length > 2 && <a href={link(task.id)}>等 {items.length} 项</a>}
      </>
    );
  }
  if (cannotReopen(task))
    return (
      <div className="sequence-note waiting">
        <a href={link(task.id)}>需先撤销已完成的后续待办</a>
      </div>
    );
  if (task.status === "done") return null;
  return (
    <>
      {blocked.length ? (
        <div className="sequence-note waiting">
          <Hourglass size={12} aria-hidden /> 先完成 {links(blocked)}
        </div>
      ) : (
        !!task.prerequisites?.length && (
          <div className="sequence-note">
            <a href={link(task.id)}>前置已全部完成</a>
          </div>
        )
      )}
      {!!after.length && (
        <div className="sequence-note">
          <CornerDownRight size={13} aria-hidden /> 后续 {links(after)}
        </div>
      )}
    </>
  );
}
