import {
  Alert,
  Button,
  Checkbox,
  DatePicker,
  Form,
  Input,
  InputNumber,
  Modal,
  Radio,
  Select,
  type InputRef,
} from "antd";
import dayjs, { type Dayjs } from "dayjs";
import { useRef, useState } from "react";
import { useApi } from "../api";
import { isOpen, ordered } from "../collaboration/model";
import { MatterMultiPicker, MatterPicker } from "../components/MatterPicker";
import { useWorkbench } from "../context";
import { PRIORITY_OPTIONS } from "../labels";
import type { Matter, Priority, Task } from "../types";
import { getGoalDeliveries, writeGoal } from "./api";
import { deliveryDate, rowStatus } from "./GoalDeliveries";
import { labels, period, periodText, spans, statuses, validParent, type Goal, type Span } from "./model";

export type Editor = {
  mode: "create" | "edit" | "child" | "carry" | "task";
  goal?: Goal;
  anchor: string;
  span: Span;
};
type Fields = {
  span: Span;
  anchor: Dayjs;
  title: string;
  outcome: string;
  status: Goal["status"];
  result: string;
  parent?: number;
  matters: number[];
  tasks: number[];
  deliveries: number[];
  dueDate?: Dayjs;
  priority: Priority;
  matterId?: number;
  minutes?: number;
};
const names = {
  create: "新建目标",
  child: "拆解目标",
  edit: "编辑目标",
  task: "新建并关联待办",
  carry: "结转到下一周",
};
const required = [{ required: true, whitespace: true, message: "请填写内容" }];
const selectSearch = { optionFilterProp: "label" };

export function GoalEditor({
  editor,
  goals,
  matters,
  tasks,
  close,
  saved,
}: {
  editor: Editor;
  goals: Goal[];
  matters: Matter[];
  tasks: Task[];
  close: () => void;
  saved: (goal: Goal) => void;
}) {
  const { message, refresh } = useWorkbench();
  const { mode, goal } = editor;
  const editing = mode === "edit" ? goal : undefined;
  const [form] = Form.useForm<Fields>();
  const titleRef = useRef<InputRef>(null);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const span: Span = Form.useWatch("span", form) ?? editor.span;
  const anchor: Dayjs = Form.useWatch("anchor", form) ?? dayjs(editor.anchor);
  const status = Form.useWatch("status", form) ?? editing?.status ?? "active";
  const selected: number[] = Form.useWatch("matters", form) ?? [];
  const parentId = Form.useWatch("parent", form);
  const range = period(span, anchor.format("YYYY-MM-DD"));
  const parents = goals.filter((g) => g.id !== editing?.id && validParent(g, range));
  const invalidParent = !!parentId && !parents.some((g) => g.id === parentId);
  const freeze =
    !!editing && (editing.carriedFrom !== null || goals.some((g) => g.carriedFrom === editing.id));
  const open = tasks.filter((t) => goal?.tasks.includes(t.id) && t.status !== "done");
  const carryId = mode === "carry" && goal?.deliveries?.length ? goal.id : null;
  const rows = useApi(() => carryId ? getGoalDeliveries(carryId) : Promise.resolve(null), [carryId]);
  const pending = ordered(rows.data?.deliveries.filter(isOpen) ?? []);
  const loadingLinks = !!carryId && !rows.data;
  const next = period("week", dayjs(editor.anchor).add(7, "day").format("YYYY-MM-DD"));
  const retainsParent = goals.some((g) => g.id === goal?.parent && validParent(g, next));
  const initial = {
    span: editor.span,
    anchor: dayjs(editor.anchor),
    title: editing?.title,
    outcome: editing?.outcome,
    status: editing?.status ?? "active",
    result: editing?.result ?? "",
    parent: mode === "child" ? goal?.id : (editing?.parent ?? undefined),
    matters: editing?.matters ?? (mode === "child" ? goal?.matters : []) ?? [],
    tasks: editing?.tasks ?? [],
    deliveries: [],
    matterId: goal?.matters.length === 1 ? goal.matters[0] : undefined,
    priority: "medium",
  };
  const rank = (t: Task) =>
    (t.status === "done" ? 2 : 0) + (t.matter && selected.includes(t.matter.id) ? 0 : 1);
  const options = tasks
    .slice()
    .sort((a, b) => rank(a) - rank(b))
    .map((t) => ({
      value: t.id,
      label:
        "#" + t.id + " " + t.title + (t.status === "done" ? " · 已完成" : t.dueDate ? " · " + t.dueDate : ""),
    }));
  async function submit(values: Fields) {
    if (saving || invalidParent || loadingLinks) return;
    setSaving(true);
    setError("");
    try {
      let updated: Goal;
      if (mode === "carry" && goal) {
        updated = await writeGoal(goal.id + "/carry/", {
          revision: goal.revision,
          tasks: values.tasks ?? [],
          deliveries: values.deliveries ?? [],
        });
      } else if (mode === "task" && goal) {
        updated = await writeGoal(goal.id + "/tasks/", {
          revision: goal.revision,
          title: values.title.trim(),
          matterId: values.matterId ?? null,
          dueDate: values.dueDate?.format("YYYY-MM-DD") ?? null,
          priority: values.priority,
          minutes: values.minutes ?? null,
        });
      } else {
        updated = await writeGoal(
          editing ? editing.id + "/" : "",
          {
            revision: editing?.revision,
            span,
            anchor: values.anchor.format("YYYY-MM-DD"),
            title: values.title.trim(),
            outcome: values.outcome.trim(),
            status: values.status,
            result: values.result?.trim() ?? "",
            parent: values.parent ?? null,
            matters: values.matters,
            tasks: values.tasks,
          },
          editing ? "PUT" : "POST",
        );
      }
      message.success(
        mode === "carry"
          ? "已结转，原记录、截止和排期保持不变"
          : mode === "task"
            ? "待办已创建并关联"
            : "目标已保存",
      );
      saved(updated);
    } catch (e) {
      setError(e instanceof Error ? e.message : "操作未完成，请重试。");
      setSaving(false);
    }
  }
  return (
    <Modal
      open
      centered
      className="goal-editor"
      title={names[mode]}
      width={mode === "task" || mode === "carry" ? 570 : 740}
      closable={!saving}
      mask={{ closable: false }}
      keyboard={!saving}
      onCancel={close}
      onOk={() => form.submit()}
      afterOpenChange={(visible) => visible && titleRef.current?.focus({ cursor: "end" })}
      okText={mode === "carry" ? "确认结转" : mode === "task" ? "创建并关联" : "保存目标"}
      okButtonProps={{ disabled: invalidParent || loadingLinks }}
      confirmLoading={saving}
      cancelText="取消"
      cancelButtonProps={{ disabled: saving }}
      footer={(buttons) => (
        <>
          {error && <Alert className="goal-save-error" type="error" title={error} showIcon />}
          {buttons}
        </>
      )}
    >
      <Form
        form={form}
        layout="vertical"
        initialValues={initial}
        onFinish={submit}
        disabled={saving}
        scrollToFirstError={{ focus: true, block: "nearest" }}
      >
        {mode === "carry" && goal ? (
          <>
            <p className="goal-caption">
              {periodText(goal)} → {periodText(next)}
            </p>
            <h3>{goal.title}</h3>
            <p className="hint">
              下一周沿用标题、验收条件和关联领域，状态设为推进中。原目标保留，每个周目标只能结转一次。
            </p>
            {goal.parent && !retainsParent && (
              <Alert type="warning" title="下一周超出上级目标的周期，新目标将不设上级。" />
            )}
            {open.length ? (
              <Form.Item name="tasks" label="选择要继续推进的待办">
                <Checkbox.Group className="goal-transfer">
                  {open.map((t) => (
                    <Checkbox key={t.id} value={t.id}>
                      {t.title} · {t.dueDate ? "原截止 " + t.dueDate : "无硬截止"}
                    </Checkbox>
                  ))}
                </Checkbox.Group>
              </Form.Item>
            ) : <p className="hint">当前没有未完成的待办。</p>}
            {!!carryId && (rows.error ? (
              <Alert type="error" title={rows.error} action={<Button onClick={refresh}>重试</Button>} />
            ) : loadingLinks ? (
              <p className="hint">正在读取未结交付…</p>
            ) : pending.length ? (
              <Form.Item name="deliveries" label="选择下周继续跟进的协作交付">
                <Checkbox.Group className="goal-transfer">
                  {pending.map((row) => (
                    <Checkbox key={row.id} value={row.id}>
                      {row.partyName} · {row.title}
                      <small>{deliveryDate(row)} · {rowStatus(row, goal)}</small>
                    </Checkbox>
                  ))}
                </Checkbox.Group>
              </Form.Item>
            ) : <p className="hint">当前没有未结交付。</p>)}
            <p className="hint">
              不勾选时只结转目标。选中后继续引用原记录，保留截止、履历和排期。
            </p>
          </>
        ) : mode === "task" && goal ? (
          <>
            <p className="goal-caption">{goal.title}</p>
            <Form.Item name="title" label="待办标题" rules={required}>
              <Input ref={titleRef} maxLength={300} placeholder="下一步具体做什么？" />
            </Form.Item>
            <Form.Item name="matterId" label="所属领域">
              <MatterPicker matters={matters} disabled={saving} />
            </Form.Item>
            <div className="goal-form-pair">
              <Form.Item name="priority" label="优先级">
                <Radio.Group options={PRIORITY_OPTIONS} optionType="button" buttonStyle="solid" />
              </Form.Item>
              <Form.Item name="dueDate" label="截止日期">
                <DatePicker placeholder="无硬截止可留空" />
              </Form.Item>
            </div>
            <Form.Item name="minutes" label="预计用时（分钟）">
              <InputNumber
                min={1}
                max={1440}
                precision={0}
                style={{ width: "100%" }}
                placeholder="可稍后在排程时补充"
              />
            </Form.Item>
            <p className="hint">保存后会新增一条待办。已有待办可在「编辑目标」里关联。</p>
          </>
        ) : (
          <>
            {mode === "child" && goal && (
              <div className="goal-breakdown">
                <strong>{labels[goal.span]}目标 · {goal.title}</strong>
                <div>{goal.outcome}</div>
              </div>
            )}
            <Form.Item name="title" label="预期成果" rules={required}>
              <Input ref={titleRef} maxLength={200} placeholder="例如，完成本期交接复核" />
            </Form.Item>
            <Form.Item name="outcome" label="验收条件" rules={required}>
              <Input.TextArea
                maxLength={1000}
                autoSize={{ minRows: 2, maxRows: 6 }}
                placeholder="例如，各组材料全部通过核对，差异均有处理记录"
              />
            </Form.Item>
            <div className="goal-form-pair">
              <Form.Item name="span" label="周期">
                <Radio.Group
                  disabled={freeze || saving}
                  optionType="button"
                  buttonStyle="solid"
                  options={spans.map((value) => ({ value, label: labels[value] }))}
                />
              </Form.Item>
              <Form.Item name="anchor" label="周期内任一天" rules={[{ required: true }]}>
                <DatePicker
                  disabled={freeze || saving}
                  allowClear={false}
                  minDate={dayjs("1900-01-01")}
                  maxDate={dayjs("9998-12-31")}
                />
              </Form.Item>
            </div>
            <p className="goal-range-note">
              {periodText(range)}
              {freeze ? " · 已有关联结转，周期固定" : ""}
            </p>
            <div className="goal-form-pair">
              <Form.Item
                name="parent"
                label="上级目标"
                validateStatus={invalidParent ? "error" : undefined}
                help={invalidParent ? "周期不匹配，请清除或重新选择上级目标。" : undefined}
              >
                <Select
                  allowClear
                  showSearch={selectSearch}
                  placeholder="独立目标可留空"
                  options={parents.map((g) => ({ value: g.id, label: periodText(g) + " · " + g.title }))}
                />
              </Form.Item>
              <Form.Item name="matters" label="关联领域">
                <MatterMultiPicker matters={matters} disabled={saving} placeholder="可选择多个工作领域" />
              </Form.Item>
            </div>
            <div className="goal-form-pair">
              <Form.Item name="tasks" label="关联待办" extra="只统计选中的待办，保存后可再添加。">
                <Select
                  mode="multiple"
                  maxCount={100}
                  showSearch={selectSearch}
                  options={options}
                  placeholder="优先列出所选领域下的未完成待办"
                />
              </Form.Item>
              <Form.Item name="status" label="目标状态">
                <Radio.Group
                  optionType="button"
                  buttonStyle="solid"
                  options={Object.entries(statuses).map(([value, label]) => ({ value, label }))}
                />
              </Form.Item>
            </div>
            <Form.Item
              name="result"
              label={status === "done" ? "达成结果与依据" : "进展、结果或暂缓原因"}
              rules={status === "done" ? required : []}
            >
              <Input.TextArea
                maxLength={2000}
                autoSize={{ minRows: 2, maxRows: 6 }}
                placeholder="说明实际结果、判断依据或仍待解决的问题"
              />
            </Form.Item>
          </>
        )}
      </Form>
    </Modal>
  );
}
