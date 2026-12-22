import { Button, Input, Skeleton, Space, Switch, Timeline, Empty } from "antd";
import { AlertTriangle, ArrowLeft } from "lucide-react";
import { useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { api, useApi } from "../api";
import { MatterDrawer } from "../components/MatterDrawer";
import { TaskDrawer } from "../components/TaskDrawer";
import { useWorkbench } from "../context";
import { describeDueDate, describeTime } from "../format";
import { MatterStatusTag, NumberMark, PriorityTag, TASK_STATUS_LABELS } from "../labels";
import { navigate } from "../router";
import type { TaskStatus } from "../types";

export function MatterDetailPage({ id }: { id: number }) {
  const { refresh, message } = useWorkbench();
  const matterState = useApi(() => api.matters.get(id), [id]);
  const timelineState = useApi(() => api.matters.timeline(id), [id]);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [taskDrawerOpen, setTaskDrawerOpen] = useState(false);
  const [logComposer, setLogComposer] = useState<string | null>(null);
  const [savingLog, setSavingLog] = useState(false);

  const matter = matterState.data;
  if (!matter) {
    return <Skeleton active paragraph={{ rows: 8 }} />;
  }

  const target = describeDueDate(matter.targetDate);
  const entries = timelineState.data?.results ?? [];

  async function toggleRisk(open: boolean) {
    try {
      await api.matters.update(id, { riskOpen: open });
      refresh();
    } catch (error) {
      message.error(error instanceof Error ? error.message : "操作失败");
    }
  }

  async function submitLog() {
    const text = (logComposer ?? "").trim();
    if (!text) {
      return;
    }
    setSavingLog(true);
    try {
      await api.logs.create({ content: text, matterId: id });
      setLogComposer(null);
      refresh();
      message.success({ content: "已记下", duration: 1.2 });
    } catch (error) {
      message.error(error instanceof Error ? error.message : "保存失败");
    } finally {
      setSavingLog(false);
    }
  }

  const items = entries.map((entry) => {
    if (entry.kind === "change") {
      return {
        color: "gray",
        content: (
          <span className="tl-change">
            {entry.text}
            <span className="tl-time">{describeTime(entry.createdAt)}</span>
          </span>
        ),
      };
    }
    if (entry.kind === "task") {
      const due = describeDueDate(entry.dueDate);
      return {
        color: entry.status === "done" ? "green" : "blue",
        content: (
          <span className="tl-task-title">
            <NumberMark id={entry.number} before />
            <strong>{entry.title}</strong>
            <span className={`task-status task-status-${entry.status}`}>{TASK_STATUS_LABELS[entry.status]}</span>
            {due ? <span className={`tl-time${due.overdue ? " due-overdue" : ""}`}>截止 {due.text}</span> : null}
          </span>
        ),
      };
    }
    return {
      color: "gray",
      content: (
        <div className="tl-log">
          <div className="log-content">
            <ReactMarkdown remarkPlugins={[remarkGfm]}>{entry.content}</ReactMarkdown>
          </div>
          <div className="tl-change">
            <NumberMark id={entry.number} before />
            <span className="tl-time">{describeTime(entry.createdAt)}</span>
          </div>
        </div>
      ),
    };
  });

  return (
    <div>
      <Button
        type="text"
        size="small"
        icon={<ArrowLeft size={15} />}
        onClick={() => navigate("/matters")}
        style={{ paddingLeft: 0, color: "var(--ink-2)" }}
      >
        事项
      </Button>

      <div className="detail-head">
        <h1 className="detail-title">{matter.title}</h1>
        <span className="num" style={{ fontSize: 14 }}>
          #{matter.number}
        </span>
        <MatterStatusTag status={matter.status} />
        <PriorityTag priority={matter.priority} />
        {target ? (
          <span style={{ fontSize: 13, color: target.overdue ? "var(--danger)" : "var(--ink-2)" }}>
            目标 {target.text}
          </span>
        ) : null}
        <span style={{ flex: 1 }} />
        <Button onClick={() => setDrawerOpen(true)}>编辑</Button>
      </div>

      <div className="overview-grid">
        <div className="overview-cell">
          <div className="cell-label">下一步</div>
          <div className={`cell-text${matter.nextStep ? "" : " empty"}`}>{matter.nextStep || "未填写"}</div>
        </div>
        <div className="overview-cell">
          <div className="cell-label">下周计划</div>
          <div className={`cell-text${matter.nextWeekPlan ? "" : " empty"}`}>{matter.nextWeekPlan || "未填写"}</div>
        </div>
        <div className={`overview-cell${matter.riskOpen ? " risk-open" : ""}`}>
          <div className="cell-label">
            <span style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
              {matter.riskOpen && <AlertTriangle size={13} className="risk-flag" />}
              问题与风险
            </span>
            <Switch size="small" checked={matter.riskOpen} onChange={(checked) => void toggleRisk(checked)} aria-label="未解决" />
          </div>
          <div className={`cell-text${matter.risk ? "" : " empty"}`}>{matter.risk || "未填写"}</div>
        </div>
      </div>

      <Space style={{ marginBottom: 8 }}>
        <Button onClick={() => setLogComposer(logComposer === null ? "" : null)}>添加日志</Button>
        <Button onClick={() => setTaskDrawerOpen(true)}>添加待办</Button>
      </Space>

      {logComposer !== null && (
        <div className="card" style={{ marginBottom: 14 }}>
          <Input.TextArea
            autoFocus
            autoSize={{ minRows: 3 }}
            placeholder="记下这次的进展…"
            value={logComposer}
            onChange={(event) => setLogComposer(event.target.value)}
          />
          <Space style={{ marginTop: 8 }}>
            <Button type="primary" size="small" loading={savingLog} onClick={() => void submitLog()}>
              保存
            </Button>
            <Button size="small" onClick={() => setLogComposer(null)}>
              取消
            </Button>
          </Space>
        </div>
      )}

      <div className="timeline-wrap">
        {entries.length === 0 ? (
          <Empty description="还没有记录" image={Empty.PRESENTED_IMAGE_SIMPLE} />
        ) : (
          <Timeline items={items} />
        )}
      </div>

      <MatterDrawer open={drawerOpen} matter={matter} onClose={() => setDrawerOpen(false)} />
      <TaskDrawer open={taskDrawerOpen} task={null} defaultMatterId={id} onClose={() => setTaskDrawerOpen(false)} />
    </div>
  );
}

export function statusLabel(status: TaskStatus): string {
  return TASK_STATUS_LABELS[status];
}
