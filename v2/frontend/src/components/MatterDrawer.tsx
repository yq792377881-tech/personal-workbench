import {
  Alert,
  App,
  Button,
  DatePicker,
  Form,
  Input,
  Modal,
  Radio,
  Select,
  Switch,
  type InputRef,
} from "antd";
import dayjs, { type Dayjs } from "dayjs";
import { useEffect, useRef, useState } from "react";
import { api, request, useApi } from "../api";
import type { Lines } from "../worklines/model";
import { useWorkbench } from "../context";
import { MATTER_STATUS_OPTIONS, PRIORITY_OPTIONS } from "../labels";
import type { Matter, MatterStatus, Priority } from "../types";
import "./recordForm.css";

interface MatterFormValues {
  title: string;
  status: MatterStatus;
  priority: Priority;
  targetDate: Dayjs | null;
  nextStep: string;
  nextWeekPlan: string;
  risk: string;
  riskOpen: boolean;
  notes: string;
}

function OutstandingNotice({ id }: { id: number }) {
  const { data, error } = useApi(() => request<Lines>("/worklines/"));
  if (error) return <Alert type="warning" title="暂时无法核对未结记录。保存不会自动完成待办和跟进。" />;
  if (!data) return <p role="status">正在核对待办与跟进…</p>;
  const row = data.lines.find((line) => line.matter.id === id);
  if (!row) return <Alert type="warning" title="领域已不存在，请关闭后重新核对。" />;
  if (!row.tasks.length && !row.followUps.length) return null;
  return (
    <Alert
      type="warning"
      style={{ marginBottom: 16 }}
      title={"仍有 " + row.tasks.length + " 项未完成待办、" + row.followUps.length + " 项待跟进或复查。"}
      description="这些记录不会自动结束。保存后可在工作线的「收尾未清」中继续处理。"
    />
  );
}

export function MatterDrawer({
  open,
  matter,
  onClose,
}: {
  open: boolean;
  matter: Matter | null;
  onClose: () => void;
}) {
  const { refresh, message } = useWorkbench();
  const [form] = Form.useForm<MatterFormValues>();
  const [saving, setSaving] = useState(false);
  const { modal } = App.useApp();
  const title = useRef<InputRef>(null);
  const [dirty, setDirty] = useState(false);
  const pending = useRef(false);
  const status = Form.useWatch("status", form);

  useEffect(() => {
    if (!open) {
      return;
    }
    setDirty(false);
    if (matter) {
      form.setFieldsValue({
        title: matter.title,
        status: matter.status,
        priority: matter.priority,
        targetDate: matter.targetDate ? dayjs(matter.targetDate) : null,
        nextStep: matter.nextStep,
        nextWeekPlan: matter.nextWeekPlan,
        risk: matter.risk,
        riskOpen: matter.riskOpen,
        notes: matter.notes,
      });
    } else {
      form.setFieldsValue({
        title: "",
        status: "active",
        priority: "medium",
        targetDate: null,
        nextStep: "",
        nextWeekPlan: "",
        risk: "",
        riskOpen: false,
        notes: "",
      });
    }
  }, [open, matter?.id, form]);

  function close() {
    if (pending.current) return;
    if (!dirty) return onClose();
    modal.confirm({
      centered: true,
      title: "放弃未保存的领域内容？",
      cancelText: "继续编辑",
      okText: "放弃更改",
      okButtonProps: { danger: true },
      onOk: onClose,
    });
  }

  async function submit() {
    if (pending.current) return;
    pending.current = true;
    let values: MatterFormValues;
    try {
      values = await form.validateFields();
    } catch {
      pending.current = false;
      title.current?.focus();
      return;
    }
    const payload = {
      title: values.title.trim(),
      status: values.status,
      priority: values.priority,
      targetDate: values.targetDate ? values.targetDate.format("YYYY-MM-DD") : null,
      nextStep: (values.nextStep ?? "").trim(),
      nextWeekPlan: values.nextWeekPlan ?? "",
      risk: values.risk ?? "",
      riskOpen: values.riskOpen ?? false,
      notes: values.notes ?? "",
    };
    setSaving(true);
    try {
      if (matter) {
        const changes = Object.fromEntries(
          Object.entries(payload).filter(([key, value]) => value !== matter[key as keyof typeof payload]),
        );
        // 风险正文改变时要一并传递状态，避免后端自动重开已解决的风险。
        if ("risk" in changes) changes.riskOpen = payload.riskOpen;
        if (Object.keys(changes).length) await api.matters.update(matter.id, changes);
        message.success("已保存");
      } else {
        await api.matters.create(payload);
        message.success("领域已创建");
      }
      refresh();
      onClose();
    } catch (error) {
      message.error(error instanceof Error ? error.message : "保存失败");
    } finally {
      pending.current = false;
      setSaving(false);
    }
  }

  return (
    <Modal
      className="record-modal"
      centered
      open={open}
      onCancel={close}
      title={matter ? "编辑工作领域 #" + matter.number : "新建工作领域"}
      width={620}
      mask={{ closable: false }}
      closable={!saving}
      keyboard={!saving}
      afterOpenChange={(visible) => {
        if (visible) title.current?.focus();
      }}
      destroyOnHidden
      footer={
        <div className="record-actions">
          <Button disabled={saving} onClick={close}>
            取消
          </Button>
          <Button type="primary" onClick={() => void submit()} loading={saving}>
            保存
          </Button>
        </div>
      }
    >
      <Form
        name="edit-matter"
        form={form}
        layout="vertical"
        disabled={saving}
        requiredMark={false}
        clearOnDestroy
        onValuesChange={(changed: Partial<MatterFormValues>) => {
          setDirty(true);
          if ("risk" in changed) {
            form.setFieldValue("riskOpen", Boolean(changed.risk?.trim()));
          }
        }}
      >
        <Form.Item
          name="title"
          label="领域名称"
          rules={[{ required: true, whitespace: true, message: "请填写领域名称" }]}
        >
          <Input
            size="large"
            ref={title}
            placeholder="例如，培训管理、设备维护"
            maxLength={200}
            onPressEnter={(e) => {
              if (!e.nativeEvent.isComposing && e.keyCode !== 229) {
                e.preventDefault();
                void submit();
              }
            }}
          />
        </Form.Item>
        <Form.Item name="notes" label="备注（可选）">
          <Input.TextArea
            autoSize={{ minRows: 2, maxRows: 5 }}
            placeholder="哪些工作归在这里？日常行动可在待办中单独安排。"
          />
        </Form.Item>
        <details
          className="record-details"
          open={!!(matter && (
            matter.status !== "active" || matter.priority !== "medium" || matter.targetDate ||
            matter.nextStep || matter.nextWeekPlan || matter.risk || matter.riskOpen
          ))}
        >
          <summary>状态、计划与风险（可选）</summary>
          <div className="record-columns matter-state">
            <Form.Item name="status" label="状态">
              <Select options={MATTER_STATUS_OPTIONS} />
            </Form.Item>
            <Form.Item name="targetDate" label="目标日期">
              <DatePicker format="YYYY-MM-DD" placeholder="可选" />
            </Form.Item>
            <Form.Item name="priority" label="优先级">
              <Radio.Group block options={PRIORITY_OPTIONS} optionType="button" buttonStyle="solid" />
            </Form.Item>
          </div>
          {open && matter && (status === "done" || status === "parked") && (
            <OutstandingNotice key={matter.id} id={matter.id} />
          )}
          <Form.Item name="nextStep" label="下一步">
            <Input placeholder="接下来要做的第一件事" maxLength={300} />
          </Form.Item>
          <Form.Item name="nextWeekPlan" label="下周计划">
            <Input.TextArea autoSize={{ minRows: 2, maxRows: 5 }} placeholder="会写入周报的下周计划" />
          </Form.Item>
          <div className="matter-risk">
            <Form.Item name="risk" label="问题与风险">
              <Input.TextArea autoSize={{ minRows: 2, maxRows: 5 }} placeholder="会写入周报的问题与风险" />
            </Form.Item>
            <Form.Item name="riskOpen" label="未解决" valuePropName="checked">
              <Switch />
            </Form.Item>
          </div>
        </details>
      </Form>
    </Modal>
  );
}
