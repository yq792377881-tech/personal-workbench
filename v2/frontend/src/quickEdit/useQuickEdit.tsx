import { Button, Checkbox } from "antd";
import { ListChecks } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { Task } from "../types";
import { useWorkbench } from "../context";
import { BulkDialog } from "./BulkDialog";
import { applyEdits, type Changes } from "./edits";
import { Field, FieldDialog, type Editor } from "./Field";
import "./quick.css";

export function useQuickEdit(rows: Task[], scope: string) {
  const { refresh, message, today } = useWorkbench();
  const [selection, select] = useState<{ scope: string; ids: Set<number> }>();
  const [editor, open] = useState<Editor>();
  const [batch, review] = useState<Task[]>();
  const [saving, setSaving] = useState(false);
  const pending = useRef(false);
  // 离开筛选范围时取消多选，返回后不会意外勾上旧记录。
  useEffect(() => {
    select(undefined);
  }, [scope]);
  const active = rows.filter((t) => t.status !== "done");
  const picking = !!selection && selection.scope === scope;
  const ids = picking ? selection.ids : new Set<number>();
  const chosen = active.filter((t) => ids.has(t.id));
  const all = !!active.length && active.length === chosen.length;
  const exit = () => select(undefined);
  function toggle(task: Task) {
    const updated = new Set(chosen.map((t) => t.id));
    if (updated.has(task.id)) updated.delete(task.id);
    else if (updated.size < 100) updated.add(task.id);
    else {
      message.warning("每次最多选择 100 项");
      return;
    }
    select({ scope, ids: updated });
  }
  async function save(tasks: Task[], changes: Changes) {
    if (pending.current) throw new Error("正在保存，请稍候");
    pending.current = true;
    setSaving(true);
    try {
      const result = await applyEdits(tasks, changes);
      if (!result) return;
      refresh();
      const key = "quick-" + crypto.randomUUID();
      let reverting = false;
      async function undo() {
        if (reverting || !result) return;
        reverting = true;
        try {
          await result.undo();
          message.destroy(key);
          message.success("已撤销这次修改");
        } catch (e) {
          message.error(e instanceof Error ? e.message : "未能撤销，请重新核对。");
        } finally {
          refresh();
          reverting = false;
        }
      }
      message.success({
        key,
        duration: 10,
        content: (
          <span>
            已更新 {result.count} 项待办{changes.dueDate !== undefined ? "，排期不变" : ""}{" "}
            <Button type="link" size="small" onClick={() => void undo()}>
              撤销
            </Button>
          </span>
        ),
      });
    } catch (e) {
      refresh();
      throw e;
    } finally {
      pending.current = false;
      setSaving(false);
    }
  }
  const quick = (task: Task, kind: "date" | "priority" | "matter") => (
    <Field
      kind={kind}
      task={task}
      today={today?.date}
      disabled={saving || picking}
      open={open}
      save={(values) =>
        void save([task], values).catch((e) =>
          message.error(e instanceof Error ? e.message : "修改失败，请重试。"),
        )
      }
    />
  );
  const pick = (task: Task) => (
    <Checkbox
      aria-label={"选择 " + task.title}
      disabled={task.status === "done"}
      checked={ids.has(task.id)}
      onChange={() => toggle(task)}
    />
  );
  const start = !!today && !picking && active.length > 0 && (
    <button
      type="button"
      className="quick-start"
      disabled={saving}
      onClick={() => select({ scope, ids: new Set() })}
    >
      <ListChecks size={15} />
      多选
    </button>
  );
  const bar = picking && (
    <div className="quick-bulk" role="group" aria-label="批量处理待办">
      <Checkbox
        disabled={!active.length || active.length > 100}
        checked={all}
        indeterminate={!all && chosen.length > 0}
        onChange={() => select({ scope, ids: all ? new Set() : new Set(active.map((t) => t.id)) })}
      >
        {active.length > 100 ? "最多 100 项" : "全选"}
      </Checkbox>
      <span aria-live="polite">已选 {chosen.length}</span>
      <Button size="small" disabled={!chosen.length || !today} type="primary" onClick={() => review(chosen)}>
        批量修改
      </Button>
      <Button size="small" onClick={exit}>
        退出
      </Button>
    </div>
  );
  const dialog = (
    <>
      {editor && (
        <FieldDialog
          editor={editor}
          close={() => open(undefined)}
          save={async (changes) => {
            await save([editor.task], changes);
            open(undefined);
          }}
        />
      )}
      {batch && today && (
        <BulkDialog
          today={today.date}
          tasks={batch}
          onClose={() => review(undefined)}
          onSubmit={async (changes) => {
            await save(batch, changes);
            review(undefined);
            exit();
          }}
        />
      )}
    </>
  );
  return {
    picking,
    start,
    bar,
    dialog,
    pick,
    quick,
    saving,
    toggle,
    selected: (t: Task) => picking && ids.has(t.id),
  };
}
