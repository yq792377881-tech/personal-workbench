import { Alert, Button } from "antd";
import { useState } from "react";
import { request, useApi } from "../api";
import type { Review } from "./methods";
import "./methods.css";

type Match = Pick<
  Review,
  "id" | "title" | "date" | "method" | "applicability" | "validation" | "validatedOn" | "reference"
> & {
  validity: "valid";
  reason: string;
};

function MethodCount({ taskId }: { taskId: number }) {
  const { data } = useApi(() => request<{ count: number }>(`/tasks/${taskId}/methods/?summary=1`), [taskId]);
  if (!data || !Number.isInteger(data.count) || data.count < 0 || data.count > 3) return null;
  return (
    <span
      className={data.count ? "method-count" : "method-count empty"}
      title="按已保存的待办匹配，最多推荐 3 条"
    >
      已验证 {data.count} 条
    </span>
  );
}

function MethodsList({ taskId }: { taskId: number }) {
  const [attempt, retry] = useState(0);
  const { data, error } = useApi(
    () => request<{ items: Match[] }>(`/tasks/${taskId}/methods/`),
    [taskId, attempt],
  );
  if (error)
    return (
      <Alert
        title="暂时无法读取方法"
        type="error"
        action={
          <Button size="small" onClick={() => retry(attempt + 1)}>
            重试
          </Button>
        }
      />
    );
  if (!data) return <span role="status">正在查找已验证的方法…</span>;
  if (!data.items.length)
    return (
      <p>
        暂无匹配的方法。可在<a href="#/review">私人复盘</a>中补充适用条件并验证。
      </p>
    );
  return (
    <>
      <small>根据已保存的待办匹配，仅供回看，不会写入待办。</small>
      {data.items.map((item) => (
        <article key={item.id}>
          <strong>{item.title}</strong>
          <small>{item.reason}</small>
          <blockquote>{item.method}</blockquote>
          <p>
            <b>适用条件</b>　{item.applicability}
          </p>
          <p>
            <b>验证依据</b>　{item.validation}
          </p>
          {item.reference && (
            <p>
              <b>出处</b>　{item.reference}
            </p>
          )}
          <small>
            复盘于 {item.date} · 验证于 {item.validatedOn}
          </small>
          <div className="method-links">
            <a href={"#/review?focus=" + item.id}>查看原复盘</a>
            <a href={"#/templates?review=" + item.id}>转为工作模板</a>
          </div>
        </article>
      ))}
    </>
  );
}

export function TaskMethods({ taskId }: { taskId: number }) {
  const [expanded, setExpanded] = useState(false);
  return (
    <section className="task-evidence task-methods">
      <button type="button" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
        {expanded ? "收起可复用的方法" : "可复用的方法"}
        {!expanded && <MethodCount key={taskId} taskId={taskId} />}
      </button>
      {expanded && <MethodsList taskId={taskId} />}
    </section>
  );
}
