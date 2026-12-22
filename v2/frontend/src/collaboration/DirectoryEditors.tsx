import { Alert, Button, Checkbox, Input, Modal, type InputRef } from "antd";
import { Plus, Search } from "lucide-react";
import { useRef, useState } from "react";
import { useWorkbench } from "../context";
import {
  createParty, createPartyGroup, updateParty, updatePartyGroup, type Party, type PartyGroup, type PartyKind,
} from "./api";

export const kindNames = { person: "人员", unit: "协作单元" };
export const normalize = (value: string) => value.trim().normalize("NFKC").toLowerCase();
export const matches = (party: Party, term: string) => normalize(party.name + " " + party.contact).includes(normalize(term));
export const status = (entry: Party | PartyGroup) => entry.deleted ? "已删除" : !entry.active ? "已停用" : "";
const errorText = (err: unknown) => err instanceof Error ? err.message : "保存失败，请重试";

function Activity({ active, change, busy }: { active: boolean; change: (next: boolean) => void; busy: boolean }) {
  return <label className="collab-field">使用状态
    <select value={active ? "active" : "inactive"} disabled={busy} onChange={(e) => change(e.target.value === "active")}>
      <option value="active">启用</option><option value="inactive">停用</option>
    </select>
    <small>停用后不再用于新交办，保留已有记录。</small>
  </label>;
}

export function PartyEditor({ entry, initialKind, close, onSaved, selecting = false }: {
  entry?: Party; initialKind: PartyKind; close: () => void; onSaved: (party: Party) => void; selecting?: boolean;
}) {
  const { refresh, message } = useWorkbench();
  const [kind, setKind] = useState(entry?.kind ?? initialKind);
  const [name, setName] = useState(entry?.name ?? "");
  const [contact, setContact] = useState(entry?.contact ?? "");
  const [active, setActive] = useState(entry?.active ?? true);
  const [pending, setPending] = useState<"more" | "save">();
  const [error, setError] = useState("");
  const input = useRef<InputRef>(null);
  const busy = !!pending;
  const invalid = !name.trim() || busy;
  async function save(more = false) {
    if (invalid) return;
    setPending(more ? "more" : "save");
    setError("");
    try {
      const values = { name: name.trim(), contact: kind === "unit" ? contact.trim() : "" };
      const saved = entry ? await updateParty(entry, { ...values, active }) : await createParty({ ...values, kind });
      message.success({ key: "party-directory", content: selecting ? "已保存到名录并选为成员" : kindNames[kind] + "已保存" });
      refresh();
      onSaved(saved);
      if (more) {
        setName("");
        setContact("");
        requestAnimationFrame(() => input.current?.focus());
      } else close();
    } catch (err) {
      setError(errorText(err));
    } finally { setPending(undefined); }
  }
  return <Modal open centered className="collab-modal pd-modal" title={(entry ? "编辑" : "新增") + kindNames[kind]}
    mask={{ closable: false }} closable={!busy} keyboard={!busy} onCancel={close}
    footer={<div className="pd-actions">
      <Button onClick={close} disabled={busy}>取消</Button>
      {!entry && !selecting && <Button onClick={() => void save(true)} disabled={invalid}
        loading={pending === "more"}>保存并继续</Button>}
      <Button type="primary" onClick={() => void save()} disabled={invalid}
        loading={pending === "save"}>{selecting ? "保存并选入" : "保存"}</Button>
    </div>}>
    <div className="collab-form">
      {!entry && <label className="collab-field">类型
        <select value={kind} disabled={busy} onChange={(e) => setKind(e.target.value as PartyKind)}>
          <option value="person">人员</option><option value="unit">协作单元</option>
        </select>
      </label>}
      <label className="collab-field">{kind === "unit" ? "单元名称" : "姓名"}
        <Input ref={input} autoFocus disabled={busy} maxLength={120} value={name}
          onChange={(e) => setName(e.target.value)} placeholder={kind === "unit" ? "例如，设备科" : "填写姓名"} />
      </label>
      {kind === "unit" && <label className="collab-field">联络人（可选）
        <Input disabled={busy} maxLength={120} value={contact} onChange={(e) => setContact(e.target.value)} />
      </label>}
      {entry && <Activity active={active} change={setActive} busy={busy} />}
      {error && <Alert type="error" title={error} />}
    </div>
  </Modal>;
}

export function PartyGroupEditor({ entry, parties, close, onSaved }: {
  entry?: PartyGroup; parties: Party[]; close: () => void; onSaved: () => void;
}) {
  const { refresh, message } = useWorkbench();
  const [name, setName] = useState(entry?.name ?? "");
  const [active, setActive] = useState(entry?.active ?? true);
  const [ids, select] = useState(entry?.memberIds ?? []);
  const [term, search] = useState("");
  const [filter, choose] = useState<"all" | PartyKind | "selected">("all");
  const [adding, setAdding] = useState(false);
  const [recent, setRecent] = useState<Party[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const byId = new Map([...recent, ...parties].map((item) => [item.id, item]));
  const available = [...byId.values()].filter((p) => p.active || entry?.memberIds.includes(p.id) || ids.includes(p.id));
  const shown = available.filter((p) => matches(p, term) &&
    (filter === "all" || (filter === "selected" ? ids.includes(p.id) : filter === p.kind)));
  const newIds = shown.filter((p) => p.active && !ids.includes(p.id)).map((p) => p.id);
  const inactive = ids.filter((id) => !byId.get(id)?.active);
  const invalid = !name.trim() || !ids.length || ids.length > 50 || busy
    || inactive.some((id) => !entry?.memberIds.includes(id));
  async function save() {
    if (invalid) return;
    setBusy(true);
    setError("");
    try {
      const values = { name: name.trim(), memberIds: ids };
      if (entry) await updatePartyGroup(entry, { ...values, active });
      else await createPartyGroup(values);
      message.success({ key: "party-directory", content: "群组已保存" });
      refresh();
      onSaved();
      close();
    } catch (err) {
      setError(errorText(err));
    } finally { setBusy(false); }
  }
  return <Modal open centered width={620} className="collab-modal pd-modal" title={entry ? "编辑群组" : "新建群组"}
    mask={{ closable: false }} closable={!busy} keyboard={!busy && !adding} onCancel={close}
    okText="保存群组" cancelText="取消" onOk={() => void save()} confirmLoading={busy}
    okButtonProps={{ disabled: invalid }} cancelButtonProps={{ disabled: busy }}>
    <div className="collab-form">
      <label className="collab-field">群组名称
        <Input autoFocus maxLength={120} disabled={busy} value={name} onChange={(e) => setName(e.target.value)}
          placeholder="例如，每月上报单位" />
      </label>
      <div className="pd-picker">
        <div className="pd-bar">
          <strong aria-live="polite">已选 {ids.length} / 50</strong>
          <Button icon={<Plus size={15} />} size="small" disabled={busy || ids.length >= 50}
            onClick={() => setAdding(true)}>新增成员</Button>
        </div>
        <Input allowClear aria-label="查找群组成员" prefix={<Search size={15} />} value={term}
          onChange={(e) => search(e.target.value)} placeholder="搜索姓名、单元或联络人" />
        <div className="pd-bar">
          <div className="pd-tabs" role="group" aria-label="成员范围">
            {([["all","全部"],["person","人员"],["unit","协作单元"],["selected","已选"]] as const).map(([key,label]) =>
              <button key={key} type="button" aria-pressed={filter === key} onClick={() => {
                choose(key);
                if (key === "selected") search("");
              }}>{label}</button>)}
          </div>
          {filter !== "selected" && <Button size="small" type="link"
            disabled={busy || !newIds.length || ids.length + newIds.length > 50}
            onClick={() => select([...ids, ...newIds])}>全选当前结果</Button>}
        </div>
        <div className="pd-members" role="group" aria-label="选择群组成员">
          {shown.map((p) => {
            const checked = ids.includes(p.id);
            return <Checkbox key={p.id} checked={checked}
              disabled={busy || (!checked && (ids.length >= 50 || !p.active && !entry?.memberIds.includes(p.id)))}
              onChange={() => select(checked ? ids.filter((id) => id !== p.id) : [...ids, p.id])}>
              <span>{p.name}</span>
              <small>{kindNames[p.kind]}{p.contact && " · " + p.contact}{!p.active && " · " + status(p)}</small>
            </Checkbox>;
          })}
          {!shown.length && <p>{term || filter !== "all" ? "当前范围没有匹配的成员。" : "名录还是空的。点「新增成员」可直接登记人员或协作单元。"}</p>}
        </div>
        {ids.length + newIds.length > 50 && <small>每组最多 50 名成员，请缩小范围或逐项勾选。</small>}
        {!!inactive.length && <small className="pd-warning">已选中 {inactive.length} 名停用或已删除的成员，交办时会跳过。新选的失效成员需先移除。</small>}
        <small>人员和协作单元可混选。调整成员只影响下次选用，已有交付保持原样。</small>
      </div>
      {entry && <Activity active={active} change={setActive} busy={busy} />}
      {error && <Alert type="error" title={error} />}
    </div>
    {adding && <PartyEditor initialKind={filter === "unit" ? "unit" : "person"} close={() => setAdding(false)}
      selecting onSaved={(saved) => {
        setRecent((old) => [...old, saved]);
        select([...ids, saved.id]);
        search("");
        choose("selected");
      }} />}
  </Modal>;
}
