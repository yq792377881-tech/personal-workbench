import { Button, Checkbox, Dropdown, type MenuProps } from "antd";
import { Ellipsis } from "lucide-react";
import { deliveryGroupHref, deliveryHref, type Delivery, type DeliveryAction, type Party } from "./api";
import { actionLabels, deadline, isOpen, receiptTiming, stateLabel } from "./model";
import type { FormAction } from "./DeliveryActionDialog";

type Props = {
  row: Delivery;
  party?: Party;
  checked: boolean;
  busy: boolean;
  toggle: () => void;
  action: (action: DeliveryAction) => void;
  open: (action: FormAction) => void;
  copy: () => void;
  history: () => void;
};

export function partyStatus(party?: Party) {
  if (!party) return "名录缺失";
  if (party.deleted) return "已删除";
  return party.active ? "" : "已停用";
}

export function DeliveryRow({ row, party, checked, busy, toggle, action, open, copy, history }: Props) {
  const waiting = row.status === "waiting" || row.status === "returned";
  const review = row.status === "review";
  const draft = row.status === "draft";
  const unavailable = partyStatus(party);
  const needsParty = draft && !!unavailable;
  const main = draft ? "dispatch" : waiting ? "receive" : review ? "accept" : null;
  const more: MenuProps["items"] = [];
  const add = (key: FormAction, label = actionLabels[key]) =>
    more.push({ key, label, onClick: () => open(key), danger: key === "cancel" });
  if (waiting) {
    add("receive", "补录收到时间与材料");
    add("receiveAndAccept", "补录收到并通过");
  }
  if (isOpen(row)) {
    if (!review) add("reschedule");
    add("setFollowUp");
    if (!needsParty) add("changeParty");
    if (!unavailable) more.push({ key: "copy", label: "复制交办内容", onClick: copy });
  }
  if (row.status === "accepted") add("reopen");
  if (row.status !== "cancelled") {
    if (!row.taskId) add("createTask");
    add("linkTask", row.taskId ? "更改或解除待办关联" : actionLabels.linkTask);
  }
  if (main) more.push({ key: "history", label: "查看记录", onClick: history });
  if (isOpen(row)) {
    more.push({ type: "divider" });
    add("cancel");
  }
  const kind = row.partyKind === "unit" ? "协作单元" : "人员";
  return (
    <div className="collab-row" data-status={row.status} data-overdue={row.isOverdue || undefined}
      data-checked={checked || undefined} aria-label={row.partyName + " · " + row.title} role="group">
      <div className="collab-owner">
        {draft && !needsParty && <Checkbox aria-label={"选择下发 " + row.partyName + " " + row.title}
          disabled={busy} checked={checked} onChange={toggle} />}
        <div>
          <strong>{row.partyName}</strong>
          <small>{kind}{unavailable ? " · " + unavailable : party?.contact && " · " + party.contact}</small>
        </div>
      </div>
      <div className="collab-content">
        <a className="collab-title" href={deliveryHref(row.id)}>{row.title}</a>
        <small>
          {row.projectId ? <a href={"#/projects?focus=" + row.projectId}>{row.projectTitle}</a> : "未归项目"}
          {" · "}<a href={deliveryGroupHref(row.groupId)}>{row.groupTitle === row.title ? "查看清单" : row.groupTitle}</a>
          {row.taskId && <> · <a href={"#/tasks?filter=all&focus=" + row.taskId}>个人待办 #{row.taskId}</a></>}
        </small>
      </div>
      <div className="collab-date">
        <span>{row.dueTentative && "暂定 "}{deadline(row) || "期限待定"}</span>
        {row.isDueToday && <small>今日到期</small>}
        {row.followUpDate && isOpen(row) && <small>跟进 {row.followUpDate}</small>}
      </div>
      <div className="collab-state">
        <b>{stateLabel(row)}</b>
        {row.isTentativeDue && <small>暂定期限待核对</small>}
        {(row.isScheduledFollowUpDue ?? (row.isFollowUpDue && !row.isTentativeDue)) && <small>已到跟进日</small>}
        {row.receivedAt && <small>{receiptTiming(row)}</small>}
      </div>
      <div className="collab-buttons">
        {needsParty ? <Button size="small" disabled={busy} onClick={() => open("changeParty")}>
          更换责任方
        </Button> : main ? <Button type="primary" size="small" disabled={busy} onClick={() => action(main)}>
          {actionLabels[main]}
        </Button> : <Button size="small" onClick={history}>查看记录</Button>}
        {waiting && <Button size="small" disabled={busy} onClick={() => action("receiveAndAccept")}>收到并通过</Button>}
        {review && <Button size="small" disabled={busy} onClick={() => open("return")}>退回补交</Button>}
        {!!more.length && (
          <Dropdown trigger={["click"]} menu={{ items: more }} placement="bottomRight" disabled={busy}>
            <Button size="small" type="text" aria-label={"更多操作 " + row.partyName} icon={<Ellipsis size={18} />} />
          </Dropdown>
        )}
      </div>
    </div>
  );
}
