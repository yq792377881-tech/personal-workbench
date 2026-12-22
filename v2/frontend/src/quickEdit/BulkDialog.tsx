import { Alert, Button, Checkbox, DatePicker, Modal, Radio } from "antd";
import dayjs from "dayjs";
import { useId, useState } from "react";
import type { TaskInput } from "../api";
import { MatterPicker } from "../components/MatterPicker";
import { PRIORITY_OPTIONS, REPEAT_LABELS } from "../labels";
import type { Priority, Task } from "../types";
import "./bulkDialog.css";

type Changes = Partial<Pick<TaskInput, "dueDate" | "priority" | "matterId">>;
type Props = {
  tasks: Task[];
  today: string;
  onClose: () => void;
  onSubmit: (changes: Changes) => Promise<void>;
};

export function BulkDialog({ tasks, today, onClose, onSubmit }: Props) {
  const uid = useId();
  const [dueDate, setDate] = useState<string | null>();
  const [priority, setPriority] = useState<Priority>();
  const [matterId, setMatter] = useState<number | null>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const day = dayjs(today);
  const presets = [
    { label: "今天", value: today },
    { label: "明天", value: day.add(1, "day").format("YYYY-MM-DD") },
    { label: "下周一", value: day.add(8 - (day.day() || 7), "day").format("YYYY-MM-DD") },
  ];
  const repeating = tasks.filter((t) => t.repeat !== "none");
  const rows = tasks.map((task) => {
    const fields = [];
    if (dueDate !== undefined && dueDate !== task.dueDate) fields.push("截止日");
    if (priority !== undefined && priority !== task.priority) fields.push("优先级");
    if (matterId !== undefined && matterId !== (task.matter?.id ?? null)) fields.push("领域");
    return { task, fields };
  });
  const count = rows.filter((row) => row.fields.length).length;
  const problem =
    !tasks.length || tasks.length > 100
      ? "请选择 1 至 100 项待办。"
      : tasks.some((t) => t.status === "done")
        ? "请移除已完成的待办后再修改。"
        : dueDate === null && repeating.length
          ? "重复待办必须保留截止日期。请取消清除或移除重复待办。"
          : "";

  async function save() {
    if (busy || problem || !count) return;
    const changes: Changes = {};
    if (dueDate !== undefined) changes.dueDate = dueDate;
    if (priority !== undefined) changes.priority = priority;
    if (matterId !== undefined) changes.matterId = matterId;
    setBusy(true);
    setError("");
    try {
      await onSubmit(changes);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "修改失败，请核对后重试。");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      open
      centered
      width={520}
      className="bulk-dialog"
      title="批量修改待办"
      mask={{ closable: false }}
      closable={!busy}
      keyboard={!busy}
      onCancel={() => !busy && onClose()}
      footer={
        <>
          {(problem || error) && <Alert role="alert" type="error" title={problem || error} />}
          <Button onClick={onClose} disabled={busy}>
            取消
          </Button>
          <Button type="primary" loading={busy} disabled={!!problem || !count} onClick={save}>
            确认修改 {count} 项
          </Button>
        </>
      }
    >
      <p className="bulk-intro">已选 {tasks.length} 项。未指定的字段保持原值，排期不会移动。</p>
      <div className="bulk-caption">
        <label htmlFor={uid + "-date"}>截止日期</label>
        <Checkbox
          disabled={busy}
          checked={dueDate === null}
          onChange={(e) => setDate(e.target.checked ? null : undefined)}
        >
          清除日期
        </Checkbox>
      </div>
      <div className="bulk-dates">
        <DatePicker
          id={uid + "-date"}
          format="YYYY-MM-DD"
          placeholder={dueDate === null ? "清除截止日期" : "不改或选择日期"}
          value={dueDate ? dayjs(dueDate) : null}
          disabled={busy || dueDate === null}
          onChange={(d) => setDate(d?.format("YYYY-MM-DD"))}
        />
        {presets.map(({ label, value }) => (
          <Button
            key={label}
            disabled={busy}
            type={dueDate === value ? "primary" : "default"}
            aria-pressed={dueDate === value}
            onClick={() => setDate(dueDate === value ? undefined : value)}
          >
            {label}
          </Button>
        ))}
      </div>
      {repeating.length > 0 && (
        <p className="bulk-repeat">含 {repeating.length} 项重复待办。修改截止日会按新日期推算后续日期。</p>
      )}
      <div className="bulk-caption" id={uid + "-priority"}>
        优先级
      </div>
      <Radio.Group
        block
        optionType="button"
        buttonStyle="solid"
        aria-labelledby={uid + "-priority"}
        options={[{ label: "不改", value: "" }, ...PRIORITY_OPTIONS]}
        disabled={busy}
        value={priority ?? ""}
        onChange={(e) => setPriority(e.target.value || undefined)}
      />
      <div className="bulk-caption">
        <label htmlFor={uid + "-matter"}>所属领域</label>
        <Checkbox
          checked={matterId === null}
          disabled={busy}
          onChange={(e) => setMatter(e.target.checked ? null : undefined)}
        >
          解除关联
        </Checkbox>
      </div>
      <MatterPicker
        id={uid + "-matter"}
        disabled={busy || matterId === null}
        placeholder={matterId === null ? "解除所属领域" : "不改或选择领域"}
        value={matterId}
        onChange={setMatter}
      />
      <div className="bulk-caption" aria-live="polite">
        将修改 {count} 项 · 保持原样 {tasks.length - count} 项
      </div>
      <ul className="bulk-preview" aria-label="所选待办与变更字段" tabIndex={0}>
        {rows.map(({ task, fields }) => (
          <li key={task.id}>
            <span>
              #{task.number} {task.title}
              {task.repeat !== "none" && " · " + REPEAT_LABELS[task.repeat]}
            </span>
            <small className={fields.length ? "bulk-changed" : undefined}>
              {fields.join("、") || "不改"}
            </small>
          </li>
        ))}
      </ul>
    </Modal>
  );
}
