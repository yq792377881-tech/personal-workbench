import { Alert, App, Button, Input, Modal, Skeleton, Space, Typography } from "antd";
import { useEffect, useRef, useState } from "react";
import { request } from "../api";
import { useWorkbench } from "../context";
import { describeTime } from "../format";
import "./recordForm.css";

interface Checkpoint {
  progress: string;
  location: string;
  nextStep: string;
  filename: string;
  fingerprint: string;
  revision: number;
  paused: boolean;
  updatedAt?: string;
}

const blank: Checkpoint = {
  progress: "",
  location: "",
  nextStep: "",
  filename: "",
  fingerprint: "",
  paused: false,
  revision: 0,
};

async function fingerprint(file: File) {
  if (file.size > 64 * 1024 * 1024) throw new Error("文件超过 64 MB，请改用文字记录资料位置。");
  const bytes = await crypto.subtle.digest("SHA-256", await file.arrayBuffer());
  return Array.from(new Uint8Array(bytes), (b) => b.toString(16).padStart(2, "0")).join("");
}

type ResumeProps = {
  taskId: number;
  blocked?: boolean;
  paused?: boolean;
  onSaved?: (taskId: number, next: string | null) => void;
};
type DialogProps = ResumeProps & { onClose: () => void };
type Snapshot = { title: string; checkpoint: Checkpoint | null };

export function ResumeWork(props: ResumeProps) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button
        type="link"
        size="small"
        title="查看或记录工作进度"
        onClick={(event) => {
          event.stopPropagation();
          setOpen(true);
        }}
      >
        {props.blocked
          ? "记录进度"
          : props.paused === undefined
            ? "暂停 / 恢复"
            : props.paused
              ? "恢复"
              : "暂停"}
      </Button>
      {open && <ResumeDialog {...props} onClose={() => setOpen(false)} />}
    </>
  );
}

export function ResumeDialog(props: DialogProps) {
  return <CheckpointEditor key={props.taskId} {...props} />;
}

function CheckpointEditor({ taskId, blocked = false, onSaved, onClose }: DialogProps) {
  const url = `/tasks/${taskId}/checkpoint/`;
  const { message, refresh } = useWorkbench();
  const { modal } = App.useApp();
  const [busy, setBusy] = useState(false);
  const [snapshot, setSnapshot] = useState<Snapshot>();
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [error, setError] = useState("");
  const [form, setForm] = useState(blank);
  const [pending, setPending] = useState<Pick<Checkpoint, "filename" | "fingerprint"> | null>(null);
  const [checked, setChecked] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  // 只在打开或主动重试时加载。其他页面的刷新不能覆盖正在编辑的文字和版本号。
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    request<Snapshot>(url, { signal }).then(
      (data) => {
        if (signal.aborted) return;
        setForm(data.checkpoint ?? blank);
        setSnapshot(data);
      },
      () => {
        if (!signal.aborted) setFailed(true);
      },
    );
    return () => controller.abort();
  }, [url, attempt]);

  function close() {
    if (busy) return;
    const original = snapshot?.checkpoint ?? blank;
    const dirty = (Object.keys(form) as (keyof Checkpoint)[]).some((key) => form[key] !== original[key]);
    if (!dirty && !pending) return onClose();
    modal.confirm({
      centered: true,
      title: "放弃未保存的进度？",
      cancelText: "继续编辑",
      okText: "放弃更改",
      okButtonProps: { danger: true },
      onOk: onClose,
    });
  }

  async function choose(file: File) {
    setBusy(true);
    setPending(null);
    setChecked(false);
    try {
      const selected = { filename: file.name, fingerprint: await fingerprint(file) };
      if (form.fingerprint && form.fingerprint !== selected.fingerprint) {
        setPending(selected);
      } else {
        setForm({ ...form, ...selected });
        setChecked(true);
      }
    } catch (error) {
      message.error(error instanceof Error ? error.message : "无法核对文件，请重新选择");
    } finally {
      setBusy(false);
    }
  }

  async function save(paused: boolean) {
    setBusy(true);
    setError("");
    try {
      await request(url, { method: "PUT", body: JSON.stringify({ ...form, paused }) });
    } catch (error) {
      setError(error instanceof Error ? error.message : "保存失败，请重试");
      return;
    } finally {
      setBusy(false);
    }
    message.success(paused ? "已保存本次进度" : "已恢复工作，原计划和截止时间不变");
    onSaved?.(taskId, paused ? form.nextStep.trim() : null);
    refresh();
    onClose();
  }

  const disabled = busy || !form.progress.trim() || !form.nextStep.trim() || !!pending;
  return (
    <Modal
      open
      centered
      className="record-modal"
      title={
        snapshot ? (
          <div
            title={snapshot.title}
            style={{ overflow: "hidden", whiteSpace: "nowrap", textOverflow: "ellipsis", marginRight: 32 }}
          >
            工作进度 · {snapshot.title}
          </div>
        ) : (
          "工作进度"
        )
      }
      closable={!busy}
      keyboard={!busy}
      mask={{ closable: false }}
      onCancel={close}
      footer={
        <>
          {error && (
            <Alert role="alert" type="error" title={error} style={{ marginBottom: 12, textAlign: "left" }} />
          )}
          <div className="record-actions">
            <Button disabled={busy} onClick={close}>
              取消
            </Button>
            {snapshot && (
              <Button
                type={form.paused ? "default" : "primary"}
                disabled={disabled}
                onClick={() => void save(true)}
              >
                {form.paused ? "更新进度" : "保存并暂停"}
              </Button>
            )}
            {form.paused && (
              <Button type="primary" disabled={disabled || blocked} onClick={() => void save(false)}>
                恢复工作
              </Button>
            )}
          </div>
        </>
      }
    >
      {failed ? (
        <Alert
          role="alert"
          type="error"
          title="未能读取进度，请重试"
          action={
            <Button
              onClick={() => {
                setFailed(false);
                setAttempt((n) => n + 1);
              }}
            >
              重试
            </Button>
          }
        />
      ) : !snapshot ? (
        <div role="status" aria-label="正在读取进度">
          <Skeleton active />
        </div>
      ) : (
        <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr)", gap: 14, marginBottom: 16 }}>
          {blocked && <Alert type="warning" title="前置待办未完成。可保存进度，暂时无法恢复工作。" />}
          <Typography.Text type="secondary">
            {form.updatedAt
              ? `${describeTime(form.updatedAt)} · ${form.paused ? "已暂停" : "已恢复"}`
              : "留下进度，方便下次继续。暂停不修改日程和截止时间。"}
          </Typography.Text>
          <label>
            已做到哪里
            <Input.TextArea
              value={form.progress}
              disabled={busy}
              maxLength={1000}
              rows={2}
              placeholder="例如，已整理到第 3 条会议决议"
              onChange={(e) => setForm({ ...form, progress: e.target.value })}
            />
          </label>
          <label>
            下一步
            <Input.TextArea
              autoSize={{ minRows: 1, maxRows: 4 }}
              value={form.nextStep}
              disabled={busy}
              maxLength={500}
              placeholder="例如，补齐下周回看日期"
              onChange={(e) => setForm({ ...form, nextStep: e.target.value })}
            />
          </label>
          <label>
            资料位置（可选）
            <Input.TextArea
              autoSize={{ minRows: 1, maxRows: 3 }}
              value={form.location}
              disabled={busy}
              maxLength={500}
              placeholder="文件名、页码或单元格"
              onChange={(e) => setForm({ ...form, location: e.target.value })}
            />
          </label>
          <div>
            <input
              ref={input}
              type="file"
              hidden
              aria-label="选择核对文件"
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = "";
                if (file) void choose(file);
              }}
            />
            <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
              <Button size="small" disabled={busy} onClick={() => input.current?.click()}>
                {form.filename ? "重新选择并核对" : "标记参考文件"}
              </Button>
              {form.filename && (
                <Typography.Text style={{ overflowWrap: "anywhere" }}>{form.filename}</Typography.Text>
              )}
              {form.filename && !pending && (
                <Button
                  type="link"
                  size="small"
                  disabled={busy}
                  onClick={() => {
                    setForm({ ...form, filename: "", fingerprint: "" });
                    setChecked(false);
                  }}
                >
                  移除标记
                </Button>
              )}
            </div>
            <div style={{ marginTop: 8 }}>
              <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                {form.filename && !checked ? "上次文件尚未核对。" : ""}
                仅在本机核对，保存文件名和内容摘要，不上传文件。
              </Typography.Text>
            </div>
          </div>
          {pending && (
            <Alert
              type="warning"
              title="所选文件与上次内容不同"
              description={
                <>
                  <div style={{ overflowWrap: "anywhere" }}>
                    {pending.filename} · 请复核资料位置和下一步。
                  </div>
                  <Space wrap>
                    <Button
                      size="small"
                      onClick={() => {
                        setForm({ ...form, ...pending });
                        setPending(null);
                      }}
                    >
                      改用所选文件
                    </Button>
                    <Button size="small" onClick={() => setPending(null)}>
                      保留原标记
                    </Button>
                  </Space>
                </>
              }
            />
          )}
          {checked && <Typography.Text type="success">已核对文件摘要</Typography.Text>}
        </div>
      )}
    </Modal>
  );
}
