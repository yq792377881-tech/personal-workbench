import { Alert, App, Button, Input, Skeleton } from "antd";
import { Archive, CheckCircle2, Circle, Columns3, FolderOpen, Plus, Search, Star, Users } from "lucide-react";
import { useState } from "react";
import { useApi } from "../api";
import { deliveryGroupHref, getCollaboration, type Collaboration, type DeliveryGroup } from "../collaboration/api";
import { DeliveryCreate } from "../collaboration/DeliveryCreate";
import { DeliveryBoard } from "../collaboration/DeliveryBoard";
import { DirectoryPanel } from "../collaboration/PartyDirectory";
import { groupBy, isOpen, matchesFilter, ordered, stateLabel } from "../collaboration/model";
import { TaskDrawer } from "../components/TaskDrawer";
import { useWorkbench } from "../context";
import { MATTER_STATUS_LABELS, PRIORITY_LABELS, TASK_STATUS_LABELS } from "../labels";
import { navigate, useRoute } from "../router";
import { ProjectEditor, MilestoneEditor } from "./Editors";
import { getProjects, groupWork, saveProject, type Milestone, type Project } from "./model";
import "./projects.css";

function Work({ project, edit }: { project: Project; edit: () => void }) {
  const { today } = useWorkbench();
  const [view, select] = useState("tasks");
  const [task, create] = useState<number>();
  const { tasks, risks, followUps, logs, outcomes, sources } = groupWork(project.matters);
  const tabs = [
    ["tasks", "领域与行动", tasks.length],
    ["risks", "风险", risks.length],
    ["items", "跟进", followUps.length],
    ["logs", "日志", logs.length],
    ["outcomes", "成果", outcomes.length],
    ["sources", "来源", sources.reduce((n, row) => n + row.task.clues.length, 0)],
  ] as const;
  const empty = tabs.find(([key]) => key === view);
  return (
    <section className="project-paper">
      <div className="project-filters" role="group" aria-label="项目记录">
        {tabs.map(([key, title, count]) => (
          <button type="button" key={key} aria-pressed={key === view} onClick={() => select(key)}>
            {title} <span>{count}</span>
          </button>
        ))}
      </div>
      {view === "tasks" && (
        <>
          <div className="project-row">
            <small>
              已关联 {project.matters.length} 个领域 ·{" "}
              {tasks.filter(({ task }) => task.status !== "done").length} 条未完成行动
            </small>
            <Button type="link" size="small" onClick={edit}>
              关联领域
            </Button>
          </div>
          {!project.matters.length && (
            <p className="project-muted">关联已有领域或现场新建，查看相关待办、风险和成果。</p>
          )}
          {project.matters.map((m) => (
            <article key={m.id}>
              <div className="project-row">
                <a className="project-strong" href={"#/matters/" + m.id}>
                  {m.title}
                </a>
                <Button size="small" icon={<Plus size={14} />} onClick={() => create(m.id)}>
                  新建待办
                </Button>
              </div>
              <small>
                {MATTER_STATUS_LABELS[m.status]}
                {m.targetDate && " · 目标 " + m.targetDate}
                {m.riskOpen && <b className="project-warn"> · 有风险</b>}
              </small>
              {m.nextStep && <p>下一步　{m.nextStep}</p>}
              {m.tasks.map((t) => (
                <a className="project-task" key={t.id} href={"#/tasks?focus=" + t.id}>
                  {t.status === "done" ? <CheckCircle2 size={16} /> : <Circle size={16} />}
                  <span>{t.title}</span>
                  <small
                    className={
                      t.status !== "done" && t.dueDate && today && t.dueDate < today.date
                        ? "project-warn"
                        : ""
                    }
                  >
                    {TASK_STATUS_LABELS[t.status]} · {PRIORITY_LABELS[t.priority]}优先级
                    {t.dueDate && " · " + t.dueDate}
                  </small>
                </a>
              ))}
            </article>
          ))}
        </>
      )}
      {view !== "tasks" && empty && !empty[2] && (
        <p className="project-muted">关联领域暂无{empty[1]}记录。</p>
      )}
      {view === "risks" &&
        risks.map((m) => (
          <article key={m.id}>
            <a href={"#/matters/" + m.id}>{m.title}</a>
            <p className="project-warn">{m.risk || "已标记风险，待补充说明。"}</p>
          </article>
        ))}
      {view === "items" &&
        followUps.map(({ matter, item: i }) => (
          <article key={i.id}>
            <small>
              {matter.title} · {i.resolved ? "已结" : i.kind === "decision" ? "待决策" : "等反馈"}
            </small>
            <a
              className="project-strong"
              href={"#/attention?focus=" + i.id + (i.resolved ? "&view=history" : "")}
            >
              {i.title}
            </a>
            <p>
              {i.date && "跟进 " + i.date}
              {i.dueDate && "　截止 " + i.dueDate}
            </p>
            {i.conclusion && <p>{i.conclusion}</p>}
          </article>
        ))}
      {view === "logs" &&
        logs.map(({ matter, log }) => (
          <article key={log.id}>
            <a href={"#/logs?highlight=" + log.id}>
              {log.date} · {matter.title}
            </a>
            <p>{log.content}</p>
          </article>
        ))}
      {view === "outcomes" &&
        outcomes.map(({ matter, task: t }) => (
          <article key={t.id}>
            <small>{matter.title}</small>
            <a className="project-strong" href={"#/tasks?focus=" + t.id}>
              {t.title}
            </a>
            <p>{t.outcome?.result}</p>
            {t.outcome?.evidence && <p>依据　{t.outcome.evidence}</p>}
          </article>
        ))}
      {view === "sources" &&
        sources.map(({ matter, task: t }) => (
          <article key={t.id}>
            <small>{matter.title}</small>
            <a className="project-strong" href={"#/tasks?focus=" + t.id}>
              {t.title}
            </a>
            {t.clues.map((c) => (
              <blockquote key={c.id}>
                <small>
                  {c.source} · 第 {c.line} 行
                </small>
                <p>{c.quote}</p>
              </blockquote>
            ))}
          </article>
        ))}
      {task !== undefined && (
        <TaskDrawer open task={null} defaultMatterId={task} onClose={() => create(undefined)} />
      )}
    </section>
  );
}

export function ProjectsPage() {
  const { query } = useRoute();
  const { modal } = App.useApp();
  const { message, refresh } = useWorkbench();
  const { data, error } = useApi(getProjects, []);
  const collab = useApi(() => getCollaboration());
  const [resetQueue, reset] = useState(0);
  // 保存后先用服务端回传的清单填充深链，避免等待全量刷新时误报「未找到」。
  const [savedGroup, lastSave] = useState<{ prior: Collaboration; next: Collaboration }>();
  const collaboration = savedGroup && savedGroup.prior === collab.data ? savedGroup.next : collab.data;
  const deliveries = collaboration?.deliveries ?? [];
  const assigned = groupBy(ordered(deliveries.filter(isOpen)), "projectId");
  const directory = query.get("view") === "directory";
  const [creating, setCreating] = useState<{ group?: DeliveryGroup; projectId?: number; milestoneId?: number; partyIds?: number[] }>();
  const fromLink = query.get("create") === "delivery";
  const getId = (name: string) => query.has(name) ? Number(query.get(name)) : undefined;
  const groupId = getId("group");
  const deliveryId = getId("delivery");
  const library = !directory && (query.has("focus") || query.has("view"));
  const queue = deliveries.filter((row) => matchesFilter(row, "attention")).length;
  const issue = collab.error && (
    <Alert type="error" title={"交付清单暂时无法读取 · " + collab.error} action={<Button onClick={refresh}>重试</Button>} />
  );
  const [term, search] = useState("");
  const [editor, edit] = useState<Project | null>();
  const [milestone, plan] = useState<{ project: Project; original: Milestone | null }>();
  const [busy, setBusy] = useState(false);
  const [updated, setUpdated] = useState<Project>();
  const rows = data?.results ?? [];
  const all =
    updated && !rows.some((r) => r.id === updated.id && r.revision >= updated.revision)
      ? [updated, ...rows.filter((r) => r.id !== updated.id)]
      : rows;
  const focus = query.get("focus");
  const linked = all.find((p) => String(p.id) === focus);
  const view =
    linked?.archived || query.get("view") === "archived"
      ? "archived"
      : query.get("view") === "favorite"
        ? "favorite"
        : "active";
  const active = all.filter((p) => !p.archived);
  const views = {
    active: { label: "在办", rows: active },
    favorite: { label: "收藏", rows: active.filter((p) => p.favorite) },
    archived: { label: "归档", rows: all.filter((p) => p.archived) },
  };
  const filter = term.trim().toLowerCase();
  const list = views[view].rows
    .filter((p) =>
      [p.title, p.stage, p.deliverable, ...p.matters.map((m) => m.title)].some((t) =>
        t.toLowerCase().includes(filter),
      ),
    )
    .sort((a, b) => Number(b.favorite) - Number(a.favorite));
  const current = list.find((p) => p.id === linked?.id) ?? list[0];
  const open = current ? assigned.get(current.id)?.length ?? 0 : 0;
  const count = current?.milestones.filter((m) => m.done).length ?? 0;
  function close() {
    edit(undefined);
    plan(undefined);
  }
  function saved(p: Project) {
    close();
    search("");
    setUpdated(p);
    navigate("/projects", {
      focus: p.id,
      view: p.archived ? "archived" : view === "favorite" && p.favorite ? "favorite" : null,
    });
    refresh();
    message.success("项目已保存");
  }
  async function toggle(p: Project, key: "favorite" | "archived") {
    if (busy) return;
    setBusy(true);
    try {
      saved(await saveProject(p, { [key]: !p[key] }));
    } catch (err) {
      message.error(err instanceof Error ? err.message : "保存失败");
      refresh();
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="projects">
      <div className="project-row">
        <h1>项目管理</h1>
        <div className="project-controls">
          <Button icon={<Plus size={16} />} onClick={() => edit(null)}>新建项目</Button>
          <Button type="primary" icon={<Plus size={16} />} disabled={!data}
            onClick={() => setCreating({ projectId: library && current && !current.archived ? current.id : undefined })}>
            新建交付清单
          </Button>
        </div>
      </div>
      <div className="project-switch" role="group" aria-label="项目管理视图">
        <button type="button" aria-pressed={!directory && !library && !groupId && !deliveryId} onClick={() => {
          search("");
          reset((n) => n + 1);
          navigate("/projects");
        }}>
          待我处理 {collab.data && <span>{queue}</span>}
        </button>
        <button type="button" aria-pressed={library} onClick={() => { search(""); navigate("/projects", { view: "active" }); }}>
          项目列表 {data && <span>{active.length}</span>}
        </button>
        <button type="button" aria-pressed={directory} onClick={() => navigate("/projects", { view: "directory" })}>
          <Users size={16} aria-hidden /> 人员与群组
        </button>
        {(groupId || deliveryId) && <button type="button" aria-pressed="true" disabled>
          {deliveryId ? "交付详情" : "交付清单"}
        </button>}
      </div>
      {issue}
      {!library && error && <Alert type="error" title={"项目暂时无法读取 · " + error} action={<Button onClick={refresh}>重试</Button>} />}
      {directory ? (
        collaboration ? <DirectoryPanel key={query.get("tab")} data={collaboration}
          initialTab={query.get("tab") === "deleted" ? "deleted" : "all"}
          onCreate={data ? (partyIds) => setCreating({ partyIds }) : undefined} /> : !issue && <Skeleton active />
      ) : !library ? (
        collaboration ? <DeliveryBoard key={query.toString() + "/" + resetQueue} data={collaboration}
          groupId={groupId} deliveryId={deliveryId} edit={(group) => setCreating({ group })} /> : !issue && <Skeleton active />
      ) : error ? (
        <Alert type="error" title={error} action={<Button onClick={refresh}>重试</Button>} />
      ) : !data ? (
        <Skeleton active />
      ) : !all.length ? (
        <section className="project-paper project-empty">
          <FolderOpen size={32} />
          <h2>还没有项目</h2>
          <p>先写下交付物和完成条件，再按里程碑跟进各方交付。</p>
        </section>
      ) : (
        <div className="project-columns">
          <aside className="project-library project-paper">
            <Input
              aria-label="搜索项目"
              allowClear
              prefix={<Search size={16} />}
              placeholder="搜索项目、阶段或领域"
              value={term}
              onChange={(e) => search(e.target.value)}
            />
            <div className="project-filters" role="group" aria-label="项目筛选">
              {Object.entries(views).map(([key, group]) => (
                <button
                  type="button"
                  key={key}
                  aria-pressed={key === view}
                  onClick={() => {
                    search("");
                    navigate("/projects", { view: key });
                  }}
                >
                  {group.label} <span>{group.rows.length}</span>
                </button>
              ))}
            </div>
            <div className="project-picks">
              {list.map((p) => (
                <button
                  type="button"
                  key={p.id}
                  aria-current={p.id === current?.id ? "true" : undefined}
                  onClick={() =>
                    navigate("/projects", { focus: p.id, view: view === "active" ? null : view })
                  }
                >
                  <strong>
                    {p.favorite && <Star size={13} fill="currentColor" />}
                    {p.title}
                  </strong>
                  <small>
                    {p.stage} · {p.targetDate ?? "日期待定"}
                  </small>
                  {assigned.get(p.id)?.slice(0, 1).map((row) => (
                    <small className={row.isOverdue ? "project-warn" : ""} key={row.id}>
                      {stateLabel(row)} · {row.partyName} · {row.title}
                    </small>
                  ))}
                </button>
              ))}
            </div>
          </aside>
          {focus !== null && !linked && !filter ? (
            <Alert type="warning" title="未找到指定项目，请从列表重新选择。" />
          ) : !current ? (
            <p className="project-muted">没有符合条件的项目。</p>
          ) : (
            <div className="project-details">
              <section className="project-paper project-overview">
                <div className="project-row">
                  <small>
                    #{current.id}　{current.archived ? "已归档 · " : ""}
                    {current.stage}　{current.targetDate ? "目标 " + current.targetDate : "目标日期待定"}
                  </small>
                  <Button
                    type="text"
                    size="small"
                    disabled={busy}
                    aria-pressed={current.favorite}
                    icon={<Star size={15} fill={current.favorite ? "currentColor" : "none"} />}
                    onClick={() => void toggle(current, "favorite")}
                  >
                    {current.favorite ? "取消收藏" : "收藏"}
                  </Button>
                </div>
                <h2>{current.title}</h2>
                <div className="project-pair">
                  <div>
                    <small>交付物</small>
                    <p>{current.deliverable || "待补充"}</p>
                  </div>
                  <div>
                    <small>完成条件</small>
                    <p>{current.criterion || "待补充"}</p>
                  </div>
                </div>
                <div className="project-controls">
                  <Button type="primary" icon={<Columns3 size={15} />} href={"#/board?project=" + current.id}>
                    项目看板
                  </Button>
                  <Button href={"#/digest?project=" + current.id}>阶段汇报</Button>
                  <Button disabled={busy} onClick={() => edit(current)}>
                    编辑项目
                  </Button>
                  <Button
                    type="text"
                    icon={<Archive size={15} />}
                    disabled={busy || (!current.archived && !collaboration)}
                    onClick={() =>
                      modal.confirm({
                        centered: true,
                        title: current.archived ? "恢复这个项目？" : "将项目归档？",
                        content: !current.archived && open
                          ? "还有 " + open + " 项交付未关闭。归档后仍可在跨项目列表中跟进，关联领域和行动会保留。"
                          : "关联领域、行动和交付会保留。",
                        okText: current.archived ? "确认恢复" : "确认归档",
                        cancelText: "取消",
                        onOk: () => toggle(current, "archived"),
                      })
                    }
                  >
                    {current.archived ? "恢复项目" : "归档项目"}
                  </Button>
                </div>
              </section>
              {!!collab.data?.deliveries?.some((row) => row.projectId === current.id) && (
                <DeliveryBoard key={current.id} data={collab.data} projectId={current.id} edit={(group) => setCreating({ group })} />
              )}
              <section className="project-paper">
                <div className="project-row">
                  <h3>
                    里程碑{" "}
                    <small>
                      {count} / {current.milestones.length} 已完成
                    </small>
                  </h3>
                  <Button
                    type="link"
                    size="small"
                    disabled={current.milestones.length >= 100 || busy}
                    onClick={() => plan({ project: current, original: null })}
                  >
                    新增里程碑
                  </Button>
                </div>
                {!current.milestones.length && (
                  <p className="project-muted">还没有里程碑，可记录阶段目标与实际结果。</p>
                )}
                {current.milestones.map((m) => (
                  <article key={m.id}>
                    <div className="project-row">
                      <strong>
                        {m.done ? <CheckCircle2 size={16} /> : <Circle size={16} />} {m.title}
                      </strong>
                      <div className="project-controls">
                        {!current.archived && <Button size="small" disabled={busy}
                          onClick={() => setCreating({ projectId: current.id, milestoneId: m.id })}>交办</Button>}
                        <Button type="link" size="small" disabled={busy} onClick={() => plan({ project: current, original: m })}>
                          编辑里程碑
                        </Button>
                      </div>
                    </div>
                    <small>
                      {m.done ? "已完成" : "待完成"} · {m.date || "日期待定"}
                    </small>
                    {collab.data?.groups?.filter((g) => g.milestoneId === m.id).map((group) => (
                      <p key={group.id}><a href={"#/projects?group=" + group.id}>交付清单 · {group.title}</a></p>
                    ))}
                    {m.criterion && <p>完成条件　{m.criterion}</p>}
                    {m.result && <p>实际结果　{m.result}</p>}
                  </article>
                ))}
              </section>
              <Work project={current} key={current.id} edit={() => edit(current)} />
            </div>
          )}
        </div>
      )}
      {editor !== undefined && (
        <ProjectEditor
          project={editor}
          stages={[...new Set(["筹备", "推进", "验收", "完成", ...all.map((p) => p.stage)])]}
          close={close}
          saved={saved}
        />
      )}
      {milestone && <MilestoneEditor {...milestone} close={close} saved={saved}
        linkedGroups={collab.data?.groups?.filter((g) => g.milestoneId === milestone.original?.id).length} />}
      {(creating || fromLink) && data && (
        <DeliveryCreate projects={all} group={creating?.group}
          initialPartyIds={creating?.partyIds}
          initialProjectId={fromLink ? getId("focus") : creating?.projectId}
          initialMilestoneId={fromLink ? getId("milestone") : creating?.milestoneId}
          initialMatterId={fromLink ? getId("matter") : undefined} initialGoalId={fromLink ? getId("goal") : undefined}
          onClose={() => {
            setCreating(undefined);
            if (fromLink) {
              const goal = getId("goal"), matter = getId("matter"), project = getId("focus");
              window.location.replace(goal ? "#/goals?focus=" + goal : matter ? "#/matters/" + matter
                : project ? "#/projects?focus=" + project : "#/projects");
            }
          }}
          onSaved={(group, savedRows) => {
            if (collab.data) {
              const prior = collab.data;
              const next = {
                ...prior,
                groups: [group, ...prior.groups.filter((item) => item.id !== group.id)],
                deliveries: [...savedRows, ...prior.deliveries.filter((item) => item.groupId !== group.id)],
              };
              lastSave({ prior, next });
            }
            setCreating(undefined);
            message.success(creating?.group ? "交付清单已保存" : "已创建交付清单");
            if (fromLink) window.location.replace(deliveryGroupHref(group.id));
            else navigate("/projects", { group: group.id });
            refresh();
          }}
        />
      )}
    </div>
  );
}
