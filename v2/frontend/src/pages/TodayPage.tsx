import { MatterProgress, PlanningProgress, ProgressLinks, ProjectProgress } from "../brief/HomeProgress";
import { homePlanning } from "../brief/homePlanning";
import { matterLines, projectLines, type HomeOverview } from "../brief/progressModel";
import { Button, Checkbox, Dropdown, Modal, Skeleton } from "antd";
import {
  ArrowRight,
  CheckCircle2,
  X,
  CalendarDays,
  CalendarPlus,
  Sparkles,
  ChevronRight,
  Clock3,
  ClipboardCheck,
  Inbox,
  History,
  GripVertical,
  LockKeyhole,
  Radar,
  RefreshCw,
  SlidersHorizontal,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { AppliedPlan } from "../brief/QuickPlan";
import { celebrate } from "../focus/celebrate";
import { DayScale } from "../brief/DayScale";
import { TodayPrerequisites } from "../brief/TodayPrerequisites";
import { shanghaiTime } from "../planning/suggest";
import dayjs from "dayjs";
import { api, request, useApi } from "../api";
import { HomeSettings } from "../preferences/HomeSettings";
import { readPreferences, savePreferences, type HomePreferences } from "../preferences/model";
import { dayComplete, dueForToday, priorities, focusOptions, dayGaps, type Brief } from "../brief/model";
import { dayReadout, OrbitWeek } from "../brief/OrbitClock";
import { pausedSteps, type MatterChoice } from "../components/actionGroups";
import { FirstDay } from "../components/FirstDay";
import { HomeHours } from "../planning/HomeHours";
import { Triage } from "../triage/Triage";
import { MorningBrief } from "../brief/MorningBrief";
import { TimeEditor } from "../effort/TimeEditor";
import { minutes, type Effort } from "../effort/summary";
import { ActionList } from "../components/ActionList";
import { TaskDrawer } from "../components/TaskDrawer";
import { ResumeWork } from "../components/ResumeWork";
import { useWorkbench } from "../context";

import { navigate } from "../router";
import { askAgent } from "../agent/assistant";
import { announceIsland } from "../island/motion";
import { useInsertion } from "../planning/InsertDialog";
import { changePlanning, getPlanning, movePlanning, type Slot } from "../planning/api";
import { getGoals } from "../goals/api";
import type { AttentionSummary } from "../attention/api";
import type { Task } from "../types";

function More({ href, text }: { href: string; text: string }) {
  return (
    <a className="more" href={"#" + href}>
      {text} <ArrowRight size={14} />
    </a>
  );
}

const clockMinute = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3));
const slotDuration = (slot: Slot) => clockMinute(slot.end) - clockMinute(slot.start);
function afterMinutes(start: string, duration: number) {
  if (!start) return "";
  const end = clockMinute(start) + duration;
  if (end >= 1440) return "";
  return String(Math.floor(end / 60)).padStart(2, "0") + ":" + String(end % 60).padStart(2, "0");
}

export function TodayPage({
  onTask,
  onBatch,
  onMatter,
  recent,
  filter,
  setFilter,
  clearRecent,
  attention,
  attentionError,
}: {
  onTask: () => void;
  onBatch: () => void;
  onMatter: () => void;
  recent?: number[];
  filter: MatterChoice;
  setFilter: (choice: MatterChoice) => void;
  clearRecent: () => void;
  attention: AttentionSummary | null;
  attentionError: string | null;
}) {
  const { today, refresh, message, outcome } = useWorkbench();
  const [preferences, setPreferences] = useState(readPreferences);
  const [settings, configure] = useState(false);
  const [settingsVersion, resetList] = useState(0);
  const brief = useApi(() => request<Brief>("/brief/"));
  const [changes, updateChanges] = useState(new Map<number, string>());
  function onProgress(id: number, next: string | null) {
    if (brief.data?.paused) return;
    updateChanges((prev) => {
      const updated = new Map(prev);
      updated.delete(id);
      if (next) updated.set(id, next);
      return updated;
    });
  }
  function applyPreferences(value: HomePreferences) {
    setPreferences(value);
    clearRecent();
    resetList((n) => n + 1);
    configure(false);
    if (savePreferences(value)) message.success("已保存首页设置");
    else message.warning("浏览器无法保存设置，本次停留在今日页面时有效");
  }
  const plan = useApi(getPlanning, []);
  const effort = useApi(() => request<Effort>("/effort/?span=day"), []);
  const [hours, setHours] = useState<string>();
  const [recording, record] = useState(false);
  const targets = useApi(getGoals, []);
  const showProjects = preferences.projects !== false;
  const collaboration = useApi(() => showProjects
    ? request<HomeOverview>("/collaboration/?home=1") : Promise.resolve(null), [showProjects]);
  const active = useApi(() => api.tasks.list("active"), []);
  const [clockOpen, setClockOpen] = useState(false);
  const [chosen, choose] = useState<number>();
  const [selected, select] = useState("");
  const [panel, switchPanel] = useState<"tasks" | "agenda">("tasks");
  const [placement, mark] = useState<AppliedPlan & { date?: string; undoRevision?: string }>();
  const [moving, setMoving] = useState<(Slot & { revision: string })>();
  const [moveStart, setMoveStart] = useState("");
  const [moveError, setMoveError] = useState("");
  const [draggingId, setDraggingId] = useState<number>();
  const [dropId, setDropId] = useState<number>();
  const [reordering, setReordering] = useState(false);
  const writingSchedule = useRef(false);
  const grid = useRef<HTMLDivElement>(null);
  function changePanel(next: "tasks" | "agenda") {
    switchPanel(next);
    requestAnimationFrame(() =>
      grid.current
        ?.querySelector<HTMLButtonElement>(".day-panels button[aria-pressed=true]")
        ?.focus({ preventScroll: true }),
    );
  }
  const schedule = useRef<HTMLElement>(null);
  const previousPlan = useRef(plan.data);
  const [locate, jump] = useState(false);
  const insertion = useInsertion(({ taskId, shifted, ...move }) => {
    announceIsland(shifted ? "已插单 · 顺延 " + shifted + " 项" : "已插入日程");
    previousPlan.current = plan.data;
    mark({ ...move, id: taskId });
    select(move.date);
    switchPanel("agenda");
    jump(true);
  });
  const showSchedule = () => {
    select(placement?.date ?? "");
    switchPanel("agenda");
    jump(true);
  };
  function applied(item: AppliedPlan) {
    announceIsland("已排入 " + item.start);
    previousPlan.current = plan.data;
    select("");
    mark(item);
  }
  useEffect(() => {
    if (!locate || !schedule.current) return;
    // 回执可能先于重新加载的日程到达，等新数据或错误提示就绪再定位。
    if (placement && !plan.error && plan.data === previousPlan.current) return;
    const target = schedule.current.querySelector<HTMLElement>(".just-booked") ?? schedule.current;
    target.focus({ preventScroll: true });
    target.scrollIntoView({ block: "center" });
    jump(false);
  }, [locate, placement, plan.data, plan.error]);
  useEffect(() => {
    if (recent?.length || typeof filter === "number") switchPanel("tasks");
  }, [recent, filter]);
  useEffect(() => {
    if (!placement) return;
    const timer = window.setTimeout(() => mark(undefined), 15000);
    return () => window.clearTimeout(timer);
  }, [placement]);
  const [drawer, edit] = useState<Task | null | undefined>(undefined);
  const [busy, setBusy] = useState<number | null>(null);
  if (!today) return <Skeleton active />;
  const date = today.date;
  const day =
    plan.data?.days.find((d) => d.date === (selected || date)) ??
    plan.data?.days.find((d) => d.date === date);
  const current = dayjs(date);
  const now = shanghaiTime();
  const tasks = active.data?.results ?? [];
  const focus = (attention?.items ?? []).filter((item) =>
    (item.date && item.date <= date) || (item.dueDate && item.dueDate <= date),
  );
  const clues = attention?.clues ?? [];
  const upcoming = day?.slots ?? [];
  const todayPlan = plan.data?.days.find((d) => d.date === date);
  function loadState(source: { error: string | null; data: { today: string } | null }) {
    return {
      error: !!source.error || (!!source.data && source.data.today !== date),
      loading: !source.error && !source.data,
      retry: refresh,
    };
  }
  const overview = showProjects && collaboration.data?.today === date ? collaboration.data : null;
  const projects = projectLines(overview?.projects ?? [], date);
  const planning = homePlanning(plan.data, targets.data?.today === date ? targets.data.goals : [], date, now);
  const matters = matterLines(today.matters, tasks, brief.data?.today === date ? brief.data.stale : [], date);
  const planById = new Map(plan.data?.tasks.map((t) => [t.id, t]));
  const completed = !!active.data && plan.data?.today === date && brief.data?.today === date &&
    !today.stats.today && !today.stats.overdue && dayComplete(plan.data.tasks, brief.data) &&
    !tasks.some((task) => dueForToday({ ...task, slot: planById.get(task.id)?.slot ?? null }, date)) &&
    !todayPlan?.slots.some((slot) => slot.taskId && !slot.done);
  const quiet =
    todayPlan &&
    active.data &&
    !tasks.length &&
    !todayPlan.slots.length &&
    brief.data?.today === date &&
    !brief.data.hasCompletedTasks &&
    !brief.data.completedToday &&
    !brief.data.carry.length &&
    !brief.data.followUps.length &&
    !brief.data.stale.length &&
    attention?.pending === 0 &&
    (!showProjects || (overview?.lists.length === 0 && !projects.length)) &&
    !focus.length &&
    (!preferences.goals || (targets.data?.today === date && !planning.goals.length && !planning.risks.length)) &&
    !matters.some((m) => m.actionable) &&
    effort.data?.actual === null;
  // 首页与时钟共用同一刻、同一组日程，避免整分刷新时出现两个不同的剩余值。
  const availability = day && dayReadout(day, date, now);
  const ranked =
    !quiet && todayPlan && plan.data?.today === date && brief.data?.today === date
      ? priorities(plan.data.tasks, brief.data, now)
      : undefined;
  const suggestions =
    ranked && plan.data && todayPlan
      ? { ranked, options: focusOptions(plan.data.tasks, ranked.picks, dayGaps(todayPlan, now)) }
      : undefined;
  const candidate =
    suggestions?.options.find((option) => option.task.id === chosen) ?? suggestions?.options[0];
  const switcher = !quiet && (
    <div role="group" aria-label="今日视图" className="day-panels">
      <button aria-pressed={panel === "tasks"} onClick={() => changePanel("tasks")}>
        清单 {tasks.length}
      </button>
      <button aria-pressed={panel === "agenda"} onClick={() => changePanel("agenda")}>
        日程
      </button>
    </div>
  );
  const due = today.stats.today + today.stats.overdue;
  const dueSummary = [
    today.stats.overdue && today.stats.overdue + " 件待办已逾期",
    today.stats.today && today.stats.today + " 件待办今天到期",
  ]
    .filter(Boolean)
    .join("，");
  const steps = brief.data?.today === date ? pausedSteps(brief.data, changes) : null;
  const blocked = (id: number) => !!planById.get(id)?.blockedBy?.length;
  const editable = (slot: Slot) =>
    !!slot.taskId && !slot.done && !slot.locked && !blocked(slot.taskId) && slot.date >= date;
  const movableSlots = upcoming.filter((slot) => editable(slot) && (slot.date > date || slot.start >= now));
  const moveEnd = moving ? afterMinutes(moveStart, slotDuration(moving)) : "";
  const moveStale = !!moving && moving.revision !== plan.data?.revision;
  function openMove(slot: Slot) {
    if (!editable(slot) || !plan.data || day?.date !== slot.date || writingSchedule.current) return;
    setMoving({ ...slot, revision: plan.data.revision });
    setMoveStart(slot.start);
    setMoveError("");
  }
  async function saveMove() {
    if (!moving || !moving.taskId || !plan.data || !moveEnd || writingSchedule.current) return;
    writingSchedule.current = true;
    setReordering(true);
    setMoveError("");
    try {
      await movePlanning(moving.date, moving.revision, {
        slotId: moving.id,
        taskId: moving.taskId,
        day: moving.date,
        start: moveStart,
        end: moveEnd,
      });
      setMoving(undefined);
      message.success("已更新日程时间");
      refresh();
    } catch (error) {
      if ((error as { status?: number })?.status === 409) {
        setMoveError("日程已有其他修改，请关闭弹窗后重新打开。");
        refresh();
      } else {
        setMoveError(error instanceof Error ? error.message : "时间调整失败，请重试");
      }
    } finally {
      writingSchedule.current = false;
      setReordering(false);
    }
  }
  async function reorder(sourceId: number, targetId: number) {
    if (sourceId === targetId || !day || !plan.data || writingSchedule.current) return;
    const sourceIndex = movableSlots.findIndex((slot) => slot.taskId === sourceId);
    const targetIndex = movableSlots.findIndex((slot) => slot.taskId === targetId);
    if (sourceIndex < 0 || targetIndex < 0) return;
    const from = Math.min(sourceIndex, targetIndex);
    const order = movableSlots.slice(from, Math.max(sourceIndex, targetIndex) + 1).map((slot) => slot.taskId!);
    const [picked] = order.splice(sourceIndex - from, 1);
    order.splice(targetIndex - from, 0, picked);
    writingSchedule.current = true;
    setReordering(true);
    setDraggingId(undefined);
    setDropId(undefined);
    try {
      await changePlanning(day.date, plan.data.revision, {
        action: "reorder",
        day: day.date,
        order,
      });
      message.success("日程顺序已更新");
      refresh();
    } catch (error) {
      message.error(error instanceof Error ? error.message : "重排失败，请刷新后重试");
      if ((error as { status?: number })?.status === 409) refresh();
    } finally {
      writingSchedule.current = false;
      setReordering(false);
    }
  }
  const reload = (
    <Button type="link" onClick={refresh} icon={<RefreshCw size={14} />}>
      重试
    </Button>
  );
  async function finish(id: number, anchor?: Element) {
    setBusy(id);
    try {
      const completed = await api.tasks.update(id, { status: "done" });
      if (anchor?.isConnected) celebrate(anchor);
      refresh();
      const task = tasks.find((t) => t.id === id);
      const record = (
        <Button
          type="link"
          size="small"
          onClick={() => {
            message.destroy("finished-" + id);
            outcome?.(completed);
          }}
        >
          记录成果
        </Button>
      );
      if (task?.repeat === "none") {
        const key = "finished-" + id;
        message.success({
          key,
          duration: 5,
          content: (
            <span>
              已完成「{task.title}」{record}
              <Button
                type="link"
                size="small"
                onClick={async () => {
                  try {
                    await api.tasks.update(id, { status: task.status });
                    refresh();
                    message.destroy(key);
                  } catch (e) {
                    message.error(e instanceof Error ? e.message : "未能撤销，请到已完成列表核对。");
                  }
                }}
              >
                撤销
              </Button>
            </span>
          ),
        });
      } else
        message.success({ key: "finished-" + id, content: <span>待办已完成 {record}</span>, duration: 7 });
    } catch (e) {
      message.error(e instanceof Error ? e.message : "无法完成");
    } finally {
      setBusy(null);
    }
  }
  return (
    <div className="home" data-density={preferences.density} data-panel={quiet ? "agenda" : panel}>
      <header className="daily-head">
        <div>
          <div className="today-title">
            <h1>今日</h1>
            <span>{current.format("M 月 D 日　dddd")}</span>
          </div>
          <div className="brief brief-overview">
            {due ? <a href="#/tasks">{dueSummary}</a> : <span>今天没有到期或逾期的待办</span>}
            <Triage date={date} plan={plan.data} />
            {!quiet && !completed && (
              <button
                type="button"
                className="today-ask-order"
                onClick={() => askAgent({ title: "安排今天", kind: "plan" })}
              >
                <Sparkles size={14} />让 Agent 排序
              </button>
            )}
          </div>
        </div>
        <div className="daily-actions">
          {todayPlan && (
            <Button
              className="classic-clock"
              title="日程时钟"
              aria-label="打开日程时钟"
              icon={<Clock3 size={16} />}
              onClick={() => setClockOpen(true)}
            >
              <span>日程时钟</span>
            </Button>
          )}
          <Button
            className="settings-trigger"
            type="text"
            aria-label="首页设置"
            title="首页设置"
            icon={<SlidersHorizontal size={16} />}
            onClick={() => configure(true)}
          >
            <span>首页设置</span>
          </Button>
          {!completed && (
            <Button icon={<ClipboardCheck size={16} />} href="#/reflect">
              收工回顾
            </Button>
          )}
          {completed ? (
            <Button icon={<CalendarDays size={16} />} href="#/plan">查看规划</Button>
          ) : quiet ? (
            <Button icon={<Inbox size={16} />} href="#/inbox">
              从消息整理
            </Button>
          ) : (
            <Button icon={<CalendarDays size={16} />} onClick={() => navigate("/plan", { suggest: 1 })}>
              安排今天
            </Button>
          )}
        </div>
      </header>
      {insertion.dialog}
      {settings && (
        <HomeSettings value={preferences} onSave={applyPreferences} onClose={() => configure(false)} />
      )}
      {hours && plan.data && <HomeHours plan={plan.data} date={hours} onClose={() => setHours(undefined)} />}
      {clockOpen && plan.data && todayPlan && (
        <OrbitWeek
          key={date}
          plan={plan.data}
          now={now}
          onHours={setHours}
          onClose={() => setClockOpen(false)}
        />
      )}
      {quiet ? (
        <FirstDay
          onClock={() => setClockOpen(true)}
          onTask={onTask}
          onBatch={onBatch}
          onMatter={onMatter}
          onHours={() => setHours(date)}
          hasMatter={!!today.matters.length}
          hasHours={!!todayPlan.start}
        />
      ) : (
        <MorningBrief
          now={now}
          onClock={() => setClockOpen(true)}
          completed={completed}
          suggestions={suggestions}
          chosen={chosen}
          onChoose={choose}
          onHours={() => setHours(date)}
          brief={brief.data}
          error={brief.error}
          date={date}
          plan={plan.data}
          planError={plan.error}
          pending={attention?.pending}
          progress={<ProgressLinks overview={overview} projects={projects}
            planning={preferences.goals ? planning : null} />}
          onApplied={applied}
        />
      )}
      {placement && (
        <div className="day-confirmation" role="status">
          <CheckCircle2 size={18} />
          <span>
            已排入{placement.date && placement.date !== date ? placement.date.slice(5) : "今天"}{" "}
            <b>
              {placement.start}–{placement.end}
            </b>
            　{placement.title}
            {placement.undoRevision && placement.undoRevision === plan.data?.revision && (
              <>
                　<a href="#/plan">去规划撤销</a>
              </>
            )}
          </span>
          <button onClick={showSchedule}>定位日程</button>
          <button aria-label="关闭安排提示" onClick={() => mark(undefined)}>
            <X size={16} />
          </button>
        </div>
      )}
      <div ref={grid} className={"daily-grid" + (quiet && !preferences.attention ? " quiet-grid" : "")}>
        <div className="daily-stack">
          {quiet ? null : active.error || plan.error ? (
            <div role="alert" className="folio action-folio">
              {panel === "tasks" && switcher}暂时无法核对待办 {reload}
            </div>
          ) : !active.data || !plan.data ? (
            <>
              {panel === "tasks" && switcher}
              <Skeleton active />
            </>
          ) : (
            <ActionList
              insertion={insertion}
              viewDate={day?.date}
              switcher={panel === "tasks" && switcher}
              key={settingsVersion + "-" + (recent?.join(",") ?? "")}
              filter={filter}
              setFilter={setFilter}
              preferences={preferences}
              steps={steps}
              partialSteps={!!brief.data && !brief.data.paused}
              onProgress={onProgress}
              recent={recent}
              tasks={tasks}
              plan={plan.data}
              busy={busy !== null}
              finish={(id, anchor) => void finish(id, anchor)}
              edit={edit}
              onApplied={applied}
            />
          )}
          {showProjects && !quiet && (
            <ProjectProgress overview={overview} projects={projects} state={loadState(collaboration)} />
          )}
          {preferences.attention && (
            <section className="folio attention-today">
              <div className="folio-head">
                <h2>
                  <Radar size={19} />
                  需要我处理
                </h2>
                <More href="/attention" text="跟进中心" />
              </div>
              {attentionError ? (
                <div className="hint">暂时无法读取 {reload}</div>
              ) : !attention ? (
                <Skeleton active />
              ) : (
                <>
                  <a href="#/inbox" className="inbox-prompt">
                    <Inbox size={18} />
                    <span>
                      {attention.pending ? attention.pending + " 条行动线索待确认" : "整理行动线索"}
                      <small>{clues[0]?.title || "从消息摘录、日志与会议纪要中查找"}</small>
                    </span>
                    <ChevronRight size={15} />
                  </a>
                  {focus.slice(0, 4).map((a) => (
                    <a href={"#/attention?focus=" + a.id} className="decision-line" key={a.id}>
                      <span className={a.kind}>{a.kind === "decision" ? "待决策" : "等反馈"}</span>
                      <div>
                        {a.title}
                        <small className="hot">
                          {a.date && a.date <= date
                            ? dayjs(a.date).format("M 月 D 日") + (a.kind === "decision" ? " 决定" : " 跟进")
                            : dayjs(a.dueDate).format("M 月 D 日") + " 截止"}
                        </small>
                      </div>
                      <ChevronRight size={14} />
                    </a>
                  ))}
                  {!focus.length && (
                    <p className="hint">
                      暂无到期的决策或跟进。<a href="#/attention">添加跟进</a>
                    </p>
                  )}
                </>
              )}
            </section>
          )}
        </div>
        <div className="daily-stack">
          <section className="folio agenda" ref={schedule} tabIndex={-1}>
            <div className="folio-head">
              {panel === "agenda" && switcher}
              <h2>
                <CalendarDays size={18} />
                本周日程
              </h2>
              {day && day.date >= date && plan.data && plan.data.tasks.length > 0 && (
                <button
                  type="button"
                  className="insert-open"
                  title="拖动待办标题到时间轴，或点击选择待办"
                  onClick={() => plan.data && insertion.open({ day, plan: plan.data })}
                >
                  <CalendarPlus size={14} />
                  临时插单
                </button>
              )}
              {day && day.date < date && (
                <a className="insert-open" href={"#/reflect?date=" + day.date}>
                  <History size={14} />
                  回放当天
                </a>
              )}
              <More href="/plan" text="查看规划" />
            </div>
            {plan.error ? (
              <div className="hint">日程读取失败 {reload}</div>
            ) : !day ? (
              <Skeleton active />
            ) : (
              <>
                <div className="week-switch">
                  {plan.data?.days.map((d) => (
                    <button
                      key={d.date}
                      aria-label={d.date}
                      aria-pressed={day.date === d.date}
                      className={d.date === date ? "real-today" : ""}
                      onClick={() => select(d.date)}
                    >
                      <span>{d.date === date ? "今天" : dayjs(d.date).format("ddd")}</span>
                      <b>{dayjs(d.date).date()}</b>
                      <i className={d.slots.length ? "marked" : ""} />
                    </button>
                  ))}
                </div>
                <div className="availability">
                  <Clock3 size={14} />
                  <span>
                    {!day.start || !day.end
                      ? "未设置可用时段"
                      : day.start === day.end
                        ? "休息日"
                        : day.start +
                          " – " +
                          day.end +
                          "　·　" +
                          (availability?.status ??
                            (day.date === date ? "剩余空闲 " : "全天空闲 ") +
                              availability?.available +
                              " 分钟")}
                  </span>
                  {day.date >= date && (
                    <Button type="link" size="small" onClick={() => setHours(day.date)}>
                      {day.start === null ? "设置时段" : "调整时段"}
                    </Button>
                  )}
                </div>
                {plan.data &&
                  insertion.zone(
                    plan.data,
                    day,
                    <DayScale
                      key={day.date}
                      day={day}
                      now={day.date === date ? now : undefined}
                      candidate={
                        day.date === date && !(placement && plan.data === previousPlan.current)
                          ? candidate
                          : undefined
                      }
                    />,
                  )}
                {upcoming.some(editable) && (
                  <p className="agenda-reorder-hint">
                    {movableSlots.length > 1 && "拖动待办或点击手柄调整顺序，"}点时钟可调整时段。
                  </p>
                )}
                {upcoming.map((s) => {
                  const moveIndex = movableSlots.indexOf(s);
                  const movable = movableSlots.length > 1 && moveIndex !== -1 && !reordering;
                  const previous = moveIndex > 0 ? movableSlots[moveIndex - 1]?.taskId : undefined;
                  const next = moveIndex !== -1 ? movableSlots[moveIndex + 1]?.taskId : undefined;
                  function nudge(target?: number | null) {
                    if (target && s.taskId) void reorder(s.taskId, target);
                  }
                  return (
                    <div
                      tabIndex={-1}
                      className={
                        "slot-line" +
                        (s.taskId === placement?.id &&
                        day.date === (placement?.date ?? date) &&
                        s.start === placement?.start &&
                        s.end === placement?.end
                          ? " just-booked"
                          : "") +
                        (day.date === date && s.start <= now && now < s.end && !s.done ? " live-slot" : "") +
                        (dropId === s.taskId ? " drop-target" : "") +
                        (draggingId === s.taskId ? " is-dragging" : "")
                      }
                      key={s.id}
                      draggable={movable}
                      onDragStart={(event) => {
                        if (!movable || !s.taskId) return;
                        event.dataTransfer.effectAllowed = "move";
                        event.dataTransfer.setData("application/x-workbench-schedule", String(s.taskId));
                        setDraggingId(s.taskId);
                      }}
                      onDragOver={(event) => {
                        if (!draggingId || !movable || draggingId === s.taskId) return;
                        event.preventDefault();
                        event.dataTransfer.dropEffect = "move";
                        setDropId(s.taskId ?? undefined);
                      }}
                      onDragLeave={() => dropId === s.taskId && setDropId(undefined)}
                      onDrop={(event) => {
                        if (!draggingId || !movable) return;
                        const source = Number(event.dataTransfer.getData("application/x-workbench-schedule"));
                        if (source !== draggingId) return;
                        event.preventDefault();
                        setDropId(undefined);
                        if (source && s.taskId) void reorder(source, s.taskId);
                      }}
                      onDragEnd={() => {
                        setDraggingId(undefined);
                        setDropId(undefined);
                      }}
                    >
                      <time>
                        {s.start}
                        <span>{s.end}</span>
                      </time>
                      <div className={"slot-info" + (s.taskId ? "" : " fixed")}>
                        <div className="slot-title">
                          {s.taskId ? (
                            <a href={"#/tasks?focus=" + s.taskId}>{s.done ? <s>{s.title}</s> : s.title}</a>
                          ) : (
                            s.title
                          )}
                        </div>
                        <small>
                          {s.locked && <LockKeyhole size={12} />}{" "}
                          {s.done ? "已完成" : s.taskId ? (s.locked ? "锁定的工作" : "计划工作") : "固定占用"}
                        </small>
                        {s.taskId &&
                          !s.done &&
                          planById.get(s.taskId)?.risk !== "已安排" &&
                          (blocked(s.taskId) && plan.data ? (
                            <TodayPrerequisites plan={plan.data} taskId={s.taskId} className="agenda-blocked">
                              {planById.get(s.taskId)?.risk} <ChevronRight size={13} />
                            </TodayPrerequisites>
                          ) : (
                            <a href={"#/plan?task=" + s.taskId} className="hot">
                              <small className="hot">{planById.get(s.taskId)?.risk}</small>
                            </a>
                          ))}
                      </div>
                      {s.taskId && !s.done && (
                        <>
                          {movableSlots.length > 1 && moveIndex !== -1 && (
                            <Dropdown
                              trigger={["click"]}
                              disabled={reordering}
                              menu={{
                                items: [
                                  { key: "before", label: "上移一位", disabled: !previous },
                                  { key: "after", label: "下移一位", disabled: !next },
                                ],
                                onClick: ({ key }) => nudge(key === "before" ? previous : next),
                              }}
                            >
                              <button
                                type="button"
                                className="slot-grip"
                                aria-haspopup="menu"
                                aria-label={"重排 " + s.title + "，按上下方向键移动"}
                                title="拖动或点击重排"
                                aria-disabled={reordering}
                                onKeyDown={(event) => {
                                  if (reordering || (event.key !== "ArrowUp" && event.key !== "ArrowDown")) return;
                                  event.preventDefault();
                                  nudge(event.key === "ArrowUp" ? previous : next);
                                }}
                              >
                                <GripVertical size={16} />
                              </button>
                            </Dropdown>
                          )}
                          {editable(s) && (
                            <Button
                              type="text"
                              size="small"
                              className="slot-time-edit"
                              title="调整时间"
                              aria-label={"调整时间 " + s.title}
                              icon={<Clock3 size={14} />}
                              onClick={() => openMove(s)}
                              disabled={reordering}
                            />
                          )}
                          <ResumeWork
                            paused={brief.data?.paused ? steps?.has(s.taskId) : undefined}
                            onSaved={onProgress}
                            taskId={s.taskId}
                            blocked={blocked(s.taskId)}
                          />
                          <Checkbox
                            aria-label={"日程中完成 " + s.title}
                            checked={false}
                            disabled={busy !== null || blocked(s.taskId)}
                            onChange={(e) => void finish(s.taskId!, e.nativeEvent.target as Element)}
                          />
                        </>
                      )}
                    </div>
                  );
                })}
                {!upcoming.length && (
                  <div className="no-schedule">
                    <CalendarDays size={29} strokeWidth={1.45} />
                    <div>
                      <strong>{completed && day.date === date ? "今日没有其他排程" : day.start && day.start === day.end ? "这天休息" : "这天还没有安排"}</strong>
                      <p>
                        {day.date < date
                          ? "可以回看这天的工作日志。"
                          : completed && day.date === date
                            ? "可以切换日期，查看接下来的安排。"
                            : !day.start
                            ? "设置工作时段后，就能预览排程。"
                            : day.start === day.end
                              ? "休息日不会自动安排工作。"
                              : tasks.length
                                ? "选一项待办，确认后排入日程。"
                                : "有待办后可预览排程。"}
                      </p>
                    </div>
                    {day.date < date ? (
                      <More href="/logs" text="查看日志" />
                    ) : (
                      (!completed || day.date !== date) && day.start !== day.end && !!tasks.length && <More href="/plan" text="去安排" />
                    )}
                  </div>
                )}
              </>
            )}
            <div className="ef-quick">
              <a href="#/effort?span=day">
                {!effort.data
                  ? "查看今日工时"
                  : effort.data.actual === null
                    ? "今天还没有登记工时"
                    : "今日已登记 " + minutes(effort.data.actual)}{" "}
                →
              </a>
              <div className="day-time-tools">
                {!quiet && day?.date === date && (
                  <Button size="small" href="#/reflect" icon={<History size={14} />}>
                    回放今日
                  </Button>
                )}
                <Button size="small" onClick={() => record(true)}>
                  登记工时
                </Button>
              </div>
            </div>
            {recording && <TimeEditor close={() => record(false)} saved={() => record(false)} />}
          </section>
          {preferences.goals && !quiet && (
            <PlanningProgress planning={planning} plan={loadState(plan)} goals={loadState(targets)} />
          )}
          {preferences.matters && (!quiet || matters.length > 0) && <MatterProgress matters={matters} />}
        </div>
      </div>
      <Modal
        centered
        open={!!moving}
        title={moving ? "调整时间 · " + moving.title : "调整时间"}
        okText={reordering ? "保存中…" : "保存时间"}
        cancelText="取消"
        confirmLoading={reordering}
        okButtonProps={{ "aria-label": "保存时间", disabled: !moveEnd || moveStart === moving?.start || moveStale }}
        onOk={() => void saveMove()}
        onCancel={() => {
          if (!reordering) setMoving(undefined);
        }}
        mask={{ closable: false }}
      >
        <div className="slot-time-form">
          <p>选择新的开始时间。结束时间按原时长自动计算。</p>
          <label>
            开始时间
            <input type="time" value={moveStart} disabled={reordering} onChange={(event) => {
              setMoveStart(event.target.value);
              setMoveError("");
            }} />
          </label>
          <label>
            结束时间
            <output>{moveEnd || "—"}</output>
          </label>
          {(moveStale || moveError) && (
            <p role="alert">{moveStale ? "日程已有其他修改，请关闭弹窗后重新打开。" : moveError}</p>
          )}
        </div>
      </Modal>
      <TaskDrawer open={drawer !== undefined} task={drawer ?? null} onClose={() => edit(undefined)} />
    </div>
  );
}
