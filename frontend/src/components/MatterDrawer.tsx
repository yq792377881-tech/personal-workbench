import { Button, DatePicker, Drawer, Form, Input, Radio, Select, Space, Switch } from "antd";
import dayjs, { type Dayjs } from "dayjs";
import { useEffect, useState } from "react";
import { api } from "../api";
import { useWorkbench } from "../context";
import { MATTER_STATUS_OPTIONS, PRIORITY_OPTIONS } from "../labels";
import type { Matter, MatterStatus, Priority } from "../types";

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

export function MatterDrawer({ open, matter, onClose }: { open: boolean; matter: Matter | null; onClose: () => void }) {
  const { refresh, message } = useWorkbench();
  const [form] = Form.useForm<MatterFormValues>();
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) {
      return;
    }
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
        status: "not_started",
        priority: "medium",
        targetDate: null,
        nextStep: "",
        nextWeekPlan: "",
        risk: "",
        riskOpen: false,
        notes: "",
      });
    }
  }, [open, matter, form]);

  async function submit() {
    let values: MatterFormValues;
    try {
      values = await form.validateFields();
    } catch {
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
        await api.matters.update(matter.id, payload);
        message.success("已保存");
      } else {
        await api.matters.create(payload);
        message.success("事项已创建");
      }
      refresh();
      onClose();
    } catch (error) {
      message.error(error instanceof Error ? error.message : "保存失败");
    } finally {
      setSaving(false);
    }
  }

  return (
    <Drawer
      open={open}
      onClose={onClose}
      title={matter ? `编辑事项 #${matter.number}` : "新建事项"}
      width={480}
      destroyOnHidden
    >
      <Form
        form={form}
        layout="vertical"
        requiredMark={false}
        onValuesChange={(changed: Partial<MatterFormValues>) => {
          // 填了风险内容自动打开「未解决」，清空自动关掉。
          if ("risk" in changed) {
            form.setFieldValue("riskOpen", Boolean(changed.risk?.trim()));
          }
        }}
      >
        <Form.Item
          name="title"
          label="标题"
          rules={[
            { required: true, message: "给这件事起个名字" },
            { whitespace: true, message: "给这件事起个名字" },
          ]}
        >
          <Input placeholder="比如：交付时效整改" maxLength={200} />
        </Form.Item>
        <Form.Item name="status" label="状态">
          <Select options={MATTER_STATUS_OPTIONS} />
        </Form.Item>
        <Form.Item name="priority" label="优先级">
          <Radio.Group options={PRIORITY_OPTIONS} optionType="button" buttonStyle="solid" />
        </Form.Item>
        <Form.Item name="targetDate" label="目标日期">
          <DatePicker format="YYYY-MM-DD" style={{ width: "100%" }} placeholder="可选" />
        </Form.Item>
        <Form.Item name="nextStep" label="下一步">
          <Input placeholder="接下来要做的那一件事" maxLength={300} />
        </Form.Item>
        <Form.Item name="nextWeekPlan" label="下周计划">
          <Input.TextArea autoSize={{ minRows: 2 }} placeholder="会进周报的「下周计划」" />
        </Form.Item>
        <Form.Item name="risk" label="问题与风险">
          <Input.TextArea autoSize={{ minRows: 2 }} placeholder="会进周报的「问题与风险」" />
        </Form.Item>
        <Form.Item name="riskOpen" label="未解决" valuePropName="checked">
          <Switch />
        </Form.Item>
        <Form.Item name="notes" label="备注">
          <Input.TextArea autoSize={{ minRows: 3 }} />
        </Form.Item>
      </Form>
      <Space>
        <Button type="primary" onClick={() => void submit()} loading={saving}>
          保存
        </Button>
        <Button onClick={onClose}>取消</Button>
      </Space>
    </Drawer>
  );
}
