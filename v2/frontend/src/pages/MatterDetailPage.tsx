import { MatterDeliveries } from "../collaboration/DeliverySummary";
import { createDeliveryHref } from "../collaboration/api";
import {AgentAction} from "../island/AgentAction";
import { Alert, Button, Input, Skeleton, Space, Switch, Timeline, Empty } from "antd";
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
import "./areas.css";

export function MatterDetailPage({ id }: { id: number }) {
  // 切换领域时，编辑框和时间线必须与领域一起更新。
  return <MatterDetail key={id} id={id} />;
}

function MatterDetail({ id }: { id: number }) {
  const { refresh, message } = useWorkbench();
  const matterState = useApi(() => api.matters.get(id), [id]);
  const timelineState = useApi(() => api.matters.timeline(id), [id]);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [taskDrawerOpen, setTaskDrawerOpen] = useState(false);
  const [logComposer, setLogComposer] = useState<string | null>(null);
  const [savingLog, setSavingLog] = useState(false);

  const matter = matterState.data;
  if (matterState.error) {
    return (
      <Alert
        type="error"
        title="工作领域加载失败"
        description={matterState.error}
        action={<Button onClick={refresh}>重试</Button>}
      />
    );
  }
  if (!matter) {
    return <Skeleton active paragraph={{ rows: 8 }} />;
  }

  const closed = matter.status === "done" || matter.status === "parked";
  const target = closed ? null : describeDueDate(matter.targetDate);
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
      const due = entry.status === "done" ? null : describeDueDate(entry.dueDate);
      return {
        color: entry.status === "done" ? "green" : "blue",
        content: (
          <span className="tl-task-title">
            <NumberMark id={entry.number} before />
            <a href={"#/tasks?focus=" + entry.id}><strong>{entry.title}</strong></a>
            <span className={`task-status task-status-${entry.status}`}>{TASK_STATUS_LABELS[entry.status]}</span>
            {entry.dueDate && (
              <span className={`tl-time${due?.overdue ? " due-overdue" : ""}`}>截止 {due?.text ?? entry.dueDate}</span>
            )}
          </span>
        ),
      };
    }
    return {
      color: "gray",
      content: (
        <div className="tl-log">
          <div className="log-content">
            <ReactMarkdown remarkPlugins={[remarkGfm]} components={{img: ({alt}) => <span>〔图片 · {alt || "未加载"}〕</span>}}>{entry.content}</ReactMarkdown>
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
    <div className="area-detail">
      <Button
        type="text"
        size="small"
        icon={<ArrowLeft size={15} />}
        onClick={() => navigate("/matters")}
        style={{ paddingLeft: 0, color: "var(--ink-2)" }}
      >
        工作领域
      </Button>
      <Button type="link" size="small" href={"#/worklines?view=all&focus="+id}>查看工作线</Button>
      <Button type="link" size="small" href={"#/attention?matter="+id}>关联决策与跟进</Button>

      <div className="detail-head">
        <h1 className="detail-title">{matter.title}</h1>
        <span className="num" style={{ fontSize: 14 }}>
          #{matter.number}
        </span>
        {matter.status !== "active" && <MatterStatusTag status={matter.status} />}
        {matter.priority !== "medium" && <PriorityTag priority={matter.priority} />}
        {matter.targetDate ? (
          <span style={{ fontSize: 13, color: target?.overdue ? "var(--danger)" : "var(--ink-2)" }}>
            目标日 {target?.text ?? matter.targetDate}
          </span>
        ) : null}
        <span style={{ flex: 1 }} />
        <AgentAction label="Agent 梳理进展" request={()=>({
           title:"梳理领域进展",
           text:[matter.title,matter.targetDate&&"目标日 "+matter.targetDate,matter.nextStep&&"下一步 "+matter.nextStep,matter.nextWeekPlan&&"下周计划 "+matter.nextWeekPlan,matter.risk&&"风险 "+matter.risk,
             ...entries.slice(0,8).map(entry=>entry.kind==="change"?entry.text:entry.kind==="task"?TASK_STATUS_LABELS[entry.status]+" "+entry.title:entry.content)
           ].filter(Boolean).join("\n"),
           instruction:"根据这个领域的目标和最近记录，区分已完成的成果、风险、下一步以及尚需核实的事实。"
        })}/>
        <Button onClick={() => setDrawerOpen(true)}>编辑</Button>
      </div>

      {(matter.notes || matter.nextStep || matter.nextWeekPlan || matter.risk || matter.riskOpen) && (
        <div className="overview-grid">
          {[
            ["备注", matter.notes],
            ["下一步", matter.nextStep],
            ["下周计划", matter.nextWeekPlan],
          ].map(([label, text]) => text && (
            <div className="overview-cell" key={label}>
              <div className="cell-label">{label}</div>
              <div className="cell-text">{text}</div>
            </div>
          ))}
          {(matter.risk || matter.riskOpen) && (
            <div className={`overview-cell${matter.riskOpen ? " risk-open" : ""}`}>
              <div className="cell-label">
                <span style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
                  {matter.riskOpen && <AlertTriangle size={13} className="risk-flag" />}
                  问题与风险 · {matter.riskOpen ? "未解决" : "已解决"}
                </span>
                <Switch size="small" checked={matter.riskOpen} onChange={(checked) => void toggleRisk(checked)} aria-label="未解决" />
              </div>
              {matter.risk && <div className="cell-text">{matter.risk}</div>}
            </div>
          )}
        </div>
      )}

      <MatterDeliveries matterId={id} />
      <Space wrap style={{ marginBottom: 8 }}>
        <Button type="primary" onClick={() => setTaskDrawerOpen(true)}>添加待办</Button>
        <Button href={"#/tasks?matter=" + id}>查看待办</Button>
        <Button onClick={() => setLogComposer(logComposer === null ? "" : null)}>添加日志</Button>
        <Button href={createDeliveryHref({ matterId: id })}>交办</Button>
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
        {timelineState.error ? (
          <Alert
            type="error"
            title="时间线加载失败"
            description={timelineState.error}
            action={<Button onClick={refresh}>重试</Button>}
          />
        ) : !timelineState.data ? (
          <Skeleton active paragraph={{ rows: 3 }} />
        ) : entries.length === 0 ? (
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
