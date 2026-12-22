import { Alert, Button, Input, Modal, Select } from "antd";
import { useRef, useState } from "react";
import { useApi } from "../api";
import { MatterPicker } from "../components/MatterPicker";
import { useWorkbench } from "../context";
import { navigate } from "../router";
import {
  getItems,
  handleSignal,
  type AttentionItem,
  type Kind,
  type Signal,
  type SignalResult,
  type Source,
} from "./api";

const categories = {
  waiting: "等反馈",
  decision: "待决策",
  risk: "风险",
  progress: "进展",
  reference: "参考资料",
};
const actions = { follow: "新建跟进", link: "补充到跟进", keep: "仅留资料" };
const past = { follow: "已新建跟进", link: "已补充到跟进", keep: "已留作资料" };
type Choice = { signal: Signal; action: SignalResult["action"] };

function citation(signal: Signal, source?: Source) {
  return [source?.name || "材料 #" + signal.sourceId, source?.sourceDate, "第 " + signal.line + " 行"]
    .filter(Boolean)
    .join(" · ");
}

function SignalDialog({
  choice: { signal, action },
  source,
  items,
  done,
  close,
}: {
  choice: Choice;
  source?: Source;
  items: AttentionItem[];
  done: (result: SignalResult) => void;
  close: () => void;
}) {
  const { refresh } = useWorkbench();
  const [title, setTitle] = useState(signal.title.slice(0, 300));
  const [kind, setKind] = useState<Kind>(signal.category === "decision" ? "decision" : "waiting");
  const [date, setDate] = useState("");
  const [due, setDue] = useState("");
  const [matter, setMatter] = useState<number>();
  const [reason, setReason] = useState("");
  const [item, setItem] = useState<AttentionItem>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const saving = useRef(false);
  // 保留选择时看到的版本，刷新后不静默替换为新版本。
  const changed = !!item && !items.some((i) => i.id === item.id && i.revision === item.revision);
  const disabled = (action === "follow" && !title.trim()) || (action === "link" && (!item || changed));
  async function confirm() {
    if (saving.current || disabled) return;
    saving.current = true;
    setBusy(true);
    setError("");
    try {
      const result = await handleSignal(
        signal,
        action === "follow"
          ? {
              action,
              title: title.trim(),
              kind,
              date: date || null,
              dueDate: due || null,
              matter: matter ?? null,
              reason: reason.trim(),
            }
          : action === "link"
            ? { action, itemId: item!.id, revision: item!.revision }
            : { action },
      );
      done(result);
    } catch (err) {
      setError(err instanceof Error ? err.message : "未能保存，请重试");
      if (action === "link") setItem(undefined);
      refresh();
    } finally {
      setBusy(false);
      saving.current = false;
    }
  }
  return (
    <Modal
      open
      centered
      title={actions[action]}
      width={540}
      mask={{ closable: false }}
      onCancel={() => !busy && close()}
      onOk={confirm}
      confirmLoading={busy}
      okButtonProps={{ disabled }}
      cancelButtonProps={{ disabled: busy }}
      cancelText="取消"
      okText={action === "follow" ? "确认新建" : action === "link" ? "确认补充" : "确认留作资料"}
      styles={{ body: { maxHeight: "calc(100dvh - 180px)", overflowY: "auto", padding: 4 } }}
    >
      <div className="att-form">
        <div className="att-evidence">
          <small>
            {categories[signal.category]} · {citation(signal, source)}
          </small>
          <p className="att-cite">{signal.quote}</p>
        </div>
        {action === "follow" ? (
          <>
            <label>
              跟进标题
              <Input
                value={title}
                maxLength={300}
                disabled={busy}
                onChange={(e) => setTitle(e.target.value)}
              />
            </label>
            <div>
              <label htmlFor="signal-kind">跟进类型</label>
              <Select
                id="signal-kind"
                aria-label="跟进类型"
                value={kind}
                disabled={busy}
                onChange={setKind}
                options={[
                  { value: "waiting", label: "等反馈" },
                  { value: "decision", label: "等我决定" },
                ]}
              />
            </div>
            <div className="att-cols">
              <label>
                跟进日
                <Input type="date" value={date} disabled={busy} onChange={(e) => setDate(e.target.value)} />
              </label>
              <label>
                截止日
                <Input type="date" value={due} disabled={busy} onChange={(e) => setDue(e.target.value)} />
              </label>
            </div>
            <div>
              <label htmlFor="signal-matter">所属领域</label>
              <MatterPicker
                id="signal-matter"
                value={matter}
                onChange={setMatter}
                disabled={busy}
                placeholder="搜索或新建工作领域（可选）"
              />
            </div>
            <label>
              理由
              <Input.TextArea
                value={reason}
                rows={2}
                disabled={busy}
                placeholder="为什么要跟进（可选）"
                onChange={(e) => setReason(e.target.value)}
              />
            </label>
            <small>确认后将原句和出处附到这条个人跟进。</small>
          </>
        ) : action === "link" ? (
          <>
            <Select
              aria-label="选择未结跟进"
              placeholder="选择未结的个人跟进"
              value={changed ? undefined : item?.id}
              disabled={busy}
              showSearch={{ optionFilterProp: "label" }}
              options={items.map((i) => ({
                value: i.id,
                label: "#" + i.id + " " + i.title + " · " + categories[i.kind],
              }))}
              onChange={(id) => {
                setItem(items.find((i) => i.id === id));
                setError("");
              }}
            />
            {changed && <Alert type="warning" title="跟进已变化，请重新选择并核对。" />}
            {item && !changed && (
              <div className="att-highlight">
                <strong>
                  #{item.id} {item.title}
                </strong>
                <p>
                  跟进日 {item.date || "未定"} · 截止日 {item.dueDate || "未定"}
                </p>
              </div>
            )}
            <small>把原句和出处补充到已有理由中，保留原跟进安排。</small>
          </>
        ) : (
          <small>原句和出处将在「已处理」保留，不创建跟进或待办。</small>
        )}
        {error && <Alert type="error" title={error} />}
      </div>
    </Modal>
  );
}

export function SignalList({
  signals,
  sources,
  showSource,
  initialSource,
  history = false,
  showHistory,
}: {
  signals: Signal[];
  sources: Source[];
  showSource: (source: Source) => void;
  initialSource?: number;
  history?: boolean;
  showHistory: () => void;
}) {
  const { refresh } = useWorkbench();
  const { data, error } = useApi(getItems, []);
  const [category, setCategory] = useState("all");
  const [scope, setScope] = useState(initialSource);
  const [choice, setChoice] = useState<Choice>();
  const [receipt, setReceipt] = useState<SignalResult>();
  const items = data?.items.filter((i) => i.comparison === null && !i.resolved) ?? [];
  const closed = new Set(data?.resolved.map((i) => i.id));
  const bySource = new Map(sources.map((source) => [source.id, source]));
  const scoped = scope ? signals.filter((s) => s.sourceId === scope) : signals;
  const visible = scoped.filter((s) => category === "all" || s.category === category);
  function view(id: number) {
    navigate("/attention", { focus: id, view: closed.has(id) ? "history" : undefined });
  }
  function result(value: SignalResult) {
    const id = value.itemId;
    return (
      <div className="att-line">
        <small>{past[value.action]}</small>
        {id != null && (
          <Button type="link" size="small" disabled={!data} onClick={() => view(id)}>
            查看跟进 #{id}
          </Button>
        )}
      </div>
    );
  }
  return (
    <div className="att-signals">
      {history && <h2>分类线索</h2>}
      <div className="att-signal-filters">
        <Select
          aria-label="线索类别"
          value={category}
          onChange={setCategory}
          options={[
            { value: "all", label: "全部类别 " + scoped.length },
            ...Object.entries(categories).map(([value, name]) => ({
              value,
              label: name + " " + scoped.filter((s) => s.category === value).length,
            })),
          ]}
        />
        <Select
          aria-label="筛选材料"
          value={scope}
          onChange={setScope}
          allowClear
          showSearch={{ optionFilterProp: "label" }}
          placeholder="全部材料"
          options={sources.map((s) => ({ value: s.id, label: s.name }))}
        />
      </div>
      {receipt && (
        <div className="att-highlight" role="status">
          {result(receipt)}
        </div>
      )}
      {error && (
        <Alert type="warning" title="跟进列表读取失败" action={<Button onClick={refresh}>重试</Button>} />
      )}
      {!visible.length && (
        <div className="att-empty">
          暂无符合条件的分类线索
          {!history && (
            <Button type="link" onClick={showHistory}>
              查看已处理
            </Button>
          )}
        </div>
      )}
      {visible.map((signal) => {
        const source = bySource.get(signal.sourceId);
        return (
          <article key={signal.sourceId + ":" + signal.key} className="att-entry">
            <strong>{categories[signal.category]}</strong>
            <p className="att-cite">{signal.quote}</p>
            <button
              type="button"
              className="att-origin"
              disabled={!source}
              onClick={() => source && showSource(source)}
            >
              {citation(signal, source)}
              {source && " · 查看原文"}
            </button>
            {signal.handled ? (
              result(signal.handled)
            ) : (
              <div className="att-controls">
                <Button type="primary" onClick={() => setChoice({ signal, action: "follow" })}>
                  新建跟进
                </Button>
                <Button disabled={!items.length} onClick={() => setChoice({ signal, action: "link" })}>
                  补充到跟进
                </Button>
                <Button type="text" onClick={() => setChoice({ signal, action: "keep" })}>
                  仅留资料
                </Button>
              </div>
            )}
          </article>
        );
      })}
      {choice && (
        <SignalDialog
          choice={choice}
          source={bySource.get(choice.signal.sourceId)}
          items={items}
          close={() => setChoice(undefined)}
          done={(outcome) => {
            setChoice(undefined);
            setReceipt(outcome);
            refresh();
          }}
        />
      )}
    </div>
  );
}
