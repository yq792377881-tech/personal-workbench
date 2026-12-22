import { App, Button, Space } from "antd";
import { useState } from "react";
import "./session.css";

// sessionStorage 自带来源与标签页隔离，路径另区分同一来源下的工作台。
export function draftKey(kind: "task" | "log" | "review", scope: string | number | null) {
  return "workbench:draft:v1:" + location.pathname + ":" + kind + ":" + (scope ?? "all");
}

export function isMatterId(value: unknown): value is number | null {
  return value === null || (typeof value === "number" && Number.isSafeInteger(value) && value > 0);
}

function read<T>(key: string | null, decode: (value: unknown) => T | null) {
  if (!key) return null;
  try {
    const raw = sessionStorage.getItem(key);
    return raw ? decode(JSON.parse(raw)) : null;
  } catch {
    return null;
  }
}

type Status = "empty" | "stored" | "failed";

export function useDraft<T>(entryKey: string | null, decode: (value: unknown) => T | null) {
  const initial = () => ({ key: entryKey, pending: read(entryKey, decode), status: "empty" as Status });
  const [state, setState] = useState(initial);
  // 弹窗打开时固定入口。保存并继续时，即使首页筛选重置，也不切换到别的草稿。
  // 收工回顾则由周期 key 重新挂载。
  const { key } = state;
  if ((entryKey === null) !== (key === null)) setState(initial());

  function write(value: T | null) {
    if (!key) return;
    let status: Status = value ? "stored" : "empty";
    try {
      if (value) sessionStorage.setItem(key, JSON.stringify(value));
      else sessionStorage.removeItem(key);
    } catch {
      status = "failed";
    }
    setState({ key, pending: null, status });
    return status;
  }

  return { pending: state.pending, status: state.status, write };
}

export function DraftStatus({ status }: { status: Status }) {
  if (status === "empty") return null;
  if (status === "failed")
    return (
      <small className="draft-status" role="alert">
        无法更新草稿，刷新或关闭前请先保存。
      </small>
    );
  return (
    <small className="draft-status" role="status">
      草稿已暂存于此标签页
    </small>
  );
}

export function DraftPrompt({
  summary,
  restore,
  discard,
}: {
  summary: string;
  restore: () => void;
  discard: () => void;
}) {
  const { modal } = App.useApp();
  return (
    <div>
      <strong>此标签页有未保存的草稿</strong>
      <p className="draft-summary">{summary.length > 100 ? summary.slice(0, 100) + "…" : summary}</p>
      <Space wrap>
        <Button type="primary" onClick={restore}>
          恢复草稿
        </Button>
        <Button
          onClick={() =>
            modal.confirm({
              centered: true,
              title: "确定放弃这份草稿？",
              cancelText: "保留草稿",
              okText: "确认放弃",
              okButtonProps: { danger: true },
              onOk: discard,
            })
          }
        >
          放弃草稿
        </Button>
      </Space>
    </div>
  );
}
