import { App, Button, DatePicker, Form, Input, InputNumber, Modal, Radio, Select, type InputRef } from "antd";
import dayjs, { type Dayjs } from "dayjs";
import { useEffect, useRef, useState } from "react";
import { api } from "../api";
import { useWorkbench } from "../context";
import { PRIORITY_LABELS, PRIORITY_OPTIONS, REPEAT_OPTIONS } from "../labels";
import { parseLine } from "../capture/parse";
import { draftKey, DraftPrompt, DraftStatus, isMatterId, useDraft } from "../drafts/session";
import type { Priority, Repeat, Task } from "../types";
import { TaskEvidence } from "./TaskEvidence";
import { MatterPicker } from "./MatterPicker";
import { createTask } from "./createTask";
import { TraceDialog } from "../trace/TraceDialog";
import { TaskMethods } from "../knowledge/TaskMethods";
import { TaskDependencies } from "../dependencies/TaskDependencies";
import { TimeEditor } from "../effort/TimeEditor";
import "./recordForm.css";

interface TaskFormValues {
  title: string;
  matterId?: number | null;
  priority: Priority;
  dueDate: Dayjs | null;
  plannedDate: Dayjs | null;
  repeat: Repeat;
  notes: string;
  minutes?: number | null;
}

type FillField = "dueDate" | "priority" | "minutes";
type FillValues = Partial<Pick<TaskFormValues, FillField | "title">>;
const fillFields: FillField[] = ["dueDate", "priority", "minutes"];

type TaskDraft = Omit<TaskFormValues, "dueDate" | "plannedDate"> & {
  plannedDate?: string | null;
  dueDate: string | null;
  manual: FillField[];
  previous?: { title: string; dueDate?: string | null; minutes?: number | null; priority?: Priority };
};

function validDate(value: unknown) {
  return (
    value === null ||
    (typeof value === "string" &&
      /^\d{4}-\d{2}-\d{2}$/.test(value) &&
      dayjs(value).format("YYYY-MM-DD") === value)
  );
}
function readTask(value: unknown): TaskDraft | null {
  if (!value || typeof value !== "object") return null;
  const draft = value as TaskDraft;
  const { title, notes, dueDate, minutes, matterId, priority, repeat, manual, previous } = draft;
  if (
    typeof title !== "string" ||
    title.length > 300 ||
    typeof notes !== "string" ||
    !isMatterId(matterId) ||
    !validDate(dueDate) ||
    !validDate(draft.plannedDate ?? null) ||
    (minutes !== null && !Number.isFinite(minutes)) ||
    !PRIORITY_OPTIONS.some((o) => o.value === priority) ||
    !REPEAT_OPTIONS.some((o) => o.value === repeat) ||
    !Array.isArray(manual) ||
    !manual.every((key) => fillFields.includes(key))
  )
    return null;
  if (
    previous !== undefined &&
    (!previous ||
      typeof previous.title !== "string" ||
      previous.title.length > 300 ||
      ("dueDate" in previous && !validDate(previous.dueDate)) ||
      (previous.minutes != null && !Number.isFinite(previous.minutes)) ||
      ("priority" in previous && !PRIORITY_OPTIONS.some((o) => o.value === previous.priority)) ||
      Object.keys(previous).some((key) => !["title", ...fillFields].includes(key)))
  )
    return null;
  return {
    title,
    notes,
    dueDate,
    plannedDate: draft.plannedDate,
    minutes,
    matterId,
    priority,
    repeat,
    manual,
    previous,
  };
}

function titleSuggestion(raw: string, today: string, manual: Set<FillField>) {
  const parsed = parseLine(raw, today);
  if (parsed.completed || parsed.warnings.length) {
    const warning = parsed.completed ? "这行已标为完成。" : parsed.warnings.join(" ");
    return { text: warning + " 已保留原文，请手动核对。" };
  }
  const found = fillFields.filter((key) => parsed[key] != null);
  if (!found.length) return;
  const available = found.filter((key) => !manual.has(key));
  const preserve = found.length > available.length;
  if (!available.length) return { text: "已沿用手填内容，标题保留原文。" };

  // 有手动设置时，只移除本次明确采用的原词，其他词及其位置保留。
  let title = parsed.title;
  if (preserve) {
    title = raw;
    for (const key of available) {
      const token = parsed.tokens?.[key];
      if (token) title = title.replace(token, "");
    }
    title = title.trim().replace(/\s+/g, " ");
  }
  if (!title.trim()) return { text: "还需要填写具体要做的事。" };
  const values: FillValues = { title };
  const labels: string[] = [];
  if (parsed.dueDate && available.includes("dueDate")) {
    values.dueDate = dayjs(parsed.dueDate);
    labels.push(parsed.dueDate + " 截止");
  }
  if (parsed.minutes && available.includes("minutes")) {
    values.minutes = parsed.minutes;
    labels.push(parsed.minutes + " 分钟");
  }
  if (parsed.priority && available.includes("priority")) {
    values.priority = parsed.priority;
    labels.push(PRIORITY_LABELS[parsed.priority] + "优先级");
  }
  if (preserve) labels.push("手填项保持不变");
  return { text: labels.join(" · "), values };
}

function initialValues(task: Task | null, defaultMatterId: number | null): TaskFormValues {
  return {
    title: task?.title ?? "",
    matterId: task ? (task.matter?.id ?? null) : defaultMatterId,
    priority: task?.priority ?? "medium",
    plannedDate: task?.plannedDate ? dayjs(task.plannedDate) : null,
    dueDate: task?.dueDate ? dayjs(task.dueDate) : null,
    repeat: task?.repeat ?? "none",
    notes: task?.notes ?? "",
    minutes: null,
  };
}

export function TaskDrawer({
  open,
  task: source,
  showEvidence = false,
  showDependencies = false,
  seed,
  defaultMatterId = null,
  onCreated,
  onBatch,
  onClose,
}: {
  open: boolean;
  task: Task | null;
  showEvidence?: boolean;
  showDependencies?: boolean;
  seed?: string;
  defaultMatterId?: number | null;
  onCreated?: (id: number, matterId: number | null) => void;
  onBatch?: (raw: string, matterId: number | null, keepDraft: boolean) => void;
  onClose: () => void;
}) {
  const { refresh, message, today, remind, outcome } = useWorkbench();
  const { modal } = App.useApp();
  const [copyId, setCopyId] = useState<number>();
  const copying = source && source.id === copyId ? source : null;
  const task = copying ? null : source;
  const [form] = Form.useForm<TaskFormValues>();
  const title = useRef<InputRef>(null);
  const [saving, save] = useState<"save" | "continue">();
  const [trace, setTrace] = useState(false);
  const [recording, setRecording] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [manual, setManual] = useState(new Set<FillField>());
  const [previous, remember] = useState<FillValues>();
  // 每条原待办各有一份副本草稿，与同一领域下直接新建的草稿分开。
  const scope = copying ? "copy-" + copying.id : defaultMatterId;
  const draft = useDraft(open && !task ? draftKey("task", scope) : null, readTask);
  const pending = useRef(false);
  const date = dayjs(today?.date);
  const due = Form.useWatch("dueDate", form);
  const repeat = Form.useWatch("repeat", form);
  const planned = Form.useWatch("plannedDate", form);
  const raw = Form.useWatch("title", form);
  const suggestion =
    !task && !previous && raw?.trim() && today?.date ? titleSuggestion(raw, today.date, manual) : undefined;

  function cache(fields: Set<FillField>, undo?: FillValues) {
    if (task || draft.pending) return;
    const values = form.getFieldsValue();
    const { title, notes, priority, repeat, matterId, minutes, dueDate } = values;
    if (
      !title.trim() &&
      !notes.trim() &&
      !dueDate &&
      !values.plannedDate &&
      minutes == null &&
      priority === "medium" &&
      repeat === "none" &&
      (matterId ?? null) === defaultMatterId
    ) {
      draft.write(null);
      return;
    }
    const previous = undo && {
      ...undo,
      title: undo.title ?? "",
      dueDate: undo.dueDate ? undo.dueDate.format("YYYY-MM-DD") : undo.dueDate,
    };
    draft.write({
      title,
      notes,
      priority,
      repeat,
      matterId: matterId ?? null,
      minutes: minutes ?? null,
      plannedDate: values.plannedDate?.format("YYYY-MM-DD") ?? null,
      dueDate: dueDate?.format("YYYY-MM-DD") ?? null,
      manual: [...fields],
      previous,
    });
  }

  function resolveDraft(saved: TaskDraft | null) {
    if (saved) {
      const { manual, previous, dueDate, plannedDate, ...rest } = saved;
      form.setFieldsValue({
        ...rest,
        plannedDate: plannedDate ? dayjs(plannedDate) : null,
        dueDate: dueDate ? dayjs(dueDate) : null,
      });
      setManual(new Set(manual));
      if (previous) {
        const { dueDate, ...undo } = previous;
        remember(dueDate === undefined ? undo : { ...undo, dueDate: dueDate ? dayjs(dueDate) : null });
      }
      setDirty(true);
    }
    draft.write(saved);
    requestAnimationFrame(() => title.current?.focus({ cursor: "end" }));
  }

  function edited(changed: Partial<TaskFormValues>) {
    setDirty(true);
    const keys = fillFields.filter((key) => key in changed);
    const fields = new Set([...manual, ...keys]);
    if (keys.length) setManual(fields);
    // 填入后再次手动调整的值不随撤回一起回退。
    const restore = previous && !("title" in changed) ? { ...previous } : undefined;
    if (restore) for (const key of keys) delete restore[key];
    remember(restore);
    cache(fields, restore);
  }

  function fill(values: FillValues) {
    const before = form.getFieldsValue(Object.keys(values) as (keyof FillValues)[]);
    remember(before);
    form.setFieldsValue(values);
    cache(manual, before);
    setDirty(true);
    title.current?.focus();
  }

  function resetSuggestion() {
    remember(undefined);
    setManual(new Set());
  }

  // 只在打开或换一条待办时初始化。新增领域、保存进度触发的全局刷新不能覆盖输入。
  useEffect(() => {
    if (!open || !copying) setCopyId(undefined);
    if (!open) return;
    const values = initialValues(task, defaultMatterId);
    if (seed && !task && !copying) {
      values.title = seed.split("\n")[0].slice(0, 300);
      if (values.title !== seed) values.notes = seed;
    }
    if (copying) {
      values.title = copying.title;
      values.matterId = copying.matter?.id ?? null;
      values.priority = copying.priority;
      values.notes = copying.notes;
      if (!draft.pending) requestAnimationFrame(() => title.current?.focus({ cursor: "all" }));
    }
    form.setFieldsValue(values);
    setDirty(false);
    setTrace(false);
    setRecording(false);
    resetSuggestion();
  }, [open, task?.id, copying?.id, form]);

  function copy() {
    if (!task || pending.current) return;
    if (dirty) {
      message.warning("原待办有未保存的修改，请先保存再复制。");
      return;
    }
    setCopyId(task.id);
  }

  function close() {
    if (pending.current) return;
    const leave = () => (copying ? setCopyId(undefined) : onClose());
    if (!dirty) return leave();
    modal.confirm({
      centered: true,
      title: copying ? "放弃新待办的修改，返回原待办？" : "放弃未保存的待办内容？",
      cancelText: "继续编辑",
      okText: "放弃更改",
      okButtonProps: { danger: true },
      onOk: () => {
        if (!task) draft.write(null);
        leave();
      },
    });
  }

  async function submit(again = false) {
    if (pending.current || draft.pending) return;
    pending.current = true;
    try {
      let values: TaskFormValues;
      try {
        values = await form.validateFields();
      } catch {
        const error = form.getFieldsError().find((field) => field.errors.length);
        if (error) form.scrollToField(error.name, { focus: true, block: "nearest" });
        return;
      }
      const payload = {
        title: values.title.trim(),
        matterId: values.matterId ?? null,
        priority: values.priority,
        dueDate: values.dueDate ? values.dueDate.format("YYYY-MM-DD") : null,
        ...((task || values.plannedDate) && {
          plannedDate: values.plannedDate?.format("YYYY-MM-DD") ?? null,
        }),
        repeat: values.repeat,
        notes: values.notes ?? "",
      };
      save(again ? "continue" : "save");
      if (task) {
        await api.tasks.update(task.id, { ...payload, expectedUpdatedAt: task.updatedAt });
        message.success("待办已保存");
      } else {
        const result = await createTask(payload, values.minutes);
        if (!result.created) {
          form.setFields([
            {
              name: "title",
              errors: ["已有相同待办 #" + result.task.number + "。请修改标题、领域、截止日或重复规则。"],
            },
          ]);
          title.current?.focus();
          return;
        }
        draft.write(null);
        onCreated?.(result.task.id, result.task.matter?.id ?? null);
        if (values.minutes && !result.estimateSaved) {
          message.warning("待办 #" + result.task.number + " 已创建，估时未保存。请到规划补充估时。", 6);
        } else {
          message.success("待办已添加");
        }
      }
      refresh();
      setDirty(false);
      if (again) {
        form.setFieldsValue(initialValues(null, payload.matterId));
        resetSuggestion();
        requestAnimationFrame(() => title.current?.focus());
      } else onClose();
    } catch (error) {
      message.error(error instanceof Error ? error.message : "保存失败，请重试");
    } finally {
      pending.current = false;
      save(undefined);
    }
  }

  return (
    <Modal
      centered
      open={open}
      className="record-modal"
      title={copying ? "复制待办 #" + copying.number : task ? "编辑待办 #" + task.number : "新建待办"}
      width={620}
      onCancel={close}
      mask={{ closable: false }}
      closable={!saving}
      keyboard={!saving}
      afterOpenChange={(visible) => {
        if (visible && !draft.pending && !showDependencies && !showEvidence) title.current?.focus();
      }}
      destroyOnHidden
      footer={
        draft.pending ? null : (
          <div className={task ? "record-actions task-edit-actions" : "record-actions"}>
            {!task && <DraftStatus status={draft.status} />}
            {task && (
              <>
                <Button disabled={!!saving} onClick={() => setRecording(true)}>
                  登记工时
                </Button>
                <Button className="record-secondary" disabled={!!saving} onClick={copy}>
                  复制为新待办
                </Button>
              </>
            )}
            <Button disabled={!!saving} onClick={close}>
              {copying ? "返回原待办" : "取消"}
            </Button>
            {!source && (
              <Button
                disabled={saving === "save"}
                loading={saving === "continue"}
                onClick={() => void submit(true)}
              >
                保存并继续
              </Button>
            )}
            <Button
              type="primary"
              disabled={saving === "continue"}
              loading={saving === "save"}
              onClick={() => void submit()}
            >
              {copying ? "保存为新待办" : "保存"}
            </Button>
          </div>
        )
      }
    >
      {draft.pending && (
        <DraftPrompt
          summary={draft.pending.title.trim() || draft.pending.notes.trim() || "已填写待办属性"}
          restore={() => resolveDraft(draft.pending)}
          discard={() => resolveDraft(null)}
        />
      )}
      <Form
        style={draft.pending ? { display: "none" } : undefined}
        name="edit-task"
        form={form}
        disabled={!!saving}
        layout="vertical"
        requiredMark={false}
        onValuesChange={edited}
        clearOnDestroy
      >
        {copying && (
          <p className="hint">
            已带入标题、所属领域、优先级和备注，可继续修改。保存后会新建一条待办，原待办保持不变。
          </p>
        )}
        <div className="record-title">
          <Form.Item
            name="title"
            label="标题"
            rules={[{ required: true, whitespace: true, message: "请填写要做的事" }]}
          >
            <Input
              ref={title}
              size="large"
              placeholder={task ? "要做什么" : "例如，明天整理培训签到表 25分钟 高优先级"}
              maxLength={300}
              onPaste={(event) => {
                if (task || !onBatch || event.currentTarget.value.trim()) return;
                const pasted = event.clipboardData.getData("text/plain");
                if (!/[\n\r]/.test(pasted.trim())) return;
                event.preventDefault();
                onBatch(pasted, form.getFieldValue("matterId") ?? null, dirty);
              }}
              onPressEnter={(e) => {
                if (!e.nativeEvent.isComposing && e.keyCode !== 229) {
                  e.preventDefault();
                  if (!copying) void submit();
                }
              }}
            />
          </Form.Item>
          {!task && onBatch && (
            <Button
              className="record-batch"
              type="link"
              size="small"
              onClick={() =>
                onBatch(form.getFieldValue("title") ?? "", form.getFieldValue("matterId") ?? null, dirty)
              }
            >
              批量录入
            </Button>
          )}
        </div>
        {!task && (previous || suggestion) && (
          <div className="record-suggestion">
            <span role="status">{previous ? "已填入，保存后生效。" : suggestion?.text}</span>
            {previous ? (
              <Button
                size="small"
                onClick={() => {
                  form.setFieldsValue(previous);
                  cache(manual);
                  remember(undefined);
                  title.current?.focus();
                }}
              >
                撤回
              </Button>
            ) : (
              suggestion?.values && (
                <Button size="small" onClick={() => fill(suggestion.values!)}>
                  填入
                </Button>
              )
            )}
          </div>
        )}
        <Form.Item name="matterId" label="所属领域">
          <MatterPicker placeholder="搜索或新建工作领域（可选）" disabled={!!saving} aria-label="所属领域" />
        </Form.Item>
        <div className="record-columns">
          <div className="record-date">
            <Form.Item
              name="dueDate"
              label="截止日期"
              dependencies={["repeat"]}
              rules={repeat && repeat !== "none" ? [{ required: true, message: "重复待办需填截止日期" }] : []}
            >
              <DatePicker format="YYYY-MM-DD" placeholder="无截止日" />
            </Form.Item>
            <div className="record-presets">
              {["今天", "明天"].map((label, i) => {
                const target = date.add(i, "day");
                const selected = !!due?.isSame(target, "day");
                return (
                  <Button
                    key={label}
                    aria-pressed={selected}
                    type={selected ? "primary" : "default"}
                    onClick={() => {
                      form.setFieldValue("dueDate", target);
                      edited({ dueDate: target });
                    }}
                  >
                    {label}
                  </Button>
                );
              })}
            </div>
          </div>
          <Form.Item
            name="plannedDate"
            label="执行日"
            tooltip="希望哪天做这件事。执行日不会修改截止日，也不占用日程时段。"
            help={planned && due && planned.isAfter(due, "day") ? "晚于截止日，请确认是否补做。" : undefined}
            validateStatus={planned && due && planned.isAfter(due, "day") ? "warning" : undefined}
          >
            <DatePicker format="YYYY-MM-DD" placeholder="哪天做（可选）" />
          </Form.Item>
        </div>
        <div className="record-columns">
          <Form.Item name="priority" label="优先级">
            <Radio.Group block options={PRIORITY_OPTIONS} optionType="button" buttonStyle="solid" />
          </Form.Item>
          {!task && (
            <Form.Item
              name="minutes"
              label="预计用时（分钟）"
              rules={[{ type: "integer", min: 1, max: 1440, message: "请填写 1 到 1440 之间的整数" }]}
            >
              <InputNumber placeholder="可选，填写后可参与排程" controls={false} />
            </Form.Item>
          )}
          <Form.Item name="repeat" label="重复">
            <Select options={REPEAT_OPTIONS} />
          </Form.Item>
        </div>
        <Form.Item name="notes" label="备注">
          <Input.TextArea placeholder="补充要求、资料位置或完成标准" autoSize={{ minRows: 2, maxRows: 5 }} />
        </Form.Item>
      </Form>
      {open && task && (
        <div
          className="record-links"
          onClickCapture={(e) => {
            // 查阅方法等相关资料时，保留尚未提交的正文。
            if (dirty && e.target instanceof Element) {
              const link = e.target.closest("a");
              if (link) {
                link.target = "_blank";
                link.rel = "noopener";
              }
            }
          }}
        >
          <TaskDependencies key={"links-" + task.id} task={task} dirty={dirty} expanded={showDependencies} />
          <Button size="small" onClick={() => setTrace(true)}>
            工作关系与影响
          </Button>
          {task.status === "done" ? (
            <Button size="small" onClick={() => outcome?.(task)}>
              查看或记录成果
            </Button>
          ) : (
            <Button size="small" onClick={() => remind?.(task)}>
              稍后提醒
            </Button>
          )}
          <TaskEvidence key={task.id} taskId={task.id} expanded={showEvidence} />
          <TaskMethods key={"methods-" + task.id} taskId={task.id} />
        </div>
      )}
      {open && task && trace && (
        <TraceDialog key={task.id} taskId={task.id} dirty={dirty} close={() => setTrace(false)} />
      )}
      {open && task && recording && (
        <TimeEditor taskId={task.id} close={() => setRecording(false)} saved={() => setRecording(false)} />
      )}
    </Modal>
  );
}
