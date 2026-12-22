import { Button, DatePicker, Drawer, Form, Input, Radio, Select, Space } from "antd";
import dayjs, { type Dayjs } from "dayjs";
import { useEffect, useState } from "react";
import { api, useApi } from "../api";
import { useWorkbench } from "../context";
import { PRIORITY_OPTIONS, REPEAT_OPTIONS } from "../labels";
import type { Priority, Repeat, Task } from "../types";

interface TaskFormValues {
  title: string;
  matterId: number | null;
  priority: Priority;
  dueDate: Dayjs | null;
  repeat: Repeat;
  notes: string;
}

export function TaskDrawer({
  open,
  task,
  defaultMatterId = null,
  onClose,
}: {
  open: boolean;
  task: Task | null;
  defaultMatterId?: number | null;
  onClose: () => void;
}) {
  const { refresh, message } = useWorkbench();
  const [form] = Form.useForm<TaskFormValues>();
  const [saving, setSaving] = useState(false);
  const mattersState = useApi(() => api.matters.list("all"), []);
  const matterOptions = (mattersState.data?.results ?? []).map((matter) => ({
    value: matter.id,
    label: `#${matter.number} ${matter.title}`,
  }));

  useEffect(() => {
    if (!open) {
      return;
    }
    if (task) {
      form.setFieldsValue({
        title: task.title,
        matterId: task.matter?.id ?? null,
        priority: task.priority,
        dueDate: task.dueDate ? dayjs(task.dueDate) : null,
        repeat: task.repeat,
        notes: task.notes,
      });
    } else {
      form.setFieldsValue({
        title: "",
        matterId: defaultMatterId,
        priority: "medium",
        dueDate: null,
        repeat: "none",
        notes: "",
      });
    }
  }, [open, task, defaultMatterId, form]);

  async function submit() {
    let values: TaskFormValues;
    try {
      values = await form.validateFields();
    } catch {
      return;
    }
    const repeat = values.repeat ?? "none";
    if (repeat !== "none" && !values.dueDate) {
      form.setFields([{ name: "dueDate", errors: ["选了重复规则必须填截止日期"] }]);
      return;
    }
    const payload = {
      title: values.title.trim(),
      matterId: values.matterId ?? null,
      priority: values.priority,
      dueDate: values.dueDate ? values.dueDate.format("YYYY-MM-DD") : null,
      repeat,
      notes: values.notes ?? "",
    };
    setSaving(true);
    try {
      if (task) {
        await api.tasks.update(task.id, payload);
        message.success("已保存");
      } else {
        await api.tasks.create(payload);
        message.success("待办已添加");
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
      title={task ? `编辑待办 #${task.number}` : "新建待办"}
      width={480}
      destroyOnHidden
    >
      <Form form={form} layout="vertical" requiredMark={false}>
        <Form.Item
          name="title"
          label="标题"
          rules={[
            { required: true, message: "写一下要做什么" },
            { whitespace: true, message: "写一下要做什么" },
          ]}
        >
          <Input placeholder="要做什么" maxLength={300} />
        </Form.Item>
        <Form.Item name="matterId" label="所属事项">
          <Select allowClear placeholder="不归属事项" options={matterOptions} showSearch optionFilterProp="label" />
        </Form.Item>
        <Form.Item name="priority" label="优先级">
          <Radio.Group options={PRIORITY_OPTIONS} optionType="button" buttonStyle="solid" />
        </Form.Item>
        <Form.Item name="dueDate" label="截止日期">
          <DatePicker format="YYYY-MM-DD" style={{ width: "100%" }} placeholder="可选" />
        </Form.Item>
        <Form.Item name="repeat" label="重复">
          <Select options={REPEAT_OPTIONS} />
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
