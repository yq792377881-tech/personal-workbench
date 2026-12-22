import { Alert, Button, DatePicker, Dropdown, Modal } from "antd";
import { CalendarDays, Flag, Folder } from "lucide-react";
import { useState } from "react";
import dayjs from "dayjs";
import { PRIORITY_LABELS, PRIORITY_OPTIONS } from "../labels";
import type { Priority, Task } from "../types";
import { describeDueDate } from "../format";
import { MatterPicker } from "../components/MatterPicker";
import type { Changes } from "./edits";

export type Editor = { kind: "matter" | "date"; task: Task; initial?: string };
type Props = {
  task: Task;
  kind: "date" | "priority" | "matter";
  disabled: boolean;
  today?: string;
  open: (value: Editor) => void;
  save: (values: Changes) => void;
};

export function Field({ task, kind, disabled, today, open, save }: Props) {
  const inactive = disabled || !today || task.status === "done";
  const base = dayjs(today);
  if (kind === "priority") {
    const label = PRIORITY_LABELS[task.priority];
    return (
      <Dropdown
        disabled={inactive}
        trigger={["click"]}
        menu={{
          selectable: true,
          selectedKeys: [task.priority],
          items: PRIORITY_OPTIONS.map(({ value, label }) => ({ key: value, label: label + "优先级" })),
          onClick: ({ key }) => save({ priority: key as Priority }),
        }}
      >
        <button
          className={"qe-field qe-rank " + task.priority}
          disabled={inactive}
          aria-label={task.title + "，优先级" + label}
          title="修改优先级"
        >
          <Flag size={12} />
          {label}
        </button>
      </Dropdown>
    );
  }
  if (kind === "matter") {
    const label = task.matter?.title ?? "未关联";
    return (
      <button
        type="button"
        className="qe-field qe-matter"
        disabled={inactive}
        title={"所属领域 · " + label}
        aria-label={task.title + "，所属领域" + label}
        onClick={() => open({ kind, task })}
      >
        <Folder size={13} />
        <span>{label}</span>
      </button>
    );
  }
  const due = describeDueDate(task.dueDate, base);
  const tomorrow = base.add(1, "day");
  const next = base.add(8 - (base.day() || 7), "day");
  const options = [
    ["今天", base],
    ["明天", tomorrow],
    ["下周一", next],
  ] as const;
  const title = due?.text ?? "无截止日";
  return (
    <Dropdown
      trigger={["click"]}
      disabled={inactive}
      menu={{
        items: [
          ...options.map(([label, date]) => ({
            key: label,
            label: label + "　" + date.format("M月D日"),
            disabled: date.format("YYYY-MM-DD") === task.dueDate,
          })),
          { key: "other", label: "自选日期…" },
          { key: "clear", label: "清除截止日", disabled: !task.dueDate || task.repeat !== "none" },
        ],
        onClick: ({ key }) => {
          const date = options.find(([label]) => key === label)?.[1].format("YYYY-MM-DD");
          if (key === "other" || task.repeat !== "none") open({ task, kind, initial: date });
          else save({ dueDate: date ?? null });
        },
      }}
    >
      <button
        className={"qe-field qe-date" + (due?.overdue ? " overdue" : "")}
        disabled={inactive}
        title="修改截止日，排期不变"
        aria-label={task.title + "，截止日" + title}
      >
        <CalendarDays size={13} />
        <span>{title}</span>
      </button>
    </Dropdown>
  );
}

export function FieldDialog({
  editor,
  close,
  save,
}: {
  editor: Editor;
  close: () => void;
  save: (changes: Changes) => Promise<void>;
}) {
  const { task, kind, initial } = editor;
  const [date, pickDate] = useState(initial ?? task.dueDate);
  const [matter, pickMatter] = useState<number | null>(task.matter?.id ?? null);
  const [busy, lock] = useState(false);
  const [error, show] = useState("");
  const byDate = kind === "date";
  const changed = byDate
    ? date !== task.dueDate && (!!date || task.repeat === "none")
    : matter !== (task.matter?.id ?? null);
  async function submit() {
    if (!changed || busy) return;
    lock(true);
    show("");
    try {
      await save(byDate ? { dueDate: date } : { matterId: matter });
    } catch (e) {
      show(e instanceof Error ? e.message : "保存失败，请重试");
      lock(false);
    }
  }
  return (
    <Modal
      centered
      open
      mask={{ closable: false }}
      closable={!busy}
      keyboard={!busy}
      width={440}
      title={byDate ? "修改截止日" : "修改所属领域"}
      onCancel={() => !busy && close()}
      onOk={() => void submit()}
      okButtonProps={{ disabled: !changed }}
      confirmLoading={busy}
      okText="保存"
      cancelText="取消"
      cancelButtonProps={{ disabled: busy }}
    >
      <div className="qe-editor">
        <strong>
          #{task.number} {task.title}
        </strong>
        {byDate ? (
          <>
            <DatePicker
              aria-label="新的截止日"
              value={date ? dayjs(date) : null}
              disabled={busy}
              inputReadOnly
              allowClear={task.repeat === "none"}
              onChange={(v) => pickDate(v?.format("YYYY-MM-DD") ?? null)}
            />
            <span>原排期保持不变。{task.repeat !== "none" ? "下一期将从新截止日推算。" : ""}</span>
          </>
        ) : (
          <>
            <MatterPicker value={matter} disabled={busy} onChange={(value) => pickMatter(value ?? null)} />
            <div>
              {task.matter && <a href={"#/matters/" + task.matter.id}>查看原领域</a>}
              {matter !== null && (
                <Button disabled={busy} type="link" onClick={() => pickMatter(null)}>
                  解除关联
                </Button>
              )}
            </div>
          </>
        )}
        {error && <Alert role="alert" type="error" title={error} />}
      </div>
    </Modal>
  );
}
