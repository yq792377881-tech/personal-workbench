import { Alert, Checkbox, Empty, Skeleton } from "antd";
import { AlertTriangle } from "lucide-react";
import { api } from "../api";
import { useWorkbench } from "../context";
import { describeDueDate } from "../format";
import { MatterTag, NumberMark } from "../labels";
import { navigate } from "../router";
import type { Task } from "../types";

function TaskLine({ task, onComplete }: { task: Task; onComplete: (task: Task) => void }) {
  const due = describeDueDate(task.dueDate);
  return (
    <div className="task-row">
      <Checkbox onChange={() => onComplete(task)} aria-label={`完成 ${task.title}`} />
      <span className="task-title">
        <NumberMark id={task.number} before /> {task.title}
      </span>
      <MatterTag matter={task.matter} />
      {due ? <span className={`task-due${due.overdue ? " overdue" : ""}`}>{due.text}</span> : null}
    </div>
  );
}

export function TodayPage() {
  const { today, refresh, message } = useWorkbench();

  if (!today) {
    return <Skeleton active paragraph={{ rows: 6 }} />;
  }
  const { stats, tasks, matters } = today;

  async function complete(task: Task) {
    try {
      await api.tasks.update(task.id, { status: "done" });
      refresh();
    } catch (error) {
      message.error(error instanceof Error ? error.message : "操作失败");
    }
  }

  const groups: Array<[string, Task[]]> = [
    ["逾期", tasks.overdue],
    ["今天", tasks.today],
    ["本周其余", tasks.restOfWeek],
  ].filter(([, list]) => list.length > 0) as Array<[string, Task[]]>;

  return (
    <div>
      <div className="page-head">
        <h1 className="page-title">今日</h1>
        <span className="page-note">周一到周日 · 一周内到期都算本周</span>
      </div>

      {stats.overdue > 0 && (
        <Alert
          type="error"
          showIcon
          message={`有 ${stats.overdue} 件待办已逾期`}
          style={{ marginBottom: 16 }}
        />
      )}

      <div className="today-stats">
        <button
          type="button"
          className={`stat-card${stats.overdue > 0 ? " danger" : ""}`}
          onClick={() => navigate("/tasks", { filter: "overdue" })}
        >
          <div className="stat-number">{stats.overdue}</div>
          <div className="stat-label">逾期</div>
        </button>
        <button type="button" className="stat-card" onClick={() => navigate("/tasks", { filter: "today" })}>
          <div className="stat-number">{stats.today}</div>
          <div className="stat-label">今天到期</div>
        </button>
        <button type="button" className="stat-card" onClick={() => navigate("/tasks", { filter: "week" })}>
          <div className="stat-number">{stats.week}</div>
          <div className="stat-label">本周到期</div>
        </button>
      </div>

      <div className="today-grid">
        <section className="card">
          <h2 className="card-title">待办</h2>
          {groups.length === 0 ? (
            <Empty description="今天没有到期的待办" image={Empty.PRESENTED_IMAGE_SIMPLE} />
          ) : (
            groups.map(([title, list]) => (
              <div key={title}>
                <div className="task-group-title">{title}</div>
                {list.map((task) => (
                  <TaskLine key={task.id} task={task} onComplete={(item) => void complete(item)} />
                ))}
              </div>
            ))
          )}
        </section>

        <section className="card">
          <h2 className="card-title">进行中的事项</h2>
          {matters.length === 0 ? (
            <Empty description="没有被挂起的事项" image={Empty.PRESENTED_IMAGE_SIMPLE} />
          ) : (
            matters.map((matter) => (
              <button
                type="button"
                key={matter.id}
                className="matter-line"
                onClick={() => navigate(`/matters/${matter.id}`)}
              >
                <span className="matter-line-title">
                  {matter.riskOpen && <AlertTriangle size={14} className="risk-flag" aria-label="有未解决的风险" />}
                  {matter.title}
                  <NumberMark id={matter.number} />
                </span>
                <span className={`matter-line-next${matter.nextStep ? "" : " empty"}`}>
                  {matter.nextStep || "未填下一步"}
                </span>
              </button>
            ))
          )}
        </section>
      </div>
    </div>
  );
}
