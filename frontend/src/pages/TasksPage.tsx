import { Button, Checkbox, Popconfirm, Select, Space, Table, Tabs } from "antd";
import type { TableColumnsType } from "antd";
import { useEffect, useState } from "react";
import { api, useApi } from "../api";
import { TaskDrawer } from "../components/TaskDrawer";
import { useWorkbench } from "../context";
import { describeDueDate } from "../format";
import { MatterTag, NumberMark, PriorityTag, REPEAT_LABELS } from "../labels";
import { navigate, type Route } from "../router";
import type { Priority, Repeat, Task, TaskFilter } from "../types";

const TAB_ITEMS = [
  { key: "active", label: "未完成" },
  { key: "overdue", label: "逾期" },
  { key: "today", label: "今天" },
  { key: "week", label: "本周" },
  { key: "done", label: "已完成" },
  { key: "all", label: "全部" },
];

export function TasksPage({ route }: { route: Route }) {
  const { refresh, message } = useWorkbench();
  const filter = ((route.query.get("filter") as TaskFilter) || "active") as TaskFilter;
  const highlight = Number(route.query.get("highlight") || 0) || null;
  const [matterFilter, setMatterFilter] = useState<number>(0);
  const [drawer, setDrawer] = useState<{ open: boolean; task: Task | null }>({ open: false, task: null });

  const tasksState = useApi(() => api.tasks.list(filter, matterFilter || undefined), [filter, matterFilter]);
  const mattersState = useApi(() => api.matters.list("all"), []);
  const tasks = tasksState.data?.results ?? [];

  useEffect(() => {
    if (!highlight || tasks.length === 0) {
      return;
    }
    const row = document.querySelector(`[data-row-key="${highlight}"]`);
    row?.scrollIntoView({ block: "center", behavior: "smooth" });
  }, [highlight, tasks.length]);

  const matterOptions = [
    { value: 0, label: "全部事项" },
    ...(mattersState.data?.results ?? []).map((matter) => ({
      value: matter.id,
      label: `#${matter.number} ${matter.title}`,
    })),
  ];

  async function toggle(task: Task) {
    try {
      await api.tasks.update(task.id, { status: task.status === "done" ? "todo" : "done" });
      refresh();
    } catch (error) {
      message.error(error instanceof Error ? error.message : "操作失败");
    }
  }

  async function remove(task: Task) {
    try {
      await api.tasks.remove(task.id);
      refresh();
      message.success("已删除");
    } catch (error) {
      message.error(error instanceof Error ? error.message : "删除失败");
    }
  }

  const columns: TableColumnsType<Task> = [
    {
      title: "",
      key: "done",
      width: 44,
      render: (_, task) => (
        <Checkbox checked={task.status === "done"} onChange={() => void toggle(task)} aria-label={`完成 ${task.title}`} />
      ),
    },
    {
      title: "标题",
      dataIndex: "title",
      render: (_, task) => (
        <button type="button" className="task-link" onClick={() => setDrawer({ open: true, task })}>
          <NumberMark id={task.number} before /> {task.title}
        </button>
      ),
    },
    {
      title: "事项",
      key: "matter",
      width: 200,
      render: (_, task) => <MatterTag matter={task.matter} />,
    },
    {
      title: "优先级",
      dataIndex: "priority",
      width: 78,
      render: (value: Priority) => <PriorityTag priority={value} />,
    },
    {
      title: "截止",
      dataIndex: "dueDate",
      width: 160,
      render: (value: string | null) => {
        const due = describeDueDate(value);
        if (!due) {
          return <span className="num">—</span>;
        }
        return taskOverdue(due) ? <span className="due-overdue">{due.text}</span> : <span>{due.text}</span>;
      },
    },
    {
      title: "重复",
      dataIndex: "repeat",
      width: 80,
      render: (value: Repeat) => (value === "none" ? <span className="num">—</span> : <span>{REPEAT_LABELS[value]}</span>),
    },
    {
      title: "",
      key: "actions",
      width: 170,
      render: (_, task) => (
        <Space size={0}>
          {task.status === "done" && (
            <Button size="small" type="link" onClick={() => void toggle(task)}>
              取消完成
            </Button>
          )}
          <Button size="small" type="link" onClick={() => setDrawer({ open: true, task })}>
            编辑
          </Button>
          <Popconfirm
            title="删除这条待办？"
            onConfirm={() => void remove(task)}
            okText="删除"
            cancelText="取消"
            okButtonProps={{ danger: true }}
          >
            <Button size="small" type="link" danger>
              删除
            </Button>
          </Popconfirm>
        </Space>
      ),
    },
  ];

  return (
    <div>
      <div className="page-head">
        <h1 className="page-title">待办</h1>
        <span className="page-note">按截止日排，没有截止日的在最后</span>
      </div>

      <div className="tabs-row">
        <Tabs
          activeKey={filter}
          items={TAB_ITEMS}
          onChange={(key) => navigate("/tasks", { filter: key })}
        />
        <Space>
          <Select
            value={matterFilter}
            options={matterOptions}
            style={{ width: 190 }}
            onChange={(value: number) => setMatterFilter(value)}
            showSearch
            optionFilterProp="label"
          />
          <Button type="primary" onClick={() => setDrawer({ open: true, task: null })}>
            新建待办
          </Button>
        </Space>
      </div>

      <div className="card table-card">
        <Table<Task>
          rowKey="id"
          columns={columns}
          dataSource={tasks}
          pagination={false}
          loading={tasksState.data === null}
          size="small"
          rowClassName={(task) => (task.id === highlight ? "row-highlight" : "")}
        />
      </div>

      <TaskDrawer
        open={drawer.open}
        task={drawer.task}
        onClose={() => setDrawer({ open: false, task: null })}
      />
    </div>
  );
}

function taskOverdue(due: ReturnType<typeof describeDueDate>): boolean {
  return Boolean(due?.overdue);
}
