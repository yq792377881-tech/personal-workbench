import { Button, Modal } from "antd";
import { Bell, CalendarClock, GitBranch, RefreshCw, Undo2 } from "lucide-react";
import { useEffect, useState } from "react";
import { request, useApi } from "../api";
import { deliveryHref } from "../collaboration/api";
import { useWorkbench } from "../context";
import type { Planning } from "../planning/api";
import { shanghaiTime } from "../planning/suggest";
import { useRoute } from "../router";
import { TraceDialog } from "../trace/TraceDialog";
import {
  labels,
  sections,
  readSkips,
  updateSkips,
  canPlan,
  type Checks,
  type Group,
  type Kind,
} from "./model";
import "./triage.css";

const views = { risk: "需处理", suggestion: "可选建议", later: "已略过" };
type View = keyof typeof views;
const empty = {
  risk: "当前没有需要处理的风险。",
  suggestion: "暂无可选建议。",
  later: "今天还没有略过提醒。",
};

function load(key: string, today: string) {
  try {
    return readSkips(localStorage.getItem(key), today);
  } catch {
    return {};
  }
}
function TriageList({
  checks,
  plan,
  storageKey,
}: {
  checks: Checks;
  plan: Planning | null;
  storageKey: string;
}) {
  const { message, refresh } = useWorkbench();
  const { results, today } = checks;
  const [skips, save] = useState(() => load(storageKey, today));
  const [view, show] = useState<View>("risk");
  const [kind, filter] = useState<Kind>();
  const [trace, inspect] = useState<number>();

  const [limit, more] = useState(25);
  const [open, setOpen] = useState(false);
  const { query } = useRoute();

  const paused = trace !== undefined;
  useEffect(() => {
    if (query.get("check") !== "1") return;
    change("risk");
    setOpen(true);
    refresh();
    const clean = new URLSearchParams(query);
    clean.delete("check");
    window.location.replace("#/today" + (clean.size ? "?" + clean : ""));
  }, [query, refresh]);
  useEffect(() => {
    function sync(e: StorageEvent) {
      if (e.key === storageKey || e.key === null) save(load(storageKey, today));
    }
    window.addEventListener("storage", sync);
    return () => window.removeEventListener("storage", sync);
  }, [storageKey, today]);
  useEffect(() => {
    if (!open || paused) return;
    const tick = () => {
      if (!document.hidden) refresh();
    };
    const timer = window.setInterval(tick, 60000);
    document.addEventListener("visibilitychange", tick);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", tick);
    };
  }, [open, paused, refresh]);
  const groups = sections(results, skips);
  const count = groups.risk.length;
  const current = groups[view];
  const byKind = (k: Kind) => current.filter((g) => g.reasons.some((r) => r.kind === k));
  const available = (Object.keys(labels) as Kind[]).filter((k) => byKind(k).length);
  const selected = kind && available.includes(kind) ? kind : undefined;
  const visible = selected ? byKind(selected) : current;
  const tasks = new Map(plan?.today === today ? plan.tasks.map((t) => [t.id, t]) : []);
  const now = shanghaiTime();
  function toggle(group: Group) {
    const next = updateSkips(results, skips, group, view !== "later");
    save(next);
    try {
      localStorage.setItem(storageKey, JSON.stringify({ today, rows: next }));
    } catch {
      message.warning("浏览器无法保存，暂时只在当前页面有效");
    }
  }
  function change(v: View, k?: Kind) {
    show(v);
    filter(k);
    more(25);
  }
  return (
    <>
      <button
        type="button"
        className="triage-trigger"
        data-active={!!count}
        onClick={() => {
          change("risk");
          setOpen(true);
          refresh();
        }}
      >
        <Bell size={15} />
        风险与提醒{count > 0 && <b>{count}</b>}
      </button>
      {open && (
        <Modal
          open
          centered
          width={750}
          className="triage-modal"
          title={
            <span className="triage-title">
              <Bell size={19} />
              风险与提醒
            </span>
          }
          onCancel={() => {
            if (!paused) setOpen(false);
          }}
          mask={{ closable: !paused }}
          footer={
            <div className="triage-toolbar">
              <Button size="small" type="text" onClick={refresh} icon={<RefreshCw size={14} />}>
                刷新
              </Button>
              <Button onClick={() => setOpen(false)}>关闭</Button>
            </div>
          }
        >
          <div className="triage-note">
            {view === "risk" && "只提醒已逾期或错过安排的任务、临期阻塞、到期跟进与复查，以及会后尚未落实的本人承诺。"}
            {view === "suggestion" && "远期依赖和普通会议决议仅供回看，不计入首页风险数。"}
            {view === "later" && "略过只在本浏览器当天生效。依据变化后，会重新提醒。"}
          </div>
          <div className="triage-tabs" role="group" aria-label="提醒范围">
            {(Object.keys(views) as View[]).map((v) => (
              <button type="button" key={v} aria-pressed={v === view} onClick={() => change(v)}>
                {views[v]} <b>{groups[v].length}</b>
              </button>
            ))}
          </div>
          {available.length > 1 && (
            <div className="triage-tabs triage-filters" role="group" aria-label="提醒类型">
              <button type="button" aria-pressed={!selected} onClick={() => change(view)}>全部</button>
              {available.map((k) => (
                <button type="button" key={k} aria-pressed={selected === k} onClick={() => change(view, k)}>
                  {labels[k]}
                </button>
              ))}
            </div>
          )}
          <div key={view + (selected ?? "")} className="triage-scroll">
            {!visible.length && (
              <p className="triage-empty" role="status">
                {empty[view]}
                {view === "risk" && !!groups.suggestion.length && (
                  <Button type="link" onClick={() => change("suggestion")}>
                    查看可选建议
                  </Button>
                )}
                {view !== "later" && !!groups.later.length && (
                  <Button type="link" onClick={() => change("later")}>
                    查看已略过
                  </Button>
                )}
              </p>
            )}
            {visible.slice(0, limit).map((g) => {
              const r = g.record;
              const t = r.task ? tasks.get(r.task) : undefined;
              const href = r.task
                ? "#/tasks?focus=" + r.task
                : r.meeting
                  ? "#/meetings?focus=" + r.meeting
                  : r.delivery
                    ? deliveryHref(r.delivery)
                    : "#/attention?focus=" + r.attention + (r.kind === "review" ? "&view=history" : "");
              return (
                <article key={g.id}>
                  <div className="triage-row">
                    <span>{g.reasons.map((reason) => labels[reason.kind]).join(" · ")}</span>
                    {r.meeting && <small>{r.date}</small>}
                    {r.matter && <a href={"#/matters/" + r.matter}>{r.matterTitle}</a>}
                    {r.dueDate && (
                      <small className={r.dueDate <= today ? "triage-warn" : ""}>
                        截止 {r.dueDate}
                      </small>
                    )}
                  </div>
                  <h3>
                    <a href={href}>{r.title}</a>
                  </h3>
                  {g.reasons.map((f) => (
                    <p key={f.key}>{f.detail}</p>
                  ))}
                  {!!r.affected.length && (
                    <div className="triage-affected">
                      {r.affected.map((a) => (
                        <a key={a.id} href={"#/tasks?links=1&focus=" + a.id}>
                          <span>
                            <b>{a.matterTitle}</b> · {a.title}{" "}
                            {a.dueDate && <small> · 截止 {a.dueDate}</small>}
                          </span>
                          <small className={a.ready ? "" : "triage-warn"}>
                            {a.cycle
                              ? "需核对循环"
                              : a.ready
                                ? "完成本条后可推进"
                                : "还等 " + a.missing.length + " 项"}
                          </small>
                        </a>
                      ))}
                    </div>
                  )}
                  <div className="triage-actions">
                    {r.task && (
                      <Button size="small" icon={<GitBranch size={14} />} onClick={() => inspect(r.task!)}>
                        {r.missing.length ? "检查前置" : "查看影响"}
                      </Button>
                    )}
                    {r.task && canPlan(r, t, today, now) && (
                      <Button size="small" href={"#/plan?task=" + r.task} icon={<CalendarClock size={14} />}>
                        {t?.minutes ? "去试排" : "补估时"}
                      </Button>
                    )}
                    {r.task && (
                      <Button size="small" type="link" href={href}>
                        编辑待办
                      </Button>
                    )}
                    {r.meeting && (
                      <Button size="small" href={href}>
                        核对会议
                      </Button>
                    )}
                    {r.delivery && <Button size="small" href={href}>查看交付</Button>}
                    {r.attention && (
                      <Button size="small" href={href}>{r.kind === "review" ? "查看复查" : "查看跟进"}</Button>
                    )}
                    <Button
                      size="small"
                      className="triage-skip"
                      type="text"
                      onClick={() => toggle(g)}
                      icon={view === "later" ? <Undo2 size={14} /> : undefined}
                    >
                      {view === "later" ? "恢复提示" : "今天先略过"}
                    </Button>
                  </div>
                </article>
              );
            })}
            {visible.length > limit && (
              <Button block onClick={() => more(limit + 25)}>
                继续查看剩余 {visible.length - limit} 项
              </Button>
            )}
          </div>
          {trace !== undefined && <TraceDialog taskId={trace} close={() => inspect(undefined)} />}
        </Modal>
      )}
    </>
  );
}

export function Triage({ date, plan }: { date: string; plan: Planning | null }) {
  const { refresh, demo } = useWorkbench();
  const { data, error } = useApi(() => request<Checks>("/triage/"), [date]);
  if (error || (data && (data.today !== date || demo === undefined)))
    return (
      <button type="button" className="triage-trigger" onClick={refresh}>
        风险与提醒读取失败，重试
      </button>
    );
  if (!data || demo === undefined)
    return (
      <span className="triage-loading" role="status">
        正在读取提醒…
      </span>
    );
  const storageKey = "lab-workbench.triage.v1." + (demo ? "demo" : "daily");
  return <TriageList key={date + storageKey} checks={data} plan={plan} storageKey={storageKey} />;
}
