import { Alert, Checkbox, Input, Modal, Select } from "antd";
import { useState, type ReactNode } from "react";
import { api, useApi } from "../api";
import type { ActionFields, Delivery, DeliveryAction, Party } from "./api";
import { actionLabels } from "./model";

export type FormAction = Exclude<DeliveryAction, "dispatch" | "accept" | "undo">;

function TextField({
  label, value, onChange, max, placeholder, children,
}: {
  label: string; value: string; onChange: (value: string) => void; max: number; placeholder?: string; children?: ReactNode;
}) {
  return (
    <label className="collab-field">
      <span>{label}</span>
      <Input.TextArea
        autoSize={{ minRows: 2, maxRows: 5 }} value={value} onChange={(e) => onChange(e.target.value)}
        maxLength={max} placeholder={placeholder}
      />
      {children}
    </label>
  );
}

export function DeliveryActionDialog({
  row, action, parties, today, close, submit,
}: {
  row: Delivery; action: FormAction; parties: Party[]; today: string; close: () => void;
  submit: (row: Delivery, action: DeliveryAction, values?: ActionFields) => Promise<void>;
}) {
  const [pending, setPending] = useState(false);
  const [problem, setProblem] = useState("");
  const [reason, setReason] = useState("");
  const [evidence, setEvidence] = useState("");
  const [dueDate, setDueDate] = useState(action === "reschedule" ? row.dueDate ?? "" : "");
  const [dueTime, setDueTime] = useState(action === "reschedule" ? row.dueTime ?? "" : "");
  const [tentative, setTentative] = useState(action === "reschedule" && row.dueTentative);
  const [follow, setFollow] = useState(action === "setFollowUp" || action === "return" ? row.followUpDate ?? "" : "");
  const [received, setReceived] = useState(today);
  const [receivedTime, setReceivedTime] = useState("");
  const [partyId, setPartyId] = useState<number>();
  const [taskId, setTaskId] = useState<number | null>(row.taskId);
  const [taskTitle, setTaskTitle] = useState(
    ((row.status === "review" ? "核对 " : row.status === "accepted" ? "汇总 " : "跟进 ") + row.partyName + " · " + row.title).slice(0, 300),
  );
  const [taskDue, setTaskDue] = useState("");
  const taskList = useApi(() => action === "linkTask" ? api.tasks.list("active") : Promise.resolve(null), [action]);
  const receiving = action === "receive" || action === "receiveAndAccept";
  const deadlineFields = action === "return" || action === "reschedule";
  const reasonRequired = action === "return" || action === "cancel" || action === "reopen"
    || (action === "changeParty" && row.status !== "draft") || (action === "reschedule" && row.status !== "draft");
  const needReason = reasonRequired || action === "reschedule" || action === "changeParty";
  const candidates = action === "changeParty"
    ? parties.filter((party) => party.id !== row.partyId && party.active && !party.deleted) : [];
  const validParty = candidates.some((party) => party.id === partyId);
  const invalid = (reasonRequired && !reason.trim()) || (action === "changeParty" && !validParty)
    || (action === "createTask" && !taskTitle.trim()) || (receiving && !received)
    || (action === "linkTask" && taskId === row.taskId);

  async function save() {
    if (pending || invalid) return;
    setPending(true);
    setProblem("");
    const values: ActionFields = {};
    if (needReason && reason.trim()) values.reason = reason.trim();
    if (receiving) {
      values.receivedDate = received;
      values.receivedTime = receivedTime || null;
      if (evidence.trim()) values.evidence = evidence.trim();
    }
    if (deadlineFields) {
      values.dueDate = dueDate || null;
      values.dueTime = dueDate && dueTime ? dueTime : null;
      values.dueTentative = Boolean(dueDate && tentative);
    }
    if (action === "return" || action === "setFollowUp") values.followUpDate = follow || null;
    if (action === "changeParty") values.partyId = partyId;
    if (action === "linkTask") values.taskId = taskId;
    if (action === "createTask") {
      values.taskTitle = taskTitle.trim();
      values.taskDueDate = taskDue || null;
    }
    try {
      await submit(row, action, values);
      close();
    } catch (e) {
      setProblem(e instanceof Error ? e.message : "保存失败，请重试。");
    } finally {
      setPending(false);
    }
  }

  return (
    <Modal
      centered open className="collab-modal" title={action === "receive" ? "补录收到时间" : actionLabels[action]} confirmLoading={pending}
      okText={action === "receive" ? "记收到" : actionLabels[action]} cancelText="取消"
      okButtonProps={{ disabled: invalid, "aria-label": action === "receive" ? "确认收到" : actionLabels[action] }}
      onOk={() => void save()} onCancel={() => !pending && close()} mask={{ closable: false }}
    >
      <div className="collab-form">
        <p className="collab-form-context"><b>{row.partyName}</b> · {row.title}</p>
        {receiving && (
          <>
            <div className="collab-form-pair">
              <label className="collab-field">实际收到日期
                <input type="date" max={today} value={received} onChange={(e) => setReceived(e.target.value)} />
              </label>
              <label className="collab-field">收到时刻（可留空）
                <input type="time" value={receivedTime} onChange={(e) => setReceivedTime(e.target.value)} />
              </label>
            </div>
            <TextField label="材料位置或说明（可选）" value={evidence} onChange={setEvidence} max={1500}
              placeholder="例如，企微 14:35 回复或本地文件位置" />
          </>
        )}
        {needReason && (
          <TextField
            label={(action === "return" ? "需要补交的内容" : "原因") + (reasonRequired ? "" : "（可选）")}
            value={reason} onChange={setReason} max={1000}
          />
        )}
        {deadlineFields && (
          <>
            <div className="collab-form-pair">
              <label className="collab-field">{action === "return" ? "补交截止日" : "截止日"}
                <input type="date" value={dueDate} onChange={(e) => {
                  setDueDate(e.target.value);
                  if (!e.target.value) { setDueTime(""); setTentative(false); }
                }} />
              </label>
              <label className="collab-field">截止时刻（北京时间）
                <input type="time" disabled={!dueDate} value={dueTime} onChange={(e) => setDueTime(e.target.value)} />
              </label>
            </div>
            <Checkbox checked={tentative} disabled={!dueDate} onChange={(e) => setTentative(e.target.checked)}>
              期限暂定，到期仅提醒核对
            </Checkbox>
          </>
        )}
        {(action === "setFollowUp" || action === "return") && (
          <label className="collab-field">
            下次跟进日
            <input type="date" value={follow} onChange={(e) => setFollow(e.target.value)} />
            <small>跟进日只提醒你查看这条交付。</small>
          </label>
        )}
        {action === "changeParty" && (
          <label className="collab-field">
            新责任方
            <Select<number>
              aria-label="新责任方" value={validParty ? partyId : undefined} onChange={setPartyId}
              options={candidates.map((party) => ({
                label: party.name + " · " + (party.kind === "unit" ? "协作单元" : "人员"), value: party.id,
              }))}
              showSearch={{ optionFilterProp: "label" }} placeholder="选一位人员或一个协作单元"
            />
            {!candidates.length ? <small>暂无可选责任方，请先在「人员与群组」新增或启用。</small>
              : partyId && !validParty && <small role="alert">所选责任方已不可用，请重新选择。</small>}
          </label>
        )}
        {action === "linkTask" && (
          <label className="collab-field">
            我的待办
            <Select<number>
              aria-label="关联已有待办" value={taskId ?? undefined} onChange={(value) => setTaskId(value ?? null)}
              allowClear showSearch={{ optionFilterProp: "label" }} loading={!taskList.data && !taskList.error}
              placeholder="选择已有待办，清空可解除关联"
              options={taskList.data?.results.map((task) => ({ value: task.id, label: task.title + " #" + task.id }))}
            />
            {taskList.error && <small role="alert">{taskList.error}</small>}
          </label>
        )}
        {action === "createTask" && (
          <>
            <label className="collab-field">待办标题
              <Input value={taskTitle} maxLength={300} onChange={(e) => setTaskTitle(e.target.value)} />
            </label>
            <label className="collab-field">我的截止日（可选）
              <input type="date" value={taskDue} onChange={(e) => setTaskDue(e.target.value)} />
              <small>对方的交付期限会单独保留。</small>
            </label>
          </>
        )}
        {problem && <Alert showIcon type="error" title={problem} />}
      </div>
    </Modal>
  );
}
