import {AgentAction} from "../island/AgentAction";
import { Alert, App, Button, Input, Modal } from "antd";
import { Copy, Download } from "lucide-react";
import { useRef, useState, type ComponentRef } from "react";
import { useWorkbench } from "../context";

export interface ReviewNote {
  key: string;
  title: string;
  source: string;
  reasons: string[];
}

export function Preview({
  initial,
  fileName,
  close,
  warnings,
  personal,
}: {
  initial: string;
  fileName: string;
  close: () => void;
  warnings: ReviewNote[];
  personal: number;
}) {
  const { modal } = App.useApp();
  const { message } = useWorkbench();
  const [text, edit] = useState(initial);
  const [lastOutput, setLast] = useState("");
  const [error, setError] = useState("");
  const input = useRef<ComponentRef<typeof Input.TextArea>>(null);
  function cancel() {
    if (text === initial || text === lastOutput) return close();
    modal.confirm({
      centered: true,
      title: "放弃预览中的修改？",
      content: "选材会保留，未复制或下载的正文修改将丢失。",
      okButtonProps: { danger: true },
      okText: "放弃修改",
      cancelText: "继续编辑",
      onOk: close,
    });
  }
  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      message.success("已复制汇报全文");
      setLast(text);
      setError("");
    } catch {
      input.current?.focus({ cursor: "all" });
      setError("浏览器无法写入剪贴板，请手动复制已选中的正文。");
    }
  }
  function download() {
    try {
      const url = URL.createObjectURL(new Blob([text], { type: "text/markdown;charset=utf-8" }));
      const link = document.createElement("a");
      link.href = url;
      link.download = fileName;
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 3000);
      setLast(text);
      setError("");
    } catch {
      setError("下载未能开始，请复制正文留存。");
    }
  }
  return (
    <Modal
      open
      centered
      title="预览阶段汇报"
      width={760}
      mask={{ closable: false }}
      onCancel={cancel}
      styles={{ body: { maxHeight: "calc(100dvh - 205px)", overflow: "auto" } }}
      footer={
        <div className="digest-actions">
          <Button onClick={cancel}>返回选材</Button>
          <AgentAction label="Agent 总结" disabled={!text.trim()} request={()=>({title:"总结阶段汇报",text,instruction:"从当前草稿提取核心成果、依据和待确认项，保留每项结论的来源。"})}/>
          <Button icon={<Copy size={15} />} disabled={!text.trim()} onClick={() => void copy()}>
            复制全文
          </Button>
          <Button type="primary" icon={<Download size={15} />} disabled={!text.trim()} onClick={download}>
            下载 Markdown
          </Button>
        </div>
      }
    >
      <div className="digest-preview">
        <small>可直接编辑正文。请核对日期、数字、来源和披露范围。关闭后不保存预览正文。</small>
        {!!personal && <Alert type="warning" title={personal + " 条已带入个人内容，请核对披露范围。"} />}
        {!!warnings.length && (
          <section className="digest-checks" aria-label="逐条核对">
            <strong>原始选材中 {warnings.length} 条需核对</strong>
            {warnings.map((note) => (
              <details key={note.key}>
                <summary>
                  {note.title}　{note.source}
                </summary>
                <ul>
                  {note.reasons.map((reason) => (
                    <li key={reason}>{reason}</li>
                  ))}
                </ul>
              </details>
            ))}
          </section>
        )}
        <Input.TextArea
          ref={input}
          aria-label="汇报正文"
          value={text}
          onChange={(e) => edit(e.target.value)}
          spellCheck={false}
        />
        {error && <Alert type="error" title={error} />}
      </div>
    </Modal>
  );
}
