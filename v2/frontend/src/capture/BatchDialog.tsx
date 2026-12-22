import { Alert, App, Button, Checkbox, DatePicker, Input, InputNumber, Modal, Select } from "antd";
import { ClipboardList, CheckCircle2 } from "lucide-react";
import { useRef, useState } from "react";
import dayjs from "dayjs";
import { api, useApi } from "../api";
import { useWorkbench } from "../context";
import { MatterPicker } from "../components/MatterPicker";
import { createTask } from "../components/createTask";
import { PRIORITY_OPTIONS } from "../labels";
import { assess, draftLines, inputLines, type Line } from "./batch";
import "./batch.css";

type Props = {
  raw: string;
  initialMatter: number | null;
  onCreated: (ids: number[], matterId: number | null) => void;
  close: () => void;
  keepDraft: boolean;
};
export function BatchDialog({ raw, initialMatter, onCreated, close, keepDraft }: Props) {
  const { today, refresh } = useWorkbench();
  const { modal } = App.useApp();
  const active = useApi(() => api.tasks.list("active"), []);
  const [text, setText] = useState(raw);
  const [matterId, chooseMatter] = useState(initialMatter);
  const [source, setSource] = useState("");
  const [lines, setLines] = useState<Line[]>([]);
  const [editing, setEditing] = useState(true);
  const [busy, setBusy] = useState(false);
  const [bulk, setBulk] = useState<number | null>(null);
  const pending = useRef(false);
  const [started, start] = useState(false);
  const [anchor, setAnchor] = useState("");
  const total = inputLines(text).length;
  const existing = active.data?.results ?? [];
  const { rows, chosen, canSave, duplicateCount, minutes, missing } = assess(lines, existing, matterId);
  const saved = lines.filter((l) => l.saved);
  const created = saved.filter((l) => l.saved?.created);
  const failures = lines.filter((l) => l.error && !l.saved);
  const done = started && !busy && !failures.length;
  const stale = !!today && today.date !== anchor;
  function patch(id: number, fields: Partial<Line>) {
    setLines((list) => list.map((l) => (l.id === id ? { ...l, ...fields } : l)));
  }
  function review() {
    if (!today || !total || !active.data) return;
    if (source !== text || anchor !== today.date) {
      const prepared = draftLines(text, today.date);
      setLines(assess(prepared, existing, matterId).rows.map((r) => ({ ...r.line, selected: r.checked })));
      setSource(text);
      setAnchor(today.date);
    }
    setEditing(false);
  }
  function cancel() {
    if (pending.current) return;
    if (done || !text.trim()) return close();
    modal.confirm({
      title: "放弃未保存的清单？",
      content: "已经创建的领域和待办会保留。",
      okText: "放弃草稿",
      cancelText: "继续编辑",
      okButtonProps: { danger: true },
      onOk: close,
    });
  }
  async function save() {
    if (pending.current || !canSave || !active.data || busy) return;
    pending.current = true;
    setBusy(true);
    start(true);
    const ids = created.map((l) => l.saved!.id);
    const target = new Set(chosen.map((l) => l.id));
    setLines((list) =>
      list.map((l) => ({ ...l, selected: target.has(l.id), error: target.has(l.id) ? undefined : l.error })),
    );
    try {
      for (const l of chosen) {
        try {
          const { task, created, estimateSaved } = await createTask(
            { title: l.title.trim(), priority: l.priority, dueDate: l.dueDate, matterId },
            l.minutes,
          );
          if (created) ids.push(task.id);
          patch(l.id, { saved: { id: task.id, created, estimateSaved }, selected: false, error: undefined });
        } catch (err) {
          patch(l.id, { error: err instanceof Error ? err.message : "保存未确认，请核对后重试。" });
        }
      }
    } finally {
      if (ids.length) onCreated(ids,matterId);
      refresh();
      setBusy(false);
      pending.current = false;
    }
  }
  const inputReady = !!today && !!active.data && total > 0;
  const reviewFooter = (
    <>
      {!started && (
        <Button type="text" onClick={() => setEditing(true)}>
          返回原文
        </Button>
      )}
      <span className="capture-total" role="status">
        {busy
          ? "已处理 " + saved.length + " 项"
          : "已选 " +
            chosen.length +
            " 项" +
            (chosen.length > missing ? " · " + minutes + " 分钟" : "") +
            (missing ? " · " + missing + " 项待估时" : "")}
      </span>
      <Button disabled={busy} onClick={cancel}>
        取消
      </Button>
      <Button type="primary" loading={busy} disabled={!canSave || !active.data} onClick={() => void save()}>
        {started ? "重试所选" : "确认新建 " + chosen.length + " 项"}
      </Button>
    </>
  );
  return (
    <Modal
      open
      centered
      className="batch-dialog"
      width={editing ? 660 : 900}
      title={
        <div className="batch-heading">
          <ClipboardList size={19} />
          {editing ? "批量录入" : done ? "录入结果" : "核对待办"}
        </div>
      }
      mask={{ closable: false }}
      closable={!busy}
      keyboard={!busy}
      onCancel={cancel}
      footer={
        <div className="batch-actions">
          {editing ? (
            <>
              <span className="capture-total">{total} 行待核对</span>
              <Button onClick={cancel}>取消</Button>
              <Button type="primary" disabled={!inputReady} onClick={review}>
                预览清单
              </Button>
            </>
          ) : done ? (
            <>
              {created.length > 0 && (
                <Button
                  target={keepDraft ? "_blank" : undefined}
                  rel="noopener"
                  href={"#/plan?pick=" + created.map((l) => l.saved!.id).join(",")}
                  onClick={close}
                >
                  带到规划
                </Button>
              )}
              <Button type="primary" onClick={close}>
                完成
              </Button>
            </>
          ) : (
            reviewFooter
          )}
        </div>
      }
    >
      {active.error && !done && (
        <Alert
          type="error"
          title="暂时无法核对已有待办，原文已保留。"
          action={<Button onClick={refresh}>重新读取</Button>}
        />
      )}
      {!today && (
        <Alert type="warning" title="正在核对今天的日期" action={<Button onClick={refresh}>重试</Button>} />
      )}
      {!done && (
        <div className="batch-matter">
          <label htmlFor="batch-matter">统一归入</label>
          <MatterPicker
            id="batch-matter"
            value={matterId}
            onChange={(v) => chooseMatter(v ?? null)}
            disabled={started}
            placeholder="选择或新建工作领域，可留空"
          />
        </div>
      )}
      {editing ? (
        <div className="batch-editor">
          <label htmlFor="batch-input">每行一件待办</label>
          <Input.TextArea
            id="batch-input"
            autoFocus
            rows={7}
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && (e.ctrlKey || e.metaKey) && !e.nativeEvent.isComposing && inputReady) {
                e.preventDefault();
                review();
              }
            }}
            placeholder={"明天整理培训签到表 25分钟 高优先级\n下周一 核对交接清单 1小时\n- [ ] 补充例会议题"}
          />
          <p>可粘贴编号或 Markdown 清单。日期、用时和优先级在本机识别，下一步可逐行修改。</p>
          {source && source !== text && (
            <p className="batch-warn">再次预览会按新原文生成清单，替换上次的逐行修改。</p>
          )}
        </div>
      ) : done ? (
        <div className="batch-result">
          <strong>
            <CheckCircle2 size={18} />
            已新建 {created.length} 项，跳过 {lines.length - created.length} 项
          </strong>
          <p>
            已保存到待办清单。进入规划后，确认安排才会占用时间。
            {keepDraft && "原待办草稿仍保留，链接将在新标签页打开。"}
          </p>
          {saved.map((l) => (
            <div key={l.id}>
              <a
                target={keepDraft ? "_blank" : undefined}
                rel="noopener"
                href={"#/tasks?focus=" + l.saved!.id}
                onClick={close}
              >
                #{l.saved!.id} {l.title}
              </a>
              <span>
                {!l.saved!.created
                  ? "已存在"
                  : !l.saved!.estimateSaved
                    ? "估时未保存，请到规划补充"
                    : l.dueDate || "无截止日"}
              </span>
            </div>
          ))}
        </div>
      ) : (
        <>
          <div className="batch-tools">
            <span>
              {lines.length} 行{duplicateCount > 0 ? " · " + duplicateCount + " 行重复" : ""} · 按 {anchor}{" "}
              识别
            </span>
            {!started && (
              <div>
                <Button
                  size="small"
                  type="text"
                  onClick={() => setLines(lines.map((l) => ({ ...l, selected: false })))}
                >
                  全不选
                </Button>
                <Button
                  size="small"
                  type="text"
                  onClick={() => {
                    const list = lines.map((l) => ({
                      ...l,
                      selected:
                        !l.completed && !l.warnings.length && !!l.title.trim() && l.title.length <= 300,
                    }));
                    setLines(
                      assess(list, existing, matterId).rows.map((r) => ({ ...r.line, selected: r.checked })),
                    );
                  }}
                >
                  选中无提醒项
                </Button>
              </div>
            )}
          </div>
          {stale && <Alert type="warning" title="日期已变化，仍按原预览日期保存，请核对截止日。" />}
          {!started && missing > 0 && (
            <div className="batch-fill">
              <span>给所选的 {missing} 项补估时</span>
              <InputNumber
                aria-label="统一预计用时"
                size="small"
                min={1}
                max={1440}
                controls={false}
                placeholder="分钟"
                value={bulk}
                onChange={setBulk}
              />
              <Button
                size="small"
                disabled={!bulk || !Number.isInteger(bulk) || bulk < 1 || bulk > 1440}
                onClick={() =>
                  setLines(
                    rows.map((r) =>
                      r.checked && r.line.minutes === null ? { ...r.line, minutes: bulk } : r.line,
                    ),
                  )
                }
              >
                仅填空白
              </Button>
            </div>
          )}
          {!!failures.length && !busy && (
            <Alert
              type="warning"
              title={"有 " + failures.length + " 行未确认保存。请核对后重试，已保存的行不会再次提交。"}
            />
          )}
          <div className="batch-rows">
            <div className="batch-columns batch-labels">
              <span>原行</span>
              <span>待办标题</span>
              <span>截止日期</span>
              <span>预计分钟</span>
              <span>优先级</span>
            </div>
            {rows.map(({ line: l, skip, invalid, checked }) => {
              const frozen = busy || !!l.saved || l.completed || (started && !l.selected && !l.error);
              const ref = "第 " + l.id + " 行";
              return (
                <div className={"batch-row" + (checked ? "" : " omitted")} key={l.id}>
                  <div className="batch-columns">
                    <Checkbox
                      aria-label={"选择" + ref}
                      checked={checked}
                      disabled={frozen || !!skip}
                      onChange={(e) => patch(l.id, { selected: e.target.checked })}
                    >
                      {l.id}
                    </Checkbox>
                    <Input
                      aria-label={ref + "标题"}
                      value={l.title}
                      disabled={frozen}
                      placeholder="待办标题"
                      onChange={(e) => patch(l.id, { title: e.target.value })}
                    />
                    <DatePicker
                      aria-label={ref + "截止日期"}
                      placeholder="无截止日"
                      value={l.dueDate ? dayjs(l.dueDate) : null}
                      disabled={frozen}
                      onChange={(v) => patch(l.id, { dueDate: v?.format("YYYY-MM-DD") ?? null })}
                    />
                    <InputNumber
                      aria-label={ref + "预计分钟"}
                      disabled={frozen}
                      min={1}
                      max={1440}
                      controls={false}
                      placeholder="未估时"
                      value={l.minutes}
                      onChange={(v) => patch(l.id, { minutes: v })}
                    />
                    <Select
                      aria-label={ref + "优先级"}
                      disabled={frozen}
                      options={PRIORITY_OPTIONS}
                      value={l.priority}
                      onChange={(v) => patch(l.id, { priority: v })}
                    />
                  </div>
                  <div className="batch-origin">
                    <span>{l.raw}</span>
                    {l.saved ? (
                      <b>已处理 #{l.saved.id}</b>
                    ) : (
                      <>
                        {skip && <b>{skip}</b>}
                        {!skip && (
                          <span className="batch-warn">{l.error || invalid || l.warnings.join(" ")}</span>
                        )}
                      </>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </>
      )}
    </Modal>
  );
}
