import { Alert, Button, Input, Modal, Select } from "antd";
import { BookUser, Layers, UsersRound } from "lucide-react";
import { useRef, useState } from "react";
import { useWorkbench } from "../context";
import { createPartyGroup, type Party, type PartyGroup } from "./api";
import { PartyDirectory } from "./PartyDirectory";

export const maxDeliveryRows = 50;
export const isAvailable = (item?: Party | PartyGroup) => !!item?.active && !item.deleted;

type Props = {
  groups: PartyGroup[];
  parties: Map<number, Party>;
  selected: number[];
  existing: Set<number>;
  rowCount: number;
  disabled: boolean;
  onAdd: (members: Party[]) => void;
};

export function planGroupAddition(
  group: PartyGroup, directory: Map<number, Party>, selected: number[], existing: Set<number>, rowCount: number,
) {
  const added: Party[] = [];
  const seen = new Set(selected);
  let unavailable = 0, repeated = 0, assigned = 0;
  for (const id of group.memberIds) {
    const member = directory.get(id);
    if (!member || !isAvailable(member)) unavailable++;
    else if (seen.has(id)) repeated++;
    else if (existing.has(id)) assigned++;
    else added.push(member);
    seen.add(id);
  }
  const remaining = Math.max(0, maxDeliveryRows - rowCount);
  if (added.length > remaining) {
    return { added: [], warning: true, note: `本次还可添加 ${remaining} 项，整组需新增 ${added.length} 项。本组未加入，请分批添加。` };
  }
  const note = [
    `「${group.name}」新增 ${added.length} 项`,
    repeated && `${repeated} 位已选`,
    assigned && `${assigned} 位已有相同交付`,
    unavailable && `${unavailable} 位已停用或删除`,
  ].filter(Boolean).join(" · ");
  return { added, warning: false, note };
}

export function PartyGroupPicker({ groups, parties, selected, existing, rowCount, disabled, onAdd }: Props) {
  const [panel, setPanel] = useState<"directory" | "save">();
  const [result, setResult] = useState<{ note: string; warning: boolean; ids: string; count: number }>();
  const options = groups.filter(isAvailable).map((group) => {
    const names = group.memberIds.flatMap((id) => {
      const member = parties.get(id);
      return member && isAvailable(member) ? [member.name] : [];
    });
    const excluded = group.memberIds.length - names.length;
    return {
      group, value: group.id, label: group.name, members: names.join("、"),
      count: `${names.length} 位可选` + (excluded ? ` · ${excluded} 位不可用` : ""),
    };
  });
  function pick(group: PartyGroup, source?: Party[]) {
    setPanel(undefined);
    if (!isAvailable(group) || disabled) return;
    const directory = source ? new Map(source.map((party) => [party.id, party])) : parties;
    const { added, ...feedback } = planGroupAddition(group, directory, selected, existing, rowCount);
    if (added.length) onAdd(added);
    setResult({ ...feedback, ids: [...selected, ...added.map((m) => m.id)].join(), count: rowCount + added.length });
  }
  return (
    <>
      <div className="dc-groups">
        <Select aria-label="按群组添加" prefix={<Layers size={15} />} disabled={disabled || !options.length}
          placeholder={options.length ? "按群组添加 · 搜索群组或成员" : "暂无可用群组"}
          showSearch={{ optionFilterProp: ["label", "members"] }} notFoundContent="没有匹配的群组"
          value={null} options={options} onSelect={(_, option) => pick(option.group)}
          optionRender={({ data }) => (
            <div className="dc-group-option" title={data.label + " · " + data.members}>
              <strong>{data.label}</strong><span>{data.count}</span>
              {data.members && <small>{data.members}</small>}
            </div>
          )} />
        <Button size="small" disabled={disabled} icon={<BookUser size={15} />} onClick={() => setPanel("directory")}>
          管理群组
        </Button>
        {!!selected.length && (
          <Button size="small" icon={<UsersRound size={15} />} onClick={() => setPanel("save")}
            disabled={disabled || selected.length > maxDeliveryRows || selected.some((id) => !isAvailable(parties.get(id)))}>
            存为群组
          </Button>
        )}
      </div>
      {result?.ids === selected.join() && result.count === rowCount &&
        <div className="dc-note" role="status" data-warning={result.warning}>{result.note}</div>}
      {panel === "directory" && <PartyDirectory close={() => setPanel(undefined)} initialTab="groups" onPick={pick} />}
      {panel === "save" && (
        <SaveGroup members={selected.map((id) => parties.get(id)!)} close={() => setPanel(undefined)} />
      )}
    </>
  );
}

function SaveGroup({ members, close }: { members: Party[]; close: () => void }) {
  const { refresh, message } = useWorkbench();
  const [name, setName] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const saving = useRef(false);
  const available = members.every(isAvailable);

  async function save() {
    if (!name.trim() || !available || saving.current) return;
    saving.current = true;
    setBusy(true);
    setError("");
    try {
      const saved = await createPartyGroup({ name: name.trim(), memberIds: members.map((member) => member.id) });
      message.success(`已保存群组「${saved.name}」`);
      refresh();
      close();
    } catch (err) {
      setError(err instanceof Error ? err.message : "群组保存失败，请重试。");
      setBusy(false);
      saving.current = false;
    }
  }
  return (
    <Modal centered open title="将已选成员存为群组" okText="保存群组" cancelText="返回清单"
      mask={{ closable: false }} closable={!busy} keyboard={!busy} onCancel={close}
      onOk={() => void save()} confirmLoading={busy} cancelButtonProps={{ disabled: busy }}
      okButtonProps={{ disabled: !name.trim() || !available }}>
      <div className="dc-form">
        <label className="dc-field">群组名称
          <Input autoFocus disabled={busy} maxLength={120} value={name} placeholder="例如，各专业组负责人"
            onChange={(e) => setName(e.target.value)}
            onPressEnter={(e) => { if (!e.nativeEvent.isComposing) void save(); }} />
        </label>
        {available ? (
          <>
            <div className="dc-group-preview">
              {members.map((member) => member.name + (member.kind === "unit" ? "（协作单元）" : "")).join("、")}
            </div>
            <p className="dc-note">只保存这 {members.length} 位成员，交付要求和期限留在本次清单中。</p>
          </>
        ) : <Alert type="warning" title="部分成员已不可用，请返回清单重新选择。" />}
        {error && <Alert type="error" title={error} />}
      </div>
    </Modal>
  );
}
