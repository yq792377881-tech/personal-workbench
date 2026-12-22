import { Alert, Button, Checkbox } from "antd";
import {
  CheckCircle2,
  ChevronRight,
  CalendarRange,
  CircleDashed,
  CornerDownRight,
  LockKeyhole,
  ClipboardCheck,
  Pencil,
  Plus,
} from "lucide-react";
import { useState } from "react";
import { request, useApi } from "../api";
import { minutes, type Effort } from "../effort/summary";
import { navigate } from "../router";
import type { Matter, Task } from "../types";
import { getPlanning } from "../planning/api";
import {
  goalLink,
  includesDay,
  labels,
  lineage,
  periodText,
  progress,
  spans,
  statuses,
  type Goal,
} from "./model";
import type { Editor } from "./GoalEditor";
import { GoalProgress } from "./GoalProgress";
import { GoalDeliveries } from "./GoalDeliveries";

export function GoalDetail({
  goal,
  goals,
  matters,
  tasks,
  today,
  edit,
  anchor,
}: {
  goal: Goal;
  goals: Goal[];
  matters: Matter[];
  tasks: Map<number, Task>;
  today: string;
  edit: (e: Editor | { mode: "verify"; goal: Goal }) => void;
  anchor: string;
}) {
  const path = lineage(goal, goals);
  const { linked, children, done, prompt, metrics, missingTasks, unknown } = progress(goal, goals, tasks);
  const previous = goals.find((g) => g.id === goal.carriedFrom);
  const next = goals.find((g) => g.carriedFrom === goal.id);
  const childSpan = spans[spans.indexOf(goal.span) + 1];
  const planDate = goal.start > today ? goal.start : today;
  const plan = useApi(() => getPlanning(planDate), [planDate]);
  const effort = useApi(
    async () =>
      goal.start <= today && goal.tasks.length ? request<Effort>("/effort/?goal=" + goal.id) : null,
    [goal.id, today],
  );
  const byId = new Map(plan.data?.tasks.map((t) => [t.id, t]));
  const [ids, select] = useState<number[]>([]);
  const active = goal.status === "active";
  const canPlan = active && goal.end >= today;
  const chosen = ids.filter(
    (id) =>
      byId.has(id) &&
      !byId.get(id)?.slot?.locked &&
      !byId.get(id)?.blockedBy?.length &&
      tasks.get(id)?.status !== "done",
  );
  const showEditor = (mode: Editor["mode"]) =>
    edit({ mode, goal, anchor, span: mode === "child" ? childSpan : goal.span });
  return (
    <article className="folio goal-detail">
      {!!path.length && (
        <nav className="goal-path" aria-label="上级目标">
          {path.map((g) => (
            <a key={g.id} href={goalLink(g) + (includesDay(g, anchor) ? "&date=" + anchor : "")}>
              <small>{labels[g.span]}</small>
              {g.title}
              <ChevronRight size={13} />
            </a>
          ))}
        </nav>
      )}
      <div className="goal-bar">
        <div className="goal-heading">
          <span>{statuses[goal.status]}</span>
          <time dateTime={goal.end}>{goal.end} 截止</time>
          {active && goal.end < today && <b>已过期</b>}
          {active && prompt && prompt !== "尚未拆解" && <b>{prompt}</b>}
        </div>
        <div className="goal-bar">
          <Button type="text" icon={<Pencil size={14} />} onClick={() => showEditor("edit")}>
            编辑目标
          </Button>
          {active && (
            <Button
              type={prompt === "待核验成果" ? "primary" : "default"}
              icon={<ClipboardCheck size={15} />}
              onClick={() => edit({ mode: "verify", goal })}
            >
              核验成果
            </Button>
          )}
        </div>
      </div>
      <h2>{goal.title}</h2>
      <div className="goal-outcome">
        <strong>验收条件</strong>
        <div>{goal.outcome}</div>
        {goal.result && (
          <>
            <strong>{goal.status === "done" ? "结果与依据" : "进展记录"}</strong>
            <div>{goal.result}</div>
          </>
        )}
      </div>
      <GoalProgress metrics={metrics} />
      {unknown && <p className="hint">部分关联数据暂时不可用，请刷新后再核对进度。</p>}
      {!!goal.matters.length && (
        <div className="goal-matters">
          关联领域
          {matters
            .filter((m) => goal.matters.includes(m.id))
            .map((m) => (
              <a key={m.id} href={"#/matters/" + m.id}>
                {m.title}
              </a>
            ))}
        </div>
      )}
      {effort.error && <p className="hint">工时汇总暂时不可用</p>}
      {effort.data && (
        <div className="goal-time">
          <span>
            本期直接关联待办 ·{" "}
            {effort.data.actual === null ? "未登记工时" : "已登记 " + minutes(effort.data.actual)}
            {effort.data.missing > 0 && " · " + effort.data.missing + " 项未登记"}
            {effort.data.tasks.some((t) => t.delays >= 2) && " · 有反复推迟"}
          </span>
          <a href={"#/effort?goal=" + goal.id}>查看投入 →</a>
        </div>
      )}
      {childSpan && (
        <section>
          <div className="goal-bar">
            <h3>目标拆解</h3>
            {active && (
              <Button type="link" onClick={() => showEditor("child")} icon={<CornerDownRight size={15} />}>
                拆为{labels[childSpan]}目标
              </Button>
            )}
          </div>
          {children
            .sort((a, b) => a.start.localeCompare(b.start))
            .map((g) => (
              <a key={g.id} className="goal-row" href={goalLink(g)}>
                {g.status === "done" ? <CheckCircle2 size={16} /> : <CircleDashed size={16} />}
                <div>
                  {g.title}
                  <small>
                    {periodText(g)} · {statuses[g.status]}
                  </small>
                </div>
                <ChevronRight size={16} />
              </a>
            ))}
          {!children.length && <p className="hint">可以按阶段拆成{labels[childSpan]}目标，或直接关联待办和协作交付。</p>}
        </section>
      )}
      <section>
        <div className="goal-bar">
          <h3>
            个人待办{" "}
            {!missingTasks && linked.length > 0 && (
              <small>
                已完成 {done} / {linked.length}
              </small>
            )}
          </h3>
          {active && (
            <Button type="link" onClick={() => showEditor("task")} icon={<Plus size={15} />}>
              新建待办
            </Button>
          )}
        </div>
        {plan.error && <Alert type="warning" title="排期暂时无法读取，请刷新后再安排。" />}
        {linked.map((t) => {
          const item = byId.get(t.id);
          const slot = item?.slot;
          const finished = t.status === "done";
          const outside = slot && !includesDay(goal, slot.date);
          const risk = outside
            ? ["排期在目标周期外", item.risk === "已安排" ? "" : item.risk].filter(Boolean).join(" · ")
            : item?.risk;
          return (
            <div className="goal-row" key={t.id}>
              {finished ? (
                <CheckCircle2 size={16} />
              ) : slot?.locked ? (
                <LockKeyhole size={16} />
              ) : canPlan ? (
                <Checkbox
                  aria-label={"安排 " + t.title}
                  checked={chosen.includes(t.id)}
                  disabled={!item || !!item.blockedBy?.length}
                  onChange={(e) =>
                    select(e.target.checked ? [...ids, t.id] : ids.filter((id) => id !== t.id))
                  }
                />
              ) : (
                <CircleDashed size={16} />
              )}
              <a href={(item?.blockedBy?.length ? "#/tasks?links=1&focus=" : "#/tasks?focus=") + t.id}>
                {finished ? <s>{t.title}</s> : t.title}
                <small>
                  {finished
                    ? "已完成"
                    : [
                        t.dueDate ? t.dueDate + " 截止" : "无硬截止",
                        item ? (item.minutes ? item.minutes + " 分钟" : "未估时") : "",
                        slot
                          ? slot.date + " " + slot.start + "–" + slot.end + (slot.locked ? " 已锁定" : "")
                          : item
                            ? "未排期"
                            : "",
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                </small>
              </a>
              {!finished && risk && risk !== "无硬截止" && risk !== "待估时" && (
                <small className={risk === "已安排" ? "" : "goal-risk"}>{risk}</small>
              )}
            </div>
          );
        })}
        {!missingTasks && !linked.length && (
          <p className="hint">在「编辑目标」中选择已有待办，只统计直接关联的任务。</p>
        )}
        {canPlan && linked.length > done && (
          <div className="goal-action">
            <small>勾选前置已满足、未锁定的待办，进入{planDate === today ? "本周" : "目标首周"}预览。</small>
            <Button
              type="primary"
              disabled={!chosen.length}
              icon={<CalendarRange size={15} />}
              onClick={() => navigate("/plan", { week: planDate, pick: chosen.join(",") })}
            >
              去排程{chosen.length ? " · " + chosen.length : ""}
            </Button>
          </div>
        )}
      </section>
      <GoalDeliveries goal={goal} />
      <footer className="goal-actions">
        {previous && <a href={goalLink(previous)}>查看结转来源</a>}
        {next ? (
          <a href={goalLink(next)}>查看下周接续目标</a>
        ) : (
          goal.span === "week" &&
          goal.status !== "done" && <Button onClick={() => showEditor("carry")}>结转到下一周</Button>
        )}
        {(goal.span === "week" || goal.span === "month") && goal.start <= today && (
          <a href={"#/reflect?span=" + goal.span + "&date=" + goal.start}>
            查看{goal.span === "week" ? "周" : "月"}复盘 →
          </a>
        )}
      </footer>
    </article>
  );
}
