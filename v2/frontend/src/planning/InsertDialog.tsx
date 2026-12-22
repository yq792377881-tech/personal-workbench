import { Alert, Button, Modal, Select } from "antd";
import { ArrowRight, CalendarPlus, RefreshCw } from "lucide-react";
import { useEffect, useRef, useState, type DragEvent, type ReactNode } from "react";
import { useWorkbench } from "../context";
import { ForecastDiff } from "./ForecastDiff";
import {
  changePlanning,
  getPlanning,
  previewPlanning,
  type PlanDay,
  type Planning,
  type Proposal,
  type WorkItem,
} from "./api";
import {
  affectedDependents,
  asClock,
  asMinute,
  canInsert,
  dropTime,
  freeOptions,
  insertLimit,
  nextStart,
} from "./insertion";
import { shanghaiTime } from "./suggest";
import "./insertion.css";

type Input = { plan: Planning; day: PlanDay; task?: WorkItem; start?: string };
type Source = { task: WorkItem; start?: string };
type Move = Proposal["moves"][number];
type Receipt = Move & { undoRevision?: string; shifted: number };
const flavor = "application/x-workbench-insert";

// 拖动只携带本页面的待办编号。手动排序使用独立手柄和独立的数据类型。
export function useInsertion(onApplied: (item: Receipt) => void) {
  const [drag, setDrag] = useState<Source>();
  const [input, open] = useState<Input>();
  function source(task: WorkItem) {
    return {
      draggable: true,
      title: "点按查看，拖到本周日程时间轴试排",
      onDragStart(e: DragEvent<HTMLButtonElement>) {
        e.dataTransfer.effectAllowed = "move";
        e.dataTransfer.setData(flavor, String(task.id));
        setDrag({ task });
      },
      onDragEnd() {
        setDrag(undefined);
      },
    };
  }
  function zone(plan: Planning, day: PlanDay, children: ReactNode) {
    const usable = day.start && day.end && day.end > day.start && day.date >= plan.today;
    const pointer = (e: DragEvent<HTMLDivElement>) => {
      const bounds = e.currentTarget.querySelector(".day-scale")?.getBoundingClientRect();
      if (!bounds?.width) return;
      return dropTime(day, (e.clientX - bounds.left) / bounds.width);
    };
    return (
      <div
        className="insert-zone"
        data-drag={!!drag && !!usable}
        onDragOver={(e) => {
          if (!drag || !usable || !e.dataTransfer.types.includes(flavor)) return;
          e.preventDefault();
          e.dataTransfer.dropEffect = "move";
          const start = pointer(e);
          if (start !== drag.start) setDrag({ ...drag, start });
        }}
        onDragLeave={(e) => {
          if (
            drag?.start &&
            (!(e.relatedTarget instanceof Node) || !e.currentTarget.contains(e.relatedTarget))
          )
            setDrag({ task: drag.task });
        }}
        onDrop={(e) => {
          if (!drag || !usable || e.dataTransfer.getData(flavor) !== String(drag.task.id)) return;
          e.preventDefault();
          const start = pointer(e);
          setDrag(undefined);
          if (start) open({ plan, day, task: drag.task, start });
        }}
      >
        {children}
        {usable && drag?.start && (
          <span className="insert-pin" style={{ left: percent(day, drag.start) + "%" }} aria-hidden="true" />
        )}
        {usable && drag && (
          <span className="insert-tag">
            {drag.start ? drag.start + " 松开预览让位" : "拖到时间轴试排"} · {drag.task.minutes} 分钟
          </span>
        )}
      </div>
    );
  }
  return {
    source,
    open,
    zone,
    dialog: input && <InsertDialog {...input} close={() => open(undefined)} onApplied={onApplied} />,
  };
}
export type Insertion = ReturnType<typeof useInsertion>;

function percent(day: PlanDay, at: string) {
  const first = asMinute(day.start!);
  return ((asMinute(at) - first) * 100) / (asMinute(day.end!) - first);
}

function Tracks({
  day,
  item,
  start,
  proposal,
}: {
  day: PlanDay;
  item: WorkItem;
  start: string;
  proposal?: Proposal;
}) {
  if (!day.start || !day.end || day.start >= day.end) return null;
  const moved = new Set(proposal?.moves.map((m) => m.taskId));
  const slots = day.slots.map((s) => ({
    ...s,
    key: "s" + s.id,
    kind: !s.taskId || s.locked || s.done ? "fixed" : moved.has(s.taskId) ? "was" : "kept",
  }));
  const after = [
    ...slots.filter((s) => !s.taskId || !moved.has(s.taskId)),
    ...(proposal?.moves ?? [])
      .filter((m) => m.date === day.date)
      .map((m) => ({ ...m, key: "t" + m.taskId, kind: m.taskId === item.id ? "target" : "shifted" })),
  ];
  return (
    <div className="insert-tracks">
      {[slots, after].map((items, index) => (
        <div className="insert-track" key={index}>
          <span>{index ? "试排" : "原排"}</span>
          <div>
            {items.map((s) => (
              <i
                key={s.key}
                className={s.kind}
                style={{
                  left: percent(day, s.start) + "%",
                  width: percent(day, s.end) - percent(day, s.start) + "%",
                }}
                title={s.start + "–" + s.end + " " + s.title}
              />
            ))}
            {index === 1 && start >= day.start! && start < day.end! && (
              <b style={{ left: percent(day, start) + "%" }} />
            )}
          </div>
        </div>
      ))}
      <div className="insert-range">
        <span>{day.start}</span>
        <span>青色插单　紫色让位　金色保留</span>
        <span>{day.end}</span>
      </div>
    </div>
  );
}

function InsertDialog({
  plan: initial,
  day: original,
  start: drop,
  task,
  close,
  onApplied,
}: Input & { close: () => void; onApplied: (item: Receipt) => void }) {
  const { refresh } = useWorkbench();
  const [plan, setPlan] = useState(initial);
  const available = plan.tasks.filter(canInsert);
  const [id, setId] = useState(task?.id ?? available.find((t) => !t.slot)?.id ?? available[0]?.id);
  const [date, setDate] = useState(original.date < plan.today ? plan.today : original.date);
  const now = shanghaiTime();
  const [start, setStart] = useState(
    drop ?? nextStart(plan.days.find((d) => d.date === date) ?? original, plan.today, now),
  );
  const [state, setState] = useState<{ key: string; proposal?: Proposal; error?: string }>();
  const [saving, save] = useState(false);
  const [failure, fail] = useState("");
  const [reload, reset] = useState(0);
  const item = available.find((t) => t.id === id);
  const day = plan.days.find((d) => d.date === date);
  const invalid = !item || !day ? "请选择待办和本周日期。" : insertLimit(day, item, plan.today, now, start);
  const options = item ? freeOptions(plan, item, now).filter((s) => s.day !== date || s.start !== start) : [];
  const key = [plan.revision, id, date, start, reload].join("|");
  const current = state?.key === key && !invalid ? state : undefined;
  const proposal = current?.proposal;
  const affected = proposal ? affectedDependents(plan.tasks, proposal.moves) : [];
  const move = proposal?.moves[0];
  const canApply =
    !!proposal?.forecastRevision &&
    !proposal.missed.length &&
    !failure &&
    !!move &&
    move.taskId === id &&
    move.start === start &&
    move.date === date;
  const [open, show] = useState(true);
  const applied = useRef<Receipt | null>(null);
  useEffect(() => {
    if (!open || !id || invalid || failure) return;
    let active = true;
    const timer = window.setTimeout(() => {
      previewPlanning(date, plan.revision, { ids: [id], day: date, insertAt: start }).then(
        (result) => {
          if (active) setState({ key, proposal: result });
        },
        (e) => {
          if (active) setState({ key, error: e instanceof Error ? e.message : "核对失败，请重新预览。" });
        },
      );
    }, 120);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [date, id, start, key, plan.revision, open, invalid, failure]);
  async function retry() {
    if (saving) return;
    save(true);
    try {
      const updated = await getPlanning();
      setPlan(updated);
      if (updated.today !== plan.today) {
        setDate(updated.today);
        setStart(shanghaiTime());
      }
      fail("");
      reset((i) => i + 1);
      refresh();
    } catch (e) {
      fail(e instanceof Error ? e.message : "无法读取日程。");
    } finally {
      save(false);
    }
  }
  async function apply() {
    if (saving || !proposal || !canApply || !item) return;
    save(true);
    try {
      const result = await changePlanning(date, plan.revision, {
        action: "apply",
        ids: [item.id],
        day: date,
        insertAt: start,
        moves: proposal.moves,
        forecastRevision: proposal.forecastRevision,
      });
      if (
        !proposal.moves.every((m) =>
          result.days
            .find((d) => d.date === m.date)
            ?.slots.some((s) => s.taskId === m.taskId && s.start === m.start && s.end === m.end),
        )
      )
        throw Error("无法核对结果，请刷新查看日程。");
      applied.current = {
        ...move,
        undoRevision: result.canUndo ? result.revision : undefined,
        shifted: proposal.moves.length - 1,
      };
      show(false);
    } catch (e) {
      fail(e instanceof Error ? e.message : "保存状态未知，请刷新核对。");
      save(false);
    }
  }
  function choose(next: string, at?: string) {
    const target = plan.days.find((d) => d.date === next);
    if (!target) return;
    setDate(target.date);
    setStart(at ?? nextStart(target, plan.today, now));
  }
  const shownError = failure || current?.error || invalid;
  return (
    <Modal
      centered={false}
      open={open}
      className="insert-dialog"
      title={
        <span className="insert-title">
          <CalendarPlus size={19} />
          临时插单
        </span>
      }
      width={650}
      closable={!saving}
      onCancel={() => !saving && show(false)}
      afterClose={() => {
        close();
        if (applied.current) {
          refresh();
          onApplied(applied.current);
        }
      }}
      footer={
        <div className="insert-footer">
          <a href={"#/plan?week=" + date} onClick={(e) => saving && e.preventDefault()}>
            完整规划 ↗
          </a>
          <Button onClick={() => show(false)} disabled={saving}>
            取消
          </Button>
          <Button onClick={() => void apply()} disabled={!canApply || saving} type="primary">
            确认插单
          </Button>
        </div>
      }
    >
      <p>只顺延直接相撞的待办。锁定、进行中和固定时段保持原位，截止日与执行日不变。</p>
      {!available.length ? (
        <Alert type="info" title="暂无可插入的待办，请先在规划补估时、解锁或完成前置。" />
      ) : (
        <>
          <div className="insert-fields">
            <Select
              aria-label="插入待办"
              showSearch={{ optionFilterProp: "label" }}
              disabled={saving}
              value={item?.id}
              onChange={setId}
              placeholder="选择待办"
              options={available.map((t) => ({ label: t.title + " · " + t.minutes + " 分", value: t.id }))}
            />
            <Select
              aria-label="插入日期"
              disabled={saving}
              value={date}
              onChange={(v) => choose(v)}
              options={plan.days
                .filter((d) => d.date >= plan.today)
                .map((d) => ({
                  label: (d.date === plan.today ? "今天 " : "") + d.date.slice(5),
                  value: d.date,
                }))}
            />
            <input
              type="time"
              aria-label="插入时间"
              disabled={saving}
              value={start}
              onChange={(e) => setStart(e.target.value)}
            />
          </div>
          {day && item && (
            <>
              <Tracks day={day} start={start} item={item} proposal={proposal} />
              {day.start && day.end && day.start < day.end && (
                <input
                  disabled={saving}
                  className="insert-slider"
                  aria-label="拖动选择插单时间"
                  type="range"
                  step={1}
                  min={asMinute(day.start)}
                  max={asMinute(day.end) - 1}
                  value={asMinute(start || day.start)}
                  aria-valuetext={start}
                  onChange={(e) => setStart(asClock(e.target.valueAsNumber))}
                />
              )}
            </>
          )}
          <div aria-live="polite">
            {shownError ? (
              <Alert
                type={invalid ? "info" : "warning"}
                title={shownError}
                action={
                  current?.error || failure ? (
                    <Button
                      size="small"
                      disabled={saving}
                      onClick={() => void retry()}
                      icon={<RefreshCw size={13} />}
                    >
                      刷新
                    </Button>
                  ) : undefined
                }
              />
            ) : !proposal ? (
              <p>核对可移动时段与本周交付…</p>
            ) : (
              <>
                {proposal.missed.length > 0 && (
                  <Alert
                    type="warning"
                    title="无法全部排下，请更换时间"
                    description={proposal.missed.map((m, i) => (
                      <div key={i}>
                        {m.title} · {m.reason}
                      </div>
                    ))}
                  />
                )}
                {proposal.moves.map((m, i) => {
                  const target = plan.tasks.find((t) => t.id === m.taskId);
                  const old = target?.slot;
                  return (
                    <div key={m.taskId} className="insert-move">
                      <span className={i ? "later" : "first"}>{i ? "顺延" : "插入"}</span>
                      <div>
                        <b>{m.title}</b> <small>#{m.taskId}</small>
                        {target?.dueDate && (
                          <small>
                            {target.dueDate} 截止{target.dueDate < plan.today ? " · 已逾期" : ""}
                          </small>
                        )}
                        <div>
                          {old ? old.date.slice(5) + " " + old.start + "–" + old.end : "未排期"}
                          <ArrowRight size={12} />
                          {m.date.slice(5)} {m.start}–{m.end}
                        </div>
                      </div>
                    </div>
                  );
                })}
                {!!affected.length && (
                  <Alert
                    type="warning"
                    title="以下后续工作早于前置结束，原排期保持不变"
                    description={affected.map((t) => (
                      <div key={t.id}>
                        {t.title} · {t.slot?.date} {t.slot?.start} {t.slot?.locked ? "已锁定" : ""}
                      </div>
                    ))}
                  />
                )}
                <ForecastDiff tasks={plan.tasks} preview={proposal} />
              </>
            )}
          </div>
          <div className="insert-options">
            <b>不挪动其他安排的空档</b>
            {!options.length && <span>本周已知时段无其他完整空档</span>}
            {options.slice(0, 5).map((o) => (
              <button
                type="button"
                key={o.day + o.start}
                disabled={saving}
                onClick={() => choose(o.day, o.start)}
              >
                {o.day === plan.today ? "今天" : o.day.slice(5)} {o.start}–{o.end}
              </button>
            ))}
          </div>
        </>
      )}
    </Modal>
  );
}
