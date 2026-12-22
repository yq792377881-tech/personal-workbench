import { useEffect, useRef, useState } from "react";
import { ArrowRight, Copy, RotateCcw } from "lucide-react";
import { request } from "../api";
import { useWorkbench } from "../context";
import { proposedBatch } from "../attention/intake";
import { navigate } from "../router";
import {
  acknowledge,
  askAgent,
  cancelRun,
  errorMessage,
  getAgentMethod,
  getAgentPlan,
  hideAgent,
  retryRun,
  submitting,
  statusText,
  type Run,
} from "./assistant";

export function elapsed(run: Run, now: number) {
  const sec = Math.max(0, Math.floor(((run.endedAt ?? now) - run.startedAt) / 1000));
  return String(Math.floor(sec / 60)).padStart(2, "0") + ":" + String(sec % 60).padStart(2, "0");
}
function Timer({ run }: { run: Run }) {
  const [now, tick] = useState(Date.now());
  useEffect(() => {
    if (run.endedAt != null) return;
    const timer = window.setInterval(() => tick(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [run.endedAt]);
  return <time>{elapsed(run, now)}</time>;
}

export function AgentResult({ run, close }: { run: Run; close: () => void }) {
  const { refresh, message } = useWorkbench();
  const { result, task } = run;
  const [busy, setBusy] = useState(false);
  const sending = useRef(false);
  const [error, fail] = useState("");
  const active = run.status === "running";
  const plan = getAgentPlan(run.id);
  const review = getAgentMethod(run.id);
  const follow = run.status === "ready" || run.status === "done";
  async function proposals() {
    if (!result || !("tasks" in result) || !result.tasks.length || sending.current) return;
    if (run.proposal) {
      hideAgent();
      navigate("/agent", { focus: run.proposal });
      return;
    }
    const batch = proposedBatch(task.source || run.channel, "inbox-" + result.request, result.tasks);
    sending.current = true;
    setBusy(true);
    submitting(run.id, true);
    fail("");
    try {
      const saved = await request<{ id: number; requestId: string }>("/agent/proposals/", {
        method: "POST",
        body: JSON.stringify(batch),
      });
      if (saved.requestId !== batch.requestId || !Number.isSafeInteger(saved.id) || saved.id < 1)
        throw Error("未能核对建议编号，请到 Agent 中心查看。");
      acknowledge(run.id, saved.id);
      refresh();
      hideAgent();
      navigate("/agent", { focus: saved.id });
    } catch (e) {
      fail(errorMessage(e) + " 可用同一批次重试。");
    } finally {
      sending.current = false;
      submitting(run.id, false);
      setBusy(false);
    }
  }
  function usePlan() {
    if (!plan) return;
    acknowledge(run.id);
    hideAgent();
    navigate("/plan", { week: plan.date, pick: plan.order.join(","), agentRun: run.id, attempt: Date.now() });
  }
  function useMethod() {
    if (!review) return;
    const used = run.task.append?.(review.method);
    acknowledge(run.id);
    close();
    if (!used) navigate("/review", { agentRun: run.id, new: 1 });
  }
  return (
    <div className="ad-stack">
      <div className="ad-split">
        <small>
          {run.channel} · {run.transport}
        </small>
        <small role="status">
          {statusText[run.status]}　<Timer run={run} />
        </small>
      </div>
      {active && (
        <div className="ad-running">
          <div aria-hidden="true">
            {Array.from({ length: 11 }, (_, i) => (
              <i
                key={i}
                style={{
                  height: 10 + Math.sin((i * Math.PI) / 10) * 36 + "px",
                  animationDelay: i * -0.11 + "s",
                }}
              />
            ))}
          </div>
          <strong>可以收起，继续处理其他事</strong>
          <small>切页后可从顶部查看。请保留此标签页，取消无法收回已发送的内容。</small>
        </div>
      )}
      {run.error && <p role="alert">{run.error}</p>}
      {run.status === "cancelled" && <p>已停止等待。取消无法收回已发送的内容。</p>}
      {result && "text" in result && (
        <>
          <div className="ad-split">
            <strong>回复 · 尚未写入</strong>
            <button
              type="button"
              className="ad-link"
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(result.text);
                  message.success("已复制回复");
                } catch {
                  message.warning("请手动选中回复文字复制");
                }
              }}
            >
              <Copy size={15} />
              复制回复
            </button>
          </div>
          <article className="ad-response">{result.text}</article>
          {run.via !== "mcp-local" && <small>模型可能出错，数字与结论请核对原文。</small>}
        </>
      )}
      {result && "tasks" in result && (
        <>
          <strong>
            {result.tasks.length ? "已核实 " + result.tasks.length + " 处原文引用" : "未找到明确的本人承诺"}
          </strong>
          {result.tasks.map((item, index) => (
            <div className="ad-extract" key={index}>
              <b>{item.title}</b>
              <small>{item.dueDate ? item.dueDate + " 截止" : "期限待核"}</small>
              <blockquote>{item.quote}</blockquote>
            </div>
          ))}
          {result.tasks.length > 0 && (
            <small>下一步会保存本机提案和所引原文，逐条核对、修改并确认后才写入待办。</small>
          )}
        </>
      )}
      {result && "order" in result && (
        <>
          <strong>建议安排顺序</strong>
          <ol className="ad-order">
            {result.order.map((id) => (
              <li key={id}>{task.selected?.find((t) => t.id === id)?.title ?? "待办 #" + id}</li>
            ))}
          </ol>
          <small>进入规划后重新核对空档和日程版本，确认前不移动时段。</small>
        </>
      )}
      {result && "method" in result && (
        <>
          <strong>可复用方法 · 待验证</strong>
          <article className="ad-response">{result.method}</article>
          <small>只带入草稿。原表单已关闭时会打开新的私人复盘，保存前可继续编辑。</small>
        </>
      )}
      {result && "reason" in result && (
        <p>
          <strong>判断依据</strong>
          <br />
          {result.reason}
        </p>
      )}
      {result && "watch" in result && (
        <p>
          <strong>待核对</strong>
          <br />
          {result.watch}
        </p>
      )}
      <details>
        <summary>本次请求全文</summary>
        <pre>{run.prompt}</pre>
      </details>
      {error && <p role="alert">{error}</p>}
      <div className="ad-actions">
        {active ? (
          <>
            <button onClick={() => cancelRun(run.id)}>取消任务</button>
            <button className="ad-accept" onClick={close}>
              收起
            </button>
          </>
        ) : (
          <>
            <button
              disabled={busy}
              onClick={() => {
                acknowledge(run.id);
                close();
              }}
            >
              {follow ? "已阅" : "关闭"}
            </button>
            {!follow && (
              <button
                className="ad-accept"
                onClick={() => {
                  acknowledge(run.id);
                  retryRun(run);
                }}
              >
                <RotateCcw size={15} />
                {run.manualRetry ? "修改答复" : "重新预览"}
              </button>
            )}
            {plan && (
              <button className="ad-accept" onClick={usePlan}>
                按建议预览日程 <ArrowRight size={15} />
              </button>
            )}
            {review && (
              <button className="ad-accept" onClick={useMethod}>
                带入复盘草稿 <ArrowRight size={15} />
              </button>
            )}
            {result && "tasks" in result && !!result.tasks.length && (
              <button disabled={busy} className="ad-accept" onClick={() => void proposals()}>
                {busy ? "正在提交…" : run.proposal ? "查看提案" : "去核对 " + result.tasks.length + " 项"}
                <ArrowRight size={15} />
              </button>
            )}
            {result && "text" in result && (
              <button
                className="ad-accept"
                onClick={() => {
                  acknowledge(run.id);
                  askAgent();
                }}
              >
                新建请求
                <ArrowRight size={15} />
              </button>
            )}
          </>
        )}
      </div>
    </div>
  );
}
