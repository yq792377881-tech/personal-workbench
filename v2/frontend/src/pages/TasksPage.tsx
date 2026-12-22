import {AgentAction} from "../island/AgentAction";
import {announceIsland} from "../island/motion";
import { Alert, Button, Checkbox, Modal, Grid, Popconfirm, Select, Space, Table, Tabs } from "antd";
import type { TableColumnsType } from "antd";
import { useEffect, useState } from "react";
import { api, ApiError, useApi } from "../api";
import { SequenceFilter, SequenceNote } from "../dependencies/TaskSequence";
import { isBlocked, cannotReopen, dependencyGroups } from "../dependencies/model";
import { TaskDrawer } from "../components/TaskDrawer";
import { ResumeWork } from "../components/ResumeWork";
import { useWorkbench } from "../context";
import { useQuickEdit } from "../quickEdit/useQuickEdit";
import { MatterTag, NumberMark, REPEAT_LABELS } from "../labels";
import { navigate, type Route } from "../router";
import type { Repeat, Task, TaskFilter } from "../types";

const TAB_ITEMS = [
  { key: "active", label: "未完成" },
  { key: "overdue", label: "逾期" },
  { key: "today", label: "今天" },
  { key: "week", label: "本周" },
  { key: "done", label: "已完成" },
  { key: "all", label: "全部" },
];

function FocusedTask({ id, close, links }: { id: string; close: () => void; links: boolean }) {
  const [attempt, retry] = useState(0);
  const [task, setTask] = useState<Task>();
  const [error, setError] = useState("");
  const valid = /^[1-9]\d*$/.test(id) && Number.isSafeInteger(Number(id));
  useEffect(() => {
    if (!valid) return;
    let active = true;
    setError("");
    api.tasks.get(Number(id)).then(
      (value) => {
        if (active) setTask(value);
      },
      (reason) => {
        if (!active) return;
        setError(
          reason instanceof ApiError && reason.status === 404
            ? "这条待办已删除或不存在。"
            : "暂时无法读取待办。",
        );
      },
    );
    return () => {
      active = false;
    };
  }, [id, valid, attempt]);

  if (task)
    return <TaskDrawer open task={task} showEvidence={!links} showDependencies={links} onClose={close} />;
  return (
    <Modal open centered footer={null} onCancel={close} title="查看待办" width={520}>
      {!valid ? (
        <Alert type="error" title="待办编号无效。" />
      ) : error ? (
        <Alert type="error" title={error} action={<Button onClick={() => retry(attempt + 1)}>重试</Button>} />
      ) : (
        <span role="status">正在读取待办…</span>
      )}
    </Modal>
  );
}

export function TasksPage({ route }: { route: Route }) {
  const { refresh, message, outcome } = useWorkbench();
  const filter = ((route.query.get("filter") as TaskFilter) || "active") as TaskFilter;
  const highlight = Number(route.query.get("highlight") || 0) || null;
  const focus = route.query.get("focus");
  const rawMatter = route.query.get("matter");
  const matterFilter =
    rawMatter === "none"
      ? -1
      : rawMatter && /^[1-9]\d*$/.test(rawMatter) && Number.isSafeInteger(Number(rawMatter))
        ? Number(rawMatter)
        : 0;
  const [drawer, setDrawer] = useState<{ open: boolean; task: Task | null }>({ open: false, task: null });

  useEffect(() => {
    // 从正在编辑的待办跳到关联项后，返回列表不再弹出旧的编辑框。
    if (focus !== null) setDrawer({ open: false, task: null });
  }, [focus]);

  const tasksState = useApi(() => api.tasks.list(filter), [filter]);
  const mattersState = useApi(() => api.matters.list("all"), []);
  const mobile = !Grid.useBreakpoint().md;
  const inScope = (tasksState.data?.results ?? []).filter(
    (t) => !matterFilter || (t.matter?.id ?? -1) === matterFilter,
  );

  const groups = dependencyGroups(inScope);
  const mode = route.query.get("dependency");
  const view =
    filter !== "done" && (mode === "blocked" || mode === "upstream" || mode === "ready") ? mode : "all";
  const dependency = view === "all" ? null : view;
  const tasks = groups[view];
  const multi = useQuickEdit(tasks, JSON.stringify([filter, matterFilter, view]));
  const analysis=multi.picking?tasks.filter(multi.selected):tasks;
  function link(id: number) {
    const query = new URLSearchParams(route.query);
    query.set("focus", String(id));
    query.set("links", "1");
    return "#/tasks?" + query;
  }

  useEffect(() => {
    if (!highlight || tasks.length === 0) {
      return;
    }
    const row = document.querySelector(`[data-row-key="${highlight}"]`);
    row?.scrollIntoView({ block: "center", behavior: "smooth" });
  }, [highlight, tasks.length]);

  const matterOptions = [
    { value: 0, label: "全部领域" },
    { value: -1, label: "未归属领域" },
    ...(mattersState.data?.results ?? []).map((matter) => ({
      value: matter.id,
      label: `#${matter.number} ${matter.title}`,
    })),
  ];

  async function toggle(task: Task) {
    try {
      const saved = await api.tasks.update(task.id, { status: task.status === "done" ? "todo" : "done" });
      const key = "finished-" + task.id;
      if(saved.status==="done")announceIsland("待办已完成");
      if (saved.status === "done")
        message.success({
          key,
          duration: 7,
          content: (
            <span>
              待办已完成{" "}
              <Button
                type="link"
                size="small"
                onClick={() => {
                  message.destroy(key);
                  outcome?.(saved);
                }}
              >
                记录成果
              </Button>
            </span>
          ),
        });
      else message.destroy(key);
      refresh();
    } catch (error) {
      message.error(error instanceof Error ? error.message : "操作失败");
    }
  }

  async function remove(task: Task) {
    try {
      await api.tasks.remove(task.id);
      refresh();
      message.success(
        <span>
          待办已移入回收站　<a href="#/safety">查看回收站</a>
        </span>,
        5,
      );
    } catch (error) {
      message.error(error instanceof Error ? error.message : "删除失败");
    }
  }

  const columns: TableColumnsType<Task> = [
    {
      title: "",
      key: "done",
      width: 44,
      render: (_, task) =>
        multi.picking ? (
          multi.pick(task)
        ) : (
          <Checkbox
            checked={task.status === "done"}
            disabled={multi.saving || isBlocked(task) || cannotReopen(task)}
            onChange={() => void toggle(task)}
            aria-label={`完成 ${task.title}`}
          />
        ),
    },
    {
      title: "标题",
      dataIndex: "title",
      render: (_, task) => (
        <>
          <button
            type="button"
            className="task-link"
            onClick={() =>
              multi.picking && task.status !== "done" ? multi.toggle(task) : setDrawer({ open: true, task })
            }
          >
            <NumberMark id={task.number} before /> {task.title}
          </button>
          {task.plannedDate && <small style={{display:"block",color:"var(--ink-2)"}}>执行日 {task.plannedDate}</small>}
          <div className="compact-task">
            {multi.quick(task, "priority")}
            {multi.quick(task, "date")}
            {task.repeat !== "none" && REPEAT_LABELS[task.repeat]}
            {task.status === "done" ? <MatterTag matter={task.matter} /> : multi.quick(task, "matter")}
          </div>
          {task.status === "done" && (
            <Button type="link" size="small" onClick={() => outcome?.(task)}>
              成果
            </Button>
          )}
          <SequenceNote task={task} link={link} />
        </>
      ),
    },
    {
      title: "领域",
      responsive: ["xl"],
      key: "matter",
      width: 155,
      render: (_, task) =>
        task.status === "done" ? <MatterTag matter={task.matter} /> : multi.quick(task, "matter"),
    },
    {
      title: "优先级",
      responsive: ["xl"],
      dataIndex: "priority",
      width: 70,
      render: (_, task) => multi.quick(task, "priority"),
    },
    {
      title: "截止",
      responsive: ["xl"],
      dataIndex: "dueDate",
      width: 174,
      render: (_, task) => multi.quick(task, "date"),
    },
    {
      title: "重复",
      responsive: ["xl"],
      dataIndex: "repeat",
      width: 66,
      render: (value: Repeat) =>
        value === "none" ? <span className="num">—</span> : <span>{REPEAT_LABELS[value]}</span>,
    },
    {
      title: "",
      key: "actions",
      width: mobile ? 95 : 195,
      render: (_, task) =>
        multi.picking ? null : (
          <Space size={0} className="task-actions">
            {task.status !== "done" && <ResumeWork taskId={task.id} blocked={isBlocked(task)} />}
            {task.status === "done" && (
              <Button
                size="small"
                type="link"
                disabled={cannotReopen(task)}
                onClick={() => void toggle(task)}
              >
                取消完成
              </Button>
            )}
            <Button size="small" type="link" onClick={() => setDrawer({ open: true, task })}>
              编辑
            </Button>
            {task.dependents?.length ? (
              <Button
                size="small"
                type="link"
                title="仍被后续待办引用，需先解除关系才能删除"
                href={link(task.id)}
              >
                后续
              </Button>
            ) : (
              <Popconfirm
                title="将待办移入回收站？"
                description="原排期会释放。恢复时若时段已被占用，需重新排期。"
                onConfirm={() => void remove(task)}
                okText="移入回收站"
                cancelText="取消"
                okButtonProps={{ danger: true }}
              >
                <Button size="small" type="link" danger>
                  删除
                </Button>
              </Popconfirm>
            )}
          </Space>
        ),
    },
  ];

  return (
    <div>
      <div className="page-head qe-task-head">
        <h1 className="page-title">待办</h1>
        <span className="page-note">记录自己要做的具体行动。点击截止日、优先级或领域可直接修改。</span>
        <AgentAction label={multi.picking?"分析所选待办":"Agent 分析清单"} disabled={!analysis.length} request={()=>({
           title:"分析待办清单",text:analysis.map(t=>["#"+t.number,t.title, t.matter?.title, t.status==="done"?"已完成":"未完成", "优先级 "+t.priority, t.dueDate&&"截止 "+t.dueDate,t.plannedDate&&"执行 "+t.plannedDate, isBlocked(t)&&"前置未完成"].filter(Boolean).join(" · ")).join("\n"),
           instruction:"按截止日、优先级与阻塞情况总结，指出优先处理的行动和理由，不推断未知状态。"
          })}/>
          {multi.start}
      </div>

      <div className="tabs-row">
        <Tabs
          activeKey={filter}
          items={TAB_ITEMS}
          onChange={(key) => navigate("/tasks", { filter: key, matter: rawMatter })}
        />
        <Space>
          <Select
            value={matterFilter}
            options={matterOptions}
            style={{ width: 190 }}
            aria-label="按领域筛选待办"
            onChange={(value: number) =>
              navigate("/tasks", { filter, dependency, matter: value === -1 ? "none" : value || null })
            }
            showSearch={{ optionFilterProp: "label" }}
          />
        </Space>
      </div>

      {tasksState.error ? (
        <Alert type="error" title="待办读取失败" action={<Button onClick={refresh}>重试</Button>} />
      ) : (
        <div className="card table-card task-list">
          {filter !== "done" && tasksState.data && (
            <SequenceFilter
              groups={groups}
              view={view}
              change={(next) =>
                navigate("/tasks", { filter, matter: rawMatter, dependency: next === "all" ? null : next })
              }
            />
          )}
          {multi.bar}
          <Table<Task>
            rowKey="id"
            locale={{
              emptyText: view === "blocked" ? "当前范围内没有等待前置的待办" : "当前范围内没有符合条件的待办",
            }}
            columns={multi.picking ? columns.filter((c) => c.key !== "actions") : columns}
            dataSource={tasks}
            pagination={false}
            loading={tasksState.data === null}
            size="small"
            rowClassName={(task) =>
              multi.selected(task) ? "qe-selected" : task.id === highlight ? "row-highlight" : ""
            }
          />
        </div>
      )}

      {multi.dialog}
      {focus !== null ? (
        <FocusedTask
          key={focus + (route.query.get("links") === "1" ? "-links" : "")}
          id={focus}
          links={route.query.get("links") === "1"}
          close={() => {
            setDrawer({ open: false, task: null });
            navigate("/tasks", {
              filter: route.query.get("filter"),
              highlight,
              matter: rawMatter,
              dependency,
            });
          }}
        />
      ) : (
        <TaskDrawer
          open={drawer.open}
          task={drawer.task}
          defaultMatterId={matterFilter > 0 ? matterFilter : null}
          onClose={() => setDrawer({ open: false, task: null })}
        />
      )}
    </div>
  );
}
