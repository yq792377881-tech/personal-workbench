import { useRef, useState } from "react";
import { Alert, Button, Input, Modal } from "antd";
import { BadgeCheck } from "lucide-react";
import { request } from "../api";
import { useWorkbench } from "../context";
import type { Review } from "./methods";

export function VerifyMethod({ item }: { item: Review }) {
  const { refresh, message } = useWorkbench();
  const [draft, open] = useState<Review>();
  const [scope, setScope] = useState("");
  const [evidence, setEvidence] = useState("");
  const [error, fail] = useState("");
  const [busy, setBusy] = useState(false);
  const saving = useRef(false);
  const changed = !!draft && (draft.revision !== item.revision || draft.id !== item.id);
  const ready = !changed && !!draft && !!scope.trim() && !!evidence.trim();

  async function confirm() {
    if (!draft || !ready || saving.current) return;
    saving.current = true;
    setBusy(true);
    fail("");
    try {
      await request("/reviews/" + draft.id + "/", {
        method: "PATCH",
        body: JSON.stringify({
          revision: draft.revision,
          applicability: scope.trim(),
          validity: "valid",
          validation: evidence.trim(),
          revalidate: true,
        }),
      });
      open(undefined);
      message.success("已验证，可在相关待办中回看");
      refresh();
    } catch (e) {
      fail(e instanceof Error ? e.message : "保存失败，请核对最新复盘。");
    } finally {
      setBusy(false);
      saving.current = false;
    }
  }

  return (
    <>
      <Button
        type="primary"
        icon={<BadgeCheck size={15} />}
        onClick={() => {
          open(item);
          setScope(item.applicability);
          setEvidence("");
          fail("");
        }}
      >
        验证方法
      </Button>
      {draft && (
        <Modal
          title="验证方法"
          centered
          open
          destroyOnHidden
          width={580}
          mask={{ closable: false }}
          keyboard={!busy}
          closable={!busy}
          confirmLoading={busy}
          onCancel={() => !saving.current && open(undefined)}
          onOk={() => void confirm()}
          okText="确认验证"
          cancelText="暂不验证"
          okButtonProps={{ disabled: !ready }}
          styles={{ body: { maxHeight: "calc(100dvh - 200px)", overflowY: "auto" } }}
        >
          <div className="method-check">
            <strong>{draft.title}</strong>
            <blockquote>{draft.method}</blockquote>
            <details>
              <summary>回看事实、判断与出处</summary>
              <p>{draft.fact}</p>
              {draft.decision && <p>{draft.decision}</p>}
              {draft.reference && <p>{draft.reference}</p>}
            </details>
            <label>
              适用条件
              <Input.TextArea
                value={scope}
                rows={2}
                maxLength={1000}
                disabled={busy}
                placeholder="适用于哪些情形？有哪些例外？"
                onChange={(event) => setScope(event.target.value)}
              />
            </label>
            <label>
              验证依据
              <Input.TextArea
                value={evidence}
                rows={3}
                maxLength={1000}
                disabled={busy}
                placeholder="在哪次实践中用过？结果如何？"
                onChange={(event) => setEvidence(event.target.value)}
              />
            </label>
            <small>
              验证后，这条方法可在同一领域或标题相关的待办中推荐。没有实践依据时，可以稍后再验证。
            </small>
            {(changed || error) && (
              <Alert
                type="warning"
                title={changed ? "复盘已变化，请保留当前文字，关闭后重新核对。" : error}
              />
            )}
          </div>
        </Modal>
      )}
    </>
  );
}
