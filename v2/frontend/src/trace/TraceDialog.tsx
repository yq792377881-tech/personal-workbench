import { Alert, Button, Modal, Skeleton } from "antd";
import {
  ArrowLeft,
  ArrowUpRight,
  ChevronRight,
  GitBranch,
  ArrowDownToLine,
  ArrowUpFromLine,
  Link2,
  FolderOpen,
  Quote,
  CircleCheck,
} from "lucide-react";
import { useState } from "react";
import { request, useApi } from "../api";
import { REPEAT_LABELS, TASK_STATUS_LABELS } from "../labels";
import { destination, impactText, pathText, type Trace, type Group } from "./model";
import "./trace.css";

const icons = {
  upstream: ArrowDownToLine,
  downstream: ArrowUpFromLine,
  direct: Link2,
  context: FolderOpen,
  evidence: Quote,
  outcome: CircleCheck,
};
const order: Group[] = ["upstream", "downstream", "direct", "evidence", "outcome", "context"];

function Relations({ taskId, visit }: { taskId: number; visit: (id: number) => void }) {
  const [attempt, retry] = useState(0);
  const { data, error } = useApi(() => request<Trace>("/tasks/" + taskId + "/trace/"), [taskId, attempt]);
  if (error)
    return (
      <Alert
        type="error"
        title={"无法读取待办 #" + taskId + " 的关系"}
        description="请确认待办仍在列表中，或稍后重试。"
        action={<Button onClick={() => retry(attempt + 1)}>重试</Button>}
      />
    );
  if (!data || data.taskId !== taskId) return <Skeleton active />;
  const { status, repeat, impact } = data;
  return (
    <div className="trace-body">
      <header>
        <div className="trace-meta">
          #{taskId} · {TASK_STATUS_LABELS[status]}
          {repeat !== "none" && " · " + REPEAT_LABELS[repeat]}
          <a href={destination({ kind: "task", id: taskId })} target="_blank" rel="noopener noreferrer">
            打开待办 <ArrowUpRight size={14} />
          </a>
        </div>
        <h2>{data.title}</h2>
        <p role="status" className={impact.missing.length ? "trace-wait" : ""}>
          {impactText(data)}
        </p>
      </header>
      {data.groups.every((g) => !g.items.length) && (
        <p className="trace-empty">这条待办还没有关联记录。可以在编辑时选择所属领域或设置前置待办。</p>
      )}
      {order.map((key) => {
        const group = data.groups.find((g) => g.key === key);
        if (!group?.items.length) return null;
        const Icon = icons[key];
        return (
          <section key={key}>
            <h3>
              <Icon size={16} />
              {group.title}
              <span>{group.items.length}</span>
            </h3>
            {group.items.map((item) => {
              const path = pathText(taskId, key, item);
              const url = destination(item);
              const label = (
                <>
                  <strong>
                    {item.kind === "task" && "#" + item.id + " "}
                    {item.title}
                  </strong>
                  <small>{item.detail}</small>
                  {path && <small className="trace-path">{path}</small>}
                </>
              );
              return (
                <div className="trace-row" key={item.kind + item.id}>
                  <span>{item.relation}</span>
                  {item.kind === "task" ? (
                    <button
                      type="button"
                      aria-label={"查看关系 " + item.title}
                      onClick={() => visit(item.id)}
                    >
                      {label}
                      <ChevronRight size={16} />
                    </button>
                  ) : url ? (
                    <a href={url} target="_blank" rel="noopener noreferrer">
                      {label}
                      <ArrowUpRight size={15} />
                    </a>
                  ) : (
                    <div>{label}</div>
                  )}
                </div>
              );
            })}
          </section>
        );
      })}
    </div>
  );
}

export function TraceDialog({
  taskId,
  close,
  dirty = false,
}: {
  taskId: number;
  close: () => void;
  dirty?: boolean;
}) {
  const [trail, update] = useState<number[]>([]);
  const current = trail.at(-1) ?? taskId;
  const previous = trail.at(-2) ?? taskId;
  return (
    <Modal
      open
      centered
      className="trace-dialog"
      width={670}
      onCancel={close}
      title={
        <div className="trace-title">
          <GitBranch size={19} />
          工作关系与影响
        </div>
      }
      footer={
        <div className="trace-footer">
          {trail.length > 0 && (
            <Button icon={<ArrowLeft size={15} />} onClick={() => update(trail.slice(0, -1))}>
              返回 #{previous}
            </Button>
          )}
          <Button onClick={close}>关闭</Button>
        </div>
      }
    >
      {dirty && <p className="trace-wait">按已保存内容显示。关闭后可继续编辑。</p>}
      <Relations key={current} taskId={current} visit={(id) => update([...trail, id])} />
    </Modal>
  );
}
