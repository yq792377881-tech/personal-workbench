import { Alert, Button, Input, Modal, Skeleton, Space } from "antd";
import { useEffect, useState } from "react";
import { request } from "../api";
import { useWorkbench } from "../context";
import { absolute, later, shanghai } from "./clock";

export type Activity = { id: number; mode: "reminder" | "outcome" };
type Fields = {
  taskId: number;
  title: string;
  updatedAt: string;
  revision: number;
  result?: string;
  evidence?: string;
  previous?: boolean;
  at?: string | null;
};

export function ActivityDialog({ activity: { id, mode }, close }: { activity: Activity; close: () => void }) {
  const { refresh, message } = useWorkbench();
  const [loaded, setLoaded] = useState<Fields>();
  const [error, fail] = useState("");
  const [busy, setBusy] = useState(false);
  const [time, setTime] = useState("");
  const [result, setResult] = useState("");
  const [evidence, setEvidence] = useState("");
  const url = "/tasks/" + id + "/" + mode + "/";
  const reminder = mode === "reminder";
  useEffect(() => {
    let active = true;
    request<Fields>(url)
      .then((values) => {
        if (!active) return;
        setLoaded(values);
        setResult(values.result ?? "");
        setEvidence(values.evidence ?? "");
        setTime(values.at ? shanghai(Date.parse(values.at)) : later(Date.now(), 30));
      })
      .catch((err) => active && fail(err.message));
    return () => {
      active = false;
    };
  }, [url]);
  async function save(cancel = false) {
    if (!loaded || busy) return;
    const at = cancel ? null : absolute(time);
    if (reminder && !cancel && (!at || Date.parse(at) <= Date.now())) {
      fail("请选择将来的提醒时间。");
      return;
    }
    setBusy(true);
    fail("");
    try {
      const { revision, updatedAt } = loaded;
      await request(url, {
        method: "PUT",
        body: JSON.stringify({
          revision,
          updatedAt,
          ...(reminder ? { at } : { result: result.trim(), evidence: evidence.trim() }),
        }),
      });
      message.success(
        reminder
          ? cancel
            ? "提醒已取消"
            : "将在 " + time.replace("T", " ") + " 提醒"
          : "成果已保存，可在收工回顾中选用",
      );
      refresh();
      close();
    } catch (err) {
      fail(err instanceof Error ? err.message : "未能保存，请重试");
      setBusy(false);
    }
  }
  return (
    <Modal
      open
      centered
      width={490}
      title={(reminder ? "稍后提醒" : "记录成果") + " · 待办 #" + id}
      mask={{ closable: false }}
      closable={!busy}
      keyboard={!busy}
      onCancel={() => !busy && close()}
      footer={
        <div className="activity-footer">
          {reminder && loaded?.at && (
            <Button disabled={busy} onClick={() => void save(true)}>
              取消提醒
            </Button>
          )}
          <Button disabled={busy} onClick={close}>
            关闭
          </Button>
          <Button
            type="primary"
            loading={busy}
            disabled={!loaded || (!reminder && !result.trim()) || (reminder && !absolute(time))}
            onClick={() => void save()}
          >
            {reminder ? "保存提醒" : "保存成果"}
          </Button>
        </div>
      }
    >
      {error && <Alert type="error" title={error} />}
      {!loaded ? (
        !error && <Skeleton active />
      ) : (
        <div className="activity-form">
          <strong>{loaded.title}</strong>
          {reminder ? (
            <>
              <label>
                提醒时间（上海时间）
                <Input
                  type="datetime-local"
                  aria-label="提醒时间"
                  value={time}
                  onChange={(e) => setTime(e.target.value)}
                />
              </label>
              <Space wrap>
                {([15, 30, 60, "tomorrow"] as const).map((v) => (
                  <Button key={v} onClick={() => setTime(later(Date.now(), v))}>
                    {v === "tomorrow" ? "明天 09:00" : v + " 分钟后"}
                  </Button>
                ))}
              </Space>
              <small>不改变截止日期和排期。完成后自动取消。页面关闭期间到点的提醒，下次打开时显示。</small>
            </>
          ) : (
            <>
              {loaded.previous && (
                <Alert type="info" title="以下内容来自上次完成，确认保存后用于本次回顾。" />
              )}
              <label>
                完成了什么
                <Input.TextArea
                  aria-label="完成成果"
                  autoFocus
                  rows={4}
                  maxLength={1000}
                  placeholder="例如，核准了交接日期，补齐了两条缺失记录"
                  value={result}
                  onChange={(e) => setResult(e.target.value)}
                />
              </label>
              <label>
                依据或交付物（可选）
                <Input
                  aria-label="成果依据"
                  maxLength={500}
                  placeholder="文件位置、笔记标题或核对依据"
                  value={evidence}
                  onChange={(e) => setEvidence(e.target.value)}
                />
              </label>
              <small>保存在这条待办中，可在收工回顾中选用。不会自动写进周报。</small>
            </>
          )}
        </div>
      )}
    </Modal>
  );
}
