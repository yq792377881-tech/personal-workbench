import { Alert, Button, Checkbox, Input, Modal } from "antd";
import { CheckCheck, Copy, ListChecks } from "lucide-react";
import { useRef, useState } from "react";
import { useWorkbench } from "../context";
import { DeliveryActionDialog, type FormAction } from "./DeliveryActionDialog";
import { DeliveryHistory } from "./DeliveryHistory";
import { DeliveryRow, partyStatus } from "./DeliveryRow";
import {
  deliveryGroupHref, dispatchDeliveries, updateDelivery,
  type ActionFields, type Collaboration, type Delivery, type DeliveryAction, type DeliveryGroup,
} from "./api";
import { actionLabels, dispatchText, filters, groupBy, isOpen, matchesFilter, ordered, stats, type Filter } from "./model";
import "./deliveryBoard.css";

type Props = {
  data: Collaboration;
  projectId?: number;
  groupId?: number;
  deliveryId?: number;
  edit: (group: DeliveryGroup) => void;
};

function Summary({ rows }: { rows: Delivery[] }) {
  const { total, accepted, received, overdue, draft } = stats(rows);
  if (!total) return <small>暂无有效交付</small>;
  return (
    <div className="collab-counts">
      <span>当前已收到 <b>{received}/{total}</b></span>
      <span>已通过 <b>{accepted}/{total}</b></span>
      {total > received && <span>尚缺 <b>{total - received}</b></span>}
      {overdue > 0 && <span className="project-warn">逾期未交 <b>{overdue}</b></span>}
      {draft > 0 && <span>待下发 <b>{draft}</b></span>}
      {total === accepted && <span className="collab-done"><CheckCheck size={15} />可核对里程碑或目标</span>}
    </div>
  );
}

export function DeliveryBoard({ data, projectId, groupId, deliveryId, edit }: Props) {
  const { message, refresh } = useWorkbench();
  const [form, setForm] = useState<{ row: Delivery; action: FormAction }>();
  const [history, setHistory] = useState<number>();
  const [manual, setManual] = useState("");
  const [problem, setProblem] = useState("");
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const [chosen, setChosen] = useState(new Map<number, string>());
  const [grouping, groupOn] = useState<"partyId" | "groupId" | "none">(projectId ? "groupId" : "none");
  const [partyFilter, chooseParty] = useState("");
  const [projectFilter, chooseProject] = useState("");
  const [due, setDue] = useState("");
  const [filter, choose] = useState<Filter>(projectId || groupId || deliveryId ? "all" : "attention");
  const groups = new Map(data.groups.map((group) => [group.id, group]));
  const parties = new Map(data.parties.map((party) => [party.id, party]));
  const single = deliveryId !== undefined;
  const focused = single || groupId !== undefined;
  const group = groups.get(data.deliveries.find((row) => row.id === deliveryId)?.groupId ?? groupId ?? 0);
  const scope = ordered(data.deliveries.filter((row) =>
    (!focused || group?.id === row.groupId) && (!projectId || projectId === row.projectId)));
  const projects = new Map(scope.map((row) => [row.projectId ?? 0, row.projectTitle ?? "未归项目"]));
  const owners = new Set(scope.map((row) => row.partyId));
  const matches = scope.filter((row) =>
    (!single || row.id === deliveryId) && (!partyFilter || String(row.partyId) === partyFilter)
    && (!projectFilter || String(row.projectId ?? 0) === projectFilter) && (!due || row.dueDate === due));
  const visible = matches.filter((row) => matchesFilter(row, filter));
  // 名录变动不会改写交付版本，停用后再启用也需要本人重新勾选。
  const selectionKey = (row: Delivery) => row.revision + "/" + parties.get(row.partyId)?.revision;
  const pending = visible.filter((row) => row.status === "draft");
  const drafts = pending.filter((row) => !partyStatus(parties.get(row.partyId)));
  const blocked = pending.length - drafts.length;
  const selected = drafts.filter((row) => chosen.get(row.id) === selectionKey(row));
  const copyRows = chosen.size ? selected : drafts;
  const byGroup = grouping !== "none" ? groupBy(scope, grouping) : null;
  const sections = grouping !== "none" ? groupBy(visible, grouping) : new Map([[0, visible]]);
  const selectFilter = (next: Filter) => {
    setChosen(new Map());
    choose(next);
  };
  const fallback = (error: unknown) => error instanceof Error ? error.message : "保存失败，请重试。";

  async function save(row: Delivery, action: DeliveryAction, fields?: ActionFields) {
    if (lock.current) throw new Error("正在保存上一项。");
    lock.current = true;
    setBusy(true);
    setProblem("");
    try {
      const result = await updateDelivery(row, action, fields);
      const key = "delivery-" + row.id;
      const label = action === "undo" ? "已撤销" : actionLabels[action];
      const canUndo = action !== "createTask" && action !== "undo";
      message.success({
        key, duration: canUndo ? 8 : 3,
        content: <span>{row.partyName} · {label}
          {canUndo && <Button type="link" size="small" onClick={() => {
            message.destroy(key);
            void save(result, "undo").catch(report);
          }}>撤销</Button>}
          {action === "createTask" && result.taskId && <a href={"#/tasks?focus=" + result.taskId}> 查看待办</a>}
        </span>,
      });
    } finally {
      refresh();
      setBusy(false);
      lock.current = false;
    }
  }
  function report(error: unknown) {
    setProblem(fallback(error));
    message.error(fallback(error));
  }
  async function dispatch() {
    if (lock.current || !selected.length) return;
    lock.current = true;
    setBusy(true);
    setProblem("");
    try {
      const result = await dispatchDeliveries(selected);
      setChosen(new Map());
      message.success("已标记下发 " + result.deliveries.length + " 项");
    } catch (error) {
      report(error);
    } finally {
      refresh();
      setBusy(false);
      lock.current = false;
    }
  }
  async function copy(rows: Delivery[]) {
    const text = dispatchText(rows, data.groups);
    try {
      await navigator.clipboard.writeText(text);
      message.success("已复制 " + rows.length + " 项，交付状态未改变");
    } catch {
      setManual(text);
    }
  }

  if (focused && (!group || !matches.length && single)) {
    return <Alert type="warning" title="未找到指定交付，请返回全部交付重新选择。" action={<a href="#/projects">返回</a>} />;
  }
  if (!scope.length) {
    return (
      <section className="project-paper project-empty">
        <ListChecks size={34} />
        <h2>还没有协作交付</h2>
        <p>新建一份交付清单，把每个人或单元要交的内容和期限分开记录。临时交办也可以先不选项目。</p>
      </section>
    );
  }

  function renderRow(row: Delivery) {
    return (
      <DeliveryRow row={row} key={row.id} party={parties.get(row.partyId)} busy={busy}
        checked={chosen.get(row.id) === selectionKey(row) && !partyStatus(parties.get(row.partyId))} toggle={() => {
          const next = new Map(selected.map((item) => [item.id, selectionKey(item)]));
          if (next.get(row.id) === selectionKey(row)) next.delete(row.id);
          else next.set(row.id, selectionKey(row));
          setChosen(next);
        }}
        action={(action) => void save(row, action).catch(report)}
        copy={() => void copy([row])} history={() => setHistory(row.id)}
        open={(action) => setForm({ row, action })} />
    );
  }
  function renderHeading(item: DeliveryGroup) {
    return (
      <>
        <div className="project-row">
          <h3><a href={deliveryGroupHref(item.id)}>{item.title}</a></h3>
          <div className="project-controls">
            {item.matterId && <a href={"#/matters/" + item.matterId}>关联领域</a>}
            <Button size="small" onClick={() => edit(item)}>编辑清单 / 追加交付</Button>
          </div>
        </div>
        {item.description && <p className="project-muted">{item.description}</p>}
      </>
    );
  }
  const visibleFilters = filters.filter(([key]) => !((projectId || focused) && key === "unassigned"));
  const shortcuts = visibleFilters.slice(0, 6);
  return (
    <section className="project-paper collab-board" aria-label="协作交付">
      {focused && group ? renderHeading(group) : (
        <div className="project-row">
          <h3>协作交付</h3>
          <div className="project-controls collab-modes" role="group" aria-label="交付分组">
            {([["none", "列表"], ["groupId", "按清单"], ["partyId", "按责任方"]] as const).map(([key, label]) => (
              <button key={key} type="button" aria-pressed={key === grouping} onClick={() => groupOn(key)}>{label}</button>
            ))}
          </div>
        </div>
      )}
      <Summary rows={scope} />
      {!single && <>
        <div className="collab-filters" role="group" aria-label="交付筛选">
          {[...shortcuts, ["all", "全部"] as const].map(([key, label]) => (
            <button type="button" key={key} aria-pressed={filter === key} onClick={() => selectFilter(key)}
              title={key === "attention" ? "逾期未交、待核对、到期跟进、今日到期和待下发的交付，重叠提醒只计一次" : undefined}>
              {label} <b>{matches.filter((row) => matchesFilter(row, key)).length}</b>
            </button>
          ))}
        </div>
        <div className="collab-search">
          <select aria-label="交付状态" value={shortcuts.some(([key]) => key === filter) || filter === "all" ? "" : filter}
            onChange={(e) => selectFilter((e.target.value || "all") as Filter)}>
            <option value="">更多状态</option>
            {visibleFilters.slice(shortcuts.length, -1).map(([key, label]) => <option value={key} key={key}>{label}</option>)}
          </select>
          {!projectId && !group && (
            <select aria-label="筛选项目" value={projectFilter} onChange={(e) => { chooseProject(e.target.value); setChosen(new Map()); }}>
              <option value="">全部项目</option>
              {[...projects].map(([key, title]) => <option value={key} key={key}>{title}</option>)}
            </select>
          )}
          <select aria-label="筛选责任方" value={partyFilter} onChange={(e) => { chooseParty(e.target.value); setChosen(new Map()); }}>
            <option value="">全部责任方</option>
            {data.parties.filter((p) => owners.has(p.id)).map((p) =>
              <option value={p.id} key={p.id}>
                {p.name} · {p.kind === "unit" ? "单元" : "人员"}{partyStatus(p) && " · " + partyStatus(p)}
              </option>)}
          </select>
          <label>截止日 <input type="date" aria-label="筛选截止日" value={due} onChange={(e) => { setDue(e.target.value); setChosen(new Map()); }} /></label>
          {(projectFilter || partyFilter || due) && <Button type="link" size="small" onClick={() => {
            chooseParty(""); chooseProject(""); setDue(""); setChosen(new Map());
          }}>清除筛选</Button>}
        </div>
      </>}
      {problem && <Alert type="error" title={problem} closable onClose={() => setProblem("")} />}
      {blocked > 0 && <p className="project-warn" role="status">
        {blocked} 项待下发的责任方不可用，复制和批量下发时会跳过。请逐项更换，或到
        <a href="#/projects?view=directory">人员与群组</a>恢复或启用。
      </p>}
      {!!drafts.length && (
        <div className="collab-batch">
          {!single && <Checkbox disabled={busy} checked={selected.length === drafts.length}
            indeterminate={!!selected.length && selected.length < drafts.length}
            onChange={(e) => setChosen(new Map(e.target.checked ? drafts.map((row) => [row.id, selectionKey(row)]) : []))}>
            {blocked ? "全选可下发" : "全选待下发"} {drafts.length}
          </Checkbox>}
          {copyRows.length ? <Button size="small" icon={<Copy size={14} />} onClick={() => void copy(copyRows)}>
            复制交办内容（{copyRows.length}）
          </Button> : <span role="status">已选交付有变化，请重新勾选。</span>}
          {!!selected.length && <Button size="small" type="primary" disabled={busy || selected.length > 100}
            onClick={() => void dispatch()}>标记已下发（{selected.length}）</Button>}
          <small>{selected.length > 100 ? "单次最多 100 项" : "仅登记，消息由你发送"}</small>
        </div>
      )}
      {!visible.length ? (
        <div className="collab-empty">
          <p>{filter === "attention" ? "暂无逾期、待核对、需跟进、今日到期或待下发的交付。" : "未找到符合条件的交付。"}</p>
          <Button size="small" onClick={() => {
            chooseParty(""); chooseProject(""); setDue(""); selectFilter("all");
          }}>查看全部交付</Button>
        </div>
      ) : [...sections].map(([key, rows]) => {
        const item = grouping === "groupId" ? groups.get(key) : undefined;
        const folded = grouping !== "none" && filter === "all" ? rows.filter((row) => !isOpen(row)) : [];
        return (
          <div className="collab-section" key={key}>
            {grouping !== "none" && <>
              {item ? renderHeading(item) : <h3>{rows[0].partyName}</h3>}
              {byGroup && byGroup.size > 1 && <Summary rows={byGroup.get(key) ?? rows} />}
            </>}
            {(folded.length ? rows.filter(isOpen) : rows).map(renderRow)}
            {folded.length > 0 && <details className="collab-closed">
              <summary>已通过或取消（{folded.length}）</summary>{folded.map(renderRow)}
            </details>}
          </div>
        );
      })}
      {form && <DeliveryActionDialog {...form} parties={data.parties} today={data.today}
        close={() => setForm(undefined)} submit={save} />}
      {history !== undefined && <DeliveryHistory id={history} close={() => setHistory(undefined)}
        undo={(row) => save(row, "undo")} />}
      {!!manual && <Modal open centered title="请选择并复制交办内容" footer={null} onCancel={() => setManual("")}>
        <Input.TextArea readOnly autoFocus value={manual} rows={9} onFocus={(e) => e.target.select()} />
      </Modal>}
    </section>
  );
}
