import { Button, Dropdown } from "antd";
import { CalendarDays, ChevronDown, GripVertical } from "lucide-react";
import { useState } from "react";
import dayjs from "dayjs";
import { TASK_STATUS_LABELS, REPEAT_LABELS, PRIORITY_LABELS } from "../labels";
import { cannotReopen, isBlocked } from "../dependencies/model";
import { useWorkbench } from "../context";
import type { Task, TaskStatus } from "../types";
import { states, transitionIssue } from "./model";

const MIME = "application/x-workbench-board";
export function Columns({
  tasks,
  today,
  edit,
  schedule,
  move,
  busy,
}: {
  tasks: Task[];
  today: string;
  edit: (t: Task) => void;
  schedule: (t: Task) => void;
  move: (t: Task, status: TaskStatus) => void;
  busy: boolean;
}) {
  const { outcome } = useWorkbench();
  const [source, drag] = useState<Task>();
  const [hover, over] = useState<TaskStatus>();
  function clear() {
    drag(undefined);
    over(undefined);
  }
  function short(d: string) {
    return d === today
      ? "今天"
      : dayjs(d).format(d.slice(0, 4) === today.slice(0, 4) ? "M月D日" : "YYYY年M月D日");
  }
  return (
    <div className="bd-columns">
      {states.map((status) => {
        const group = tasks.filter((t) => t.status === status);
        const canDrop = source && !busy && source.status !== status && !transitionIssue(source, status);
        return (
          <section
            key={status}
            className={"bd-column " + status + (canDrop && hover === status ? " is-drop" : "")}
            aria-label={TASK_STATUS_LABELS[status]}
            onDragOver={(e) => {
              if (canDrop && e.dataTransfer.types.includes(MIME)) {
                e.preventDefault();
                e.dataTransfer.dropEffect = "move";
                over(status);
              } else over(undefined);
            }}
            onDrop={(e) => {
              if (canDrop && e.dataTransfer.types.includes(MIME)) {
                e.preventDefault();
                move(source, status);
              }
              clear();
            }}
          >
            <h2>
              <i />
              {TASK_STATUS_LABELS[status]} <em>{group.length}</em>
            </h2>
            {!group.length && <p className="bd-empty">暂无{TASK_STATUS_LABELS[status]}的工作</p>}
            {group.map((t) => {
              const blocked = isBlocked(t),
                locked = cannotReopen(t);
              const disabled = busy || locked || (blocked && status === "todo");
              const links = locked
                ? t.dependents?.filter((d) => d.status === "done")
                : blocked
                  ? t.prerequisites?.filter((d) => d.status !== "done")
                  : [];
              const overdue = t.status !== "done" && t.dueDate && t.dueDate < today;
              return (
                <article key={t.id} className="bd-card">
                  <div className="bd-card-head">
                    {!disabled && (
                      <span
                        className="bd-grip"
                        draggable
                        title="拖动到其他状态列"
                        onDragStart={(e) => {
                          e.dataTransfer.setData(MIME, "move");
                          e.dataTransfer.effectAllowed = "move";
                          drag(t);
                        }}
                        onDragEnd={clear}
                      >
                        <GripVertical size={16} />
                      </span>
                    )}
                    <button className="bd-title" onClick={() => edit(t)}>
                      {t.title}
                    </button>
                  </div>
                  <div className="bd-meta">
                    <span className={"bd-priority " + t.priority}>{PRIORITY_LABELS[t.priority]}优先级</span>
                    {t.repeat !== "none" && <span>{REPEAT_LABELS[t.repeat]}重复</span>}
                    <span className={overdue ? "bd-overdue" : ""}>
                      {t.dueDate ? short(t.dueDate) + "截止" : "无截止日"}
                    </span>
                  </div>
                  {t.matter && (
                    <a className="bd-matter" href={"#/matters/" + t.matter.id}>
                      {t.matter.title}
                    </a>
                  )}
                  {!!links?.length && (
                    <div className="bd-links">
                      {locked ? "需先撤销后续完成状态" : "待前置完成"}
                      {links.map((d) => (
                        <a key={d.id} href={"#/tasks?filter=all&links=1&focus=" + d.id}>
                          #{d.id} {d.title}
                        </a>
                      ))}
                    </div>
                  )}
                  <footer>
                    {status === "done" ? (
                      outcome && (
                        <button className="bd-schedule" onClick={() => outcome(t)}>
                          记录成果
                        </button>
                      )
                    ) : (
                      <button
                        className="bd-schedule"
                        disabled={busy}
                        aria-label={"调整执行日 " + t.title}
                        onClick={() => schedule(t)}
                      >
                        <CalendarDays size={14} />
                        {t.plannedDate ? short(t.plannedDate) + "执行" : "设执行日"}
                      </button>
                    )}
                    <Dropdown
                      trigger={["click"]}
                      disabled={disabled}
                      menu={{
                        items: states
                          .filter((s) => s !== status)
                          .map((s) => ({
                            key: s,
                            label: "移至" + TASK_STATUS_LABELS[s],
                            disabled: !!transitionIssue(t, s),
                          })),
                        onClick: ({ key }) => move(t, key as TaskStatus),
                      }}
                    >
                      <Button size="small" disabled={disabled} aria-label={"更改状态 " + t.title}>
                        {locked ? "已锁定" : blocked && status === "todo" ? "等前置" : "移至"}
                        {!disabled && <ChevronDown size={13} />}
                      </Button>
                    </Dropdown>
                  </footer>
                </article>
              );
            })}
          </section>
        );
      })}
    </div>
  );
}
