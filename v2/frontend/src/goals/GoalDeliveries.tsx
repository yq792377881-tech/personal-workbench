import { Alert, Button, Checkbox, Input, Modal, Skeleton } from "antd";
import { CheckCircle2, ChevronRight, CircleDashed, Link2, Plus, Search } from "lucide-react";
import { useState } from "react";
import { ApiError, useApi } from "../api";
import { createDeliveryHref, deliveryHref, getCollaboration, type Delivery } from "../collaboration/api";
import { deadline, isOpen, ordered, stats, statuses } from "../collaboration/model";
import { useWorkbench } from "../context";
import { getGoalDeliveries, writeGoal } from "./api";
import { extendsPastGoal, type Goal } from "./model";

export function rowStatus(row: Delivery, goal: Goal) {
  return [
    row.isOverdue ? (row.status === "returned" ? "逾期待补交" : "逾期未交") : statuses[row.status],
    extendsPastGoal(row, goal) && "预计跨期",
  ].filter(Boolean).join(" · ");
}

export function deliveryDate(row: Delivery) {
  return row.dueDate ? (row.dueTentative ? "暂定 " : "截止 ") + deadline(row) : "期限待定";
}

function DeliveryPicker({ goal, close }: { goal: Goal; close: () => void }) {
  const { message, refresh } = useWorkbench();
  const { data, error } = useApi(() => getCollaboration());
  const [selected, select] = useState(new Set(goal.deliveries));
  const [query, search] = useState("");
  const [saving, setSaving] = useState(false);
  const [failure, setFailure] = useState("");
  const [stale, setStale] = useState(false);
  const term = query.trim().toLowerCase();
  const grouped = new Map<number, Delivery[]>();
  for (const row of ordered(data?.deliveries ?? [])) {
    if (row.status === "cancelled" && !goal.deliveries?.includes(row.id)) continue;
    if (![row.title, row.partyName, row.groupTitle, row.projectTitle ?? "未归项目"]
      .some((text) => text.toLowerCase().includes(term))) continue;
    const list = grouped.get(row.groupId);
    if (list) list.push(row);
    else grouped.set(row.groupId, [row]);
  }
  const unchanged = selected.size === (goal.deliveries?.length ?? 0) &&
    [...selected].every((id) => goal.deliveries?.includes(id));
  const blocked = !data || stale || saving || selected.size > 100 || unchanged;

  function toggle(rows: Delivery[], checked: boolean) {
    const next = new Set(selected);
    for (const row of rows) {
      if (checked) next.add(row.id);
      else next.delete(row.id);
    }
    select(next);
  }

  async function save() {
    if (blocked) return;
    setSaving(true);
    setFailure("");
    try {
      await writeGoal(goal.id + "/deliveries/", { revision: goal.revision, deliveries: [...selected] }, "PUT");
      message.success(selected.size ? "已关联 " + selected.size + " 条协作交付" : "已解除交付关联");
      close();
      refresh();
    } catch (err) {
      setFailure(err instanceof Error ? err.message : "保存失败，请重试。");
      setStale(err instanceof ApiError && err.status === 409);
      setSaving(false);
    }
  }

  return (
    <Modal
      open centered className="goal-editor goal-delivery-picker"
      title="关联协作交付" width={680} onCancel={close} onOk={save}
      okText={selected.size ? "保存关联 · " + selected.size : goal.deliveries?.length ? "解除全部关联" : "保存关联"}
      cancelText="取消" confirmLoading={saving} okButtonProps={{ disabled: blocked }}
      cancelButtonProps={{ disabled: saving }} mask={{ closable: false }} keyboard={!saving} closable={!saving}
      footer={(buttons) => (
        <>
          {selected.size > 100 && <Alert className="goal-save-error" type="warning" title="每个目标最多关联 100 条交付。" />}
          {(failure || error) && <Alert className="goal-save-error" type="error" title={failure || error}
            action={(stale || error) && <Button onClick={refresh}>刷新</Button>} />}
          {buttons}
        </>
      )}
    >
      <p className="goal-caption">{goal.title} · 仅统计选中的交付。新增条目需另选，取消勾选会保留原交付。</p>
      <Input
        allowClear prefix={<Search size={15} />} value={query} onChange={(e) => search(e.target.value)}
        aria-label="搜索清单或责任方" placeholder="搜索项目、清单、责任方或交付内容"
      />
      {!data && !error && <Skeleton active />}
      {!!data && !grouped.size && (
        <p className="hint">{term ? "没有匹配的交付。" : "暂无可选交付，请先在目标中点「新建清单」。"}</p>
      )}
      {[...grouped].map(([id, rows]) => {
        const count = rows.filter((row) => selected.has(row.id)).length;
        return (
          <div className="goal-link-group" key={id}>
            <Checkbox
              checked={count === rows.length} indeterminate={count > 0 && count < rows.length}
              disabled={saving || stale} onChange={(e) => toggle(rows, e.target.checked)}
            >
              <strong>{rows[0].groupTitle}</strong> · {rows[0].projectTitle ?? "未归项目"}
              <small>{term ? "全选匹配项" : "全选本清单"} · {count}/{rows.length}</small>
            </Checkbox>
            {rows.map((row) => (
              <Checkbox
                key={row.id} disabled={saving || stale} checked={selected.has(row.id)}
                onChange={(e) => toggle([row], e.target.checked)}
              >
                {row.partyName} · {row.title}
                <small>{deliveryDate(row)} · {rowStatus(row, goal)}</small>
              </Checkbox>
            ))}
          </div>
        );
      })}
    </Modal>
  );
}

function LinkedDeliveries({ goal }: { goal: Goal }) {
  const { refresh } = useWorkbench();
  const { data, error } = useApi(() => getGoalDeliveries(goal.id), [goal.id, goal.revision]);
  const [all, setAll] = useState(false);
  if (error) return <Alert type="error" title={error} action={<Button onClick={refresh}>重试</Button>} />;
  if (!data) return <Skeleton active paragraph={{ rows: 2 }} />;
  const rows = ordered(data.deliveries);
  const count = stats(rows);
  const cross = rows.filter((row) => extendsPastGoal(row, goal)).length;
  const limit = Math.min(6, Math.max(3, rows.filter(isOpen).length));
  return (
    <>
      <p className="goal-delivery-progress">
        {count.total ? "当前已收到 " + count.received + "/" + count.total +
          " · 已通过 " + count.accepted + "/" + count.total : "暂无有效交付"}
        {count.overdue > 0 && <strong> · {count.overdue} 项逾期</strong>}
        {cross > 0 && <strong> · {cross} 项预计跨期</strong>}
      </p>
      {(all ? rows : rows.slice(0, limit)).map((row) => (
        <a key={row.id} className="goal-row" href={deliveryHref(row.id)}>
          {row.status === "accepted" ? <CheckCircle2 size={16} /> : <CircleDashed size={16} />}
          <div>
            <strong>{row.partyName}</strong> · {row.title}
            <small>{row.groupTitle !== row.title && row.groupTitle + " · "}{deliveryDate(row)}</small>
          </div>
          <small className={row.isOverdue || extendsPastGoal(row, goal) ? "goal-risk" : ""}>
            {rowStatus(row, goal)}
          </small>
          <ChevronRight size={15} />
        </a>
      ))}
      {rows.length > limit && (
        <Button type="link" onClick={() => setAll(!all)} aria-expanded={all}>
          {all ? "收起" : "查看全部 " + rows.length + " 条交付"}
        </Button>
      )}
    </>
  );
}

export function GoalDeliveries({ goal }: { goal: Goal }) {
  const [editing, edit] = useState(false);
  const linked = !!goal.deliveries?.length;
  const active = goal.status === "active";
  if (!active && !linked) return null;
  return (
    <section aria-label="目标关联的协作交付">
      <div className="goal-bar">
        <h3>协作交付</h3>
        {active && (
          <div className="goal-bar">
            <Button type="link" icon={<Link2 size={15} />} onClick={() => edit(true)}>关联交付</Button>
            <Button type="link" icon={<Plus size={15} />} href={createDeliveryHref({ goalId: goal.id })}>新建清单</Button>
          </div>
        )}
      </div>
      {linked ? <LinkedDeliveries goal={goal} /> :
        <p className="hint">按责任方选择本期要跟进的交付，对方的截止时间不会占用你的日程。</p>}
      {editing && <DeliveryPicker goal={goal} close={() => edit(false)} />}
    </section>
  );
}
