import { Alert, Button, Modal } from "antd";
import { useEffect, useState } from "react";
import { ApiError } from "../api";
import { useWorkbench } from "../context";
import {
  changePlanning,
  getPlanning,
  previewPlanning,
  type Planning,
  type Proposal,
  type WorkItem,
} from "../planning/api";
import { ForecastDiff } from "../planning/ForecastDiff";
import { needsSchedule, shanghaiTime } from "../planning/suggest";
import { earlierDependents } from "./model";
import "./quickPlan.css";

export type AppliedPlan = { id: number; title: string; start: string; end: string };

type Props = {
  plan: Planning;
  task: WorkItem;
  onClose: () => void;
  onApplied: (applied: AppliedPlan) => void;
};

type Preview = { plan: Planning; task: WorkItem; proposal: Proposal };

async function preview(plan: Planning, id: number): Promise<Preview> {
  const task = plan.tasks.find((t) => t.id === id);
  if (!task) throw new Error("待办已完成或已移除，请返回今日核对。");
  if (task.blockedBy?.length) throw new Error("仍有前置待办未完成，请先核对前置。");
  if (task.slot?.locked || !needsSchedule(task, plan.today, shanghaiTime()))
    throw new Error("已有有效或锁定的时段，请到规划核对。");
  const proposal = await previewPlanning(plan.today, plan.revision, { ids: [id], day: plan.today });
  if (
    !proposal.missed.length &&
    (proposal.moves.length !== 1 || proposal.moves[0].taskId !== id || !proposal.forecastRevision)
  )
    throw new Error("未能核对本次排程，请重新预览。");
  return { plan, task, proposal };
}

export function QuickPlan({ plan, task, onClose, onApplied }: Props) {
  const { refresh } = useWorkbench();
  const [open, setOpen] = useState(true);
  const [receipt, setReceipt] = useState<AppliedPlan>();
  const [result, setResult] = useState<Preview>();
  const [attempt, retry] = useState(0);
  const [error, setError] = useState("");
  const [saving, save] = useState(false);

  useEffect(() => {
    let active = true;
    setError("");
    setResult(undefined);
    // 首次核对点击时的版本。失败后重读整份日程，旧时段和影响一并重算。
    async function run() {
      const current = attempt ? await getPlanning() : plan;
      if (current.today !== plan.today) throw new Error("日期已变化，请返回今日重新选择。");
      return preview(current, task.id);
    }
    run().then(
      (value) => active && setResult(value),
      (reason) => {
        if (!active) return;
        setError(
          reason instanceof Error && !(reason instanceof TypeError)
            ? reason.message
            : "预览读取失败，请重试。",
        );
        if (reason instanceof ApiError && reason.status === 409) refresh();
      },
    );
    return () => {
      active = false;
    };
  }, [plan, task.id, attempt, refresh]);

  const item = result?.task ?? task;
  const { slot, dueDate, minutes } = item;
  const proposal = result?.proposal;
  const move = proposal?.moves[0];
  const today = plan.today;
  const canApply = move?.date === today && !proposal?.missed.length;
  const otherWeek = slot && !(result?.plan ?? plan).days.some((day) => day.date === slot.date);
  const earlier = result && canApply ? earlierDependents(result.plan, item.id, move.end) : [];

  async function confirm() {
    if (saving || !canApply || !result || !proposal) return;
    save(true);
    let applied: AppliedPlan;
    try {
      const saved = await changePlanning(today, result.plan.revision, {
        action: "apply",
        day: today,
        ids: [item.id],
        moves: proposal.moves,
        forecastRevision: proposal.forecastRevision,
      });
      const updated = saved.tasks.find((t) => t.id === item.id);
      const booked = updated?.slot;
      if (
        !updated ||
        !booked ||
        booked.taskId !== item.id ||
        booked.done ||
        booked.date !== today ||
        booked.start !== move.start ||
        booked.end !== move.end
      )
        throw new Error();
      applied = { id: updated.id, title: updated.title, start: booked.start, end: booked.end };
    } catch (reason) {
      setResult(undefined);
      setError(
        reason instanceof ApiError && reason.status < 500
          ? reason.message
          : "暂时无法确认是否已保存，请重新读取日程核对。",
      );
      save(false);
      refresh();
      return;
    }
    setReceipt(applied);
    setOpen(false);
  }

  return (
    <Modal
      open={open}
      afterClose={() => {
        if (receipt) {
          refresh();
          onApplied(receipt);
        } else onClose();
      }}
      centered
      className="desk-reader"
      title="预览今日安排"
      onCancel={() => !saving && setOpen(false)}
      closable={!saving}
      footer={
        <div className="quick-plan-actions">
          <Button type="link" disabled={saving} href={"#/plan?task=" + task.id}>
            去完整规划
          </Button>
          <Button disabled={saving} onClick={() => setOpen(false)}>
            取消
          </Button>
          {error ? (
            <Button type="primary" onClick={() => retry(attempt + 1)}>
              重新预览
            </Button>
          ) : canApply ? (
            <Button type="primary" loading={saving} onClick={() => void confirm()}>
              确认排入今天
            </Button>
          ) : null}
        </div>
      }
    >
      <div className="quick-plan">
        <div>
          <strong>{item.title}</strong> <small>#{item.id}</small>
          <p>
            {minutes ? minutes + " 分钟" : "待估时"} · {dueDate ? dueDate + " 截止" : "未设截止日"}
            {dueDate && dueDate < today && <span className="quick-plan-warn"> · 已逾期</span>}
          </p>
        </div>
        {error ? (
          <Alert type="error" title={error} />
        ) : !proposal ? (
          <span role="status">正在核对连续空档与本周交付影响…</span>
        ) : (
          <>
            <dl>
              <dt>原时段</dt>
              <dd>{slot ? slot.date + " " + slot.start + "–" + slot.end : "尚未安排"}</dd>
              <dt>建议时段</dt>
              <dd>
                <strong>
                  {move ? (canApply ? "今天" : move.date) + " " + move.start + "–" + move.end : "未排入"}
                </strong>
              </dd>
            </dl>
            {!canApply ? (
              <Alert
                type="warning"
                title={proposal.missed[0]?.reason || "今天没有足够的已知连续空档。"}
                description="当前日程未改动。可到完整规划调整时段或另选日期。"
              />
            ) : (
              <>
                {!!earlier.length && (
                  <Alert
                    type="warning"
                    title="后续待办需另行重排"
                    description={
                      <>
                        <div>以下待办的原定开始时间早于前置完成时间。本次保留原时段。</div>
                        {earlier.map((text) => (
                          <div key={text}>{text}</div>
                        ))}
                      </>
                    }
                  />
                )}
                {otherWeek && <Alert type="warning" title="原时段在其他周，确认后本次改排不能一键撤销。" />}
                <ForecastDiff preview={proposal} tasks={result!.plan.tasks} />
                <p>仅调整这项待办的时段，截止日和其他已确认安排保持不变。</p>
              </>
            )}
          </>
        )}
      </div>
    </Modal>
  );
}
