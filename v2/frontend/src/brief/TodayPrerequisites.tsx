import { Button, Modal } from "antd";
import { ChevronRight } from "lucide-react";
import { useRef, useState, type ReactNode } from "react";
import { api } from "../api";
import { TaskDrawer } from "../components/TaskDrawer";
import type { Planning, WorkItem } from "../planning/api";
import type { Task } from "../types";
import "./todayPrerequisites.css";

type Props = {
  plan: Planning;
  taskId?: number;
  task?: Task;
  className?: string;
  children: ReactNode;
};

function schedule(item: WorkItem | undefined, today: string) {
  if (!item) return "暂时无法核对时段";
  const slot = item.slot;
  if (!slot) return "尚未安排";
  return (
    (slot.date === today ? "今天" : slot.date) +
    " " +
    slot.start +
    "–" +
    slot.end +
    (slot.locked ? " · 已锁定" : "")
  );
}

export function useTodayTask() {
  const [loading, load] = useState<number>();
  const [editing, edit] = useState<Task>();
  const [failed, fail] = useState<number>();

  async function openTask(id: number) {
    if (loading !== undefined) return;
    load(id);
    fail(undefined);
    try {
      edit(await api.tasks.get(id));
    } catch {
      fail(id);
    } finally {
      load(undefined);
    }
  }

  return {
    trigger: (id: number) => ({
      type: "button" as const,
      "aria-haspopup": "dialog" as const,
      "aria-busy": loading === id,
      "aria-disabled": loading !== undefined,
      onClick: () => void openTask(id),
    }),
    status: (id: number) =>
      loading === id ? (
        <small role="status">正在读取…</small>
      ) : failed === id ? (
        <small role="alert">暂时无法读取，请点击名称重试。</small>
      ) : null,
    dialog: <TaskDrawer open={!!editing} task={editing ?? null} onClose={() => edit(undefined)} />,
  };
}

function PrerequisitesDialog({
  plan,
  taskId,
  task,
  close,
}: Pick<Props, "plan" | "taskId" | "task"> & {
  close: () => void;
}) {
  const [open, show] = useState(true);
  const details = useTodayTask();
  const byId = new Map(plan.tasks.map((t) => [t.id, t]));
  const waiting =
    taskId === undefined
      ? plan.tasks.filter((t) => t.blockedBy?.length)
      : [byId.get(taskId) ?? task].filter((t) => !!t);
  const refs = new Map(task?.prerequisites?.filter((t) => t.status !== "done").map((t) => [t.id, t]));

  return (
    <Modal
      open={open}
      afterClose={close}
      centered
      width={530}
      title="未完成的前置待办"
      className="desk-reader"
      onCancel={() => show(false)}
      footer={<Button onClick={() => show(false)}>关闭</Button>}
    >
      {waiting.map((item) => {
        const ids = new Set([...(byId.get(item.id)?.blockedBy ?? []), ...refs.keys()]);
        return (
          <section key={item.id} className="today-prerequisites">
            <strong>{item.title}</strong>
            <small>
              {schedule(byId.get(item.id), plan.today)} · 还需先完成 {ids.size} 项
            </small>
            {Array.from(ids, (id) => {
              const before = byId.get(id);
              return (
                <button key={id} {...details.trigger(id)}>
                  <span>
                    {before?.title ?? refs.get(id)?.title ?? "待办 #" + id}
                    {details.status(id) ?? (
                      <small>
                        {schedule(before, plan.today)}
                        {!!before?.blockedBy?.length && " · 仍在等前置"}
                      </small>
                    )}
                  </span>
                  <ChevronRight size={16} />
                </button>
              );
            })}
          </section>
        );
      })}
      {details.dialog}
    </Modal>
  );
}

export function TodayPrerequisites({ plan, taskId, task, className = "", children }: Props) {
  const [open, show] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  return (
    <>
      <button
        type="button"
        ref={trigger}
        className={"today-before " + className}
        aria-haspopup="dialog"
        onClick={() => show(true)}
      >
        {children}
      </button>
      {open && (
        <PrerequisitesDialog
          plan={plan}
          taskId={taskId}
          task={task}
          close={() => {
            show(false);
            trigger.current?.focus({ preventScroll: true });
          }}
        />
      )}
    </>
  );
}
