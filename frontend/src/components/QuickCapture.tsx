import { Button, DatePicker, Input, Select } from "antd";
import dayjs, { type Dayjs } from "dayjs";
import { PenLine } from "lucide-react";
import { forwardRef, useImperativeHandle, useMemo, useRef, useState } from "react";
import type { ComponentRef } from "react";
import { api, useApi } from "../api";
import { useWorkbench } from "../context";

export interface CaptureHandle {
  focus: () => void;
}

type CaptureTextArea = ComponentRef<typeof Input.TextArea>;

type CaptureType = "log" | "task";

const TYPE_OPTIONS = [
  { value: "log", label: "日志" },
  { value: "task", label: "待办" },
];

export const QuickCapture = forwardRef<CaptureHandle>(function QuickCapture(_props, ref) {
  const { refresh, message } = useWorkbench();
  const [type, setType] = useState<CaptureType>("log");
  const [text, setText] = useState("");
  const [due, setDue] = useState<Dayjs | null>(null);
  const [matterId, setMatterId] = useState<number>(0);
  const [saving, setSaving] = useState(false);
  const inputRef = useRef<CaptureTextArea>(null);
  const mattersState = useApi(() => api.matters.list("all"), []);

  const matterOptions = useMemo(() => {
    const open = (mattersState.data?.results ?? []).filter((matter) => matter.status !== "done");
    return [
      { value: 0, label: "不归属事项" },
      ...open.map((matter) => ({ value: matter.id, label: `#${matter.number} ${matter.title}` })),
    ];
  }, [mattersState.data]);

  useImperativeHandle(ref, () => ({ focus: () => inputRef.current?.focus() }), []);

  async function submit() {
    const value = text.trim();
    if (!value || saving) {
      return;
    }
    setSaving(true);
    try {
      if (type === "log") {
        await api.logs.create({ content: value, ...(matterId ? { matterId } : {}) });
        message.success({ content: "已记下", duration: 1.2 });
      } else {
        await api.tasks.create({
          title: value,
          ...(due ? { dueDate: due.format("YYYY-MM-DD") } : {}),
          ...(matterId ? { matterId } : {}),
        });
        message.success("待办已添加");
        setDue(null);
      }
      setText("");
      refresh();
    } catch (error) {
      message.error(error instanceof Error ? error.message : "保存失败");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="quickbar-capture">
      <PenLine size={16} className="quickbar-icon" aria-hidden />
      <Input.TextArea
        ref={inputRef}
        className="capture-input"
        value={text}
        onChange={(event) => setText(event.target.value)}
        autoSize={{ minRows: 1, maxRows: 3 }}
        placeholder={type === "log" ? "记一笔…（回车保存，Shift+回车换行）" : "要做什么…"}
        aria-label="快速记录"
        onKeyDown={(event) => {
          if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
            event.preventDefault();
            void submit();
          }
        }}
      />
      <Select
        value={type}
        onChange={(value: CaptureType) => setType(value)}
        options={TYPE_OPTIONS}
        style={{ width: 78 }}
        aria-label="记录类型"
      />
      {type === "task" && (
        <DatePicker
          value={due}
          onChange={(value) => setDue(value)}
          format="M月D日"
          placeholder="截止日"
          allowClear
          style={{ width: 110 }}
          aria-label="截止日期"
        />
      )}
      <Select
        value={matterId}
        onChange={(value: number) => setMatterId(value)}
        options={matterOptions}
        style={{ width: 150 }}
        showSearch
        optionFilterProp="label"
        aria-label="归属事项"
      />
      <Button type="primary" onClick={() => void submit()} loading={saving}>
        保存
      </Button>
    </div>
  );
});

export function todayIso(): string {
  return dayjs().format("YYYY-MM-DD");
}
