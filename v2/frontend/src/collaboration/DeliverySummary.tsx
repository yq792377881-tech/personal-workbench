import { Button } from "antd";
import { ChevronRight } from "lucide-react";
import { useApi } from "../api";
import { useWorkbench } from "../context";
import { createDeliveryHref, deliveryGroupHref, deliveryHref, getCollaboration, type Collaboration } from "./api";
import { ordered, stats } from "./model";
import "./deliverySummary.css";

export function MatterDeliveries({ matterId, compact }: { matterId: number; compact?: boolean }) {
  const { data, error } = useApi(() => getCollaboration({ matterId }), [matterId]);
  const { refresh } = useWorkbench();
  const groups = data?.groups.filter((group) => group.matterId === matterId) ?? [];
  if (!compact && !groups.length && !error) return null;
  const byGroup = new Map<number, Collaboration["deliveries"]>();
  for (const row of ordered(data?.deliveries ?? [])) {
    const group = byGroup.get(row.groupId);
    if (group) group.push(row);
    else byGroup.set(row.groupId, [row]);
  }
  return (
    <section aria-label="领域关联的协作交付" className="delivery-matter">
      <div className="delivery-matter-head">
        <strong>协作交付</strong>
        {compact && <a href={createDeliveryHref({ matterId })}>交办</a>}
      </div>
      {error ? (
        <p role="alert">无法读取交付进度 <Button type="link" size="small" onClick={refresh}>重试</Button></p>
      ) : !data ? <p>正在读取交付进度…</p> : !groups.length && <p>暂无交付清单</p>}
      {groups.map((group) => {
        const rows = byGroup.get(group.id) ?? [];
        const count = stats(rows);
        const next = rows.find((row) => row.isOverdue || row.status === "review" || row.isFollowUpDue);
        return (
          <div key={group.id} className="delivery-matter-group">
            <a href={deliveryGroupHref(group.id)}>{group.title}</a>
            <small>
              {count.total ? "已收到 " + count.received + "/" + count.total + " · 已通过 " + count.accepted + "/" + count.total : "暂无有效交付"}
              {count.overdue > 0 && <b> · 逾期 {count.overdue}</b>}
              {count.draft > 0 && " · 待下发 " + count.draft}
            </small>
            {next && <a href={deliveryHref(next.id)}>
              {next.partyName} · {next.isOverdue ? "逾期" : next.status === "review" ? "待核对" : next.isTentativeDue ? "核对期限" : "需跟进"}
              <ChevronRight size={13} />
            </a>}
          </div>
        );
      })}
    </section>
  );
}
