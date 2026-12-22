import { Alert, Button, Checkbox, Input, Modal, Select } from "antd";
import { CalendarDays, CopyPlus, Plus, Send, Trash2, Users } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { api, useApi } from "../api";
import { useWorkbench } from "../context";
import { getGoals } from "../goals/api";
import type { Project } from "../projects/model";
import { isAvailable, maxDeliveryRows, PartyGroupPicker } from "./PartyGroupPicker";
import {
  createDeliveryGroup,
  createParty,
  getCollaboration,
  updateDeliveryGroup,
  type Delivery,
  type DeliveryGroup,
  type NewDelivery,
  type Party,
  type PartyKind,
} from "./api";
import "./deliveryCreate.css";

type Props = {
  projects: Project[];
  initialProjectId?: number;
  initialMatterId?: number;
  initialMilestoneId?: number;
  initialGoalId?: number;
  initialPartyIds?: number[];
  group?: DeliveryGroup;
  onClose: () => void;
  onSaved: (group: DeliveryGroup, deliveries: Delivery[]) => void;
};
type Row = NewDelivery & { key: number; partyId: number; title: string };
const kindLabels: Record<PartyKind, string> = { person: "人员", unit: "协作单元" };
const emptyParty = { name: "", kind: "person" as PartyKind, contact: "" };

export function DeliveryCreate({
  projects, initialProjectId, initialMatterId, initialMilestoneId, initialGoalId, initialPartyIds, group, onClose, onSaved,
}: Props) {
  const form = useId();
  const { message, refresh } = useWorkbench();
  const directory = useApi(() => getCollaboration(group ? { groupId: group.id } : { directory: 1 }), [group?.id]);
  const matters = useApi(() => api.matters.list("all"));
  const goals = useApi(() => initialGoalId ? getGoals() : Promise.resolve(null), [initialGoalId]);
  const [recent, setRecent] = useState<{ prior: typeof directory.data; members: Party[] }>();
  const [title, setTitle] = useState(group?.title ?? "");
  const [description, setDescription] = useState(group?.description ?? "");
  const [projectId, setProject] = useState<number | null>(group?.projectId ?? initialProjectId ?? null);
  const [matterId, setMatter] = useState<number | null>(group?.matterId ?? initialMatterId ?? null);
  const [milestoneId, setMilestone] = useState<number | null>(group?.milestoneId ?? initialMilestoneId ?? null);
  // 从名录发起交办时只带入一次。刷新名录或增减群组成员不会改写草稿。
  const [rows, setRows] = useState<Row[]>(() => [...new Set(initialPartyIds)].map((partyId, index) => ({
    partyId, key: -1 - index, title: "", dueDate: null, dueTime: null,
  })));
  const [adding, setAdding] = useState(false);
  const [party, setParty] = useState(emptyParty);
  const [partyError, setPartyError] = useState("");
  const [batchDate, setBatchDate] = useState("");
  const [batchTime, setBatchTime] = useState("");
  const [pending, setPending] = useState<"group" | "party">();
  const [error, setError] = useState("");
  const [discard, setDiscard] = useState(false);
  const errorBox = useRef<HTMLDivElement>(null);
  useEffect(() => { if (error) errorBox.current?.scrollIntoView({ block: "nearest" }); }, [error]);
  const sequence = useRef(0);
  const saving = useRef(false);
  const focusParty = useRef<HTMLInputElement | null>(null);
  useEffect(() => { if (adding) focusParty.current?.focus(); }, [adding]);

  const parties = new Map((directory.data?.parties ?? []).map((entry) => [entry.id, entry]));
  if (recent?.prior === directory.data) for (const entry of recent.members) parties.set(entry.id, entry);
  const selected = [...new Set(rows.map((row) => row.partyId))];
  const unavailable = selected.filter((id) => !isAvailable(parties.get(id)));
  const nameCounts = new Map<string, number>();
  for (const id of selected) {
    const member = parties.get(id);
    if (member) nameCounts.set(member.name, (nameCounts.get(member.name) ?? 0) + 1);
  }
  function displayName(id: number) {
    if (!directory.data) return directory.error ? "名录暂不可用" : "正在读取成员";
    const member = parties.get(id);
    if (!member) return "责任方 #" + id;
    return (nameCounts.get(member.name) ?? 0) > 1 ? member.name + " · " + kindLabels[member.kind] : member.name;
  }
  const targetGoal = goals.data?.goals.find((goal) => goal.id === initialGoalId);
  const project = projects.find((item) => item.id === projectId);
  const projectChoices = projects.filter((item) => !item.archived || item.id === group?.projectId);
  const milestoneChoices = project?.milestones.filter((item) => item.id != null) ?? [];
  const existing = (directory.data?.deliveries ?? []).filter((item) => item.groupId === group?.id && item.status !== "cancelled");
  const normalized = (text: string) => text.trim().normalize("NFKC").toLowerCase();
  const duplicateKeys = new Set(existing.map((item) => item.partyId + ":" + normalized(item.title)));
  const assigned = new Set(existing.filter((item) => normalized(item.title) === normalized(title)).map((item) => item.partyId));
  const duplicated = rows.some((row) => {
    const key = row.partyId + ":" + normalized(row.title.trim() || title);
    if (duplicateKeys.has(key)) return true;
    duplicateKeys.add(key);
    return false;
  });
  const hasChanges = !group || !!rows.length || title !== group.title || description !== group.description ||
    projectId !== group.projectId || matterId !== group.matterId || milestoneId !== group.milestoneId;
  const invalidReference = (projectId != null && !projectChoices.some((item) => item.id === projectId))
    || (milestoneId != null && !milestoneChoices.some((item) => item.id === milestoneId))
    || (matterId != null && !matters.data?.results.some((item) => item.id === matterId))
    || (!!initialGoalId && !targetGoal);
  const canSave = !pending && !!directory.data && !unavailable.length && title.trim() && (group || rows.length > 0) && rows.length <= maxDeliveryRows &&
    !duplicated && !invalidReference && hasChanges && !(adding && party.name.trim());

  function cancel() {
    if (pending) return;
    if ((group ? hasChanges : title.trim() || description.trim() || rows.length) || party.name.trim()) setDiscard(true);
    else onClose();
  }

  function newRow(partyId: number): Row {
    return { key: ++sequence.current, partyId, title: "", dueDate: batchDate || null, dueTime: batchDate && batchTime || null };
  }
  function selectParties(ids: number[]) {
    const current = new Set(rows.map((row) => row.partyId));
    const added = ids.filter((id) => !current.has(id)).map(newRow);
    setRows([...rows.filter((row) => ids.includes(row.partyId)), ...added]);
  }
  function addMembers(members: Party[]) {
    setRecent((last) => ({
      prior: directory.data,
      members: [...(last?.prior === directory.data ? last.members : []), ...members],
    }));
    setRows([...rows, ...members.map((member) => newRow(member.id))]);
  }
  function updateRow(key: number, change: Partial<NewDelivery>) {
    setRows((old) => old.map((row) => row.key === key ? { ...row, ...change } as Row : row));
  }
  async function addParty() {
    if (saving.current || !party.name.trim()) return;
    saving.current = true;
    setPartyError("");
    setPending("party");
    try {
      const saved = await createParty({ ...party, name: party.name.trim(), contact: party.kind === "unit" ? party.contact.trim() : "" });
      if (!selected.includes(saved.id) && rows.length < maxDeliveryRows) addMembers([saved]);
      setParty(emptyParty);
      setAdding(false);
      refresh();
      message.success("已保存责任方");
    } catch (err) {
      setPartyError(err instanceof Error ? err.message : "无法保存责任方，请重试");
    } finally {
      saving.current = false;
      setPending(undefined);
    }
  }
  async function save() {
    if (saving.current || !canSave) return;
    saving.current = true;
    setPending("group");
    setError("");
    try {
      const values = {
        title: title.trim(), description: description.trim(), projectId, matterId, milestoneId,
        deliveries: rows.map(({ key: _, ...row }) => ({ ...row, title: row.title.trim() || title.trim() })),
      };
      const { deliveries, ...fields } = values;
      const saved = group
        ? await updateDeliveryGroup(group, { ...fields, ...(deliveries.length ? { deliveries } : {}) })
        : await createDeliveryGroup({ ...values, goalId: initialGoalId });
      onSaved(saved.group, saved.deliveries);
    } catch (err) {
      setError(err instanceof Error ? err.message : "清单保存失败，请重试");
    } finally {
      saving.current = false;
      setPending(undefined);
    }
  }
  return (
    <Modal centered open className="dc-dialog" title={group ? "编辑交付清单" : "新建交付清单"} width={760}
      mask={{ closable: false }} closable={!pending} keyboard={!pending}
      onCancel={cancel}
      okText={group ? "保存修改" : "创建清单"} cancelText="取消" confirmLoading={pending === "group"}
      okButtonProps={{ disabled: !canSave }}
      onOk={() => void save()}>
      <div className="dc-form">
        <label className="dc-field">
          交付清单名称
          <Input autoFocus value={title} maxLength={200} onChange={(event) => setTitle(event.target.value)}
            disabled={!!pending} placeholder="例如，收齐各单元设备台账" />
        </label>
        <label className="dc-field">
          共用要求
          <Input.TextArea value={description} maxLength={2000} onChange={(event) => setDescription(event.target.value)}
            disabled={!!pending} autoSize={{ minRows: 2, maxRows: 4 }} placeholder="每个责任方都需要知道的要求" />
        </label>
        <div className="dc-references">
          <div className="dc-field">
            <label htmlFor={form + "-project"}>归属项目</label>
            <Select id={form + "-project"} aria-label="归属项目" value={projectId ?? undefined} allowClear
              placeholder="暂不归项目" disabled={!!pending || milestoneId != null}
              showSearch={{ optionFilterProp: "label" }}
              onChange={(value?: number) => { setProject(value ?? null); setMilestone(null); }}
              options={projectChoices.map((item) => ({ value: item.id, label: item.title }))} />
          </div>
          <div className="dc-field">
            <label htmlFor={form + "-matter"}>关联领域</label>
            <Select id={form + "-matter"} aria-label="关联领域" value={matterId ?? undefined} allowClear
              showSearch={{ optionFilterProp: "label" }}
              placeholder="不关联" disabled={!!pending || !!matters.error} loading={!matters.data && !matters.error}
              onChange={(value?: number) => setMatter(value ?? null)}
              options={(matters.data?.results ?? []).map((item) => ({ value: item.id, label: item.title }))} />
          </div>
          <div className="dc-field">
            <label htmlFor={form + "-milestone"}>关联里程碑</label>
            <Select id={form + "-milestone"} aria-label="关联里程碑" value={milestoneId ?? undefined} allowClear
              placeholder={project ? "不关联" : "选项目后可关联"} disabled={!!pending || !project}
              onChange={(value?: number) => setMilestone(value ?? null)}
              options={milestoneChoices.map((item) => ({ value: item.id!, label: item.title }))} />
          </div>
        </div>
        {milestoneId != null && <p className="dc-note">更换项目时，请先清除当前里程碑关联。</p>}
        {(matters.error || goals.error || directory.error) && (
          <p role="alert">无法读取{matters.error ? "领域" : goals.error ? "目标" : "责任方"}。
            <Button size="small" type="link" onClick={refresh}>重新读取</Button>
          </p>
        )}
        {invalidReference && matters.data && (!initialGoalId || goals.data) && (
          <Alert type="warning" title="关联记录不存在或已归档，请检查后重新选择。" />
        )}
        {initialGoalId && !group && (
          <div className="dc-note">
            <CalendarDays size={15} />
            <span>本次新增的 {rows.length} 项交付将同时关联「{targetGoal?.title ?? "目标 #" + initialGoalId}」。</span>
          </div>
        )}
        <section className="dc-section" aria-label="责任方和交付要求">
          <div className="dc-heading">
            <h3><Users size={17} />{group ? "追加交付" : "分配给谁"}</h3>
            <Button size="small" icon={<Plus size={14} />} disabled={!!pending || (!adding && rows.length >= maxDeliveryRows)} onClick={() => setAdding(!adding)}>
              {adding ? "收起新增" : "新增责任方"}
            </Button>
          </div>
          <PartyGroupPicker groups={directory.data?.partyGroups ?? []} parties={parties} selected={selected}
            existing={assigned} rowCount={rows.length} disabled={!!pending || !directory.data} onAdd={addMembers} />
          <Select mode="multiple" aria-label="选择人员或协作单元" placeholder="搜索并选择人员或协作单元"
            showSearch={{ optionFilterProp: "label" }} value={selected} maxTagTextLength={18} maxTagCount="responsive"
            maxTagPlaceholder={(members) => "另 " + members.length + " 位"}
            labelRender={({ value, label }) => unavailable.includes(Number(value))
              ? displayName(Number(value)) + (directory.data ? "（不可用）" : "") : label}
            disabled={!!pending || !directory.data} loading={!directory.data && !directory.error} onChange={selectParties}
            notFoundContent="未找到，请点击「新增责任方」"
            options={[...parties.values()].filter(isAvailable).map((item) => ({
              value: item.id, label: item.name + " · " + kindLabels[item.kind],
              disabled: rows.length >= maxDeliveryRows && !selected.includes(item.id),
            }))} />
          {directory.data && !!unavailable.length && <Alert type="warning"
            title="有责任方已停用或删除，移除后即可保存。"
            action={<Button size="small" disabled={!!pending} onClick={() => selectParties(selected.filter((id) => !unavailable.includes(id)))}>
              移除不可用成员
            </Button>} />}
          {adding && (
            <div className="dc-directory">
              <label className="dc-field">名称
                <input ref={focusParty} value={party.name} maxLength={120}
                  onKeyDown={(e) => { if (e.key === "Enter" && !e.nativeEvent.isComposing && rows.length < maxDeliveryRows) void addParty(); }}
                  disabled={!!pending} onChange={(event) => setParty({ ...party, name: event.target.value })} />
              </label>
              <label className="dc-field">类型
                <select value={party.kind} disabled={!!pending}
                  onChange={(event) => setParty({ ...party, kind: event.target.value as PartyKind })}>
                  <option value="person">人员</option><option value="unit">协作单元</option>
                </select>
              </label>
              {party.kind === "unit" && <label className="dc-field">联络人（可选）
                <input value={party.contact} maxLength={120} disabled={!!pending}
                  onChange={(event) => setParty({ ...party, contact: event.target.value })} />
              </label>}
              <Button type="primary" size="small" onClick={() => void addParty()}
                loading={pending === "party"} disabled={!!pending || !party.name.trim() || rows.length >= maxDeliveryRows}>保存并选用</Button>
              <small>保存后加入本机名录，其他清单也能选用。</small>
              {partyError && <Alert type="error" title={partyError} />}
            </div>
          )}
        </section>
        {!!rows.length && (
          <section className="dc-section" aria-label="逐项交付期限">
            <div className="dc-heading"><h3><Send size={17} />待创建 {rows.length} 项</h3></div>
            <div className="dc-batch">
              <label className="dc-field">统一截止日期
                <input type="date" value={batchDate} disabled={!!pending}
                  onChange={(e) => { setBatchDate(e.target.value); if (!e.target.value) setBatchTime(""); }} />
              </label>
              <label className="dc-field">统一截止时刻（可选）
                <input type="time" value={batchTime} disabled={!!pending || !batchDate}
                  onChange={(e) => setBatchTime(e.target.value)} />
              </label>
              <Button size="small" disabled={!!pending || !batchDate}
                onClick={() => setRows(rows.map((row) => ({ ...row, dueDate: batchDate, dueTime: batchTime || null })))}>
                应用到全部
              </Button>
            </div>
            {rows.length >= maxDeliveryRows && <Alert type="info" title="每次最多添加 50 项，可保存后再追加。" />}
            {rows.map((row, index) => (
              <fieldset key={row.key} className="dc-row" disabled={!!pending}>
                <legend>{index + 1}. {displayName(row.partyId)}
                  {directory.data && unavailable.includes(row.partyId) && "（不可用）"}</legend>
                <div className="dc-fields">
                  <label className="dc-field dc-requirement">具体交付要求
                    <input value={row.title} maxLength={300} placeholder="留空则沿用清单名称"
                      onChange={(e) => updateRow(row.key, { title: e.target.value })} />
                  </label>
                  <label className="dc-field">截止日期
                    <input type="date" value={row.dueDate ?? ""} onChange={(e) => updateRow(row.key, {
                      dueDate: e.target.value || null, ...(!e.target.value ? { dueTime: null, dueTentative: false } : {}),
                    })} />
                  </label>
                  <label className="dc-field">截止时刻（可选）
                    <input type="time" value={row.dueTime ?? ""} disabled={!row.dueDate || !!pending}
                      onChange={(e) => updateRow(row.key, { dueTime: e.target.value || null })} />
                  </label>
                  <label className="dc-field">下次跟进（可选）
                    <input type="date" value={row.followUpDate ?? ""}
                      onChange={(e) => updateRow(row.key, { followUpDate: e.target.value || null })} />
                  </label>
                </div>
                <div className="dc-row-tools">
                  <Checkbox checked={!!row.dueTentative} disabled={!row.dueDate || !!pending}
                    onChange={(e) => updateRow(row.key, { dueTentative: e.target.checked })}>暂定期限</Checkbox>
                  <Checkbox checked={!!row.dispatched} disabled={!!pending}
                    onChange={(e) => updateRow(row.key, { dispatched: e.target.checked })}>已下发或约定</Checkbox>
                  <Button type="text" size="small" icon={<CopyPlus size={14} />} disabled={!!pending || rows.length >= maxDeliveryRows}
                    onClick={() => setRows([...rows.slice(0, index + 1), newRow(row.partyId), ...rows.slice(index + 1)])}>
                    再加一份
                  </Button>
                  <Button type="text" size="small" icon={<Trash2 size={14} />} disabled={!!pending}
                    aria-label={`移除第 ${index + 1} 项`} onClick={() => setRows(rows.filter((item) => item.key !== row.key))} />
                </div>
              </fieldset>
            ))}
            <p className="dc-note">按北京时间。只填日期时，当天结束前都可交付。未勾选已下发的条目会进入待下发列表。</p>
          </section>
        )}
        {duplicated && <Alert type="warning" title="同一责任方已有相同交付。请区分具体交付要求，或移除重复项。" />}
        {error && <div ref={errorBox}><Alert type="error" title={error} /></div>}
      </div>
      <Modal centered open={discard} title="放弃未保存的清单修改？" okText="放弃修改" cancelText="继续填写"
        onOk={onClose} onCancel={() => setDiscard(false)}>
        已保存到名录的人员、协作单元和群组会保留。
      </Modal>
    </Modal>
  );
}
