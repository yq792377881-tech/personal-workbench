import { Alert, Button, Modal, Select } from "antd";
import { useEffect, useState } from "react";
import { ApiError, request } from "../api";
import { useWorkbench } from "../context";
import { TASK_STATUS_LABELS } from "../labels";
import type { Task, TaskRef } from "../types";
import { readiness, selectionChange, type Relations } from "./model";
import "./dependencies.css";

function name(t: TaskRef) {
  return "#" + t.id + " " + t.title;
}

function Related({ title, items, dirty }: { title: string; items: TaskRef[]; dirty: boolean }) {
  if (!items.length) return null;
  return (
    <div className="dep-refs">
      <strong>
        {title} · {items.length}
      </strong>
      {items.map((item) => (
        <a
          key={item.id}
          href={"#/tasks?links=1&focus=" + item.id}
          target={dirty ? "_blank" : undefined}
          rel="noopener"
        >
          <span>{name(item)}</span>
          <small>
            {TASK_STATUS_LABELS[item.status]}
            {item.dueDate && " · " + item.dueDate + " 截止"}
          </small>
        </a>
      ))}
    </div>
  );
}

function Editor({
  current,
  url,
  title,
  onClose,
  onUpdate,
}: {
  current: Relations;
  url: string;
  title: string;
  onClose: () => void;
  onUpdate: (data: Relations) => void;
}) {
  const { refresh, message } = useWorkbench();
  const [ids, select] = useState(current.prerequisites.map((t) => t.id));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [stale, setStale] = useState(false);
  const [prior, setPrior] = useState("");
  const { selected, added, removed, changed } = selectionChange(current, ids);
  const done = current.status === "done";
  async function submit() {
    if (saving || !changed || stale || done) return;
    setSaving(true);
    try {
      const response = await request<Relations>(url, {
        method: "PUT",
        body: JSON.stringify({ revision: current.revision, ids }),
      });
      onUpdate(response);
      onClose();
      refresh();
      message.success("前置关系已保存");
    } catch (e) {
      setError(e instanceof Error ? e.message : "保存失败，请重试。");
      setStale(e instanceof ApiError && e.status === 409);
    } finally {
      setSaving(false);
    }
  }
  async function reload() {
    setSaving(true);
    try {
      const data = await request<Relations>(url);
      setPrior(selected.map(name).join("、") || "解除全部前置");
      select(data.prerequisites.map((t) => t.id));
      onUpdate(data);
      setStale(false);
      setError("");
    } catch {
      setError("无法重新读取，请稍后再试。");
    } finally {
      setSaving(false);
    }
  }
  return (
    <Modal
      open
      title="设置前置待办"
      onCancel={() => !saving && onClose()}
      onOk={() => void submit()}
      cancelText="取消"
      okText="确认前置"
      confirmLoading={saving}
      okButtonProps={{ disabled: stale || done || !changed }}
    >
      <div className="dep-editor">
        <strong>
          #{current.id} {title}
        </strong>
        {error && (
          <Alert
            type="error"
            title={error}
            action={
              stale ? (
                <Button size="small" disabled={saving} onClick={() => void reload()}>
                  重新读取
                </Button>
              ) : undefined
            }
          />
        )}
        {done ? (
          <p>本项已完成，无法更改前置。</p>
        ) : (
          <>
            {prior && (
              <Alert
                type="info"
                title="已载入最新关系，请重新选择并核对。"
                description={"上次未保存的选择为 " + prior}
              />
            )}
            <p>请选择必须先完成的待办。已排时段会保留，前置全部完成后才能重新排程或完成本项。</p>
            <Select
              mode="multiple"
              aria-label="前置待办"
              placeholder="按编号或标题搜索"
              value={ids}
              onChange={select}
              allowClear
              showSearch={{ optionFilterProp: "label" }}
              disabled={saving || stale}
              options={current.options.map((item) => ({
                value: item.id,
                label: name(item) + " · " + TASK_STATUS_LABELS[item.status],
              }))}
              notFoundContent="无可选待办"
            />
            <small>已排除本项及会形成循环的后续待办。清空选择可以解除全部前置。</small>
            {changed && (
              <div className="dep-changes">
                <strong>保存后 · {readiness(current.status, selected)}</strong>
                {!!added.length && <p>新增　{added.map(name).join("、")}</p>}
                {!!removed.length && <p>解除　{removed.map(name).join("、")}</p>}
              </div>
            )}
            <small>只保存本项前置关系。待办正文、截止日和重复规则需另行保存。</small>
          </>
        )}
      </div>
    </Modal>
  );
}

export function TaskDependencies({
  task,
  dirty,
  expanded = false,
}: {
  task: Task;
  dirty: boolean;
  expanded?: boolean;
}) {
  const [open, toggle] = useState(false);
  const [current, update] = useState<Relations>();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(false);
  const [editing, edit] = useState(false);
  const url = "/tasks/" + task.id + "/dependencies/";
  const list = current?.prerequisites ?? task.prerequisites;
  const status = current?.status ?? task.status;
  async function load() {
    toggle(true);
    setLoading(true);
    setError(false);
    try {
      update(await request<Relations>(url));
    } catch {
      setError(true);
    } finally {
      setLoading(false);
    }
  }
  useEffect(() => {
    if (expanded) void load();
  }, [expanded, url]);
  return (
    <section className="task-evidence dep-section">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => (open ? toggle(false) : void load())}
        disabled={loading}
      >
        前置与后续
      </button>
      {list && !error && (
        <span className={list.some((t) => t.status !== "done") ? "dep-wait" : ""}>
          {readiness(status, list)}
        </span>
      )}
      {open &&
        (loading ? (
          <small role="status">正在读取关系…</small>
        ) : error ? (
          <Alert
            type="error"
            title="暂时无法读取前置与后续"
            action={
              <Button size="small" onClick={() => void load()}>
                重试
              </Button>
            }
          />
        ) : (
          current && (
            <div className="dep-content">
              <Related title="前置待办" items={current.prerequisites} dirty={dirty} />
              <Related title="后续待办" items={current.dependents} dirty={dirty} />
              {!!current.dependents.length && <small>删除本项前，需先在后续待办中解除关联。</small>}
              {expanded && (
                <a
                  href={"#/tasks?filter=all&highlight=" + task.id}
                  target={dirty ? "_blank" : undefined}
                  rel="noopener"
                >
                  在列表中定位本项 →
                </a>
              )}
              {!current.prerequisites.length && !current.dependents.length && (
                <small>尚未关联前置或后续待办。</small>
              )}
              {dirty && <small>正文有未保存的修改，相关待办将在新标签页打开。</small>}
              {current.status === "done" ? (
                <small>已完成的待办不能修改前置。</small>
              ) : (
                <Button size="small" onClick={() => edit(true)}>
                  设置前置
                </Button>
              )}
              {editing && (
                <Editor
                  current={current}
                  title={task.title}
                  url={url}
                  onUpdate={update}
                  onClose={() => edit(false)}
                />
              )}
            </div>
          )
        ))}
    </section>
  );
}
