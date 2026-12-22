import { MatterDeliveries } from "../collaboration/DeliverySummary";
import { Alert, Button, Input, Skeleton } from "antd";
import { ArrowRight, ChevronDown, Clock3, Plus, Search } from "lucide-react";
import dayjs from "dayjs";
import { useEffect, useState } from "react";
import { request, useApi } from "../api";
import { MatterDrawer } from "../components/MatterDrawer";
import { TaskDrawer } from "../components/TaskDrawer";
import { useWorkbench } from "../context";
import { MATTER_STATUS_LABELS, PRIORITY_LABELS } from "../labels";
import { getPlanning } from "../planning/api";
import { navigate, useRoute } from "../router";
import { labels } from "../planning/weekModel";
import type { Matter } from "../types";
import {
  assess,
  dueReminder,
  filters,
  matches,
  reminderLink,
  type Filter,
  type Lines,
  type Reminder,
  type Row,
} from "./model";
import "./worklines.css";

function day(value: string, today: string) {
  return value === today
    ? "今天"
    : dayjs(value).format(value.slice(0, 4) === today.slice(0, 4) ? "M月D日" : "YYYY年M月D日");
}
function when(item: Reminder, today: string) {
  if (item.resolved) return "已结复查 · " + (item.reviewDate ? day(item.reviewDate, today) : "待定");
  return [
    item.kind === "waiting" ? "等反馈" : "待决策",
    item.date && day(item.date, today) + "回看",
    item.dueDate && day(item.dueDate, today) + "截止",
  ]
    .filter(Boolean)
    .join(" · ");
}
function Expanded({ row, today, add }: { row: Row; today: string; add: () => void }) {
  const { matter: m, tasks, goals, followUps } = row;
  return (
    <div className="wl-details" id={"wl-detail-" + m.id}>
      <section>
        <h3>本周目标与验收条件</h3>
        {goals.map((goal) => (
          <div key={goal.id}>
            <a href={"#/goals?focus=" + goal.id}>{goal.title}</a>
            <small>{goal.outcome || "未填写验收条件"}</small>
          </div>
        ))}
        {!goals.length && <p>没有直接关联的进行中周目标。</p>}
        <a href="#/goals">
          查看周期目标 <ArrowRight size={13} />
        </a>
      </section>
      <section>
        <h3>未完成待办 · {tasks.length}</h3>
        {tasks.map((t) => {
          const f = t.prediction;
          return (
            <div key={t.id}>
              <a href={(t.blocked ? "#/tasks?links=1&focus=" : "#/tasks?focus=") + t.id}>
                {t.title} <span>#{t.id}</span>
              </a>
              <small className={t.dueDate && t.dueDate < today ? "wl-warn" : ""}>
                {t.dueDate ? day(t.dueDate, today) + "截止" : "无截止日"}
                {t.blocked ? (
                  <span className="wl-warn">
                    {" · " + labels.blocked}
                    {!!t.blockers.length && (t.hasSlot ? " · 保留原时段" : " · 暂不试排")}
                  </span>
                ) : (
                  f && " · " + labels[f.status]
                )}
              </small>
              {t.blockers.map((blocker) => (
                <small key={blocker.id}>
                  先完成{" "}
                  <a href={"#/tasks?links=1&focus=" + blocker.id}>
                    #{blocker.id} {blocker.title}
                  </a>
                </small>
              ))}
              {f && !t.blockers.length && !["fits", "scheduled"].includes(f.status) && (
                <small className="wl-warn">{f.reason}</small>
              )}
            </div>
          );
        })}
        {!tasks.length && <p>暂无未完成待办。</p>}
        <div className="wl-links">
          <button onClick={add}>添加待办</button>
          {!!tasks.length && <a href={"#/tasks?matter=" + m.id}>全部待办</a>}
          <a href="#/plan?forecast=1">周交付预测</a>
        </div>
      </section>
      <section>
        <h3>决策与跟进 · {followUps.length}</h3>
        {followUps.map((item) => (
          <div key={item.id}>
            <a href={reminderLink(item)}>{item.title}</a>
            <small className={dueReminder(item, today) ? "wl-warn" : ""}>{when(item, today)}</small>
          </div>
        ))}
        {!followUps.length && (
          <p>{m.status === "waiting" ? "正在等待，建议记录下次回看日。" : "暂无待处理或到期复查。"}</p>
        )}
        <div className="wl-links">
          <a href={"#/attention?new=waiting&matter=" + m.id}>新建跟进</a>
          <a href={"#/attention?new=decision&matter=" + m.id}>新建决策</a>
          <a href={"#/attention?matter=" + m.id}>全部记录</a>
        </div>
      </section>
      <MatterDeliveries matterId={m.id} compact />
    </div>
  );
}

export function WorklinesPage() {
  const { refresh } = useWorkbench();
  const { query } = useRoute();
  const data = useApi(() => request<Lines>("/worklines/"));
  const plan = useApi(getPlanning);
  const [search, setSearch] = useState("");
  const [editor, setEditor] = useState<Matter | null | undefined>();
  const [task, setTask] = useState<number | null>(null);
  const requested = query.get("view") as Filter;
  const filter: Filter = Object.hasOwn(filters, requested) ? requested : "tracking";
  const focus = Number(query.get("focus"));
  const ready = !!plan.data?.forecast && plan.data.today === data.data?.today;
  const loaded = !!data.data && (filter !== "blocked" || ready);
  useEffect(() => {
    if (focus && loaded) document.getElementById("wl-" + focus)?.scrollIntoView({ block: "nearest" });
  }, [focus, loaded]);
  if (data.error)
    return <Alert type="error" title="工作线读取失败" action={<Button onClick={refresh}>重试</Button>} />;
  if (!data.data) return <Skeleton active />;
  const { today, unassigned, staleDays } = data.data;
  const forecast = new Map((ready ? plan.data!.forecast.items : []).map((t) => [t.id, t]));
  const all = assess(data.data, forecast, ready ? plan.data!.tasks : []);
  const matching = all.filter((r) => matches(r, search));
  const selected = matching.filter((r) => r.flags[filter]);
  const choose = (view: Filter, id?: number) => navigate("/worklines", { view, focus: id });
  return (
    <div className="wl">
      <header>
        <div>
          <h1>工作线</h1>
          <p>按工作领域查看本周目标、待办和跟进，展开可核对交付情况。</p>
        </div>
        <div className="wl-tools">
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            allowClear
            prefix={<Search size={15} />}
            placeholder="查领域、目标、待办或跟进"
            aria-label="搜索工作线"
          />
          <Button type="primary" icon={<Plus size={15} />} onClick={() => setEditor(null)}>
            新建工作领域
          </Button>
        </div>
      </header>
      {!ready &&
        (plan.error || plan.data ? (
          <Alert
            type="warning"
            title="前置关系和周排程暂时无法核对，当前风险未包含周预测。"
            action={<Button onClick={refresh}>重新读取</Button>}
          />
        ) : (
          <p>正在核对前置关系和周排程…</p>
        ))}
      <div className="wl-switch" role="group" aria-label="筛选工作线">
        {(Object.keys(filters) as Filter[]).map((key) => (
          <button key={key} aria-pressed={filter === key} onClick={() => choose(key)}>
            {filters[key]}
            <b>{key === "blocked" && !ready ? "—" : matching.filter((r) => r.flags[key]).length}</b>
          </button>
        ))}
      </div>
      <div className="wl-list">
        <div className="wl-grid wl-columns">
          <span>领域与最近动态</span>
          <span>本周目标与下一步</span>
          <span>待办与跟进</span>
          <span>操作</span>
        </div>
        {selected.map((row) => {
          const { matter: m, goals, tasks, signals, followUps } = row;
          const reminder = followUps.find((item) => dueReminder(item, today)),
            goal = goals[0];
          const blockedTask = filter === "blocked" && tasks.find((t) => t.blocked);
          const expanded = focus === m.id;
          const meta = [
            m.status !== "active" && MATTER_STATUS_LABELS[m.status],
            m.priority !== "medium" && PRIORITY_LABELS[m.priority] + "优先级",
            m.targetDate && day(m.targetDate, today) + "目标日",
          ].filter(Boolean).join(" · ");
          return (
            <article id={"wl-" + m.id} key={m.id} className={expanded ? "wl-current" : ""}>
              <div className="wl-grid">
                <div>
                  <a className="wl-title" href={"#/matters/" + m.id}>
                    {m.title} <span>#{m.id}</span>
                  </a>
                  {meta && <small>{meta}</small>}
                  <small>
                    <Clock3 size={13} /> {day(row.lastDate, today)} · {row.lastKind}
                  </small>
                </div>
                <div>
                  {goal && (
                    <a className="wl-goal" href={"#/goals?focus=" + goal.id}>
                      周目标 · {goal.title}
                      {goals.length > 1 && " 等 " + goals.length + " 项"}
                    </a>
                  )}
                  {m.nextStep && <p><span>下一步</span>{m.nextStep}</p>}
                  {!goal && !m.nextStep && !m.riskOpen && <small>{m.notes || "—"}</small>}
                  {m.riskOpen && <small className="wl-warn">{m.risk || "已标记风险，待补充详情"}</small>}
                </div>
                <div>
                  <button className="wl-count" onClick={() => choose(filter, expanded ? undefined : m.id)}>
                    待办 {tasks.length}　跟进 {followUps.length}
                  </button>
                  {blockedTask ? (
                    <a className="wl-action" href={"#/tasks?links=1&focus=" + blockedTask.id}>
                      {blockedTask.title}
                      <small className="wl-warn">
                        核对前置待办 <ArrowRight size={13} />
                      </small>
                    </a>
                  ) : reminder ? (
                    <a className="wl-action" href={reminderLink(reminder)}>
                      {reminder.title}
                      <small className={dueReminder(reminder, today) ? "wl-warn" : ""}>
                        {when(reminder, today)}
                      </small>
                    </a>
                  ) : tasks.length ? (
                    <a className="wl-action" href={"#/tasks?focus=" + tasks[0].id}>
                      {tasks[0].title}
                    </a>
                  ) : (
                    <div className="wl-links">
                      <button onClick={() => setTask(m.id)}>添加待办</button>
                      <a href={"#/attention?new=waiting&matter=" + m.id}>添加跟进</a>
                    </div>
                  )}
                </div>
                <div className="wl-controls">
                  <button
                    aria-label={(expanded ? "收起 " : "展开 ") + m.title}
                    aria-expanded={expanded}
                    onClick={() => choose(filter, expanded ? undefined : m.id)}
                  >
                    {expanded ? "收起" : "展开"}
                    <ChevronDown size={15} />
                  </button>
                  <button aria-label={"编辑 " + m.title} onClick={() => setEditor(m)}>
                    编辑
                  </button>
                </div>
                {!!signals.length && (
                  <div className="wl-signals">
                    {signals.map((text) => (
                      <span key={text}>{text}</span>
                    ))}
                  </div>
                )}
              </div>
              {expanded && <Expanded row={row} today={today} add={() => setTask(m.id)} />}
            </article>
          );
        })}
        {!selected.length && (
          <div className="wl-empty">
            {filter === "blocked" && !ready
              ? "核对前置关系后才能显示等待中的工作线。"
              : !all.length
                ? "建立工作领域后，就可以在这里查看关联目标和行动。"
                : "当前条件没有匹配的工作线。"}
            {!!all.length && (
              <button
                onClick={() => {
                  setSearch("");
                  choose("all");
                }}
              >
                查看全部
              </button>
            )}
          </div>
        )}
      </div>
      <footer>
        <div className="wl-links">
          <span>未归类</span>
          <a href="#/tasks?matter=none">{unassigned.tasks} 项待办</a>
          <a href="#/attention?matter=none">{unassigned.followUps} 项决策与跟进</a>
        </div>
        <details>
          <summary>筛选与排序依据</summary>
          <p>
            「在用」包含未结束、未搁置的领域。其他筛选覆盖所有领域，可以重叠。结束或搁置后仍有未完成待办、未结跟进或到期复查的列在「收尾未清」。
          </p>
          <p>
            优先显示逾期或超过目标日的领域，其次是需跟进和收尾未清，再看风险、今日到期与停滞。同一级按领域优先级和编号排列。风险含未解除的问题、过期和本周已知排程风险。未估时和未知日程另行提示。
          </p>
          <p>
            「等待前置」包含仍有前置待办未完成的领域，也检查无截止日的待办。纳入本周交付预测且仍在等待前置的待办同时计入风险。展开即可查看前置待办。
          </p>
          <p>
            决策或跟进到了回看日、交付日，或结案后到了复查日才列为「需跟进」。没有日期的记录可展开查看。
            仅当领域处于「{MATTER_STATUS_LABELS.active}」、有到了执行日或截止日的未完成待办，且超过 {staleDays} 个自然日没有领域变更、日志、待办创建或完成等动态时，才标为停滞。仅更新跟进不重置天数。
          </p>
        </details>
      </footer>
      <MatterDrawer
        open={editor !== undefined}
        matter={editor ?? null}
        onClose={() => setEditor(undefined)}
      />
      {task !== null && <TaskDrawer open task={null} defaultMatterId={task} onClose={() => setTask(null)} />}
    </div>
  );
}
