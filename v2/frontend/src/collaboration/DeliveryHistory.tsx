import { Alert, Button, Modal, Skeleton } from "antd";
import { useEffect, useState } from "react";
import { useApi } from "../api";
import { useWorkbench } from "../context";
import { getDelivery, type Delivery, type DeliveryEvent } from "./api";
import { actionLabels, deadline, firstDeadline, receiptTiming, stateLabel, timeText } from "./model";

function changes({ before: prev, after: next }: DeliveryEvent) {
  if (!next) return [];
  const lines: string[] = [];
  if (prev?.partyName && prev.partyName !== next.partyName) lines.push(prev.partyName + " → " + next.partyName);
  const due = (row: NonNullable<DeliveryEvent["after"]>) =>
    (row.dueTentative ? "暂定 " : "") + (deadline({ dueDate: row.dueDate ?? null, dueTime: row.dueTime ?? null }) || "待定");
  if (prev?.status && due(prev) !== due(next)) lines.push("截止 " + due(prev) + " → " + due(next));
  if (next.receivedAt && prev?.receivedAt !== next.receivedAt) lines.push("实际收到 " + timeText(next.receivedAt));
  if (next.followUpDate !== prev?.followUpDate && (next.followUpDate || prev?.followUpDate)) {
    lines.push(next.followUpDate ? "下次跟进 " + next.followUpDate : "清除跟进日");
  }
  if (next.taskId !== prev?.taskId && (next.taskId || prev?.taskId)) {
    lines.push(next.taskId ? "关联待办 #" + next.taskId : "解除关联待办");
  }
  return lines;
}

export function DeliveryHistory({ id, close, undo }: {
  id: number; close: () => void; undo: (row: Delivery) => Promise<void>;
}) {
  const { data: row, error } = useApi(() => getDelivery(id), [id]);
  const [available, setAvailable] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const latest = row?.history[0];
  useEffect(() => {
    setAvailable(false);
    if (!latest || latest.after?.revision !== row?.revision || ["create", "undo", "createTask"].includes(latest.action)) return;
    const remaining = Date.parse(latest.at) + 30000 - Date.now();
    if (remaining <= 0) return;
    setAvailable(true);
    const timer = window.setTimeout(() => setAvailable(false), remaining);
    return () => window.clearTimeout(timer);
  }, [latest, row?.revision]);
  async function revert() {
    if (!row || busy) return;
    setBusy(true);
    try {
      await undo(row);
      close();
    } catch (err) {
      setProblem(err instanceof Error ? err.message : "撤销失败，请核实最新记录。");
    } finally {
      setBusy(false);
    }
  }
  const { refresh } = useWorkbench();
  return (
    <Modal open centered className="collab-modal" title="交付记录" width={570} footer={null} onCancel={close}>
      {error ? <Alert type="error" title={error} action={<Button onClick={refresh}>重试</Button>} /> :
        !row ? <Skeleton active /> : (
          <div className="collab-form">
            <p className="collab-form-context"><b>{row.partyName}</b> · {row.title} · {stateLabel(row)}</p>
            <dl className="collab-events">
              <dt>下发时间</dt><dd>{timeText(row.dispatchedAt) || "尚未下发"}</dd>
              <dt>原截止</dt><dd>{firstDeadline(row) || "无明确承诺"} {receiptTiming(row, true)}</dd>
              <dt>当前截止</dt><dd>{row.dueTentative && "暂定 "}{deadline(row) || "期限待定"} {receiptTiming(row)}</dd>
              <dt>实际收到</dt><dd>{timeText(row.receivedAt) || "—"}</dd>
              <dt>核对通过</dt><dd>{timeText(row.acceptedAt) || "—"}</dd>
              <dt>下次跟进</dt><dd>{row.followUpDate || "—"}</dd>
            </dl>
            {problem && <Alert type="error" title={problem} />}
            <div className="project-row">
              <small>以下为登记时间，均按北京时间显示。</small>
              {available && <Button size="small" loading={busy} onClick={() => void revert()}>撤销上次操作</Button>}
            </div>
            <ol className="collab-timeline">
              {row.history.map((entry) => (
                <li key={entry.id}>
                  <div className="project-row">
                    <b>{actionLabels[entry.action]}{entry.action === "create" && entry.after?.dispatchedAt && "并下发"}</b>
                    <small>{timeText(entry.at)}</small>
                  </div>
                  {changes(entry).map((line) => <p key={line}>{line}</p>)}
                  {entry.reason && <p>{entry.reason}</p>}
                  {entry.evidence && <p>材料　{entry.evidence}</p>}
                </li>
              ))}
            </ol>
          </div>
        )}
    </Modal>
  );
}
