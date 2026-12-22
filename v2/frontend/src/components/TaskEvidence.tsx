import { Alert, Button } from "antd";
import { useState } from "react";
import { request, useApi } from "../api";
import "./TaskEvidence.css";

type MeetingRef = { id: number; series: string; day: string };
type Evidence = {
  taskId: number;
  clues: {
    id: number;
    sourceId: number;
    source: string;
    sourceDate: string | null;
    line: number;
    quote: string;
    importedAt: string;
    linkedAt: string | null;
    meetings: MeetingRef[];
  }[];
  meetings: MeetingRef[];
};

// The service returns these timestamps in Shanghai time with an explicit offset.
function minute(iso: string) {
  return iso.slice(0, 16).replace("T", " ");
}

function EvidenceList({ taskId }: { taskId: number }) {
  const [attempt, retry] = useState(0);
  const { data, error } = useApi(() => request<Evidence>(`/tasks/${taskId}/evidence/`), [taskId, attempt]);
  if (error) {
    return (
      <Alert
        title="暂时无法读取来源"
        type="error"
        action={
          <Button size="small" onClick={() => retry(attempt + 1)}>
            重试
          </Button>
        }
      />
    );
  }
  if (!data || data.taskId !== taskId) return <span role="status">正在读取来源…</span>;
  if (!data.clues.length && !data.meetings.length) return <span>还没有关联的收集箱原文或会议。</span>;
  return (
    <>
      {data.clues.map((clue) => (
        <article key={clue.id}>
          <strong>
            {clue.source} · 第 {clue.line} 行
          </strong>
          {clue.sourceDate && <small>材料日期 {clue.sourceDate}</small>}
          {clue.meetings.map((meeting) => (
            <small key={meeting.id}>
              会议日期 {meeting.day} · {meeting.series}
            </small>
          ))}
          <blockquote>{clue.quote}</blockquote>
          <small>
            材料 #{clue.sourceId} · 收录于 {minute(clue.importedAt)}
          </small>
          {clue.linkedAt && <small>关联于 {minute(clue.linkedAt)}</small>}
        </article>
      ))}
      {data.meetings.map((meeting) => (
        <article key={meeting.id}>
          <strong>直接关联的会议 · {meeting.series}</strong>
          <small>会议日期 {meeting.day}</small>
        </article>
      ))}
    </>
  );
}

export function TaskEvidence({ taskId, expanded }: { taskId: number; expanded: boolean }) {
  const [visible, setVisible] = useState(expanded);
  return (
    <section className="task-evidence">
      <button type="button" aria-expanded={visible} onClick={() => setVisible(!visible)}>
        {visible ? "收起来源" : "查看来源"}
      </button>
      {visible && <EvidenceList taskId={taskId} />}
    </section>
  );
}
