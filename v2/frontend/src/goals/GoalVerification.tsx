import { Alert, Input, Modal } from "antd";
import { useState } from "react";
import { useWorkbench } from "../context";
import type { Task } from "../types";
import { writeGoal } from "./api";
import { GoalProgress } from "./GoalProgress";
import { periodText, progress, type Goal } from "./model";

export function GoalVerification({ goal, goals, tasks, close, saved }: {
  goal: Goal;
  goals: Goal[];
  tasks: Map<number, Task>;
  close: () => void;
  saved: (goal: Goal) => void;
}) {
  const { message } = useWorkbench();
  const [result, record] = useState(goal.result);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const { metrics, unknown } = progress(goal, goals, tasks);
  const incomplete = metrics.filter((m) => m.count < m.total);

  async function verify() {
    if (saving || !result.trim()) return;
    setSaving(true);
    setError("");
    try {
      const updated = await writeGoal(goal.id + "/", {
        revision: goal.revision,
        span: goal.span,
        anchor: goal.start,
        title: goal.title,
        outcome: goal.outcome,
        parent: goal.parent,
        matters: goal.matters,
        tasks: goal.tasks,
        result: result.trim(),
        status: "done",
      }, "PUT");
      message.success("已记录结果，目标已达成");
      saved(updated);
    } catch (e) {
      setError(e instanceof Error ? e.message : "保存失败，请重试。");
      setSaving(false);
    }
  }

  return (
    <Modal
      open centered className="goal-editor goal-verification" title="核验成果" width={620}
      closable={!saving} mask={{ closable: false }} keyboard={!saving}
      onCancel={close} onOk={() => void verify()} confirmLoading={saving}
      okText="确认达成" okButtonProps={{ disabled: !result.trim() }}
      cancelText="取消" cancelButtonProps={{ disabled: saving }}
    >
      <p className="goal-caption">{periodText(goal)} · {goal.title}</p>
      <div className="goal-outcome">
        <strong>验收条件</strong>
        <div>{goal.outcome}</div>
      </div>
      <GoalProgress metrics={metrics} />
      {unknown || incomplete.length ? (
        <Alert type="warning" showIcon title={
          (unknown ? "部分进度未知。" : "还有关联工作未完成。") +
          "请核对实际成果。确认达成只更新本目标，关联记录保持原状态。"
        } />
      ) : null}
      <label htmlFor="goal-verification-result">达成结果与依据</label>
      <Input.TextArea
        id="goal-verification-result" autoFocus value={result} maxLength={2000}
        disabled={saving} onChange={(e) => record(e.target.value)}
        autoSize={{ minRows: 3, maxRows: 8 }}
        placeholder="实际达成了什么？记录能证明结果的数据、文件或日期。"
      />
      {error && <Alert type="error" showIcon title={error} />}
    </Modal>
  );
}
