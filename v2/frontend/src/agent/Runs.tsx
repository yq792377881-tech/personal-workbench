import { Button, Popconfirm } from "antd";
import { Bot, History } from "lucide-react";
import { useEffect, useState } from "react";
import { elapsed } from "./AgentResult";
import { askAgent, cancelRun, forgetRun, inspectRun, modes, statusText, useAgentState } from "./assistant";

export function Runs() {
  const { runs } = useAgentState();
  const [now, tick] = useState(Date.now());
  const active = runs.some((r) => r.status === "running");
  useEffect(() => {
    if (!active) return;
    const timer = window.setInterval(() => tick(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [active]);
  return (
    <section className="ah-panel" aria-label="任务记录">
      <div>
        <h2>
          <History size={19} />
          本次打开的任务
        </h2>
        <small>
          请求和回复只留在当前标签页，刷新或关闭后清空。已提交的提案和审批结果可在「建议与审批」查看。
        </small>
      </div>
      {!runs.length && (
        <div className="proposal-empty">
          <Bot size={28} />
          <h2>暂时没有任务</h2>
          <Button onClick={() => askAgent()}>发起新请求</Button>
        </div>
      )}
      {runs.map((run) => (
        <article key={run.id} className="proposal-line ah-item">
          <div>
            <strong>
              {modes[run.task.kind]} · {run.channel}
            </strong>
            <small>
              {new Date(run.startedAt).toLocaleTimeString("zh-CN", {
                hour12: false,
                timeZone: "Asia/Shanghai",
              })}{" "}
              · 用时 {elapsed(run, now)} · {run.transport}
            </small>
          </div>
          <div className="proposal-tools">
            <span className={"ah-chip " + run.status}>{statusText[run.status]}</span>
            <Button disabled={run.submitting} onClick={() => inspectRun(run.id)}>
              查看
            </Button>
            {run.status === "running" ? (
              <Button onClick={() => cancelRun(run.id)}>取消任务</Button>
            ) : (
              <Popconfirm
                title="清除这条任务记录？"
                description="本标签页不再保留请求和回复，已提交的提案不受影响。"
                okText="清除记录"
                cancelText="保留"
                onConfirm={() => forgetRun(run.id)}
              >
                <Button type="text" disabled={run.submitting}>
                  清除
                </Button>
              </Popconfirm>
            )}
          </div>
        </article>
      ))}
    </section>
  );
}
