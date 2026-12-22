import { Button, Skeleton } from "antd";
import {
  ArrowRight, ChevronDown, ChevronRight, ClipboardList, FolderKanban, ListTree, Target,
} from "lucide-react";
import { useState, type ReactNode } from "react";
import { createDeliveryHref, deliveryGroupHref, deliveryHref } from "../collaboration/api";
import { stateLabel } from "../collaboration/model";
import { motionEnabled } from "../island/motion";
import { homeLists, shortDate, type HomeLine, type HomeList, type HomeOverview } from "./progressModel";
import "./homeProgress.css";

type Load = { error: boolean; loading: boolean; retry: () => void };
type Planning = { risks: HomeLine[]; goals: HomeLine[] };

function jumpTo(id: string) {
  const section = document.getElementById(id);
  section?.focus({ preventScroll: true });
  section?.scrollIntoView({ block: "start", behavior: motionEnabled() ? "smooth" : "instant" });
}

export function ProgressLinks({ overview, projects, planning }: {
  overview: HomeOverview | null;
  projects: HomeLine[];
  planning: Planning | null;
}) {
  const lists = overview?.lists.length ?? 0;
  const count = overview?.lists.reduce((n, list) => n + list.actionCount, 0) ?? 0;
  const deadlines = projects.filter((p) => p.actionable).length;
  const checks = planning && planning.risks.length + planning.goals.filter((g) => g.actionable).length;
  if (!lists && !projects.length && !checks && !planning?.goals.length) return null;
  return (
    <div className="hp-links" role="group" aria-label="项目和规划跟进">
      {lists > 0 && (
        <button onClick={() => jumpTo("home-projects")} title={"最新清单 · " + overview?.lists[0].title}>
          未结清单 <b>{lists}</b>{count > 0 && <span>· {count} 份待处理</span>}
        </button>
      )}
      {!!projects.length && (deadlines > 0 || !lists) && (
        <button onClick={() => jumpTo("home-milestones")}>
          {deadlines ? "节点到期" : "在办项目"} <b>{deadlines || projects.length}</b>
        </button>
      )}
      {planning && (checks || planning.goals.length > 0) ? (
        <button onClick={() => jumpTo("home-planning")}>
          {checks ? "规划待跟进" : "周期目标"} <b>{checks || planning.goals.length}</b>
        </button>
      ) : null}
    </div>
  );
}

function Rows<T>({ items, limit, unit, label, row }: {
  items: T[];
  limit: number;
  unit: string;
  label: string;
  row: (item: T) => ReactNode;
}) {
  const [expanded, toggle] = useState(false);
  return (
    <div className="hp-rows">
      {(expanded ? items : items.slice(0, limit)).map(row)}
      {items.length > limit && (
        <button className="hp-more" aria-expanded={expanded} onClick={() => toggle(!expanded)}>
          {expanded ? "收起" + label : "再看 " + (items.length - limit) + " " + unit + label}<ChevronDown size={14} />
        </button>
      )}
    </div>
  );
}

function line(item: HomeLine) {
  return (
    <a className="hp-line" key={item.key} href={item.href} data-tone={item.tone}>
      <div>
        <strong>{item.title}</strong>
        {item.detail && <small>{item.detail}</small>}
      </div>
      <span className="hp-state">{item.label}</span>
      <ChevronRight size={15} />
    </a>
  );
}

function LoadNotice({ state, label }: { state: Load; label: string }) {
  if (state.error) return (
    <div role="alert" className="hp-notice">
      暂时无法读取{label} <Button type="link" size="small" onClick={state.retry}>重试</Button>
    </div>
  );
  return state.loading ? <Skeleton active title={false} paragraph={{ rows: 1 }} /> : null;
}

function ListRow({ list, today }: { list: HomeList; today: string }) {
  const { next, total, accepted, received } = list;
  const label = next.isOverdue || next.status === "review" ? stateLabel(next)
    : next.isTentativeDue ? "核对期限" : next.status === "draft" ? "待下发"
    : next.isDueToday ? "今日到期" : next.isFollowUpDue ? "需跟进" : stateLabel(next);
  const tone = next.isOverdue ? "danger" : next.status === "review" ? "accent"
    : list.actionCount ? "warn" : "muted";
  const hints = [
    list.projectTitle, list.overdue && list.overdue + " 份逾期", list.review && list.review + " 份待核对",
    list.draft && list.draft + " 份待下发", list.dueToday && list.dueToday + " 份今天到期",
    list.followUp && list.followUp + " 份需跟进", list.returned && list.returned + " 份待补交",
  ].filter(Boolean);
  const deadline = next.dueDate && (next.dueTentative ? "暂定 " : "截止 ") +
    shortDate(next.dueDate, today) + (next.dueTime ? " " + next.dueTime.slice(0, 5) : "");
  const timing = [next.status !== "review" && deadline,
    next.followUpDate && "跟进 " + shortDate(next.followUpDate, today)].filter(Boolean).join(" · ");
  return (
    <article className="hp-list" data-tone={tone}>
      <a className="hp-group" href={deliveryGroupHref(list.id)}>
        <div>
          <strong>{list.title}</strong>
          {!!hints.length && <small>{hints.join(" · ")}</small>}
        </div>
        <div className="hp-progress">
          <span>已收 {received}/{total}　通过 {accepted}/{total}</span>
          <span className="hp-meter" aria-hidden="true">
            <i style={{ width: (100 * received / total) + "%" }} />
            <i style={{ width: (100 * accepted / total) + "%" }} />
          </span>
        </div>
        <ChevronRight size={15} />
      </a>
      <a className="hp-next" href={deliveryHref(next.id)}>
        <span className="hp-state">{label}</span>
        <span>{next.partyName}{next.title !== list.title && " · " + next.title}</span>
        {timing && <small>{timing}</small>}
        <ChevronRight size={14} />
      </a>
    </article>
  );
}

export function ProjectProgress({ overview, projects, state }: {
  overview: HomeOverview | null;
  projects: HomeLine[];
  state: Load;
}) {
  const lists = homeLists(overview?.lists ?? []);
  const count = lists.reduce((n, list) => n + list.actionCount, 0);
  return (
    <section className="folio hp-card" id="home-projects" aria-label="项目与交付" tabIndex={-1}>
      <div className="folio-head">
        <h2><FolderKanban size={19} />项目与交付</h2>
        <a className="more" href="#/projects">项目管理 <ArrowRight size={14} /></a>
      </div>
      <LoadNotice state={state} label="项目与交付" />
      {overview && (
        <>
          <div className="hp-subhead">
            <h3>未结清单 <em>{lists.length}</em></h3>
            {count > 0 && <span>{count} 份待处理</span>}
            <a href={createDeliveryHref()}><ClipboardList size={14} />新建清单</a>
          </div>
          {lists.length ? (
            <Rows items={lists} limit={3} unit="张" label="清单"
              row={(list) => <ListRow key={list.id} list={list} today={overview.today} />} />
          ) : <p className="hp-notice">暂无未结清单</p>}
          {!!projects.length && (
            <div id="home-milestones" tabIndex={-1} aria-label="项目节点" role="group">
              <div className="hp-subhead">
                <h3>项目节点 <em>{projects.length}</em></h3>
              </div>
              <Rows items={projects} limit={2} unit="个" label="项目" row={line} />
            </div>
          )}
        </>
      )}
    </section>
  );
}

export function PlanningProgress({ planning, plan, goals }: {
  planning: Planning;
  plan: Load;
  goals: Load;
}) {
  return (
    <section className="folio hp-card" id="home-planning" aria-label="规划与目标" tabIndex={-1}>
      <div className="folio-head">
        <h2><Target size={19} />规划与目标</h2>
        <a className="more" href="#/plan">查看规划 <ArrowRight size={14} /></a>
      </div>
      <LoadNotice state={plan} label="规划" />
      {!!planning.risks.length && (
        <>
          <div className="hp-subhead"><h3>排程跟进 <em>{planning.risks.length}</em></h3></div>
          <Rows items={planning.risks} limit={3} unit="项" label="排程" row={line} />
        </>
      )}
      <div className="hp-subhead">
        <h3>周期目标 {!goals.loading && !goals.error && <em>{planning.goals.length}</em>}</h3>
        <a href="#/goals">管理目标 <ArrowRight size={14} /></a>
      </div>
      <LoadNotice state={goals} label="目标" />
      {planning.goals.length ? <Rows items={planning.goals} limit={2} unit="个" label="目标" row={line} />
        : !goals.error && !goals.loading && <p className="hp-notice">暂无推进中的周期目标</p>}
    </section>
  );
}

export function MatterProgress({ matters }: { matters: HomeLine[] }) {
  return (
    <section className="folio hp-card" aria-label="领域进展">
      <div className="folio-head">
        <h2><ListTree size={19} />领域进展 <em>{matters.length}</em></h2>
        <a className="more" href="#/worklines">查看工作线 <ArrowRight size={14} /></a>
      </div>
      {matters.length ? <Rows items={matters} limit={4} unit="个" label="领域" row={line} />
        : <p className="hp-notice">暂无在用的工作领域。<a href="#/matters">管理领域</a></p>}
    </section>
  );
}
