import { Alert, App, Button, Input, Modal } from "antd";
import { Columns3, Plus } from "lucide-react";
import { useState } from "react";
import dayjs from "dayjs";
import {
  appendChoice,
  applyPlans,
  dimensions,
  emptyPlan,
  emptyPlans,
  problem,
  reasonParts,
  type Plans,
  type Plan,
} from "./decisionPlans";
import "./decisionComparison.css";

function summary(value: Plans) {
  return (
    value.plans.length +
    " 个方案 · " +
    (value.preferred === null ? "尚未选择" : "倾向 " + value.plans[value.preferred].name)
  );
}
function FreeText({ text }: { text: string }) {
  if (!text.trim()) return null;
  if (text.length <= 140 && text.split("\n").length < 5) return <p>{text}</p>;
  return (
    <details className="decision-reason">
      <summary>{text.slice(0, 72).replace(/\s+/g, " ")}… · 展开依据</summary>
      <p>{text}</p>
    </details>
  );
}

function PlanSummary({ value }: { value: Plans }) {
  return (
    <details className="decision-reason decision-summary">
      <summary>
        {summary(value)}
        <span>{value.plans.map((p) => p.name).join(" / ")}</span>
      </summary>
      {value.why.trim() && <p>判断理由　{value.why}</p>}
      {value.plans.map((p, i) => (
        <div key={i}>
          <strong>
            {p.name}
            {i === value.preferred ? " · 当前倾向" : ""}
          </strong>
          {dimensions.map((label) =>
            p[label].trim() ? (
              <p key={label}>
                {label}　{p[label]}
              </p>
            ) : null,
          )}
        </div>
      ))}
    </details>
  );
}
export function DecisionReason({ reason }: { reason: string }) {
  let parts;
  try {
    parts = reasonParts(reason);
  } catch {
    /* 异常区段按完整原文显示。 */
  }
  if (!parts) return <FreeText text={reason} />;
  return (
    <>
      <FreeText text={parts.before} />
      <PlanSummary value={parts.value} />
      <FreeText text={parts.after} />
    </>
  );
}

type ComparisonProps = {
  reason: string;
  conclusion: string;
  finish: boolean;
  busy: boolean;
  apply: (reason: string, conclusion: string) => void;
};
export function DecisionComparison(props: ComparisonProps) {
  const [editor, show] = useState<{ original: string; initial: Plans; conclusion: string }>();
  const { message } = App.useApp();
  let found: ReturnType<typeof reasonParts>;
  try {
    found = reasonParts(props.reason);
  } catch (err) {
    return (
      <>
        <Alert type="warning" title={err instanceof Error ? err.message : "请检查方案比较区段。"} />
        <label>
          判断依据原文
          <Input.TextArea
            rows={5}
            value={props.reason}
            onChange={(e) => props.apply(e.target.value, props.conclusion)}
          />
        </label>
      </>
    );
  }
  function update(which: "before" | "after", text: string) {
    try {
      props.apply(found ? found.update(which, text) : text, props.conclusion);
    } catch (err) {
      message.warning(err instanceof Error ? err.message : "请核对原文。");
    }
  }
  return (
    <>
      <label>
        可选方案、判断依据和风险
        <Input.TextArea
          rows={3}
          value={found?.before ?? props.reason}
          onChange={(e) => update("before", e.target.value)}
        />
      </label>
      <div className="decision-entry">
        <Button
          icon={<Columns3 size={15} />}
          disabled={props.busy}
          onClick={() =>
            show({
              original: props.reason,
              initial: found?.value ?? emptyPlans(),
              conclusion: props.conclusion,
            })
          }
        >
          方案比较
        </Button>
        {!found && <small>并排比较 2–4 个方案，倾向由你选择。</small>}
      </div>
      {found && <PlanSummary value={found.value} />}
      {found?.hasTail && (
        <label>
          补充说明与引用
          <Input.TextArea rows={3} value={found.after} onChange={(e) => update("after", e.target.value)} />
        </label>
      )}
      {editor && (
        <CompareDialog
          {...editor}
          current={props.reason}
          currentConclusion={props.conclusion}
          finish={props.finish}
          close={() => show(undefined)}
          apply={(reason, conclusion) => {
            props.apply(reason, conclusion);
            show(undefined);
          }}
        />
      )}
    </>
  );
}

function CompareDialog({
  original,
  initial,
  conclusion,
  current,
  currentConclusion,
  finish,
  close,
  apply,
}: {
  original: string;
  initial: Plans;
  conclusion: string;
  current: string;
  currentConclusion: string;
  finish: boolean;
  close: () => void;
  apply: ComparisonProps["apply"];
}) {
  const { modal } = App.useApp();
  const [value, set] = useState(initial);
  const [error, setError] = useState("");
  const { plans, preferred } = value;
  const dirty = JSON.stringify(value) !== JSON.stringify(initial);
  const issue = problem(value);
  function change(index: number, patch: Partial<Plan>) {
    set({ ...value, plans: plans.map((p, i) => (i === index ? { ...p, ...patch } : p)) });
  }
  function remove(index: number) {
    const ok = () =>
      set({
        ...value,
        plans: plans.filter((_, i) => i !== index),
        preferred:
          preferred === index ? null : preferred !== null && preferred > index ? preferred - 1 : preferred,
      });
    if (!Object.values(plans[index]).some(Boolean)) return ok();
    modal.confirm({
      centered: true,
      title: "移除方案 " + (index + 1) + "？",
      content: "带入草稿后，此方案及比较内容会移除。",
      cancelText: "保留",
      okText: "确认移除",
      okButtonProps: { danger: true },
      onOk: ok,
    });
  }
  function cancel() {
    if (!dirty) return close();
    modal.confirm({
      centered: true,
      title: "放弃未带入的方案修改？",
      cancelText: "继续编辑",
      okText: "放弃修改",
      okButtonProps: { danger: true },
      onOk: close,
    });
  }
  function submit(includeConclusion: boolean) {
    if (currentConclusion !== conclusion) return setError("结论已变化，请核对后重新比较。");
    try {
      const next = applyPlans(original, current, value);
      apply(next, includeConclusion ? appendChoice(conclusion, value) : conclusion);
    } catch (err) {
      setError(err instanceof Error ? err.message : "请核对原始依据。");
    }
  }
  return (
    <Modal
      open
      centered
      title="方案比较"
      width={Math.min(1180, plans.length * 280 + 130)}
      onCancel={cancel}
      mask={{ closable: false }}
      styles={{ body: { maxHeight: "calc(100dvh - 194px)", overflowY: "auto", padding: 4 } }}
      footer={
        <div className="decision-footer">
          <Button onClick={cancel}>取消</Button>
          {finish && (
            <Button disabled={!!issue || preferred === null} onClick={() => submit(true)}>
              同时带入结论
            </Button>
          )}
          <Button type="primary" disabled={!!issue} onClick={() => submit(false)}>
            带入判断依据
          </Button>
        </div>
      }
    >
      <div className="decision-comparison">
        <div className="decision-entry">
          <small>只更新草稿中的比较区段，保留原有判断和引用。保存决策后生效。</small>
          <Button
            icon={<Plus size={14} />}
            disabled={plans.length >= 4}
            onClick={() => set({ ...value, plans: [...plans, emptyPlan()] })}
          >
            新增方案
          </Button>
        </div>
        <div className="decision-grid">
          {plans.map((p, i) => (
            <section key={i} aria-label={"方案 " + (i + 1)} className={preferred === i ? "preferred" : ""}>
              <div className="decision-entry">
                <strong>方案 {i + 1}</strong>
                {plans.length > 2 && (
                  <Button
                    type="text"
                    size="small"
                    aria-label={"移除方案 " + (i + 1)}
                    onClick={() => remove(i)}
                  >
                    移除
                  </Button>
                )}
              </div>
              <Input
                aria-label={"方案 " + (i + 1) + " 名称"}
                placeholder="方案名称"
                value={p.name}
                onChange={(e) => change(i, { name: e.target.value })}
              />
              <Button
                size="small"
                aria-pressed={preferred === i}
                aria-label={"倾向方案 " + (i + 1)}
                type={preferred === i ? "primary" : "default"}
                onClick={() => set({ ...value, preferred: preferred === i ? null : i })}
              >
                {preferred === i ? "已选倾向 · 取消" : "倾向此方案"}
              </Button>
              {dimensions.map((k) => (
                <label key={k}>
                  {k}
                  <Input.TextArea
                    aria-label={"方案 " + (i + 1) + " " + k}
                    rows={2}
                    value={p[k]}
                    onChange={(e) => change(i, { [k]: e.target.value })}
                  />
                </label>
              ))}
            </section>
          ))}
        </div>
        <label>
          判断理由（可选）
          <Input.TextArea
            rows={2}
            value={value.why}
            onChange={(e) => set({ ...value, why: e.target.value })}
            placeholder="哪些取舍影响了你的选择？"
          />
        </label>
        {finish && <small>「同时带入结论」还会把倾向方案名称和判断理由追加到已有结论后。</small>}
        {issue && <small role="status">{issue}</small>}
        {error && <Alert type="error" title={error} />}
      </div>
    </Modal>
  );
}

export function DecisionDate({
  label,
  today,
  value,
  change,
}: {
  label: string;
  today?: string;
  value: string | null;
  change: (value: string | null) => void;
}) {
  return (
    <div className="decision-date">
      <label>
        {label}
        <Input type="date" value={value || ""} onChange={(e) => change(e.target.value || null)} />
      </label>
      {today && (
        <div role="group" aria-label={label + "快捷日期"}>
          {[0, 1, 7].map((days, i) => {
            const date = dayjs(today).add(days, "day").format("YYYY-MM-DD");
            return (
              <Button
                size="small"
                key={days}
                aria-pressed={value === date}
                type={value === date ? "primary" : "default"}
                onClick={() => change(date)}
              >
                {["今天", "明天", "一周后"][i]}
              </Button>
            );
          })}
        </div>
      )}
    </div>
  );
}
