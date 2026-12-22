import { Alert, Button, DatePicker, Modal, Segmented, Skeleton } from "antd";
import { CalendarDays, Columns3, Plus } from "lucide-react";
import { useRef, useState } from "react";
import dayjs from "dayjs";
import { api, request, useApi } from "../api";
import { useWorkbench } from "../context";
import { navigate, useRoute } from "../router";
import { TaskDrawer } from "../components/TaskDrawer";
import { TASK_STATUS_LABELS, REPEAT_LABELS } from "../labels";
import type { Task, TaskStatus } from "../types";
import { Filters } from "./Filters";
import { Columns } from "./Columns";
import { Month } from "./Month";
import { inScope, readFilter, transitionIssue, type Filter, type Project } from "./model";
import "./board.css";

type Patch = { status: TaskStatus } | { plannedDate: string | null };

export function BoardPage() {
  const { today, refresh, message, outcome } = useWorkbench();
  const { query } = useRoute();
  const month = query.get("view") === "month";
  const filter = readFilter(query);
  const all = useApi(() => api.tasks.list("all"));
  const projects = useApi(() => request<{ results: Project[] }>("/projects/"));
  const [date, select] = useState<string>();
  const [editor, edit] = useState<Task | null>();
  const [target, schedule] = useState<Task>();
  const [planned, setPlanned] = useState<string | null>(null);
  const [repeat, confirm] = useState<{ task: Task; status: TaskStatus }>();
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  const [error, fail] = useState("");
  if (all.error || projects.error)
    return (
      <Alert
        type="error"
        title="工作看板读取失败"
        description={all.error || projects.error}
        action={<Button onClick={refresh}>重试</Button>}
      />
    );
  if (!all.data || !projects.data) return <Skeleton active />;
  if (!today)
    return (
      <div>
        <Skeleton active />
        <Button onClick={refresh}>重新读取今日信息</Button>
      </div>
    );
  const current = date ?? today.date;
  const tasks = inScope(all.data.results, projects.data.results, filter);
  const currentProject = projects.data.results.find((p) => p.id === filter.project);
  const defaultMatter =
    filter.matter > 0 && (!filter.project || currentProject?.matterIds.includes(filter.matter))
      ? filter.matter
      : !filter.matter && currentProject?.matterIds.length === 1
        ? currentProject.matterIds[0]
        : null;
  function apply(scope: Filter, calendar = month) {
    navigate("/board", {
      project: scope.project || null,
      matter: scope.matter === -1 ? "none" : scope.matter || null,
      view: calendar ? "month" : null,
    });
  }
  function openDate(task: Task) {
    if (task.status === "done") {
      edit(task);
      return;
    }
    setPlanned(task.plannedDate ?? null);
    fail("");
    schedule(task);
  }
  function close() {
    if (pending.current) return;
    confirm(undefined);
    schedule(undefined);
    fail("");
  }
  async function update(task: Task, patch: Patch) {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    fail("");
    try {
      const saved = await api.tasks.update(task.id, { ...patch, expectedUpdatedAt: task.updatedAt });
      if ("plannedDate" in patch) {
        if (patch.plannedDate) select(patch.plannedDate);
        message.success(patch.plannedDate ? "执行日已改到 " + patch.plannedDate : "已清除执行日");
      } else if (saved.status === "done") {
        const key = "board-done-" + saved.id;
        message.success({
          key,
          duration: 7,
          content: (
            <span>
              待办已完成
              {outcome && (
                <Button
                  type="link"
                  size="small"
                  onClick={() => {
                    message.destroy(key);
                    outcome(saved);
                  }}
                >
                  记录成果
                </Button>
              )}
            </span>
          ),
        });
      } else message.success("已移至" + TASK_STATUS_LABELS[saved.status]);
      schedule(undefined);
      confirm(undefined);
      refresh();
    } catch (reason) {
      const text = reason instanceof Error ? reason.message : "操作失败，请重试";
      if (target || repeat) fail(text);
      else message.error(text);
      refresh();
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }
  function move(task: Task, status: TaskStatus) {
    if (task.status === status || pending.current) return;
    const issue = transitionIssue(task, status);
    if (issue) {
      message.warning(issue);
      return;
    }
    if (task.repeat !== "none" && (status === "done" || task.status === "done")) {
      fail("");
      confirm({ task, status });
    } else void update(task, { status });
  }
  const modal = {
    open: true,
    centered: true,
    mask: { closable: false },
    closable: !busy,
    keyboard: !busy,
    cancelButtonProps: { disabled: busy },
    cancelText: "取消",
    confirmLoading: busy,
    onCancel: close,
    width: 440,
    className: "bd-dialog",
  };
  return (
    <div className="bd">
      <header>
        <h1>工作看板</h1>
        <div className="bd-tools">
          <Segmented
            options={[
              { value: "board", label: "看板", icon: <Columns3 size={15} /> },
              { value: "month", label: "月历", icon: <CalendarDays size={15} /> },
            ]}
            value={month ? "month" : "board"}
            onChange={(v) => apply(filter, v === "month")}
          />
          <Button type="primary" icon={<Plus size={16} />} onClick={() => edit(null)}>
            新建待办
          </Button>
        </div>
      </header>
      <Filters tasks={all.data.results} projects={projects.data.results} filter={filter} apply={apply} />
      {month ? (
        <Month tasks={tasks} today={today.date} date={current} select={select} open={openDate} />
      ) : (
        <Columns tasks={tasks} today={today.date} edit={edit} schedule={openDate} move={move} busy={busy} />
      )}
      {editor !== undefined && (
        <TaskDrawer
          open
          task={editor}
          defaultMatterId={editor ? null : defaultMatter}
          onClose={() => edit(undefined)}
        />
      )}
      {target && (
        <Modal
          {...modal}
          title="调整执行日"
          okText="保存执行日"
          okButtonProps={{ disabled: planned === (target.plannedDate ?? null) }}
          onOk={() => update(target, { plannedDate: planned })}
        >
          <strong>{target.title}</strong>
          <p>
            {target.dueDate ? target.dueDate + " 截止" : "未设截止日"} ·
            修改执行日不会改变截止日和已安排的时段。
          </p>
          <DatePicker
            aria-label="执行日"
            value={planned ? dayjs(planned) : null}
            format="YYYY-MM-DD"
            disabled={busy}
            placeholder="未设执行日"
            onChange={(d) => setPlanned(d?.format("YYYY-MM-DD") ?? null)}
          />
          <div className="bd-quick">
            <Button disabled={busy} onClick={() => setPlanned(today.date)}>
              今天
            </Button>
            <Button
              disabled={busy}
              onClick={() => setPlanned(dayjs(today.date).add(1, "day").format("YYYY-MM-DD"))}
            >
              明天
            </Button>
            {month && current !== today.date && (
              <Button disabled={busy} onClick={() => setPlanned(current)}>
                选中日 {dayjs(current).format("M月D日")}
              </Button>
            )}
            <Button type="text" disabled={busy || !planned} onClick={() => setPlanned(null)}>
              清除
            </Button>
          </div>
          {target.dueDate && planned && planned > target.dueDate && (
            <Alert type="warning" title="执行日晚于截止日，可保留这次补做安排。" />
          )}
          {error && <Alert role="alert" type="error" title={error} />}
        </Modal>
      )}
      {repeat && (
        <Modal
          {...modal}
          title={repeat.status === "done" ? "完成本期待办？" : "重新打开本期待办？"}
          okText={repeat.status === "done" ? "完成本期" : "确认重开"}
          onOk={() => update(repeat.task, { status: repeat.status })}
        >
          <strong>{repeat.task.title}</strong>
          <p>
            {REPEAT_LABELS[repeat.task.repeat]}重复。
            {repeat.status === "done"
              ? "完成后会生成下一期，已有的下一期会保留。"
              : "本期将移至" + TASK_STATUS_LABELS[repeat.status] + "，已生成的下一期不会删除。"}
          </p>
          {error && <Alert role="alert" type="error" title={error} />}
        </Modal>
      )}
    </div>
  );
}
