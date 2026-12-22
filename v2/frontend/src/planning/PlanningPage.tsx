import { Alert, Button, Checkbox, Input, InputNumber, Modal, Popconfirm, Skeleton } from "antd";
import { ChevronLeft, ChevronRight, Clock3, LockKeyhole, Plus, Undo2, UnlockKeyhole, X } from "lucide-react";
import dayjs from "dayjs";
import { getAgentPlan } from "../agent/assistant";
import { useEffect, useRef, useState } from "react";
import { ApiError, useApi } from "../api";
import { ScheduleAdvisor } from "../advisor/Advisor";
import { useWorkbench } from "../context";
import { navigate, useRoute } from "../router";
import { CalendarImport } from "./CalendarImport";
import { readPlanSource, PlanSource } from "./PlanSource";
import { changePlanning, getPlanning, previewPlanning } from "./api";
import type { PlanDay, Planning, Proposal, WorkItem } from "./api";
import { pickedIds, selectionForView, shanghaiTime, suggestedIds } from "./suggest";
import { WeekForecast } from "./WeekForecast";
import { ForecastDiff } from "./ForecastDiff";
import { orderForPreview, tryFirst } from "./weekModel";
import "./planning.css";

const dateText = (date: string) => dayjs(date).format("M月D日 ddd");
const priority = { high: "高", medium: "中", low: "低" };

export function PlanningPage() {
  const route = useRoute();
  const week = route.query.get("week") ?? "";
  const result = useApi(() => getPlanning(week), [week]);
  const { refresh } = useWorkbench();
  if (result.error)
    return <Alert type="error" title={result.error} action={<Button onClick={refresh}>重试</Button>} />;
  if (!result.data || !result.data.days.some((d) => d.date === (week || result.data?.today)))
    return <Skeleton active />;
  const agentRun = route.query.get("agentRun") ?? "";
  const pick = route.query.get("pick") || route.query.get("task") || "";
  const suggest = !week && !pick && route.query.get("suggest") === "1";
  const source = readPlanSource(route.query, result.data);
  return (
    <Workspace
      key={[week, pick, suggest, source?.href, agentRun, route.query.get("attempt")].join("-")}
      agentRun={agentRun}
      plan={result.data}
      week={week}
      pick={pick}
      suggest={suggest}
      source={source}
    />
  );
}

type Editor = "hours" | "busy" | "estimate" | "exact" | "preview" | null;
type Placement = Pick<Proposal["moves"][number], "taskId" | "date" | "start">;
type Selection = { ids: number[]; day: string; order?: number[]; placements?: Placement[] };
type Preview = Proposal & Selection & { manual: boolean; fromForecast: boolean };

function taskSummary(task: WorkItem, today: string) {
  const deadline = task.dueDate
    ? dateText(task.dueDate) + (task.dueDate < today ? " 已逾期" : " 截止")
    : "无硬截止";
  return [
    priority[task.priority] + "优先级",
    deadline,
    task.plannedDate ? dateText(task.plannedDate) + " 执行" : "",
    task.minutes ? task.minutes + " 分钟" : "未估时",
    task.goals?.length ? "关联周目标" : "",
  ]
    .filter(Boolean)
    .join(" · ");
}

function Workspace({
  agentRun,
  plan,
  week,
  pick,
  suggest,
  source,
}: {
  agentRun: string;
  plan: Planning;
  week: string;
  pick: string;
  suggest: boolean;
  source: ReturnType<typeof readPlanSource>;
}) {
  const { refresh, message } = useWorkbench();
  const { days, today, tasks } = plan;
  const monday = days[0].date;
  const sunday = days[6].date;
  const [date, setDate] = useState(week || today);
  const [selected, setSelected] = useState<number[]>(() => {
    if (source) return source.preselected;
    return pick ? pickedIds(tasks, pick) : suggest ? suggestedIds(tasks, today, shanghaiTime()) : [];
  });
  const [goalsOnly, setGoalsOnly] = useState(false);
  const [editor, setEditor] = useState<Editor>(null);
  const [estimateTask, setEstimateTask] = useState<WorkItem>();
  const [minutes, setMinutes] = useState<number | null>(null);
  const [start, setStart] = useState("");
  const [end, setEnd] = useState("");
  const [busyTitle, setBusyTitle] = useState("");
  const [working, setWorking] = useState(false);
  const [daysToSet, setDaysToSet] = useState<string[]>([]);
  const [rest, setRest] = useState(false);
  const [preview, setPreview] = useState<Preview>();
  const [draft, setDraft] = useState<Placement[]>();
  const [subset, setSubset] = useState<number[]>([]);
  const [revision, setRevision] = useState("");
  const day = days.find((d) => d.date === date) ?? days[0];
  const { goalCount, visible, chosen, excluded } = selectionForView(tasks, selected, goalsOnly);
  const attemptOrder = preview ? orderForPreview(tasks, preview.ids, preview.order) : [];
  const missedTasks = preview
    ? attemptOrder
        .filter((id) => !preview.moves.some((move) => move.taskId === id))
        .map((id) => tasks.find((t) => t.id === id))
    : [];
  const byTask = new Map(plan.forecast?.items.map((item) => [item.id, item]));
  useEffect(() => {
    if (editor && !working && revision !== plan.revision) {
      setEditor(null);
      message.warning("待办、周目标或工作时段发生变化，请重新核对。");
    }
  }, [editor, working, revision, plan.revision, message]);

  function edit(kind: Editor, task?: WorkItem, target = day) {
    setRevision(plan.revision);
    setEstimateTask(task);
    setMinutes(task?.minutes ?? null);
    setRest(target.start === target.end && target.start !== null);
    setDaysToSet([target.date]);
    setBusyTitle("");
    setDraft(
      kind === "exact" && task
        ? [{ taskId: task.id, date: target.date, start: task.slot?.date === target.date ? task.slot.start : "" }]
        : undefined,
    );
    setStart(
      kind === "busy" ? "12:00" : target.start && target.start !== target.end ? target.start : "09:00",
    );
    setEnd(kind === "busy" ? "13:00" : target.end && target.start !== target.end ? target.end : "18:00");
    setEditor(kind);
  }

  async function previewSelection(
    ids: number[],
    order?: number[],
    startDay = date,
    fromForecast = false,
    manual = false,
    placements?: Placement[],
  ) {
    if (working) return;
    setWorking(true);
    const selection: Selection = { ids, day: startDay, order, placements };
    try {
      const result = await previewPlanning(monday, plan.revision, selection);
      if (!fromForecast) setSelected([...excluded, ...ids]);
      setPreview({ ...result, ...selection, manual, fromForecast });
      setSubset(result.moves.map((move) => move.taskId));
      edit("preview");
    } catch (error) {
      message.error(error instanceof Error ? error.message : "预览失败，请重试");
      if (error instanceof ApiError && error.status === 409) {
        setEditor(null);
        refresh();
      }
    } finally {
      setWorking(false);
    }
  }

  // 只有本标签页收到并核对过的结果可带入。URL 不携带请求或回复正文。
  const received = useRef(false);
  useEffect(() => {
    if (!agentRun || received.current) return;
    received.current = true;
    const result = getAgentPlan(agentRun);
    if (
      !result ||
      result.revision !== plan.revision ||
      result.date !== week ||
      result.order.join(",") !== pick
    ) {
      message.warning("此排序结果已失效，请重新预览。");
      return;
    }
    void previewSelection(result.order, result.order, result.date);
  }, [agentRun]);

  async function change(action: string, params: object = {}) {
    setWorking(true);
    try {
      await changePlanning(monday, editor ? revision : plan.revision, { action, ...params });
      setEditor(null);
      if (action === "apply") {
        setSelected(selected.filter((id) => !preview?.ids.includes(id)));
        if (preview?.fromForecast && preview.moves.length) setDate(preview.moves[0].date);
      }
      message.success(
        action === "undo" ? "已撤销上次排程" : action === "apply" ? "排程已确认，截止日保持不变" : "已更新",
      );
      refresh();
    } catch (error) {
      message.error(error instanceof Error ? error.message : "保存失败，请重试");
      if (error instanceof ApiError && (error.status === 409 || action === "apply")) {
        setEditor(null);
        refresh();
      }
    } finally {
      setWorking(false);
    }
  }

  function confirm() {
    if (editor === "hours")
      void change("hours", { days: daysToSet, start: rest ? "00:00" : start, end: rest ? "00:00" : end });
    if (editor === "busy") void change("busy", { day: date, start, end, title: busyTitle.trim() });
    if (editor === "estimate") void change("estimate", { taskId: estimateTask?.id, minutes });
    if (editor === "exact" && draft?.[0]?.start) {
      void previewSelection([draft[0].taskId], undefined, draft[0].date, false, true, draft);
    }
    if (editor === "preview" && preview && !preview.missed.length && !draft) {
      const { ids, day, moves, order, forecastRevision, placements } = preview;
      void change("apply", { ids, day, moves, order, forecastRevision, placements });
    }
  }

  function timeFields(move: Placement, availableFrom: string) {
    function update(patch: Partial<Placement>) {
      const rows = draft ?? preview?.moves.map(({ taskId, date, start }) => ({ taskId, date, start }));
      setDraft(rows?.map((item) => item.taskId === move.taskId ? { ...item, ...patch } : item));
    }
    return (
      <div className="wp-range wp-exact">
        <label>
          日期
          <select disabled={working} value={move.date} onChange={(e) => update({ date: e.target.value })}>
            {days.filter((d) => d.date >= availableFrom).map((d) => (
              <option key={d.date} value={d.date}>{dateText(d.date)}</option>
            ))}
          </select>
        </label>
        <label>
          开始时间
          <input disabled={working} type="time" value={move.start} onChange={(e) => update({ start: e.target.value })} />
        </label>
      </div>
    );
  }

  function firstButton(task: WorkItem) {
    if (!preview || preview.placements || draft || !task.minutes || attemptOrder[0] === task.id) return null;
    return (
      <Button
        type="link"
        size="small"
        disabled={working}
        aria-label={"优先试排 " + task.title}
        onClick={() =>
          void previewSelection(
            preview.ids,
            tryFirst(attemptOrder, task.id),
            preview.day,
            preview.fromForecast,
            true,
          )
        }
      >
        优先试排
      </Button>
    );
  }

  function switchWeek(by: number) {
    navigate("/plan", {
      week: by ? dayjs(monday).add(by, "week").format("YYYY-MM-DD") : undefined,
      pick: chosen.map((task) => task.id).join(","),
    });
  }

  const canSubmit =
    editor === "preview"
      ? preview?.moves.length && !preview.missed.length && !draft
      : editor === "exact"
        ? draft?.[0]?.start
      : editor === "hours"
        ? daysToSet.length && (rest || (start && end && start < end))
        : editor === "busy"
          ? busyTitle.trim() && start && end && start < end
          : minutes === null || (minutes > 0 && minutes <= 1440);
  const submitLabel = editor === "preview" ? "确认应用" : editor === "exact" ? "检查时间" : "保存";

  return (
    <div className="wp">
      <div className="wp-head">
        <h1>规划</h1>
        <div className="wp-switch">
          <Button aria-label="上一周" icon={<ChevronLeft size={15} />} onClick={() => switchWeek(-1)} />
          <b>
            {dayjs(monday).format("YYYY 年 M 月 D 日")} – {dayjs(sunday).format("M 月 D 日")}
          </b>
          <Button aria-label="下一周" icon={<ChevronRight size={15} />} onClick={() => switchWeek(1)} />
          <Button
            onClick={() => {
              setDate(today);
              switchWeek(0);
            }}
          >
            本周
          </Button>
        </div>
      </div>

      <section className="wp-pane">
        <div className="wp-bar">
          <h2>一周可用时间</h2>
          <div className="wp-actions">
            <CalendarImport plan={plan} disabled={working} />
            <Button icon={<Clock3 size={15} />} onClick={() => edit("hours")}>
              设置工作时段
            </Button>
          </div>
        </div>
        <div className="wp-days">
          {days.map((d) => (
            <DayButton
              key={d.date}
              day={d}
              today={today}
              active={d.date === date}
              onSelect={() => setDate(d.date)}
            />
          ))}
        </div>
        <WeekForecast
          plan={plan}
          busy={working}
          goalsOnly={goalsOnly}
          onEstimate={(task) => edit("estimate", task)}
          onHours={(date) => {
            setDate(date);
            edit(
              "hours",
              undefined,
              days.find((d) => d.date === date),
            );
          }}
          onLocate={(date) => {
            if (date < monday || date > sunday) {
              navigate("/plan", { week: date, pick: chosen.map((t) => t.id).join(",") });
              return;
            }
            setDate(date);
            document.getElementById("wp-date-panel")?.scrollIntoView({ block: "nearest" });
          }}
          onPreview={(ids, start) => void previewSelection(ids, undefined, start, true)}
        />
      </section>

      <div className="wp-grid">
        <section className="wp-pane">
          <div className="wp-bar">
            <h2>待办与交付风险</h2>
            <div className="wp-actions">
              {(goalCount > 0 || goalsOnly) && (
                <Checkbox
                  checked={goalsOnly}
                  onChange={(e) => setGoalsOnly(e.target.checked)}
                  disabled={working}
                >
                  只看周目标（{goalCount}）
                </Checkbox>
              )}
              <Button type="link" onClick={() => navigate("/tasks")}>
                管理待办
              </Button>
            </div>
          </div>
          {suggest && (
            <div className="wp-suggest">
              <p>
                今日预选最多 3 项，先看逾期和今天截止，再看重要度。截止日和优先级相同时，周目标优先。
                仅选已估时、前置已满足、尚未安排或原时段已过的未锁定待办。
              </p>
              <Button
                size="small"
                type="link"
                disabled={working}
                onClick={() => setSelected([...excluded, ...suggestedIds(visible, today, shanghaiTime())])}
              >
                {goalsOnly ? "在周目标中预选" : "重新预选"}
              </Button>
            </div>
          )}
          <p>单项最晚启动只看当前空档。周交付预测只试排前置已满足的到期工作。</p>
          {!visible.length && (
            <div className="wp-blank">
              {goalsOnly
                ? "所选周暂无进行中目标关联的待办。"
                : "没有未完成的待办。先记录要做的事，再安排时间。"}
            </div>
          )}
          {source && (
            <PlanSource
              source={source}
              chosen={chosen}
              excluded={excluded}
              busy={working}
              onEstimate={(task) => edit("estimate", task)}
            />
          )}
          <div className="wp-cta">
            <p>
              {chosen.length
                ? "已选 " + chosen.length + " 项，从 " + dateText(date) + " 起安排至周日"
                : "勾选待办并填写估时，也能选择已排任务进行改排。"}
              {!!excluded.length && (
                <span className="wp-filter-note">
                  筛选外另有 {excluded.length} 项已勾选，不参与本次建议和排程。
                </span>
              )}
            </p>
            <div className="wp-actions">
              <ScheduleAdvisor
                day={date}
                chosen={chosen}
                disabled={working || !chosen.length || date < today}
              />
              <Button
                loading={working}
                type="primary"
                disabled={!chosen.length || date < today}
                onClick={() => void previewSelection(chosen.map((t) => t.id))}
              >
                预览安排
              </Button>
            </div>
          </div>
          {visible.map((task) => (
            <div key={task.id} className="wp-item">
              <Checkbox
                aria-label={"安排 " + task.title}
                disabled={working || task.slot?.locked || !!task.blockedBy?.length}
                checked={selected.includes(task.id) && !task.slot?.locked && !task.blockedBy?.length}
                onChange={(e) =>
                  setSelected((list) =>
                    e.target.checked ? [...list, task.id] : list.filter((id) => id !== task.id),
                  )
                }
              />
              <div className="wp-info">
                <strong>{task.title}</strong>
                {task.goals?.map((goal) => (
                  <a
                    className="wp-goal-link"
                    key={goal.id}
                    href={"#/goals?focus=" + goal.id}
                    title={goal.title}
                  >
                    周目标 · {goal.title}
                  </a>
                ))}
                <small>
                  {priority[task.priority]}优先级　
                  {task.dueDate ? dayjs(task.dueDate).format("M/D") + " 截止" : "无硬截止"}
                  {task.plannedDate && "　" + dayjs(task.plannedDate).format("M/D") + " 执行"}
                  {task.slot &&
                    "　" +
                      dayjs(task.slot.date).format("M/D") +
                      " " +
                      task.slot.start +
                      (task.slot.locked ? " 已锁定" : " 已排")}
                </small>
                <small
                  className={
                    /前置|缺|估时|超|逾期|不全|未知|重排|晚于/.test(task.risk) ? "wp-alert" : "wp-hint"
                  }
                >
                  {task.risk}
                  {task.latest && " · 单项最晚 " + task.latest + " 启动"}
                </small>
                {!!task.blockedBy?.length && (
                  <a className="wp-goal-link" href={"#/tasks?links=1&focus=" + task.id}>
                    核对前置 {task.blockedBy.map((id) => "#" + id).join("、")}
                  </a>
                )}
                {!!byTask.get(task.id)?.competing.length && (
                  <small className="wp-alert">与其他待办争用同一空档，见周预测</small>
                )}
                {!!task.goals?.length &&
                  task.slot &&
                  (task.slot.date < monday || task.slot.date > sunday) && (
                    <small className="wp-alert">排期在所选周之外</small>
                  )}
              </div>
              <div className="wp-actions">
                <Button
                  size="small"
                  aria-label={"修改估时 " + task.title}
                  onClick={() => edit("estimate", task)}
                >
                  {task.minutes ? task.minutes + " 分" : "估时"}
                </Button>
                {!!task.minutes && date >= today && !task.slot?.locked && !task.blockedBy?.length && (
                  <Button size="small" disabled={working} aria-label={"指定时间 " + task.title}
                    onClick={() => edit("exact", task)}>
                    指定时间
                  </Button>
                )}
              </div>
            </div>
          ))}
        </section>

        <section className="wp-pane" id="wp-date-panel">
          <div className="wp-bar">
            <h2>{dateText(date)}</h2>
            <Button
              icon={<Plus size={14} />}
              disabled={!day.start || day.start === day.end}
              onClick={() => edit("busy")}
            >
              固定占用
            </Button>
          </div>
          {!day.start ? (
            <div className="wp-blank">
              这一天的日程未知。
              <br />
              <Button type="link" onClick={() => edit("hours")}>
                设置工作时段
              </Button>
            </div>
          ) : day.start === day.end ? (
            <div className="wp-blank">这一天休息。</div>
          ) : (
            <>
              <p>
                {day.start} – {day.end}　可排 {day.capacity} 分钟，余 {day.remaining} 分钟
              </p>
              {!day.slots.length && <div className="wp-blank">还没有安排，可先添加例会等固定占用。</div>}
            </>
          )}
          {day.slots.map((slot) => (
            <div key={slot.id} className="wp-item">
              <div className="wp-info">
                <small>
                  {slot.start} – {slot.end} ·{" "}
                  {slot.done ? "已完成" : !slot.taskId ? "固定占用" : slot.locked ? "已锁定" : "已安排"}
                </small>
                <strong>{slot.title}</strong>
                {slot.taskId && !!tasks.find((t) => t.id === slot.taskId)?.blockedBy?.length && (
                  <small className="wp-alert">仍在等待前置，原时段保留</small>
                )}
              </div>
              {slot.taskId && !slot.done && (
                <Button
                  size="small"
                  type="text"
                  title={slot.locked ? "解锁" : "锁定"}
                  aria-label={(slot.locked ? "解锁 " : "锁定 ") + slot.title}
                  disabled={working}
                  icon={slot.locked ? <LockKeyhole size={15} /> : <UnlockKeyhole size={15} />}
                  onClick={() => void change("lock", { slotId: slot.id })}
                />
              )}
              {(!slot.locked || !slot.taskId) && !slot.done && (
                <Popconfirm
                  title={slot.taskId ? "移出日程并保留待办？" : "移除这段固定占用？"}
                  okText="移除"
                  cancelText="取消"
                  onConfirm={() => change("release", { slotId: slot.id })}
                >
                  <Button
                    type="text"
                    size="small"
                    aria-label={"移除 " + slot.title}
                    disabled={working}
                    icon={<X size={15} />}
                  />
                </Popconfirm>
              )}
            </div>
          ))}
          {plan.canUndo && (
            <Popconfirm
              title="撤销最近一批已确认排程？"
              okText="撤销"
              cancelText="取消"
              onConfirm={() => change("undo")}
            >
              <Button icon={<Undo2 size={14} />} disabled={working}>
                撤销上次排程
              </Button>
            </Popconfirm>
          )}
        </section>
      </div>
      <Modal
        open={editor !== null}
        title={
          editor &&
          { hours: "设置工作时段", busy: "添加固定占用", estimate: "预计还需多久", exact: "指定排程时间", preview: "本地排程建议" }[
            editor
          ]
        }
        okText={submitLabel}
        cancelText="取消"
        onCancel={() => !working && setEditor(null)}
        confirmLoading={working}
        okButtonProps={{ "aria-label": submitLabel, disabled: !canSubmit }}
        onOk={confirm}
      >
        <div className="wp-form">
          {editor === "hours" && (
            <>
              <Checkbox.Group
                value={daysToSet}
                onChange={(v) => setDaysToSet(v as string[])}
                options={days.map((d) => ({ label: dayjs(d.date).format("ddd"), value: d.date }))}
              />
              <Checkbox checked={rest} onChange={(e) => setRest(e.target.checked)}>
                设为休息日
              </Checkbox>
            </>
          )}
          {editor === "busy" && (
            <Input
              value={busyTitle}
              placeholder="例如，午休或运营例会"
              maxLength={200}
              onChange={(e) => setBusyTitle(e.target.value)}
            />
          )}
          {(editor === "busy" || (editor === "hours" && !rest)) && (
            <div className="wp-range">
              <label>
                开始 <input type="time" value={start} onChange={(e) => setStart(e.target.value)} />
              </label>
              <label>
                结束 <input type="time" value={end} onChange={(e) => setEnd(e.target.value)} />
              </label>
            </div>
          )}
          {editor === "hours" && <p>按北京时间设置。未选日期保持原样，午休和会议可以单独添加为固定占用。</p>}
          {editor === "estimate" && (
            <>
              <strong>{estimateTask?.title}</strong>
              <InputNumber
                aria-label="预计分钟数"
                precision={0}
                min={1}
                max={1440}
                value={minutes}
                onChange={setMinutes}
                suffix="分钟"
              />
              <p>留空表示暂时未知。估时变更不会自动移动已确认的安排。</p>
            </>
          )}
          {editor === "exact" && draft?.[0] && (
            <>
              <strong>{estimateTask?.title}</strong>
              {timeFields(draft[0], today)}
              <p>按估时 {estimateTask?.minutes} 分钟计算结束时间，并检查时段冲突。</p>
            </>
          )}
          {editor === "preview" && preview && (
            <>
              <div className="wp-preview-summary">
                <strong>
                  {preview.placements
                    ? "按你指定的时间安排"
                    : preview.manual
                    ? "按你调整的顺序尝试排入"
                    : preview.order
                      ? "按智能体建议的顺序尝试排入"
                      : "按截止日、重要度排入，同等条件下周目标优先"}
                </strong>
                <p>
                  {dateText(preview.day)}原有剩余空档
                  {preview.remaining === null ? "未知" : " " + preview.remaining + " 分钟"}。
                  重新分配所选待办的时段，保留固定占用、锁定安排及原截止日。
                </p>
                {!preview.placements && !draft && attemptOrder.length > 1 && <p>点「优先试排」将该项移到首位，重新计算本批安排。</p>}
                {preview.manual && !draft && (
                  <Button
                    type="link"
                    size="small"
                    disabled={working}
                    onClick={() =>
                      void previewSelection(preview.ids, undefined, preview.day, preview.fromForecast)
                    }
                  >
                    恢复本地顺序
                  </Button>
                )}
              </div>
              <ForecastDiff preview={preview} tasks={tasks} />
              {preview.moves.map((move) => {
                const task = tasks.find((t) => t.id === move.taskId);
                if (!task) return null;
                const shift = move.date > preview.day;
                return (
                  <div key={move.taskId} className="wp-move">
                    {!!preview.missed.length && (
                      <Checkbox
                        disabled={working}
                        aria-label={"重新预览 " + task.title}
                        checked={subset.includes(task.id)}
                        onChange={(e) =>
                          setSubset((ids) =>
                            e.target.checked ? [...ids, task.id] : ids.filter((id) => id !== task.id),
                          )
                        }
                      />
                    )}
                    <div className="wp-info">
                      <div className="wf-head">
                        <strong>
                          {move.title} #{task.id}
                        </strong>
                        {firstButton(task)}
                      </div>
                      <small>{taskSummary(task, today)}</small>
                      {task.plannedDate && task.plannedDate !== move.date && (
                        <small className="wp-alert">建议日期与执行日不同，采纳后执行日保持原值。</small>
                      )}
                      <span className="wp-time">
                        {task.slot && dateText(task.slot.date) + " " + task.slot.start + " → "}
                        {dateText(move.date)} {move.start} – {move.end}
                      </span>
                      {!preview.missed.length && timeFields(
                        draft?.find((item) => item.taskId === task.id) ?? move,
                        today,
                      )}
                      <small>
                        {preview.placements
                          ? "结束时间按估时计算。"
                          : shift
                          ? "此前已知空档不足，顺延到首个能放下这项工作的连续时段。"
                          : "所选当天有足够的连续空档。"}
                      </small>
                      {task.slot && (task.slot.date < monday || task.slot.date > sunday) && (
                        <small className="wp-alert">原时段在其他周，确认后本批不能一键撤销。</small>
                      )}
                    </div>
                  </div>
                );
              })}
              {draft && (
                <div className="wp-actions">
                  <Button disabled={working} onClick={() => setDraft(undefined)}>放弃修改</Button>
                  <Button loading={working} disabled={draft.some(({ start }) => !start)}
                    onClick={() => void previewSelection(
                      preview.ids, undefined, [...draft].sort((a, b) => a.date.localeCompare(b.date))[0].date,
                      preview.fromForecast, true, draft,
                    )}>
                    核对修改后的时间
                  </Button>
                </div>
              )}
              {!!preview.missed.length && (
                <>
                  <Alert
                    type="warning"
                    title={preview.missed.length + " 项未排入，当前计划仍保持原样"}
                    description={preview.missed.map((m, i) => (
                      <div key={i} className="wp-info wp-miss">
                        <div className="wf-head">
                          <strong>
                            {m.title}
                            {missedTasks[i] && " #" + missedTasks[i]!.id}
                          </strong>
                          {missedTasks[i] && firstButton(missedTasks[i]!)}
                        </div>
                        {missedTasks[i] && <small>{taskSummary(missedTasks[i], today)}</small>}
                        <small>{m.reason}</small>
                      </div>
                    ))}
                  />
                  {preview.moves.length ? (
                    <>
                      <p>勾选要保留的可排项，按本地规则重新计算。未选项会占回原时段，结果可能变化。</p>
                      <Button
                        loading={working}
                        disabled={!subset.length}
                        onClick={() =>
                          void previewSelection(subset, undefined, preview.day, preview.fromForecast)
                        }
                      >
                        重新预览所选 {subset.length} 项
                      </Button>
                    </>
                  ) : (
                    <p>请返回补充估时、调整日期或设置工作时段。</p>
                  )}
                </>
              )}
            </>
          )}
        </div>
      </Modal>
    </div>
  );
}

function DayButton({
  day,
  today,
  active,
  onSelect,
}: {
  day: PlanDay;
  today: string;
  active: boolean;
  onSelect: () => void;
}) {
  const load = day.capacity ? (1 - (day.free ?? 0) / day.capacity) * 100 : 0;
  return (
    <button type="button" aria-pressed={active} className="wp-day" onClick={onSelect}>
      <span>
        {day.date === today ? "今天" : dayjs(day.date).format("ddd")} <b>{dayjs(day.date).format("D")}</b>
      </span>
      <i>
        <i style={{ width: load + "%" }} />
      </i>
      <small>
        {day.remaining === null
          ? "未设置"
          : day.start === day.end
            ? "休息"
            : day.date < today
              ? "已过去"
              : "余 " + day.remaining + " 分"}
      </small>
    </button>
  );
}
