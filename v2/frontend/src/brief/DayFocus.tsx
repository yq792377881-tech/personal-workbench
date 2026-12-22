import { OrbitClock } from "./OrbitClock";
import { Button } from "antd";
import { openFocus } from "../focus/launch";
import { CircleCheck, Play, ChevronLeft, ChevronRight, Clock3, ListOrdered } from "lucide-react";
import { useState } from "react";
import dayjs from "dayjs";
import { describeDueDate } from "../format";
import type { Planning, Slot, WorkItem } from "../planning/api";
import { earlierDependents, focusOptions } from "./model";
import { QuickPlan, type AppliedPlan } from "./QuickPlan";
import { TodayPrerequisites, useTodayTask } from "./TodayPrerequisites";
import "./dayFocus.css";

type Props = {
  completedCount?: number;
  followCount?: number;
  plan: Planning;
  now: string;
  upcoming: Slot[];
  waiting: Set<number>;
  options: ReturnType<typeof focusOptions>;
  chosen?: number;
  onChoose?: (id?: number) => void;
  onClock?: () => void;
  message: string;
  longest: number | null;
  missing: number;
  onHours: () => void;
  onApplied: (applied: AppliedPlan) => void;
};

function reason(task: WorkItem, date: string, releases: number) {
  const due = describeDueDate(task.dueDate, dayjs(date));
  return [
    due && (due.overdue ? "逾期 " + due.daysLate + " 天" : due.text),
    task.priority === "high" && "高优先级",
    !!task.goals?.length && "本周目标",
    task.minutes + " 分钟",
    releases > 0 && "完成后可推进 " + releases + " 项",
  ]
    .filter(Boolean)
    .join(" · ");
}

export function DayFocus({
  completedCount,
  followCount = 0,
  plan,
  now,
  upcoming,
  waiting,
  options,
  chosen,
  onChoose,
  onClock,
  message,
  longest,
  missing,
  onHours,
  onApplied,
}: Props) {
  const [draft, preview] = useState<{ plan: Planning; task: WorkItem }>();
  const details = useTodayTask();
  const day = plan.days.find((d) => d.date === plan.today)!;
  const slot = upcoming[0];
  const inProgress = slot && slot.start <= now;
  const blocked =
    slot?.taskId && waiting.has(slot.taskId) ? plan.tasks.find((task) => task.id === slot.taskId) : undefined;
  const firstId = blocked?.blockedBy?.[0];
  const first = blocked && plan.tasks.find((task) => task.id === firstId);
  const finished = !!day.end && now >= day.end && day.start !== day.end;
  const current = options.findIndex((o) => o.task.id === chosen);
  const index = current < 0 ? 0 : current;
  const option = options[index];
  const earlier = option?.end ? earlierDependents(plan, option.task.id, option.end) : [];
  const hasConflict =
    earlier.length > 0 || options.some((o) => o.end && earlierDependents(plan, o.task.id, o.end).length);
  const change = (delta: number) =>
    onChoose?.(options[(index + delta + options.length) % options.length].task.id);
  const closing = !!completedCount && !slot;
  const empty =
    longest === null
      ? "设置可用时间"
      : finished
        ? "核对今天的完成与遗留"
        : day.start === day.end
          ? "今天是休息日"
          : "今天没有后续安排";
  const fallback = missing
    ? "有 " + missing + " 项待办需要补估时"
    : waiting.size
      ? "有 " + waiting.size + " 项还在等待前置"
      : "暂时没有待排的重点";
  return (
    <>
      <div className="day-focus">
        <div className="orbit-light" aria-hidden="true">
          <i />
          <i />
          <i />
        </div>
        {onClock && <OrbitClock onOpen={onClock} />}
        <div className="focus-now">
          <div className="focus-label">
            <Clock3 size={15} />
            {slot ? (inProgress ? "当前安排" : "接下来") : closing ? "今日日程" : "今日安排"}
            {slot && (
              <time>
                {slot.start}–{slot.end}
              </time>
            )}
          </div>
          <div className="focus-title">
            {slot ? (
              slot.taskId ? (
                <button className="today-detail" {...details.trigger(slot.taskId)}>
                  {slot.title}
                </button>
              ) : (
                slot.title
              )
            ) : closing ? (
              <a href="#/plan">今天没有后续安排</a>
            ) : longest === null ? (
              <button className="brief-set-hours" onClick={onHours}>
                {empty}
              </button>
            ) : (
              <a href={finished ? "#/reflect" : "#/plan"}>{empty}</a>
            )}
          </div>
          {slot?.taskId && details.status(slot.taskId)}
          <div className="focus-caption">
            {blocked ? (
              <>
                还需先完成「{first?.title ?? "待办 #" + firstId}」
                {(blocked.blockedBy?.length ?? 0) > 1 && "等 " + blocked.blockedBy?.length + " 项"}{" "}
                <TodayPrerequisites className="focus-wait" plan={plan} taskId={blocked.id}>
                  查看前置
                </TodayPrerequisites>
              </>
            ) : slot ? (
              message
            ) : closing ? (
              "可以回顾今天的成果，记下值得复用的经验。"
            ) : finished ? (
              "回顾安排、实际投入和未完成的工作"
            ) : day.start === day.end && day.start ? (
              "已设为休息日，不自动安排工作"
            ) : longest === null ? (
              "设置后即可查看今天的空档"
            ) : (
              message
            )}
          </div>
          <button
            className="launch-focus"
            onClick={() => openFocus(!blocked && inProgress ? (slot?.taskId ?? undefined) : undefined)}
            title="专注模式，快捷键 F"
          >
            <Play size={13} fill="currentColor" /> 进入专注 <kbd>F</kbd>
          </button>
        </div>
        {completedCount ? (
          <>
            <div className="focus-choice day-complete" role="status">
              <div className="focus-label"><CircleCheck size={17} />已完成 {completedCount} 项</div>
              <div className="focus-title">今日待办已完成</div>
              <div className="focus-caption">
                {followCount ? "还有 " + followCount + " 项跟进或复查已到期" :
                  slot ? "接下来还有固定安排" :
                  plan.tasks.length ? "其他待办保留在清单中" : "今天的行动清单已清空"}
              </div>
            </div>
            <div className="focus-action">
              <Button type="primary" href="#/reflect">收工回顾</Button>
            </div>
          </>
        ) : (
          <>
            <div className="focus-choice">
              <div className="focus-label">
                <ListOrdered size={16} />
                待排建议
                {options.length > 1 && (
                  <span className="focus-switch">
                    <button aria-label="上一条建议" onClick={() => change(-1)}>
                      <ChevronLeft size={15} />
                    </button>
                    <span>
                      {index + 1} / {options.length}
                    </span>
                    <button aria-label="下一条建议" onClick={() => change(1)}>
                      <ChevronRight size={15} />
                    </button>
                  </span>
                )}
              </div>
              <div
                aria-live="polite"
                aria-atomic="true"
                className={hasConflict ? "has-order-warning" : undefined}
              >
                <div className="suggestion-copy" key={option?.task.id}>
                  <div className="focus-title">
                    {option ? (
                      <button className="today-detail" {...details.trigger(option.task.id)}>
                        {option.task.title}
                      </button>
                    ) : (
                      fallback
                    )}
                  </div>
                  {option && details.status(option.task.id)}
                  <div className="focus-caption">
                    {option
                      ? reason(option.task, plan.today, earlier.length ? 0 : option.releases)
                      : missing
                        ? "填写所需时间后，再核对当天能否排下"
                        : waiting.size
                          ? "完成前置后再安排"
                          : "需要时，可以从收集箱整理新的行动"}
                  </div>
                  {!!earlier.length && (
                    <div className="focus-caption focus-order-warning">
                      原定 {earlier[0]}
                      {earlier.length > 1 && "等 " + earlier.length + " 项"}需重排
                    </div>
                  )}
                </div>
              </div>
            </div>
            <div className="focus-action">
              {option ? (
                option.time ? (
                  <>
                    <div className="focus-when">
                      可排 <time>{option.time}</time>
                    </div>
                    <Button type="primary" onClick={() => preview({ plan, task: option.task })}>
                      预览安排
                    </Button>
                  </>
                ) : (
                  <>
                    <div className="focus-when">
                      {longest === null
                        ? "工作时段待设"
                        : !longest
                          ? "今天已无空档"
                          : "今天最长空档 " + longest + " 分钟"}
                    </div>
                    {longest === null ? (
                      <Button onClick={onHours}>设置时段</Button>
                    ) : (
                      <Button href={"#/plan?task=" + option.task.id}>查看周安排</Button>
                    )}
                  </>
                )
              ) : missing ? (
                <Button href="#/plan">去补估时</Button>
              ) : waiting.size ? (
                <TodayPrerequisites plan={plan}>查看前置</TodayPrerequisites>
              ) : (
                <Button href="#/inbox">查看收集箱</Button>
              )}
            </div>
          </>
        )}
      </div>
      {details.dialog}
      {draft && (
        <QuickPlan
          plan={draft.plan}
          task={draft.task}
          onClose={() => preview(undefined)}
          onApplied={(applied) => {
            preview(undefined);
            onChoose?.(undefined);
            onApplied(applied);
          }}
        />
      )}
    </>
  );
}
