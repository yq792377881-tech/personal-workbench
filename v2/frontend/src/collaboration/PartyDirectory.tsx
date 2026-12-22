import { Alert, Button, Input, Modal, Skeleton } from "antd";
import { Building2, ContactRound, FolderPlus, Plus, RotateCcw, Search, Trash2, UserRound, Users } from "lucide-react";
import { useState } from "react";
import { useApi } from "../api";
import { useWorkbench } from "../context";
import { changeDirectoryDeletion, getCollaboration, type Collaboration, type Party, type PartyGroup } from "./api";
import { kindNames, matches, normalize, PartyEditor, PartyGroupEditor, status } from "./DirectoryEditors";
import "./partyDirectory.css";

type Entry = Party | PartyGroup;
type Tab = "all" | "person" | "unit" | "groups" | "deleted";
type Props = {
  initialTab?: Tab;
  onPick?: (group: PartyGroup, parties: Party[]) => void;
  onCreate?: (partyIds: number[]) => void;
};
const isGroup = (entry: Entry): entry is PartyGroup => "memberIds" in entry;
const typeName = (entry: Entry) => isGroup(entry) ? "群组" : kindNames[entry.kind];
const tabs = [["all", "全部"], ["person", "人员"], ["unit", "协作单元"], ["groups", "群组"], ["deleted", "已删除"]] as const;

export function PartyDirectory({ close, ...props }: Props & { close: () => void }) {
  const { data, error } = useApi(() => getCollaboration({ directory: 1 }));
  const { refresh } = useWorkbench();
  return <Modal open centered className="collab-modal pd-modal" width={820} title="人员与群组"
    footer={null} mask={{ closable: false }} onCancel={close}>
    {error ? <Alert type="error" title={error} action={<Button onClick={refresh}>重试</Button>} /> :
      data ? <DirectoryPanel {...props} data={data} /> : <Skeleton active />}
  </Modal>;
}

export function DirectoryPanel({ data, initialTab = "all", onPick, onCreate }: Props & { data: Collaboration }) {
  const { refresh, message } = useWorkbench();
  const [tab, setTab] = useState<Tab>(initialTab);
  const [term, search] = useState("");
  const [party, editParty] = useState<Party | null>();
  const [group, editGroup] = useState<PartyGroup | null>();
  const [deleting, confirmDelete] = useState<Entry>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const parties = data.parties;
  const groups = data.partyGroups ?? [];
  const byId = new Map(parties.map((p) => [p.id, p]));
  const memberships = new Map<number, string[]>();
  for (const item of groups) if (!item.deleted) {
    for (const id of item.memberIds) {
      if (!memberships.has(id)) memberships.set(id, []);
      memberships.get(id)!.push(item.name);
    }
  }
  const entries = [...groups, ...parties];
  const lists = {
    all: entries.filter((entry) => !entry.deleted),
    person: parties.filter((p) => !p.deleted && p.kind === "person"),
    unit: parties.filter((p) => !p.deleted && p.kind === "unit"),
    groups: groups.filter((g) => !g.deleted),
    deleted: entries.filter((entry) => entry.deleted),
  };
  const filtered = lists[tab].filter((entry) => {
    if (!isGroup(entry)) return matches(entry, term);
    return normalize(entry.name).includes(normalize(term)) || entry.memberIds.some((id) => {
      const member = byId.get(id);
      return member && !member.deleted && matches(member, term);
    });
  });

  function show(next: Tab) {
    setTab(next);
    search("");
    setError("");
  }
  async function change(entry: Entry, remove: boolean) {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const saved = await changeDirectoryDeletion(entry, remove);
      message.success({ key: "party-directory",
        content: remove ? "已移至「已删除」，可随时恢复" : saved.active ? "已恢复" : "已恢复，仍为停用状态" });
      confirmDelete(undefined);
    } catch (err) {
      setError(err instanceof Error ? err.message : "操作未完成，请重试");
    } finally {
      refresh();
      setBusy(false);
    }
  }
  function row(entry: Entry) {
    const collection = isGroup(entry);
    const Icon = collection ? Users : entry.kind === "unit" ? Building2 : UserRound;
    const members = collection ? entry.memberIds.map((id) => byId.get(id)).filter((p): p is Party => !!p?.active && !p.deleted) : [];
    const ignored = collection ? entry.memberIds.length - members.length : 0;
    const linked = collection ? [] : memberships.get(entry.id) ?? [];
    const summary = (collection ? members.map((p) => p.name) : linked).join("、");
    return <li className="pd-row" key={(collection ? "g" : "p") + entry.id} aria-label={typeName(entry) + " " + entry.name}>
      <div className="pd-icon" data-kind={collection ? "groups" : entry.kind}><Icon size={19} aria-hidden /></div>
      <div className="pd-copy">
        <div className="pd-name"><strong>{entry.name}</strong>
          <small>{typeName(entry)}{collection && " · " + members.length + " 名可用"}</small>
          {!!status(entry) && <small className="pd-warning">{status(entry)}</small>}
          {!!ignored && <small className="pd-warning">{ignored} 名已停用或删除</small>}
        </div>
        {!!summary && <small className="pd-summary" title={summary}>{!collection && "所属群组 · "}{summary}</small>}
        {!collection && entry.contact && <small className="pd-summary">联络人 · {entry.contact}</small>}
      </div>
      <div className="pd-actions">
        {entry.deleted ? (
          <Button size="small" disabled={busy} icon={<RotateCcw size={14} />} onClick={() => void change(entry, false)}>恢复</Button>
        ) : <>
          {collection && entry.active && (onPick || onCreate) && <Button size="small" disabled={busy || !members.length}
            onClick={() => onPick ? onPick(entry, parties) : onCreate?.(members.map((m) => m.id))}>
            {onPick ? "选入清单" : "用此群组交办"}
          </Button>}
          <Button size="small" type="text" disabled={busy}
            onClick={() => collection ? editGroup(entry) : editParty(entry)}>编辑</Button>
          <Button size="small" type="text" className="pd-delete" disabled={busy}
            aria-label={"删除" + typeName(entry) + " " + entry.name} title="删除"
            icon={<Trash2 size={16} />} onClick={() => { setError(""); confirmDelete(entry); }} />
        </>}
      </div>
    </li>;
  }
  const affected = deleting && !isGroup(deleting) ? memberships.get(deleting.id)?.length ?? 0 : 0;
  return <section className="pd-panel project-paper" aria-label="责任方名录">
    <div className="pd-bar">
      <div className="pd-intro"><h2>责任方名录</h2><small>把常用人员和协作单元编成群组，交办时一次选入。</small></div>
      <div className="pd-actions">
        <Button icon={<Plus size={15} />} disabled={busy} onClick={() => editParty(null)}>新增人员或单元</Button>
        <Button type="primary" icon={<FolderPlus size={16} />} disabled={busy} onClick={() => editGroup(null)}>新建群组</Button>
      </div>
    </div>
    <div className="pd-bar pd-tools">
      <div role="group" className="pd-tabs" aria-label="名录分类">
        {tabs.map(([key, label]) => <button type="button" key={key} aria-pressed={tab === key}
          onClick={() => show(key)}>{label} <span>{lists[key].length}</span></button>)}
      </div>
      <Input allowClear aria-label="搜索责任方名录" prefix={<Search size={15} />} placeholder="搜索名称、成员或联络人"
        value={term} onChange={(e) => search(e.target.value)} />
    </div>
    {tab === "deleted" && <p className="pd-desc">恢复后会沿用删除前的启用状态和仍保留的群组关系。已有交付始终保留。</p>}
    {error && !deleting && <Alert type="error" title={error} />}
    {filtered.length ? <ul className="pd-list">{filtered.map(row)}</ul> :
      <div className="pd-empty" role="status">
        <ContactRound size={32} aria-hidden />
        {term.trim() ? <><strong>没有匹配的记录</strong><Button type="link" onClick={() => search("")}>清除搜索</Button></> :
          tab === "deleted" ? <strong>暂无已删除记录</strong> : tab === "groups" ? <>
            <strong>还没有群组</strong><small>新建群组时可直接添加成员，也可以在交付清单里把已选名单存为群组。</small>
          </> : <><strong>还没有{tab === "all" ? "责任方" : kindNames[tab]}</strong>
            <small>个人独立交一份，登记为人员。由一个科室汇总交一份，登记为协作单元。</small></>}
      </div>}
    {party !== undefined && <PartyEditor entry={party ?? undefined} initialKind={tab === "unit" ? "unit" : "person"}
      onSaved={(saved) => show(tab === "all" ? tab : saved.kind)}
      close={() => editParty(undefined)} />}
    {group !== undefined && <PartyGroupEditor entry={group ?? undefined} parties={parties}
      onSaved={() => show(tab === "all" ? tab : "groups")}
      close={() => editGroup(undefined)} />}
    {deleting && <Modal open centered className="collab-modal pd-modal" title={"删除" + typeName(deleting) + "？"}
      mask={{ closable: false }} okText="确认删除" okButtonProps={{ danger: true }} confirmLoading={busy}
      cancelText="取消" cancelButtonProps={{ disabled: busy }} closable={!busy} keyboard={!busy}
      onCancel={() => { confirmDelete(undefined); setError(""); }} onOk={() => void change(deleting, true)}>
      <div className="collab-form">
        <strong>{deleting.name}</strong>
        {isGroup(deleting) ? <span>只移除此群组，名录里的人员、协作单元和已有交付都会保留。</span> :
          <span>{!!affected && "关联的 " + affected + " 个群组将跳过该成员。"}已有交付和核对记录会保留。待下发的交付需要更换责任方或先恢复该成员。</span>}
        <small>可在「人员与群组 → 已删除」恢复。</small>
        {error && <Alert type="error" title={error} />}
      </div>
    </Modal>}
  </section>;
}
