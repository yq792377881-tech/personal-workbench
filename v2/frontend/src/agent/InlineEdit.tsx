import { Input, Select } from "antd";
import { api, useApi } from "../api";
import { PRIORITY_LABELS, PRIORITY_OPTIONS } from "../labels";
import { methodFields, type Action, type TaskUpdate } from "./proposals";

function matter(id: number | null | undefined, title?: string | null) {
  return id ? "#" + id + " " + (title ?? "") : "未关联";
}

export function UpdateDiff({ action: a }: { action: TaskUpdate }) {
  const rows = [
    [
      "优先级",
      PRIORITY_LABELS[a.before.priority],
      a.changes.priority ? PRIORITY_LABELS[a.changes.priority] : null,
    ],
    [
      "执行日",
      a.before.plannedDate || "未定",
      "plannedDate" in a.changes ? a.changes.plannedDate || "未定" : null,
    ],
    ["截止日", a.before.dueDate || "未定", "dueDate" in a.changes ? a.changes.dueDate || "未定" : null],
    [
      "所属领域",
      matter(a.before.matterId, a.before.matterTitle),
      "matterId" in a.changes ? matter(a.changes.matterId, a.matterTitle) : null,
    ],
  ];
  return (
    <>
      <a href={"#/tasks?focus=" + a.taskId} target="_blank" rel="noopener noreferrer">
        查看待办 #{a.taskId}
      </a>
      <div className="proposal-diff">
        {rows
          .filter(([, , after]) => after !== null)
          .map(([name, before, after]) => (
            <div key={name}>
              <strong>{name}</strong>
              <span>{before}</span>
              <span>→</span>
              <b>{after}</b>
            </div>
          ))}
      </div>
    </>
  );
}

function MatterField({
  action: a,
  change,
  busy,
}: {
  action: Extract<Action, { kind: "task" | "log" | "method" }>;
  change: (a: Action) => void;
  busy: boolean;
}) {
  const { data, error } = useApi(() => api.matters.list("all"), []);
  return (
    <div>
      <span>所属领域</span>
      <Select
        aria-label="所属领域"
        value={a.matterId ?? undefined}
        disabled={busy || !data}
        allowClear
        placeholder="不关联领域"
        showSearch={{ optionFilterProp: "label" }}
        options={data?.results.map((m) => ({ value: m.id, label: "#" + m.number + " " + m.title }))}
        onChange={(id) =>
          change({ ...a, matterId: id ?? null, matterTitle: data?.results.find((m) => m.id === id)?.title })
        }
      />
      {error && <small>暂时无法读取已有领域，保留当前归属。请收起后重新编辑。</small>}
    </div>
  );
}

export function InlineEdit({
  action: a,
  change,
  busy,
}: {
  action: Action;
  change: (a: Action) => void;
  busy: boolean;
}) {
  return (
    <div className="proposal-edit">
      {a.kind === "method" &&
        methodFields.map(([key, label, maxLength]) => (
          <label key={key}>
            {label}
            {key === "decision" ? "（可选）" : ""}
            {key === "title" ? (
              <Input
                aria-label={label}
                value={a.title}
                disabled={busy}
                maxLength={maxLength}
                onChange={(e) => change({ ...a, title: e.target.value })}
              />
            ) : (
              <Input.TextArea
                aria-label={label}
                value={a[key] ?? ""}
                disabled={busy}
                maxLength={maxLength}
                rows={key === "method" ? 3 : 2}
                placeholder={key === "reference" ? "核对本人提供的笔记名称、章节或材料出处" : undefined}
                onChange={(e) => change({ ...a, [key]: e.target.value })}
              />
            )}
          </label>
        ))}
      {(a.kind === "task" || a.kind === "matter") && (
        <>
          <label>
            {a.kind === "task" ? "待办标题" : "领域名称"}
            <Input
              disabled={busy}
              maxLength={a.kind === "task" ? 300 : 200}
              value={a.title}
              onChange={(e) => change({ ...a, title: e.target.value })}
            />
          </label>
          <div>
            <span>优先级</span>
            <Select
              aria-label="优先级"
              value={a.priority}
              disabled={busy}
              options={PRIORITY_OPTIONS}
              onChange={(priority) => change({ ...a, priority })}
            />
          </div>
        </>
      )}
      {a.kind === "matter" && (
        <label>
          下一步
          <Input.TextArea
            rows={2}
            maxLength={300}
            value={a.nextStep ?? ""}
            disabled={busy}
            onChange={(e) => change({ ...a, nextStep: e.target.value })}
          />
        </label>
      )}
      {a.kind === "log" && (
        <>
          <label>
            日志日期
            <Input
              type="date"
              value={a.date}
              disabled={busy}
              onChange={(e) => change({ ...a, date: e.target.value })}
            />
          </label>
          <label>
            日志正文
            <Input.TextArea
              rows={4}
              value={a.content}
              maxLength={20000}
              disabled={busy}
              onChange={(e) => change({ ...a, content: e.target.value })}
            />
          </label>
        </>
      )}
      {(a.kind === "task" || a.kind === "log" || a.kind === "method") && (
        <MatterField action={a} busy={busy} change={change} />
      )}
      {a.kind === "task" && (
        <>
          <div className="proposal-pair">
            <label>
              执行日
              <Input
                type="date"
                value={a.plannedDate ?? ""}
                disabled={busy}
                onChange={(e) => change({ ...a, plannedDate: e.target.value || null })}
              />
            </label>
            <label>
              截止日
              <Input
                type="date"
                value={a.dueDate ?? ""}
                disabled={busy}
                onChange={(e) => change({ ...a, dueDate: e.target.value || null })}
              />
            </label>
          </div>
          <label>
            备注
            <Input.TextArea
              rows={2}
              maxLength={10000}
              disabled={busy}
              value={a.notes ?? ""}
              onChange={(e) => change({ ...a, notes: e.target.value })}
            />
          </label>
          <small>新建或复用将在预览时重新核对。</small>
        </>
      )}
      {a.kind === "report" && (
        <label>
          {a.week} 周报正文
          <Input.TextArea
            rows={10}
            maxLength={100000}
            disabled={busy}
            value={a.text}
            onChange={(e) => change({ ...a, text: e.target.value })}
          />
          <small>保留首行标题和四段小标题，周次保持不变。</small>
        </label>
      )}
    </div>
  );
}
