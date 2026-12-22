import { Button, Popconfirm, Space, Table, Tabs, Tooltip } from "antd";
import type { TableColumnsType } from "antd";
import { AlertTriangle } from "lucide-react";
import { useState } from "react";
import { api, useApi } from "../api";
import { MatterDrawer } from "../components/MatterDrawer";
import { useWorkbench } from "../context";
import { describeDueDate, describeTime } from "../format";
import { MatterStatusTag, NumberMark, PriorityTag } from "../labels";
import { navigate, type Route } from "../router";
import type { Matter, MatterFilter, Priority } from "../types";

const TAB_ITEMS = [
  { key: "active", label: "进行中" },
  { key: "not_started", label: "待启动" },
  { key: "done", label: "已完成" },
  { key: "parked", label: "搁置" },
  { key: "all", label: "全部" },
];

function TargetDate({ value }: { value: string | null }) {
  const target = describeDueDate(value);
  if (!target) {
    return <span className="num">—</span>;
  }
  return target.overdue ? <span className="due-overdue">{target.text}</span> : <span>{target.text}</span>;
}

export function MattersPage({ route }: { route: Route }) {
  const { refresh, message } = useWorkbench();
  const status = ((route.query.get("status") as MatterFilter) || "active") as MatterFilter;
  const [drawer, setDrawer] = useState<{ open: boolean; matter: Matter | null }>({ open: false, matter: null });

  const mattersState = useApi(() => api.matters.list(status), [status]);
  const matters = mattersState.data?.results ?? [];

  async function remove(matter: Matter) {
    try {
      await api.matters.remove(matter.id);
      refresh();
      message.success("已删除，下面的日志和待办已改为不归属");
    } catch (error) {
      message.error(error instanceof Error ? error.message : "删除失败");
    }
  }

  const columns: TableColumnsType<Matter> = [
    {
      title: "标题",
      dataIndex: "title",
      render: (_, matter) => (
        <button type="button" className="task-link" onClick={() => navigate(`/matters/${matter.id}`)}>
          {matter.title}
          <NumberMark id={matter.number} />
        </button>
      ),
    },
    {
      title: "状态",
      dataIndex: "status",
      width: 96,
      render: (_, matter) => <MatterStatusTag status={matter.status} />,
    },
    {
      title: "优先级",
      dataIndex: "priority",
      width: 78,
      render: (value: Priority) => <PriorityTag priority={value} />,
    },
    {
      title: "目标日期",
      dataIndex: "targetDate",
      width: 150,
      render: (value: string | null) => <TargetDate value={value} />,
    },
    {
      title: "下一步",
      dataIndex: "nextStep",
      render: (value: string) => (value ? <span>{value}</span> : <span className="num">—</span>),
    },
    {
      title: "风险",
      key: "risk",
      width: 56,
      render: (_, matter) =>
        matter.riskOpen ? (
          <Tooltip title={matter.risk}>
            <AlertTriangle size={15} className="risk-flag" aria-label="有未解决的风险" />
          </Tooltip>
        ) : null,
    },
    {
      title: "更新时间",
      dataIndex: "updatedAt",
      width: 130,
      render: (value: string) => <span className="num">{describeTime(value)}</span>,
    },
    {
      title: "",
      key: "actions",
      width: 120,
      render: (_, matter) => (
        <Space size={0} onClick={(event) => event.stopPropagation()}>
          <Button size="small" type="link" onClick={() => setDrawer({ open: true, matter })}>
            编辑
          </Button>
          <Popconfirm
            title="删除这个事项？"
            description="下面的日志和待办不会跟着删，只变成不归属事项。"
            onConfirm={() => void remove(matter)}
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
        <h1 className="page-title">事项</h1>
        <span className="page-note">一件要持续推进的事</span>
      </div>

      <div className="tabs-row">
        <Tabs
          activeKey={status}
          items={TAB_ITEMS}
          onChange={(key) => navigate("/matters", { status: key })}
        />
        <Button type="primary" onClick={() => setDrawer({ open: true, matter: null })}>
          新建事项
        </Button>
      </div>

      <div className="card table-card">
        <Table<Matter>
          rowKey="id"
          columns={columns}
          dataSource={matters}
          pagination={false}
          loading={mattersState.data === null}
          size="small"
        />
      </div>

      <MatterDrawer open={drawer.open} matter={drawer.matter} onClose={() => setDrawer({ open: false, matter: null })} />
    </div>
  );
}
