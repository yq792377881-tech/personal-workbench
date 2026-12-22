import { Button, Modal, Skeleton } from "antd";
import { ArrowRight, ChevronRight, Sun } from "lucide-react";
import { useEffect, useState } from "react";
import dayjs from "dayjs";
import { useWorkbench } from "../context";
import { describeDueDate } from "../format";
import type { Planning, WorkItem } from "../planning/api";
import { DayFocus } from "./DayFocus";
import type { AppliedPlan } from "./QuickPlan";
import { TodayPrerequisites } from "./TodayPrerequisites";
import {
  availability,
  dayGaps,
  followUpLabel,
  type focusOptions,
  type priorities,
  type Brief,
} from "./model";
import "./brief.css";

type Props = {
  completed?: boolean;
  date: string;
  now: string;
  suggestions?: { ranked: ReturnType<typeof priorities>; options: ReturnType<typeof focusOptions> };
  chosen?: number;
  onChoose: (id?: number) => void;
  onClock: () => void;
  brief: Brief | null;
  error: string | null;
  plan: Planning | null;
  planError: string | null;
  pending?: number;
  progress?: React.ReactNode;
  onHours: () => void;
  onApplied: (applied: AppliedPlan) => void;
};

function summary(task: WorkItem, today: string) {
  const slot = task.slot;
  const time = slot && (slot.date === today ? "今天" : slot.date) + " " + slot.start + "–" + slot.end;
  const risk = ["待安排", "待估时", "已逾期", "无硬截止", "已安排"].includes(task.risk) ? "" : task.risk;
  return [
    describeDueDate(task.dueDate, dayjs(today))?.text ?? "未设截止",
    task.priority === "high" ? "高优先级" : task.priority === "low" ? "低优先级" : "中优先级",
    task.minutes ? task.minutes + " 分钟" : "待估时",
    time,
    slot?.locked && "已锁定",
    risk,
  ]
    .filter(Boolean)
    .join(" · ");
}

export function MorningBrief({
  completed,
  now,
  suggestions,
  chosen,
  onChoose,
  onClock,
  date,
  brief,
  error,
  plan,
  planError,
  pending,
  progress,
  onHours,
  onApplied,
}: Props) {
  const { refresh } = useWorkbench();
  const [section, show] = useState("");
  // 其他弹窗包含表单，全局刷新会暂停。简报只读，展开时仍需刷新安排和跨日提醒。
  useEffect(() => {
    if (!section) return;
    const update = () => {
      if (!document.hidden) refresh();
    };
    const timer = window.setInterval(update, 60000);
    document.addEventListener("visibilitychange", update);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", update);
    };
  }, [section, refresh]);
  const day = plan?.days.find((d) => d.date === date);
  if (error || planError || (brief && brief.today !== date) || (plan && (!day || plan.today !== date)))
    return (
      <div className="morning-strip" role="alert">
        暂时无法核对今日简报<Button onClick={refresh}>重新读取</Button>
      </div>
    );
  if (!brief || !plan || !day || !suggestions) return <Skeleton active paragraph={{ rows: 1 }} />;
  const gaps = dayGaps(day, now);
  const { message, longest } = availability(day, now, gaps);
  const { picks, rows, missing } = suggestions.ranked;
  const weekChecks = plan.forecast?.items.filter(
    (item) => item.status !== "scheduled" && item.status !== "fits",
  ).length;
  const waiting = new Set(plan.tasks.filter((t) => t.blockedBy?.length).map((t) => t.id));
  const upcoming = day.slots.filter((s) => s.end > now && !s.done);
  const options = suggestions.options;
  const counts = [
    { id: "tasks", name: "昨日遗留", count: brief.carry.length },
    { id: "follow", name: "跟进与复查", count: brief.followUps.length },
    { id: "stale", name: "领域跟进", count: brief.stale.length },
  ];
  return (
    <>
      <section className="focus-brief" aria-label="今日简报">
        <DayFocus
          completedCount={completed ? brief.completedToday : undefined}
          followCount={brief.followUps.length}
          plan={plan}
          onHours={onHours}
          now={now}
          upcoming={upcoming}
          waiting={waiting}
          options={options}
          chosen={chosen}
          onChoose={onChoose}
          onClock={onClock}
          message={message}
          longest={longest}
          missing={missing}
          onApplied={onApplied}
        />
        <div className="focus-footer">
          <span>
            <Sun size={15} />
            今日简报
          </span>
          {counts.map((c) => (
            <button key={c.id} onClick={() => show(c.id)}>
              {c.name} <b>{c.count}</b>
            </button>
          ))}
          {waiting.size > 0 && (
            <TodayPrerequisites plan={plan}>
              等待前置 <b>{waiting.size}</b>
            </TodayPrerequisites>
          )}
          {progress}
          <button className="expand-brief" onClick={() => show("top")}>
            展开简报 <ArrowRight size={14} />
          </button>
        </div>
      </section>
      <Modal
        centered
        footer={null}
        className="desk-reader"
        title="今日简报"
        open={!!section}
        width={690}
        onCancel={() => show("")}
        destroyOnHidden
        afterOpenChange={(open) => {
          if (open && section !== "top")
            document.getElementById("morning-" + section)?.scrollIntoView({ block: "start" });
        }}
      >
        <div className="morning-body">
          <div className="morning-time">
            <strong>{message}</strong>
            <div>
              {date} · 上海时间 {now}
              {!!longest && " · 最长空档 " + longest + " 分钟"}
            </div>
            {upcoming.map((s) => (
              <div key={s.id}>
                <time>
                  {s.start}–{s.end}
                </time>{" "}
                {s.taskId ? <a href={"#/tasks?focus=" + s.taskId}>{s.title}</a> : s.title}{" "}
                <span>{!s.taskId ? "固定占用" : s.locked ? "已锁定" : "已安排"}</span>
                {s.taskId && waiting.has(s.taskId) && (
                  <TodayPrerequisites className="morning-warn" plan={plan} taskId={s.taskId}>
                    {" "}
                    · 等待前置
                  </TodayPrerequisites>
                )}
              </div>
            ))}
            {!upcoming.length && (
              <div>
                今天没有接下来的安排。 <a href="#/plan">查看规划</a> · <a href="#/reflect">收工回顾</a>
              </div>
            )}
          </div>
          <h3 id="morning-tasks">重点与遗留</h3>
          <p>按截止日、优先级和周目标推荐最多三项待排工作。昨日遗留和已到期工作一并列出，每项只列一次。</p>
          {waiting.size > 0 && (
            <p>
              <TodayPrerequisites plan={plan}>
                全部待办中有 {waiting.size} 项等待前置，查看需要先做的事 →
              </TodayPrerequisites>
            </p>
          )}
          {rows.map(({ task, carry, rank }) => (
            <div className="morning-row" key={task.id}>
              <div className="morning-heading">
                {rank > 0 && <b>建议 {rank}</b>}
                <a href={"#/tasks?focus=" + task.id}>{task.title}</a>
                {waiting.has(task.id) ? (
                  <TodayPrerequisites className="morning-action" plan={plan} taskId={task.id}>
                    核对前置 <ChevronRight size={14} />
                  </TodayPrerequisites>
                ) : (
                  <a
                    className="morning-action"
                    href={task.slot?.locked ? "#/plan" : "#/plan?task=" + task.id}
                  >
                    {task.slot?.locked ? "查看规划" : !task.minutes ? "补估时" : "去规划"}{" "}
                    <ChevronRight size={14} />
                  </a>
                )}
              </div>
              <small>{summary(task, date)}</small>
              {!!task.goals?.length && <small>周目标 · {task.goals.map((g) => g.title).join("、")}</small>}
              {carry && (
                <small className="morning-warn">
                  {carry.reason}
                  {carry.next && " · 下一步 " + carry.next}
                </small>
              )}
              {!!rank &&
                longest !== null &&
                longest > 0 &&
                !!task.minutes &&
                task.minutes > longest &&
                !task.risk.startsWith("连续时段缺") && (
                  <small className="morning-warn">今天剩余的连续空档不足</small>
                )}
            </div>
          ))}
          {!rows.length && <p>暂无到期、昨日遗留或符合条件的候选工作。</p>}
          {!!missing && (
            <p>
              <a href="#/plan">还有 {missing} 项待排工作缺少估时，暂未参与建议。</a>
            </p>
          )}
          {!!picks.length && (
            <div className="morning-plan">
              <Button type="primary" href={"#/plan?pick=" + picks.join(",")}>
                带 {picks.length} 项建议去规划
              </Button>
              <span>可调整选择，预览确认后才改排。</span>
            </div>
          )}
          <a className="morning-inbox" href="#/plan?forecast=1">
            {weekChecks ? "本周有 " + weekChecks + " 项交付需要核对" : "查看本周交付预测"}{" "}
            <ArrowRight size={15} />
          </a>
          <h3 id="morning-follow">
            跟进与复查 <em>{brief.followUps.length}</em>
          </h3>
          {brief.followUps.map((item) => (
            <a
              className="morning-row"
              key={item.id}
              href={"#/attention?focus=" + item.id + (item.resolved ? "&view=history" : "")}
            >
              <strong>{item.title}</strong>
              <small>
                {followUpLabel(item, date)}
                {item.reason && " · " + item.reason}
              </small>
            </a>
          ))}
          {!brief.followUps.length && <p>暂无到期跟进或复查。</p>}
          <h3 id="morning-stale">
            领域跟进 <em>{brief.stale.length}</em>
          </h3>
          <p>仅列出有待办已到执行日、排期或截止日，且超过 {brief.staleDays} 天无动态的在用领域。</p>
          {brief.stale.map((m) => (
            <a className="morning-row" key={m.id} href={"#/matters/" + m.id}>
              <strong>{m.title}</strong>
              <small>
                {m.days} 天未更新{m.next && " · " + m.next}
              </small>
            </a>
          ))}
          {!brief.stale.length && <p>没有需要回看的领域。</p>}
          <a href="#/inbox" className="morning-inbox">
            {pending === undefined
              ? "暂时无法核对线索，查看收集箱"
              : pending
                ? pending + " 条线索待本人确认"
                : "打开收集箱"}{" "}
            <ArrowRight size={15} />
          </a>
        </div>
      </Modal>
    </>
  );
}
