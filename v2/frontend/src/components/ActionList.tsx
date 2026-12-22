import { useListMotion } from "../island/motion";
import { Button, Checkbox, Dropdown, InputNumber, Modal, Select } from "antd";
import {
  ArrowRight,
  ArrowDownWideNarrow,
  Bell,
  CircleCheck,
  GitBranch,
  CalendarPlus,
  ListChecks,
  ListTree,
  Ellipsis,
  Timer,
  PauseCircle,
  PlayCircle,
  Folder,
} from "lucide-react";
import { openFocus } from "../focus/launch";
import { askAgent } from "../agent/assistant";
import { type ReactNode, useRef, useState } from "react";
import { useQuickEdit } from "../quickEdit/useQuickEdit";
import { useManualOrder } from "../manualOrder/useManualOrder";
import type { Task } from "../types";
import { useWorkbench } from "../context";
import { changePlanning, type WorkItem, type Planning } from "../planning/api";
import type { Insertion } from "../planning/InsertDialog";
import { canInsert } from "../planning/insertion";
import { shanghaiTime } from "../planning/suggest";
import { QuickPlan, type AppliedPlan } from "../brief/QuickPlan";
import { TodayPrerequisites } from "../brief/TodayPrerequisites";
import { actionGroups, type MatterChoice } from "./actionGroups";
import { viewLabels, sortLabels, type HomePreferences } from "../preferences/model";
import { ResumeDialog } from "./ResumeWork";
import { TraceDialog } from "../trace/TraceDialog";
import { TimeEditor } from "../effort/TimeEditor";

function Estimate({
  item,
  plan,
  close,
  preview,
}: {
  item: WorkItem;
  plan: Planning;
  close: () => void;
  preview: (next: Planning, t: WorkItem) => void;
}) {
  const { refresh, message } = useWorkbench();
  const [minutes, select] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  async function save(next: boolean) {
    if (!minutes || busy) return;
    setBusy(true);
    try {
      const latest = await changePlanning(plan.today, plan.revision, {
        action: "estimate",
        taskId: item.id,
        minutes,
      });
      refresh();
      const t = latest.tasks.find((t) => t.id === item.id);
      if (next && t) preview(latest, t);
      else {
        message.success("已保存预计用时");
        close();
      }
    } catch (e) {
      message.error(e instanceof Error ? e.message : "保存失败，请刷新后重试");
      refresh();
      close();
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal
      open
      centered
      width={440}
      title="预计用时"
      closable={!busy}
      onCancel={() => !busy && close()}
      footer={
        <div className="capture-footer">
          <Button disabled={busy} onClick={close}>
            取消
          </Button>
          <Button disabled={!minutes || busy} onClick={() => void save(false)}>
            只保存用时
          </Button>
          <Button type="primary" disabled={!minutes} loading={busy} onClick={() => void save(true)}>
            保存并预览
          </Button>
        </div>
      }
    >
      <p style={{ overflowWrap: "anywhere" }}>{item.title}</p>
      <div className="estimate-choices">
        {[15, 30, 45, 60, 90].map((v) => (
          <Button key={v} aria-pressed={minutes === v} onClick={() => select(v)}>
            {v} 分
          </Button>
        ))}
      </div>
      <InputNumber
        aria-label="预计分钟数"
        min={1}
        max={1440}
        precision={0}
        style={{ width: "100%" }}
        placeholder="输入其他时长"
        value={minutes}
        onChange={select}
        suffix="分钟"
      />
    </Modal>
  );
}
type Props = {
  switcher?: ReactNode;
  insertion?: Insertion;
  viewDate?: string;
  plan: Planning;
  tasks: Task[];
  edit: (t: Task) => void;
  recent?: number[];
  filter: MatterChoice;
  setFilter: (choice: MatterChoice) => void;
  preferences: HomePreferences;
  steps: Map<number, string> | null;
  partialSteps: boolean;
  onProgress: (id: number, next: string | null) => void;
  busy: boolean;
  finish: (id: number, anchor?: Element) => void;
  onApplied: (applied: AppliedPlan) => void;
};
type Draft = { plan: Planning; item: WorkItem };
const scopes = { ...viewLabels, paused: "已暂停" };
type View = keyof typeof scopes;
const labels = Object.keys(scopes) as View[];
export function ActionList({
  switcher,
  insertion,
  viewDate,
  recent,
  plan,
  tasks,
  edit,
  busy,
  finish,
  onApplied,
  filter,
  setFilter,
  preferences,
  steps,
  partialSteps,
  onProgress,
}: Props) {
  const { demo, remind } = useWorkbench();
  const heading = useRef<HTMLHeadingElement>(null);
  const [view, show] = useState<View>(recent?.length ? "open" : preferences.view);
  const [sort, order] = useState(preferences.sort);
  const [more, expand] = useState(false);
  const [draft, review] = useState<Draft>();
  const [estimate, setEstimate] = useState<Draft>();
  const [resume, progress] = useState<Task>();
  const [trace, setTrace] = useState<number>();
  const [recording, record] = useState<number>();
  const { groups, matters, byId, latest, waiting, canPlan } = actionGroups(
    tasks,
    plan,
    shanghaiTime(),
    filter,
    sort,
    steps ?? new Map(),
    recent,
  );
  const limit = preferences.limit;
  const manual = useManualOrder({
    enabled: sort === "manual",
    demo,
    tasks,
    filtered: groups[view],
    recent,
    limit: more ? undefined : limit,
  });
  const { shown } = manual;
  const insertDay =
    insertion && (plan.days.find((d) => d.date === viewDate) ?? plan.days.find((d) => d.date === plan.today));
  const list = useListMotion(shown.map((row) => row.id).join(","));
  const multi = useQuickEdit(shown, JSON.stringify([filter, view]));
  const choices = [
    { value: "all", label: "全部领域" },
    { value: "none", label: "未关联领域" },
    ...Array.from(matters, ([value, label]) => ({ value, label })),
  ];
  if (typeof filter === "number" && !matters.has(filter))
    choices.push({ value: filter, label: "原领域已无待办" });
  const chooseView = (key: View) => {
    show(key);
    expand(false);
  };
  const count = (key: View) => (key === "paused" && !steps ? "–" : groups[key].length);
  return (
    <section ref={list} className={"folio action-folio " + preferences.density}>
      <div className="folio-head">
        {switcher}
        <h2 ref={heading} tabIndex={-1}>
          <ListChecks size={19} />
          行动清单 <em key={tasks.length}>{tasks.length}</em>
        </h2>
        <div className="action-controls">
          <Select<View>
            className="action-mobile-view"
            aria-label="筛选行动清单"
            value={view}
            onChange={chooseView}
            onSelect={() => heading.current?.focus({ preventScroll: true })}
            options={labels.map((key) => ({ value: key, label: scopes[key] + " " + count(key) }))}
          />
          <Select<MatterChoice>
            className="action-matter"
            aria-label="按所属领域筛选"
            showSearch={{ optionFilterProp: "label" }}
            allowClear={filter !== "all"}
            value={filter}
            options={choices}
            prefix={<Folder size={14} />}
            popupMatchSelectWidth={220}
            notFoundContent="没有匹配的领域"
            onSelect={() => heading.current?.focus({ preventScroll: true })}
            onChange={(v) => {
              setFilter(v ?? "all");
              expand(false);
            }}
          />
          <Dropdown
            trigger={["click"]}
            menu={{
              selectable: true,
              selectedKeys: [sort],
              items: Object.entries(sortLabels).map(([key, label]) => ({ key, label })),
              onClick: ({ key }) => {
                order(key as HomePreferences["sort"]);
                expand(false);
              },
            }}
          >
            <Button
              type="text"
              className="action-order"
              aria-label={"清单排序，" + sortLabels[sort]}
              title={sortLabels[sort]}
              icon={<ArrowDownWideNarrow size={16} />}
            >
              <span>{{ default: "排序", priority: "优先级", weekly: "周目标", manual: "手动" }[sort]}</span>
            </Button>
          </Dropdown>
        </div>
        <div className="qe-head">
          {multi.start}
          <a className="more" href="#/tasks">
            管理待办 <ArrowRight size={14} />
          </a>
        </div>
      </div>
      {multi.bar}
      <div className="action-tabs" role="group" aria-label="筛选行动清单">
        {labels.map((key) => (
          <button key={key} aria-pressed={view === key} onClick={() => chooseView(key)}>
            {scopes[key]} <span>{count(key)}</span>
          </button>
        ))}
      </div>
      {view === "day" && <p className="action-explain">包括截至今天应执行、已排期或到期的待办。</p>}
      {view === "paused" && partialSteps && (
        <p className="action-explain">
          当前服务只汇总昨日遗留和本页刚暂停的工作。其他待办可在行末菜单查看进度。
        </p>
      )}
      {!multi.picking && manual.hint}
      {shown.slice(0, more || multi.picking ? undefined : limit).map((t, index) => {
        const item = byId.get(t.id);
        const insertable = !!item && !!insertion && canInsert(item) && !!insertDay && !multi.picking && !busy;
        const next = steps?.get(t.id);
        const slot = item?.slot;
        const time = slot && (slot.date === plan.today ? "" : slot.date.slice(5) + " ") + slot.start;
        return (
          <div
            className={"desk-task" + (multi.selected(t) ? " qe-selected" : "")}
            key={t.id}
            data-item={t.id}
            {...(!multi.picking && manual.row(t.id))}
          >
            {multi.picking ? (
              multi.pick(t)
            ) : (
              <div className={manual.movable ? "manual-leading" : "manual-unwrapped"}>
                {manual.handle(t, index)}
                <Checkbox
                  checked={false}
                  disabled={busy || multi.saving || waiting(t)}
                  onChange={(e) => finish(t.id, e.nativeEvent.target as Element)}
                  aria-label={"完成 " + t.title}
                />
              </div>
            )}
            <div className="desk-task-main">
              <button
                className="task-link"
                {...(insertable && insertion.source(item))}
                onClick={() => (multi.picking ? multi.toggle(t) : edit(t))}
              >
                {t.title} {latest.has(t.id) && <span className="recent-mark">新建</span>}{" "}
              </button>
              <div className="desk-task-meta">
                {t.plannedDate && (
                  <span title={"执行日 " + t.plannedDate}>
                    {t.plannedDate === plan.today
                      ? "今天执行"
                      : t.plannedDate.slice(5).replace("-", "/") + " 执行"}
                  </span>
                )}
                {multi.quick(t, "date")}
                {multi.quick(t, "priority")}
                {multi.quick(t, "matter")}
                {!!item?.minutes && <span>{item.minutes} 分钟</span>}
                {sort === "weekly" && !!item?.goals?.length && <span>本周目标</span>}
              </div>
              {next && !multi.picking && (
                <button className="action-next" title={next} onClick={() => progress(t)}>
                  <PlayCircle size={14} />
                  <strong>{waiting(t) ? "已暂停" : "接着做"}</strong>
                  <span>{next}</span>
                </button>
              )}
            </div>
            {!multi.picking && (
              <div className="action-side">
                {waiting(t) ? (
                  <TodayPrerequisites className="task-wait" plan={plan} taskId={t.id} task={t}>
                    查看前置
                  </TodayPrerequisites>
                ) : item && canPlan(t) ? (
                  <button
                    className="row-plan"
                    onClick={() => (item.minutes ? review({ plan, item }) : setEstimate({ plan, item }))}
                  >
                    {!item.minutes ? "补估时" : slot ? "重排" : "安排"}
                  </button>
                ) : (
                  <a className="task-booked" href={"#/plan?task=" + t.id}>
                    {slot?.locked ? "锁定 " : ""}
                    {time || "查看排期"}
                  </a>
                )}
                <Dropdown
                  trigger={["click"]}
                  placement="bottomRight"
                  menu={{
                    items: [
                      { key: "breakdown", label: "拆解此待办", icon: <ListTree size={16} /> },
                      ...(insertable
                        ? [{ key: "insert", label: "临时插单", icon: <CalendarPlus size={16} /> }]
                        : []),
                      ...(!waiting(t)
                        ? [{ key: "focus", label: "进入专注", icon: <PlayCircle size={16} /> }]
                        : []),
                      {
                        key: "progress",
                        label: next ? "查看进度" : "暂停 / 恢复",
                        icon: <PauseCircle size={16} />,
                      },
                      { key: "time", label: "登记工时", icon: <Timer size={16} /> },
                      { key: "trace", label: "工作关系与影响", icon: <GitBranch size={16} /> },
                      ...(remind ? [{ key: "remind", label: "稍后提醒", icon: <Bell size={16} /> }] : []),
                    ],
                    onClick: ({ key }) => {
                      if (key === "breakdown")
                        askAgent({
                          title: "拆解此待办",
                          taskId: t.id,
                          text: [
                            t.title,
                            t.plannedDate && "执行日 " + t.plannedDate,
                            t.dueDate && "截止日 " + t.dueDate,
                            item?.minutes && "预计用时 " + item.minutes + " 分钟",
                            slot && "已排期 " + slot.date + " " + slot.start + "–" + slot.end,
                            t.notes && "备注 " + t.notes,
                          ]
                            .filter(Boolean)
                            .join("\n"),
                          instruction: "按先后顺序列出可执行步骤、完成标准与需要确认的内容。",
                        });
                      else if (key === "insert" && insertable)
                        insertion.open({ plan, day: insertDay, task: item });
                      else if (key === "focus") openFocus(t.id);
                      else if (key === "time") record(t.id);
                      else if (key === "trace") setTrace(t.id);
                      else if (key === "remind") remind?.(t);
                      else progress(t);
                    },
                  }}
                >
                  <Button
                    className="action-more"
                    type="text"
                    icon={<Ellipsis size={18} />}
                    aria-label={"更多操作 " + t.title}
                    title="进度、工时、关系与提醒"
                  />
                </Dropdown>
              </div>
            )}
          </div>
        );
      })}
      {!shown.length && (
        <p className="action-empty">
          {(view !== "paused" || steps) && <CircleCheck size={17} />}
          {view === "paused" && !steps
            ? "暂时无法核对暂停进度，请重新读取简报。"
            : tasks.length
              ? "当前筛选下没有待办"
              : "当前没有未完成的待办。"}
          {tasks.length > 0 && (filter !== "all" || view !== "open") && (
            <Button
              type="link"
              size="small"
              onClick={() => {
                setFilter("all");
                chooseView("open");
              }}
            >
              查看全部
            </Button>
          )}
        </p>
      )}
      {!multi.picking && shown.length > limit && (
        <button className="action-expand" onClick={() => expand(!more)}>
          {more ? "收起清单" : "再看 " + (shown.length - limit) + " 项"}
        </button>
      )}
      {multi.dialog}
      {resume && (
        <ResumeDialog
          taskId={resume.id}
          blocked={waiting(tasks.find((t) => t.id === resume.id) ?? resume)}
          onSaved={onProgress}
          onClose={() => progress(undefined)}
        />
      )}
      {trace && <TraceDialog key={trace} taskId={trace} close={() => setTrace(undefined)} />}
      {recording && (
        <TimeEditor taskId={recording} close={() => record(undefined)} saved={() => record(undefined)} />
      )}
      {estimate && (
        <Estimate
          {...estimate}
          close={() => setEstimate(undefined)}
          preview={(plan, item) => {
            setEstimate(undefined);
            review({ plan, item });
          }}
        />
      )}
      {draft && (
        <QuickPlan
          task={draft.item}
          plan={draft.plan}
          onClose={() => review(undefined)}
          onApplied={(applied) => {
            review(undefined);
            onApplied(applied);
          }}
        />
      )}
    </section>
  );
}
