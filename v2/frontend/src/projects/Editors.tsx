import { Alert, App, Button, Checkbox, Input, Modal } from "antd";
import { useRef, useState, type ReactNode } from "react";
import { api, useApi } from "../api";
import { useWorkbench } from "../context";
import { MatterMultiPicker } from "../components/MatterPicker";
import { fields, milestonesAfter, saveProject, type Milestone, type Project } from "./model";

type Actions = { close: () => void; saved: (project: Project) => void };

function Editor({
  title,
  confirm,
  disabled,
  changed,
  submit,
  removable,
  children,
  close,
  saved,
}: Actions & {
  title: string;
  confirm: string;
  disabled: boolean;
  changed: boolean;
  submit: (remove: boolean) => Promise<Project>;
  removable?: boolean;
  children: (busy: boolean) => ReactNode;
}) {
  const { modal } = App.useApp();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  async function save(remove = false) {
    if (lock.current || (remove ? !removable : disabled)) return;
    lock.current = true;
    setBusy(true);
    setError("");
    try {
      saved(await submit(remove));
    } catch (err) {
      setError(err instanceof Error ? err.message : "保存失败，请重试。");
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  function cancel() {
    if (busy) return;
    if (!changed) return close();
    modal.confirm({
      centered: true,
      title: "放弃未保存的修改？",
      cancelText: "继续编辑",
      okText: "放弃修改",
      okButtonProps: { danger: true },
      onOk: close,
    });
  }
  return (
    <Modal
      open
      centered
      title={title}
      width={570}
      mask={{ closable: false }}
      onCancel={cancel}
      closable={!busy}
      keyboard={!busy}
      styles={{ body: { maxHeight: "calc(100dvh - 178px)", overflowY: "auto", padding: 4 } }}
      footer={
        <div className="project-actions">
          {removable && (
            <Button
              danger
              type="text"
              disabled={busy}
              onClick={() =>
                modal.confirm({
                  centered: true,
                  title: "移除这条里程碑？",
                  cancelText: "取消",
                  okText: "确认移除",
                  okButtonProps: { danger: true },
                  onOk: () => save(true),
                })
              }
            >
              移除里程碑
            </Button>
          )}
          <Button disabled={busy} onClick={cancel}>
            取消
          </Button>
          <Button type="primary" loading={busy} disabled={disabled} onClick={() => void save()}>
            {confirm}
          </Button>
        </div>
      }
    >
      <div className="project-form">
        {children(busy)}
        {error && <Alert type="error" title={error} />}
      </div>
    </Modal>
  );
}

export function ProjectEditor({
  project,
  stages,
  ...actions
}: Actions & { project: Project | null; stages: string[] }) {
  const { refresh } = useWorkbench();
  const matters = useApi(() => api.matters.list("all"), []);
  const [value, set] = useState(() => fields(project));
  return (
    <Editor
      {...actions}
      title={project ? "编辑项目" : "新建项目"}
      confirm={project ? "保存项目" : "创建项目"}
      changed={JSON.stringify(value) !== JSON.stringify(fields(project))}
      disabled={!value.title.trim() || !value.stage.trim()}
      submit={() => saveProject(project, { ...value, title: value.title.trim(), stage: value.stage.trim() })}
    >
      {(busy) => (
        <>
          <label>
            项目名称
            <Input
              autoFocus
              value={value.title}
              disabled={busy}
              maxLength={200}
              placeholder="例如，完善月度交付流程"
              onChange={(e) => set({ ...value, title: e.target.value })}
            />
          </label>
          <div className="project-pair">
            <label>
              阶段
              <Input
                list="project-stages"
                value={value.stage}
                disabled={busy}
                maxLength={60}
                placeholder="输入自定义阶段"
                onChange={(e) => set({ ...value, stage: e.target.value })}
              />
            </label>
            <datalist id="project-stages">
              {stages.map((stage) => (
                <option key={stage} value={stage} />
              ))}
            </datalist>
            <label>
              目标日期
              <Input
                type="date"
                value={value.targetDate ?? ""}
                disabled={busy}
                onChange={(e) => set({ ...value, targetDate: e.target.value || null })}
              />
            </label>
          </div>
          <label>
            交付物
            <Input.TextArea
              value={value.deliverable}
              disabled={busy}
              rows={2}
              maxLength={1000}
              placeholder="最终要交付什么？"
              onChange={(e) => set({ ...value, deliverable: e.target.value })}
            />
          </label>
          <label>
            完成条件
            <Input.TextArea
              value={value.criterion}
              disabled={busy}
              rows={2}
              maxLength={1000}
              placeholder="如何判断项目已经完成？"
              onChange={(e) => set({ ...value, criterion: e.target.value })}
            />
          </label>
          <div>
            <label htmlFor="project-matters">关联领域</label>
            <MatterMultiPicker
              id="project-matters"
              matters={matters.data?.results ?? []}
              value={value.matterIds}
              disabled={busy || !matters.data}
              placeholder="搜索、多选或新建工作领域"
              onChange={(ids) => set({ ...value, matterIds: ids })}
            />
            {matters.error && (
              <Alert
                type="warning"
                title="领域暂时无法加载，原关联会保留。"
                action={<Button onClick={refresh}>重试</Button>}
              />
            )}
          </div>
          <Checkbox
            checked={value.favorite}
            disabled={busy}
            onChange={(e) => set({ ...value, favorite: e.target.checked })}
          >
            收藏项目
          </Checkbox>
        </>
      )}
    </Editor>
  );
}

export function MilestoneEditor({
  project,
  original,
  linkedGroups = 0,
  ...actions
}: Actions & { project: Project; original: Milestone | null; linkedGroups?: number }) {
  const initial = original ?? { title: "", date: null, criterion: "", result: "", done: false };
  const [value, set] = useState<Milestone>(initial);
  const lostResult = !!original?.result.trim() && !value.result.trim();
  return (
    <Editor
      {...actions}
      title={original ? "编辑里程碑" : "新增里程碑"}
      confirm="保存里程碑"
      changed={JSON.stringify(value) !== JSON.stringify(initial)}
      disabled={!value.title.trim() || lostResult}
      removable={!!original && !original.done && !original.result.trim() && !linkedGroups}
      submit={(remove) =>
        saveProject(project, { milestones: milestonesAfter(project.milestones, value, remove) })
      }
    >
      {(busy) => (
        <>
          <label>
            里程碑名称
            <Input
              autoFocus
              value={value.title}
              disabled={busy}
              maxLength={200}
              onChange={(e) => set({ ...value, title: e.target.value })}
            />
          </label>
          <label>
            计划日期
            <Input
              type="date"
              value={value.date ?? ""}
              disabled={busy}
              onChange={(e) => set({ ...value, date: e.target.value || null })}
            />
          </label>
          <label>
            完成条件
            <Input.TextArea
              rows={2}
              maxLength={1000}
              value={value.criterion}
              disabled={busy}
              onChange={(e) => set({ ...value, criterion: e.target.value })}
            />
          </label>
          <label>
            实际结果
            <Input.TextArea
              rows={3}
              maxLength={2000}
              value={value.result}
              disabled={busy}
              onChange={(e) => set({ ...value, result: e.target.value })}
            />
          </label>
          {lostResult && <Alert type="warning" title="已记录的结果可修订，不能清空。" />}
          {linkedGroups > 0 && <Alert type="info" title={`关联了 ${linkedGroups} 份交付清单。如要移除里程碑，请先在清单中解除关联。`} />}
          <Checkbox
            checked={value.done}
            disabled={busy}
            onChange={(e) => set({ ...value, done: e.target.checked })}
          >
            标记为已完成
          </Checkbox>
        </>
      )}
    </Editor>
  );
}
