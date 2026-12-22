import { Alert, App, Button, Input, Modal, Segmented, Select, Skeleton } from "antd";
import { CalendarDays, CheckCircle2, Clock3, GitFork, Plus } from "lucide-react";
import { useEffect, useState } from "react";
import { api, useApi } from "../api";
import { MatterPicker } from "../components/MatterPicker";
import { useWorkbench } from "../context";
import { navigate, useRoute } from "../router";
import { getItems, saveItem, type AttentionItem, type Kind } from "./api";
import { attentionParams, inScope, matterScope, type MatterScope } from "./matterScope";
import { DecisionComparison, DecisionDate, DecisionReason } from "./DecisionComparison";
import "./attention.css";

const labels = { decision: "等我决定", waiting: "等反馈" };
function fresh(kind: Kind, matter: number | null): AttentionItem {
  return {
    id: 0,
    title: "",
    kind,
    date: null,
    dueDate: null,
    reason: "",
    matter,
    comparison: null,
    improvement: "",
    criterion: "",
    conclusion: "",
    reviewDate: null,
    revision: 1,
    resolved: null,
  };
}

export function AttentionPage() {
  const { query } = useRoute();
  // 浏览器前进、后退切换工作线时，不能沿用上一个领域的表单。
  const key = [query.getAll("matter"), query.get("view"), query.get("focus")];
  return <AttentionWorkspace key={JSON.stringify(key)} query={query} />;
}

function AttentionWorkspace({ query }: { query: URLSearchParams }) {
  const { refresh, message } = useWorkbench();
  const { modal } = App.useApp();
  const [initial, setInitial] = useState<AttentionItem | null>(null);
  const { data, error } = useApi(getItems, []);
  const matters = useApi(() => api.matters.list("all"), []);
  const [draft, setDraft] = useState<AttentionItem | null>(null);
  // 新建工作领域返回后可立即保存。领域列表重新加载完成时恢复按最新列表核对。
  const [createdId, setCreatedId] = useState<number>();
  useEffect(() => setCreatedId(undefined), [matters.data]);
  const [finish, setFinish] = useState(false);
  const [busy, setBusy] = useState(false);
  const closed = query.get("view") === "history";
  const focus = Number(query.get("focus"));
  const scope = matterScope(query);
  const matter = typeof scope === "number" ? scope : null;
  const options = (matters.data?.results ?? []).map((m) => ({
    value: m.id,
    label: "#" + m.number + " " + m.title,
  }));
  const names = new Map(options.map((m) => [m.value, m.label]));
  const missingMatter = !!(matter && matters.data && !names.has(matter));
  const missingDraftMatter = !!(
    draft?.matter &&
    draft.matter !== createdId &&
    matters.data &&
    !names.has(draft.matter)
  );
  const launch = query.get("new");
  const dirty = !!draft && JSON.stringify(draft) !== JSON.stringify(initial);
  function cancel() {
    if (busy) return;
    if (!dirty) return closeDraft();
    modal.confirm({
      centered: true,
      title: "放弃未保存的修改？",
      cancelText: "继续编辑",
      okText: "放弃修改",
      okButtonProps: { danger: true },
      onOk: closeDraft,
    });
  }
  function closeDraft() {
    setDraft(null);
    setFinish(false);
  }

  useEffect(() => {
    if (!data || !matter || missingMatter || !matters.data || (launch !== "waiting" && launch !== "decision"))
      return;
    open(fresh(launch, matter));
    // 仅消费一次建单入口。保留领域筛选，关闭、刷新或返回均不再自动打开。
    const clean = new URLSearchParams(query);
    clean.delete("new");
    window.location.replace("#/attention?" + clean.toString());
  }, [data, matter, missingMatter, matters.data, launch, query]);

  useEffect(() => {
    if (focus) document.getElementById("att-" + focus)?.scrollIntoView({ block: "center" });
  }, [focus, closed, data, matters.data]);

  if (scope === "invalid" || (missingMatter && !draft))
    return (
      <Alert
        type="warning"
        title="领域编号无效，或该领域已删除。"
        action={<Button onClick={() => navigate("/attention")}>查看全部</Button>}
      />
    );
  if (matter && !matters.data && !draft)
    return matters.error ? (
      <Alert type="error" title="暂时无法核对关联领域" action={<Button onClick={refresh}>重试</Button>} />
    ) : (
      <Skeleton active />
    );
  if (launch && !matter)
    return (
      <Alert
        type="warning"
        title="未指定有效的关联领域。"
        action={<Button onClick={() => navigate("/attention")}>查看全部</Button>}
      />
    );
  const filter = scope;
  const active = data?.items.filter((i) => inScope(i, filter)) ?? [];
  const history = data?.resolved.filter((i) => inScope(i, filter)) ?? [];

  function open(item: AttentionItem, closing = false) {
    setInitial(item);
    setDraft(item);
    setFinish(closing || !!item.resolved);
  }

  async function save() {
    if (!draft || !draft.title.trim() || busy || missingDraftMatter) return;
    if (finish && !draft.conclusion.trim()) {
      message.warning("请先填好结论或收到的结果");
      return;
    }
    setBusy(true);
    try {
      const saved = await saveItem(draft);
      closeDraft();
      const after = filter === "all" ? "all" : (saved.matter ?? "none");
      navigate("/attention", attentionParams(after, !!saved.resolved, saved.id));
      message.success(finish ? "已记录结果" : "已保存");
      refresh();
    } catch (err) {
      message.error(err instanceof Error ? err.message : "保存失败");
      refresh();
    } finally {
      setBusy(false);
    }
  }

  function entry(it: AttentionItem) {
    const day = it.resolved ? it.reviewDate : it.date;
    const text = it.resolved ? "复查" : it.kind === "decision" ? "决定" : "回看";
    const reached = day && data && day <= data.today;
    return (
      <article
        id={"att-" + it.id}
        className={"att-entry " + (it.id === focus ? "att-highlight" : "")}
        key={it.id}
      >
        <div className="att-line">
          <strong>{it.title}</strong>
          <Button type="link" size="small" onClick={() => open(it)}>
            编辑
          </Button>
        </div>
        {it.matter && !it.comparison && (
          <a className="att-linked" href={"#/matters/" + it.matter}>
            {names.get(it.matter) ?? "领域 #" + it.matter}
          </a>
        )}
        {it.reason &&
          (it.kind === "decision" && !it.comparison ? (
            <DecisionReason reason={it.reason} />
          ) : (
            <p>{it.reason}</p>
          ))}
        {it.improvement && <p>改进措施 · {it.improvement}</p>}
        {it.criterion && <p>验证判据 · {it.criterion}</p>}
        {it.resolved && <p className="att-result">{it.conclusion}</p>}
        <div className="att-controls">
          {(!it.resolved || day) && (
            <span className={reached ? "att-warm" : ""}>
              <CalendarDays size={14} />
              {day ? (day === data?.today ? "今天" : day) + " " + text : "未设" + text + "日"}
            </span>
          )}
          {it.dueDate && <span>{it.dueDate} 交付</span>}
          {it.resolved ? (
            <span>
              <CheckCircle2 size={14} />
              {labels[it.kind]} · 已记录
            </span>
          ) : (
            <Button size="small" onClick={() => open(it, true)}>
              {it.comparison ? "记录验证结果" : it.kind === "decision" ? "记录决定" : "收到反馈"}
            </Button>
          )}
        </div>
      </article>
    );
  }

  const waiting = draft?.kind === "waiting";
  const groups = (["decision", "waiting"] as const).map((kind) => {
    const items = active.filter((i) => i.kind === kind);
    return (
      <section className="att-panel" key={kind}>
        <div className="att-line">
          <h2>
            {kind === "decision" ? <GitFork size={18} /> : <Clock3 size={18} />}
            {labels[kind]} <small>{items.length}</small>
          </h2>
          <Button
            icon={<Plus size={14} />}
            size="small"
            type="text"
            onClick={() => open(fresh(kind, matter))}
          >
            {kind === "decision" ? "新建决策" : "新建跟进"}
          </Button>
        </div>
        {items.length ? (
          items.map(entry)
        ) : (
          <p className="att-empty">{kind === "decision" ? "还没有待决定的问题" : "还没有需要回看的反馈"}</p>
        )}
      </section>
    );
  });
  const review = history.filter((i) => i.reviewDate && data && i.reviewDate <= data.today);

  return (
    <div className="att-root">
      <header className="att-line">
        <h1>决策与跟进</h1>
        <div className="att-scope">
          <Select<MatterScope>
            aria-label="按领域筛选"
            value={filter}
            showSearch={{ optionFilterProp: "label" }}
            onChange={(scope) => navigate("/attention", attentionParams(scope, closed))}
            options={[
              { value: "all", label: "全部领域" },
              { value: "none", label: "未归属领域" },
              ...options,
            ]}
          />
          <Segmented
            value={closed ? "记录" : "待处理"}
            options={["待处理", "记录"]}
            onChange={(x) => navigate("/attention", attentionParams(filter, x === "记录"))}
          />
        </div>
      </header>
      {matters.error && (
        <Alert
          type="warning"
          title="领域列表读取失败，现有归属仍会保留。"
          action={<Button onClick={refresh}>重试</Button>}
        />
      )}
      {error ? (
        <Alert type="error" title={error} action={<Button onClick={refresh}>重试</Button>} />
      ) : !data ? (
        <Skeleton active />
      ) : closed ? (
        <section className="att-panel">
          {history.length ? history.map(entry) : <p className="att-empty">决定和反馈会留在这里</p>}
        </section>
      ) : (
        <>
          <div className="att-cols">{groups}</div>
          {review.length > 0 && (
            <section className="att-panel">
              <h2>到期复查</h2>
              {review.map(entry)}
            </section>
          )}
        </>
      )}
      {draft && (
        <Modal
          title={
            finish
              ? waiting
                ? "记录反馈"
                : "记录决定"
              : draft.id
                ? "编辑条目"
                : waiting
                  ? "新建跟进"
                  : "新建决策"
          }
          open
          onCancel={cancel}
          keyboard={!busy}
          closable={!busy}
          cancelButtonProps={{ disabled: busy }}
          onOk={save}
          confirmLoading={busy}
          okText={finish ? "保存结果" : "保存"}
          okButtonProps={{ disabled: !draft.title.trim() || missingDraftMatter }}
          centered
          mask={{ closable: false }}
          width={580}
          styles={{
            body: { maxHeight: "min(75dvh, calc(100dvh - 150px))", overflowY: "auto", padding: "4px" },
          }}
        >
          <fieldset className="att-form decision-fields" disabled={busy}>
            <label>
              {waiting ? "在等什么" : "需要决定什么"}
              <Input
                maxLength={300}
                value={draft.title}
                onChange={(e) => setDraft({ ...draft, title: e.target.value })}
              />
            </label>
            {!draft.comparison && (
              <div>
                <label htmlFor="attention-matter">关联领域</label>
                <MatterPicker
                  id="attention-matter"
                  aria-label="关联领域"
                  placeholder="未归属领域"
                  matters={matters.data?.results ?? []}
                  disabled={!matters.data || busy}
                  value={draft.matter ?? undefined}
                  onCreated={(item) => setCreatedId(item.id)}
                  onChange={(value) =>
                    setDraft((current) => current && { ...current, matter: value ?? null })
                  }
                />
                {matters.error && <small>领域暂时无法读取，原关联会保留。</small>}
                {missingDraftMatter && (
                  <span className="att-warm" role="alert">
                    该领域已不存在，请重新选择或清除关联。
                  </span>
                )}
              </div>
            )}
            {(waiting || !!draft.comparison) && (
              <label>
                {draft.comparison ? "专题与原始依据" : "上次进展与等待原因"}
                <Input.TextArea
                  rows={3}
                  value={draft.reason}
                  onChange={(e) => setDraft({ ...draft, reason: e.target.value })}
                />
              </label>
            )}
            {!waiting && !draft.comparison && (
              <DecisionComparison
                reason={draft.reason}
                conclusion={draft.conclusion}
                finish={finish}
                busy={busy}
                apply={(reason, conclusion) => setDraft({ ...draft, reason, conclusion })}
              />
            )}
            {draft.comparison && (
              <>
                <label>
                  改进措施
                  <Input.TextArea
                    rows={2}
                    value={draft.improvement}
                    onChange={(e) => setDraft({ ...draft, improvement: e.target.value })}
                  />
                </label>
                <label>
                  验证判据
                  <Input.TextArea
                    rows={2}
                    value={draft.criterion}
                    onChange={(e) => setDraft({ ...draft, criterion: e.target.value })}
                  />
                </label>
              </>
            )}
            <div className="att-cols">
              <DecisionDate
                label={waiting ? "下次回看日" : "最晚决定日"}
                today={data?.today}
                value={draft.date}
                change={(date) => setDraft({ ...draft, date })}
              />
              <DecisionDate
                label="交付截止日"
                today={data?.today}
                value={draft.dueDate}
                change={(dueDate) => setDraft({ ...draft, dueDate })}
              />
            </div>
            {finish && (
              <>
                <label>
                  {draft.comparison ? "验证结果与依据" : waiting ? "收到的结果与后续动作" : "最终选择与理由"}
                  <Input.TextArea
                    rows={3}
                    value={draft.conclusion}
                    onChange={(e) => setDraft({ ...draft, conclusion: e.target.value })}
                  />
                </label>
                <DecisionDate
                  label="结果复查日（可选）"
                  today={data?.today}
                  value={draft.reviewDate}
                  change={(reviewDate) => setDraft({ ...draft, reviewDate })}
                />
              </>
            )}
            <small>只在个人工作台提醒，不发消息、不修改外部日程。</small>
          </fieldset>
        </Modal>
      )}
    </div>
  );
}
