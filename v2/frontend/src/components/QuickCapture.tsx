import { App, Button, Input, Modal } from "antd";
import { BatchDialog } from "../capture/BatchDialog";
import { Ellipsis, ClipboardList, NotebookPen, Plus, Search } from "lucide-react";
import { useEffect, forwardRef, useImperativeHandle, useRef, useState, type ComponentRef } from "react";
import { api } from "../api";
import { useWorkbench } from "../context";
import { draftKey, DraftPrompt, DraftStatus, isMatterId, useDraft } from "../drafts/session";
import { AppearanceSwitch } from "../theme";
import { MatterPicker } from "./MatterPicker";
import { TaskDrawer } from "./TaskDrawer";
import { MatterDrawer } from "./MatterDrawer";

export interface CaptureHandle {
  focus: () => void;
  task: (seed?: string) => void;
  batch: () => void;
  matter: () => void;
}

function readLog(value: unknown) {
  if (!value || typeof value !== "object" || !("text" in value) || !("matterId" in value)) return null;
  const { text, matterId } = value;
  return typeof text === "string" && text.trim() && isMatterId(matterId) ? { text, matterId } : null;
}

function LogDialog({ onClose, initial }: { onClose: () => void; initial: number | null }) {
  const { refresh, message } = useWorkbench();
  const { modal } = App.useApp();
  const [text, setText] = useState("");
  const [matterId, setMatterId] = useState<number | undefined>(initial ?? undefined);
  const draft = useDraft(draftKey("log", initial), readLog);
  const [saving, save] = useState(false);
  const [error, setError] = useState("");
  const input = useRef<ComponentRef<typeof Input.TextArea>>(null);
  function edit(content: string, matter: number | undefined) {
    setText(content);
    setMatterId(matter);
    setError("");
    draft.write(content.trim() ? { text: content, matterId: matter ?? null } : null);
  }
  function close() {
    if (saving) return;
    if (!text.trim()) return onClose();
    modal.confirm({
      centered: true,
      title: "放弃未保存的日志？",
      cancelText: "继续编辑",
      okText: "放弃更改",
      okButtonProps: { danger: true },
      onOk: () => {
        draft.write(null);
        onClose();
      },
    });
  }
  async function submit(again = false) {
    if (saving) return;
    if (!text.trim()) {
      setError("请先写下需要记录的内容。");
      input.current?.focus();
      return;
    }
    save(true);
    try {
      await api.logs.create({ content: text.trim(), matterId });
      draft.write(null);
      message.success("已保存到工作日志");
      refresh();
      if (again) {
        setText("");
        setError("");
        requestAnimationFrame(() => input.current?.focus());
      } else onClose();
    } catch (error) {
      setError((error instanceof Error ? error.message : "未能保存") + "，请核对后重试。");
    } finally {
      save(false);
    }
  }
  return (
    <Modal
      open
      centered
      width={560}
      title="记工作日志"
      mask={{ closable: false }}
      onCancel={close}
      closable={!saving}
      afterOpenChange={(v) => v && input.current?.focus()}
      footer={
        draft.pending ? null : (
          <div className="capture-footer">
            <DraftStatus status={draft.status} />
            <Button disabled={saving} onClick={close}>
              取消
            </Button>
            <Button disabled={saving} onClick={() => void submit(true)}>
              保存并继续
            </Button>
            <Button type="primary" loading={saving} onClick={() => void submit()}>
              保存日志
            </Button>
          </div>
        )
      }
    >
      {draft.pending && (
        <DraftPrompt
          summary={draft.pending.text}
          restore={() => {
            if (draft.pending) edit(draft.pending.text, draft.pending.matterId ?? undefined);
          }}
          discard={() => {
            draft.write(null);
          }}
        />
      )}
      {!draft.pending && (
        <div className="capture-log">
          <label htmlFor="log-content">记录内容</label>
          <Input.TextArea
            id="log-content"
            ref={input}
            autoFocus
            aria-label="快速记录"
            value={text}
            autoSize={{ minRows: 4, maxRows: 8 }}
            disabled={saving}
            placeholder="记录进展、决定或一个值得回看的想法"
            onChange={(e) => edit(e.target.value, matterId)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing && e.keyCode !== 229) {
                e.preventDefault();
                void submit();
              }
            }}
          />
          {error && <span role="alert">{error}</span>}
          <small>回车保存，Shift + 回车换行</small>
          <label htmlFor="log-matter">所属领域</label>
          <MatterPicker
            id="log-matter"
            value={matterId}
            onChange={(id) => edit(text, id)}
            disabled={saving}
          />
        </div>
      )}
    </Modal>
  );
}

type Props = {
  reminder?: React.ReactNode;
  island?: React.ReactNode;
  matterId: number | null;
  onCreated: (ids: number[], matterId: number | null) => void;
};
export const QuickCapture = forwardRef<CaptureHandle, Props>(function QuickCapture(
  { matterId, onCreated, reminder, island },
  ref,
) {
  const { openSearch } = useWorkbench();
  const appleKeys = /^(Mac|iPhone|iPad|iPod)/.test(navigator.platform);
  const [mode, show] = useState<"log" | "task" | "matter" | null>(null);
  const [batch, openBatch] = useState<{ raw: string; initialMatter: number | null }>();
  const [extras, reveal] = useState(false);
  const toggleExtras = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!extras) return;
    function outside(e: Event) {
      if (e.target instanceof Element && !e.target.closest(".desk-secondary,.desk-extra")) reveal(false);
    }
    function key(e: KeyboardEvent) {
      if (e.key === "Escape") {
        reveal(false);
        toggleExtras.current?.focus();
      }
    }
    document.addEventListener("pointerdown", outside, true);
    document.addEventListener("focusin", outside, true);
    document.addEventListener("keydown", key);
    return () => {
      document.removeEventListener("pointerdown", outside, true);
      document.removeEventListener("focusin", outside, true);
      document.removeEventListener("keydown", key);
    };
  }, [extras]);
  const [seed, fill] = useState<string>();
  const close = () => {
    show(null);
    fill(undefined);
  };
  const startBatch = (raw = "", initialMatter = matterId) => openBatch({ raw, initialMatter });
  useImperativeHandle(
    ref,
    () => ({
      focus: () => show("log"),
      task: (text) => {
        fill(text);
        show("task");
      },
      batch: () => startBatch(),
      matter: () => show("matter"),
    }),
    [matterId],
  );
  return (
    <>
      <div className="desk-tools">
        <button
          type="button"
          aria-label="搜索"
          aria-keyshortcuts={appleKeys ? "Meta+K" : "Control+K"}
          className="desk-search"
          onClick={openSearch}
        >
          <Search size={17} />
          <span>搜索工作台</span>
          <kbd>{appleKeys ? "⌘ K" : "Ctrl+K"}</kbd>
        </button>
        {island}
        <div className="desk-actions">
          {reminder}
          <button
            ref={toggleExtras}
            className="desk-extra"
            type="button"
            aria-label="日志、批量录入和主题"
            aria-expanded={extras}
            onClick={() => reveal((v) => !v)}
          >
            <Ellipsis size={19} />
          </button>
          <div className="desk-secondary" data-open={extras} onClick={() => reveal(false)}>
            <AppearanceSwitch />
            <Button
              type="text"
              aria-label="记日志"
              className="note-trigger"
              icon={<NotebookPen size={16} />}
              onClick={() => show("log")}
            >
              记日志<kbd>N</kbd>
            </Button>
            <Button
              type="text"
              aria-label="批量录入"
              className="batch-trigger"
              icon={<ClipboardList size={16} />}
              onClick={() => startBatch()}
            >
              批量录入<kbd>B</kbd>
            </Button>
          </div>
          <Button
            type="primary"
            icon={<Plus size={17} />}
            className="desk-add"
            aria-label="新建待办"
            onClick={() => show("task")}
          >
            新建待办<kbd>T</kbd>
          </Button>
        </div>
      </div>
      {mode === "log" && <LogDialog initial={matterId} onClose={close} />}
      <TaskDrawer
        open={mode === "task"}
        task={null}
        seed={seed}
        defaultMatterId={matterId}
        onCreated={(id, matter) => onCreated([id], matter)}
        onBatch={(raw, id, keepDraft) => {
          if (!keepDraft) close();
          startBatch(raw, id);
        }}
        onClose={close}
      />
      {batch && (
        <BatchDialog
          {...batch}
          keepDraft={mode === "task"}
          onCreated={onCreated}
          close={() => openBatch(undefined)}
        />
      )}
      <MatterDrawer open={mode === "matter"} matter={null} onClose={close} />
    </>
  );
});
