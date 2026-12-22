import { Alert, Button, Checkbox, InputNumber, Input, Modal, Select, Skeleton } from "antd";
import {
  FileSearch,
  FileUp,
  Bot,
  CalendarDays,
  ChevronRight,
  FileText,
  ListChecks,
  Plus,
  Search,
  X,
} from "lucide-react";
import { useMemo, useRef, useState } from "react";
import { api, useApi } from "../api";
import { MatterPicker } from "../components/MatterPicker";
import { useWorkbench } from "../context";
import { navigate, useRoute } from "../router";
import { getInbox, getSignals, importSource, resolveClue, type Clue, type Source } from "./api";
import { SignalList } from "./SignalList";
import { matterSuggestions } from "./matterSuggestions";
import { defaultEvidence, reviseTitle, similarTopics } from "./evidenceSelection";
import "./attention.css";
import { MaterialAdvisor } from "./MaterialAdvisor";
import { appendReceipt, filterEvidence } from "./intake";
import "./intake.css";

type Action = "ignore" | "link" | "create";
const actions: Record<Action, string> = { ignore: "忽略", link: "关联待办", create: "新建待办" };

type Evidence = { source: Source; clue: Clue };
function dates(rows: Evidence[]) {
  const options = [
    ...new Set(rows.flatMap(({ clue }) => (clue.suggestedDate ? [clue.suggestedDate] : []))),
  ].sort();
  const unknown = [
    ...new Set(rows.flatMap(({ clue }) => (!clue.suggestedDate && clue.dateText ? [clue.dateText] : []))),
  ];
  const conflict = options.length + unknown.length > 1;
  return { options, unknown, conflict, proposed: conflict ? "" : options[0] || "" };
}
function citation({ source, clue }: Evidence) {
  return [
    source.name,
    clue.messageDate ? "消息 " + clue.messageDate : source.sourceDate,
    "第 " + clue.line + " 行",
    clue.dateText ? clue.suggestedDate || clue.dateText + "（日期待核）" : "",
  ]
    .filter(Boolean)
    .join(" · ");
}

export function InboxPage() {
  const { message, refresh } = useWorkbench();
  const sources = useApi(getInbox, []);
  const signals = useApi(getSignals, []);
  const { query } = useRoute();
  const [signalSource, setSignalSource] = useState(Number(query.get("source")) || undefined);
  const [latest, setLatest] = useState<number>();
  const results = useRef<HTMLElement>(null);
  const tasks = useApi(() => api.tasks.list("all"), []);
  const matters = useApi(() => api.matters.list("all"), []);
  const [sourceDate, setSourceDate] = useState("");
  const [receipts, setReceipts] = useState<number[]>([]);
  const [scope, filter] = useState<number>();
  const [term, search] = useState("");
  const [fold, collapse] = useState(query.get("view") === "signals" || query.get("view") === "history");
  const [closing, hide] = useState(false);
  const [reading, read] = useState(false);
  const logs = useApi(() => api.logs.list({}), []);
  const file = useRef<HTMLInputElement>(null);
  const [sourceType, setSourceType] = useState("粘贴消息");
  const [name, setName] = useState("");
  const [text, setText] = useState("");
  const [logId, setLogId] = useState<number>();
  const [selected, setSelected] = useState<Source | null>(null);
  const [tab, setTab] = useState(
    query.get("view") === "signals" ? "signals" : query.get("view") === "history" ? "history" : "pending",
  );
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState("");
  const [fileName, setFileName] = useState("");
  const [failedFiles, setFailedFiles] = useState<Record<string, string>>({});
  const [result, setResult] = useState("");
  const [draft, setDraft] = useState<{
    evidence: Evidence[];
    chosen: Evidence[];
    matterId?: number;
    priority: string;
    minutes: number | null;
    keepDate: boolean;
    action: Action;
    taskId?: number;
    title: string;
    editedTitle?: boolean;
    dueDate: string;
  } | null>(null);
  const all = sources.data?.sources ?? [];
  const pairs = all.flatMap((source) => source.clues.map((clue) => ({ source, clue })));
  const byId = new Map(pairs.map((pair) => [pair.clue.id, pair]));
  const pending = (sources.data?.groups ?? []).map((ids) => ids.map((id) => byId.get(id)!));
  const selectedDates = dates(draft?.chosen ?? []);
  const chosenForCreation = draft?.action === "create" ? draft.chosen : null;
  const suggestions = useMemo(
    () =>
      chosenForCreation && matters.data
        ? matterSuggestions(
            chosenForCreation,
            matters.data.results,
            tasks.data?.results ?? [],
            logs.data?.results ?? [],
          )
        : [],
    [chosenForCreation, matters.data, tasks.data, logs.data],
  );
  const resolved = pairs.filter(({ clue }) => clue.status !== "pending");
  const related = filterEvidence(pending, scope, "");
  const matches = filterEvidence(related, undefined, term);
  const classified = signals.data?.results ?? [];
  const remaining = classified.filter((s) => !s.handled);
  const handled = classified.filter((s) => s.handled);
  function openSignals(id: number) {
    setSignalSource(id);
    setTab("signals");
    requestAnimationFrame(() => results.current?.scrollIntoView?.({ block: "start" }));
  }
  const taskList = tasks.data?.results ?? [];
  const linked = taskList.find((task) => task.id === draft?.taskId);
  const confirmLinkDate =
    !!linked &&
    (selectedDates.unknown.length > 0 || selectedDates.options.some((value) => value !== linked.dueDate));
  const isLog = sourceType === "已有日志";

  const chosenLog = logs.data?.results.find((l) => l.id === logId);
  const raw = isLog ? (chosenLog?.content ?? "") : text;
  const origin = isLog ? "工作日志 #" + logId : name.trim() || fileName || sourceType;
  function showOriginal(source: Source) {
    setSelected(source);
    read(true);
  }
  function changeTab(key: string) {
    setTab(key);
    setSignalSource(undefined);
    search("");
  }
  async function readFile(chosen: File) {
    setBusy(true);
    setResult("");
    try {
      if (chosen.size > 400000 || !/\.(txt|md|csv)$/i.test(chosen.name))
        throw new Error("请选择 400 KB 以内的 TXT、MD 或 CSV。");
      const value = new TextDecoder("utf-8", { fatal: true }).decode(await chosen.arrayBuffer());
      if (!value.trim() || value.length > 100000 || value.includes("\0"))
        throw new Error("请选择非空文本，单份最多 10 万字。");
      setText(value);
      setName(chosen.name);
      setFileName(chosen.name);
      setFailedFiles((current) =>
        Object.fromEntries(Object.entries(current).filter(([name]) => name !== chosen.name)),
      );
      setFailure("");
    } catch (err) {
      setFailedFiles((current) => ({
        ...current,
        [chosen.name]:
          err instanceof TypeError ? "文件需为 UTF-8 编码。" : String(err).replace(/^Error: /, ""),
      }));
    } finally {
      setBusy(false);
    }
  }

  async function scan() {
    if (busy || (isLog ? !logId : !text.trim())) return;
    setBusy(true);
    setResult("");
    setLatest(undefined);
    try {
      const response = await importSource(
        isLog && logId
          ? { logId }
          : {
              name: name.trim() || fileName || sourceType,
              content: text,
              sourceDate: sourceDate || null,
              sourceType: fileName ? "file" : sourceType === "会议纪要" ? "minutes" : "text",
            },
      );
      setFailure("");
      setResult(
        (response.created ? "原文已保留。" : "这份材料已检查，沿用已有处理记录。") +
          "共 " +
          response.count +
          " 条明确承诺，" +
          response.signalCount +
          " 条分类线索。",
      );
      if (response.signalCount) setLatest(response.id);
      filter(response.count ? response.id : undefined);
      search("");
      collapse(true);
      requestAnimationFrame(() => results.current?.scrollIntoView({ block: "start" }));
      setSignalSource(response.signalCount ? response.id : undefined);
      setTab(response.count ? "pending" : response.signalCount ? "signals" : "sources");
      if (!isLog) {
        setText("");
        setName("");
        setSourceDate("");
        setFileName("");
      } else {
        setLogId(undefined);
      }
      refresh();
    } catch (err) {
      setFailure(err instanceof Error ? err.message : "检查失败，原文仍在输入框内。");
    } finally {
      setBusy(false);
    }
  }

  function edit(evidence: Evidence[], action: Action, taskId?: number) {
    const chosen = defaultEvidence(evidence);
    setDraft({
      evidence,
      chosen,
      action,
      title: evidence[0].clue.topic,
      dueDate: dates(chosen).proposed,
      taskId,
      priority: "medium",
      minutes: null,
      keepDate: false,
    });
  }

  async function confirm() {
    if (!draft || busy || closing) return;
    setBusy(true);
    try {
      const { chosen, action, taskId, title, dueDate, priority, matterId, minutes, keepDate } = draft;
      const clueIds = chosen.map((row) => row.clue.id);
      if (!clueIds.length) return;
      const response = await resolveClue(clueIds[0], {
        action,
        clueIds,
        ...(action === "create"
          ? { title, dueDate: dueDate || null, priority, matterId, minutes }
          : action === "link"
            ? { taskId, keepDate, dueDate: linked?.dueDate }
            : {}),
      });
      if (response.taskId) {
        setReceipts((prev) => appendReceipt(prev, response.taskId));
        requestAnimationFrame(() => results.current?.scrollIntoView({ block: "start" }));
      }
      message.success(
        !response.changed
          ? "该线索已处理"
          : action === "ignore"
            ? "已忽略，原文保留"
            : "已关联待办 #" + response.taskId,
      );
      hide(true);
      refresh();
    } catch (err) {
      refresh();
      message.error(err instanceof Error ? err.message : "未能保存");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="att-root intake">
      <header className="att-line">
        <div className="intake-title">
          <h1>收集箱</h1>
          <small>已检查 {all.length} 份材料</small>
        </div>
        <a className="intake-link" href="#/agent">
          <Bot size={17} />
          Agent 中心
          <ChevronRight size={15} />
        </a>
      </header>
      <div className="att-cols att-inbox">
        <section className={"att-panel intake-editor" + (fold ? " intake-folded" : "")}>
          <div className="att-line">
            <h2>
              <FileText size={19} />
              整理材料
            </h2>
            {fold && (
              <Button
                size="small"
                className="intake-expand"
                onClick={() => collapse(false)}
                icon={<Plus size={14} />}
              >
                继续录入
              </Button>
            )}
          </div>
          <div className="intake-body">
            <div className="intake-tabs" role="group" aria-label="材料类型">
              {["粘贴消息", "会议纪要", "已有日志"].map((label) => (
                <button
                  key={label}
                  disabled={busy}
                  aria-pressed={label === sourceType}
                  onClick={() => setSourceType(label)}
                >
                  {label}
                </button>
              ))}
            </div>
            {isLog ? (
              <>
                {logs.error && <Alert type="error" title={logs.error} />}
                <Select
                  aria-label="选择已有日志"
                  style={{ width: "100%" }}
                  placeholder="选择一条日志"
                  value={logId}
                  onChange={setLogId}
                  showSearch={{ optionFilterProp: "label" }}
                  options={logs.data?.results.map((log) => ({
                    value: log.id,
                    label: log.date + " · " + log.content.slice(0, 40),
                  }))}
                />
                <p className="att-cite">{logs.data?.results.find((log) => log.id === logId)?.content}</p>
              </>
            ) : (
              <div className="att-form">
                <Input.TextArea
                  aria-label="材料原文"
                  disabled={busy}
                  placeholder="粘贴转出的消息或会议记录，例如「我来核对交接清单，周五前给出结果」。"
                  rows={6}
                  value={text}
                  onChange={(e) => {
                    setText(e.target.value);
                    if (!e.target.value.trim()) setFileName("");
                  }}
                />
                <div className="intake-file">
                  <Button
                    type="text"
                    icon={<FileUp size={16} />}
                    disabled={busy || !!text.trim()}
                    onClick={() => file.current?.click()}
                  >
                    选择文件
                  </Button>
                  <small>{text ? [...text].length + " 字" : "TXT、MD、CSV"}</small>
                </div>
                <Input
                  placeholder="材料名称（可选）"
                  aria-label="材料名称"
                  maxLength={160}
                  disabled={busy}
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                />
                <label>
                  材料日期（可选）
                  <Input
                    type="date"
                    aria-label="材料日期"
                    value={sourceDate}
                    disabled={busy}
                    onChange={(e) => setSourceDate(e.target.value)}
                  />
                  <small>用于换算“明天”和“周五”等日期，留空则待核。</small>
                </label>
                <input
                  hidden
                  type="file"
                  ref={file}
                  accept=".txt,.md,.csv"
                  onChange={(e) => {
                    const item = e.target.files?.[0];
                    e.target.value = "";
                    if (item) void readFile(item);
                  }}
                />
              </div>
            )}
            <div className="intake-buttons">
              <Button
                block
                type="primary"
                loading={busy}
                disabled={isLog ? !logId : !text.trim()}
                icon={<FileSearch size={15} />}
                onClick={scan}
              >
                本地检查
              </Button>
              <MaterialAdvisor
                material={{ source: origin, text: raw, date: isLog ? chosenLog?.date : sourceDate }}
                disabled={busy}
              />
            </div>
            <p className="att-hint">
              本地检查会保留原文，找出承诺和跟进线索。Agent 提取只整理本人承诺，发送前可删改原文。
            </p>
            {Object.entries(failedFiles).map(([fileName, reason]) => (
              <Alert
                key={fileName}
                type="warning"
                title={fileName + " 未检查。" + reason}
                closable
                onClose={() =>
                  setFailedFiles((current) =>
                    Object.fromEntries(Object.entries(current).filter(([name]) => name !== fileName)),
                  )
                }
              />
            ))}
            {failure && <Alert type="warning" title={failure} closable onClose={() => setFailure("")} />}
          </div>
        </section>
        <section className="att-panel intake-queue" ref={results}>
          <div className="att-line">
            <h2>
              <ListChecks size={19} />
              核对行动
            </h2>
            {tab === "pending" && pending.length > 0 && (
              <Input
                className="intake-search"
                prefix={<Search size={15} />}
                aria-label="搜索待判断线索"
                placeholder="搜索原句或来源"
                value={term}
                onChange={(e) => search(e.target.value)}
                allowClear
              />
            )}
          </div>
          {result && (
            <div className="intake-report" role="status">
              <span>{result}</span>
              {result && latest && (
                <Button size="small" type="link" onClick={() => openSignals(latest)}>
                  查看本次分类
                </Button>
              )}
              <Button
                type="text"
                size="small"
                icon={<X size={14} />}
                aria-label="关闭检查结果"
                onClick={() => setResult("")}
              />
            </div>
          )}
          {!!receipts.length && (
            <div className="intake-taken" role="status">
              <span>已关联 {receipts.length} 项待办</span>
              <Button
                type="primary"
                icon={<CalendarDays size={15} />}
                onClick={() => navigate("/plan", { pick: receipts.join(","), from: "inbox" })}
              >
                去排程
              </Button>
              <Button
                type="text"
                icon={<X size={15} />}
                aria-label="清除本次排程选择"
                title="仅清除本次选择，保留待办"
                onClick={() => setReceipts([])}
              />
            </div>
          )}
          <div className="intake-tabs" role="group" aria-label="核对范围">
            {[
              { key: "pending", label: "待判断 " + related.length },
              { key: "signals", label: "分类线索" + (signals.data ? " " + remaining.length : "") },
              { key: "history", label: "已处理 " + (resolved.length + handled.length) },
              { key: "sources", label: "材料 " + all.length },
            ].map((item) => (
              <button key={item.key} aria-pressed={item.key === tab} onClick={() => changeTab(item.key)}>
                {item.label}
              </button>
            ))}
          </div>
          {sources.error ? (
            <Alert type="error" title={sources.error} action={<Button onClick={refresh}>重试</Button>} />
          ) : !sources.data ? (
            <Skeleton active />
          ) : tab === "signals" ? (
            signals.error ? (
              <Alert type="error" title={signals.error} action={<Button onClick={refresh}>重试</Button>} />
            ) : !signals.data ? (
              <Skeleton active />
            ) : (
              <SignalList
                key={signalSource ?? "all"}
                signals={remaining}
                sources={all}
                initialSource={signalSource}
                showSource={showOriginal}
                showHistory={() => setTab("history")}
              />
            )
          ) : tab === "sources" ? (
            all.length ? (
              all.map((source) => (
                <article key={source.id} className="att-entry">
                  <div className="att-line">
                    <strong>{source.name}</strong>
                    <Button size="small" onClick={() => showOriginal(source)}>
                      查看原文
                    </Button>
                  </div>
                  <small>
                    {source.sourceDate && "材料日期 " + source.sourceDate + " · "}
                    {new Date(source.created).toLocaleDateString("zh-CN")} 检查 · {source.clues.length}{" "}
                    条明确承诺
                  </small>
                  {remaining.some((s) => s.sourceId === source.id) && (
                    <Button size="small" type="link" onClick={() => openSignals(source.id)}>
                      查看分类线索
                    </Button>
                  )}
                </article>
              ))
            ) : (
              <p className="att-empty">还没有检查过材料</p>
            )
          ) : (
            <>
              {tab === "history" && signals.error && (
                <Alert
                  type="warning"
                  title="分类线索读取失败"
                  action={<Button onClick={refresh}>重试</Button>}
                />
              )}
              {tab === "history" && handled.length > 0 && (
                <>
                  <SignalList
                    history
                    signals={handled}
                    sources={all}
                    showSource={showOriginal}
                    showHistory={() => setTab("history")}
                  />
                  {!!resolved.length && <h2>明确承诺</h2>}
                </>
              )}
              {tasks.error && (
                <Alert
                  type="warning"
                  title="待办列表读取失败，暂时无法比对"
                  action={<Button onClick={refresh}>重试</Button>}
                />
              )}
              {tab === "pending" && scope && (
                <div className="intake-filter">
                  <span>本次材料 · {all.find((s) => s.id === scope)?.name}</span>
                  <Button
                    type="link"
                    size="small"
                    onClick={() => {
                      filter(undefined);
                      search("");
                    }}
                  >
                    查看全部 {pending.length} 组
                  </Button>
                </div>
              )}
              {(tab === "pending" ? matches : resolved.map((pair) => [pair])).map((group) => {
                const { clue } = group[0];
                const hints = dates(group);
                const similar = similarTopics(group);
                const match = taskList.find((task) => task.title === clue.topic || task.title === clue.title);
                return (
                  <article key={clue.id} className="att-entry">
                    <strong>{clue.topic}</strong>
                    {group.length > 1 && (
                      <small>
                        　{new Set(group.map((row) => row.source.id)).size} 份材料 · {group.length} 条证据
                        {similar ? " · 表述相近，请逐条核对" : "，可拆开处理"}
                      </small>
                    )}
                    {group.map((row) => (
                      <div key={row.clue.id}>
                        <p className="att-cite">{row.clue.quote}</p>
                        <button className="att-origin" onClick={() => showOriginal(row.source)}>
                          {citation(row)}
                        </button>
                      </div>
                    ))}
                    {hints.conflict && (
                      <p className="att-warm">
                        日期冲突 · {[...hints.options, ...hints.unknown].join(" / ")}，请核实。
                      </p>
                    )}
                    {clue.status === "pending" ? (
                      <>
                        {match && (
                          <p className="att-warm">
                            同名待办 #{match.number} {match.status === "done" ? "已完成" : "未完成"}
                            ，请核实是否同一件事。
                          </p>
                        )}
                        <div className="att-controls">
                          <Button type={match ? "default" : "primary"} onClick={() => edit(group, "create")}>
                            新建待办
                          </Button>
                          <Button
                            type={match ? "primary" : "default"}
                            onClick={() => edit(group, "link", match?.id)}
                          >
                            关联待办
                          </Button>
                          <Button type="text" onClick={() => edit(group, "ignore")}>
                            忽略
                          </Button>
                        </div>
                      </>
                    ) : (
                      <div>
                        {clue.taskId ? (
                          <>
                            <Button type="link" onClick={() => navigate("/tasks", { focus: clue.taskId })}>
                              查看待办 #{clue.taskId}
                            </Button>
                            <Button
                              size="small"
                              type="text"
                              icon={<CalendarDays size={14} />}
                              onClick={() => navigate("/plan", { pick: clue.taskId, from: "inbox" })}
                            >
                              去排程
                            </Button>
                          </>
                        ) : (
                          <small>{clue.status === "ignore" ? "已忽略" : "原待办已删除"}</small>
                        )}
                      </div>
                    )}
                  </article>
                );
              })}
              {(tab === "pending" ? matches.length : resolved.length + handled.length) === 0 && (
                <p className="att-empty">
                  {tab === "pending"
                    ? term
                      ? "没有匹配的线索"
                      : scope
                        ? "这份材料已核对完"
                        : "暂无待判断的线索"
                    : "尚无处理记录"}
                </p>
              )}
            </>
          )}
        </section>
      </div>
      {selected && (
        <Modal
          centered
          title={selected.name}
          open={reading}
          onCancel={() => read(false)}
          afterClose={() => setSelected(null)}
          footer={null}
        >
          <p className="att-source">{selected.content}</p>
          <div className="intake-buttons">
            <MaterialAdvisor
              material={{
                source: selected.name,
                text: selected.content,
                date: selected.sourceDate ?? undefined,
              }}
            />
            {selected.logId && (
              <Button onClick={() => navigate("/logs", { highlight: selected.logId })}>打开关联日志</Button>
            )}
          </div>
        </Modal>
      )}
      {draft && (
        <Modal
          title={actions[draft.action]}
          open={!closing}
          afterClose={() => {
            setDraft(null);
            hide(false);
          }}
          centered
          mask={{ closable: false }}
          width={580}
          styles={{
            body: { maxHeight: "min(75dvh, calc(100dvh - 150px))", overflowY: "auto", padding: "4px" },
          }}
          onCancel={() => !busy && hide(true)}
          onOk={confirm}
          confirmLoading={busy}
          okText="确认"
          okButtonProps={{
            disabled:
              !draft.chosen.length ||
              (draft.action === "link" && (!linked || (confirmLinkDate && !draft.keepDate))) ||
              (draft.action === "create" &&
                (!draft.title.trim() ||
                  (selectedDates.conflict && !draft.dueDate) ||
                  (draft.minutes != null &&
                    (!Number.isInteger(draft.minutes) || draft.minutes < 1 || draft.minutes > 1440)))),
          }}
        >
          <div className="att-form">
            {draft.evidence.length > 1 && (
              <small>
                {similarTopics(draft.evidence) && "表述相近，默认只选第一条。"}已选 {draft.chosen.length}{" "}
                条证据，未选的原文将继续待判断。
              </small>
            )}
            <div className="att-evidence">
              {draft.evidence.map((row) => (
                <div key={row.clue.id}>
                  {draft.evidence.length > 1 ? (
                    <Checkbox
                      checked={draft.chosen.includes(row)}
                      onChange={(e) => {
                        const chosen = e.target.checked
                          ? [...draft.chosen, row]
                          : draft.chosen.filter((item) => item !== row);
                        setDraft({
                          ...draft,
                          chosen,
                          title: reviseTitle(draft.title, !!draft.editedTitle, chosen),
                          keepDate: false,
                          dueDate: dates(chosen).proposed,
                        });
                      }}
                    >
                      {citation(row)}
                    </Checkbox>
                  ) : (
                    <small>{citation(row)}</small>
                  )}
                  <p className="att-cite">{row.clue.quote}</p>
                </div>
              ))}
            </div>
            {draft.action !== "ignore" && selectedDates.conflict && (
              <span className="att-warm">
                日期冲突，请核实后{draft.action === "link" ? "确认是否保留原截止日" : "选择或填写截止日"}。
              </span>
            )}
            {draft.action !== "ignore" && selectedDates.unknown.length > 0 && (
              <small>{selectedDates.unknown.join("、")} 无法可靠换算，请核对日期。</small>
            )}
            {draft.action === "create" && (
              <>
                <label>
                  待办标题
                  <Input
                    maxLength={300}
                    value={draft.title}
                    onChange={(e) => setDraft({ ...draft, title: e.target.value, editedTitle: true })}
                  />
                </label>
                <label>
                  截止日{selectedDates.conflict ? "（需核定）" : "（可留空）"}
                  <Input
                    type="date"
                    aria-label="截止日"
                    value={draft.dueDate}
                    onChange={(e) => setDraft({ ...draft, dueDate: e.target.value })}
                  />
                </label>
                {selectedDates.conflict && (
                  <div className="att-controls">
                    {selectedDates.options.map((d) => (
                      <Button
                        key={d}
                        type={d === draft.dueDate ? "primary" : "default"}
                        onClick={() => setDraft({ ...draft, dueDate: d })}
                      >
                        {d}
                      </Button>
                    ))}
                  </div>
                )}
                <div>
                  <label htmlFor="inbox-matter">归属领域</label>
                  <MatterPicker
                    id="inbox-matter"
                    aria-label="归属领域"
                    matters={matters.data?.results ?? []}
                    disabled={!matters.data || busy}
                    placeholder="不归属领域"
                    value={draft.matterId}
                    onChange={(matterId) => setDraft((current) => current && { ...current, matterId })}
                  />
                  {!!suggestions.length && (
                    <div className="att-suggestions" role="group" aria-label="建议归属">
                      <small>建议归属 · 点击选用</small>
                      {suggestions.map(({ matter, reason }) => (
                        <button
                          key={matter.id}
                          type="button"
                          disabled={busy}
                          aria-label={"选择领域 #" + matter.number + " " + matter.title}
                          aria-pressed={draft.matterId === matter.id}
                          aria-describedby={"inbox-reason-" + matter.id}
                          onClick={() => setDraft({ ...draft, matterId: matter.id })}
                        >
                          <span>
                            #{matter.number} {matter.title}
                          </span>
                          <small id={"inbox-reason-" + matter.id}>{reason}</small>
                          {draft.matterId === matter.id && <b>已选</b>}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
                {matters.error && (
                  <Alert
                    type="warning"
                    title={matters.error}
                    action={<Button onClick={refresh}>重试</Button>}
                  />
                )}
                <div className="att-cols">
                  <label>
                    优先级
                    <Select
                      aria-label="优先级"
                      options={[
                        { value: "high", label: "高" },
                        { value: "medium", label: "中" },
                        { value: "low", label: "低" },
                      ]}
                      value={draft.priority}
                      onChange={(priority) => setDraft({ ...draft, priority })}
                    />
                  </label>
                  <label>
                    预计分钟
                    <InputNumber
                      aria-label="预计分钟"
                      placeholder="未估时"
                      style={{ width: "100%" }}
                      min={1}
                      max={1440}
                      value={draft.minutes}
                      onChange={(minutes) => setDraft({ ...draft, minutes })}
                    />
                  </label>
                </div>
              </>
            )}
            {draft.action === "link" && (
              <Select
                aria-label="选择待办"
                placeholder="选择要关联的待办"
                value={draft.taskId}
                showSearch={{ optionFilterProp: "label" }}
                onChange={(taskId) => setDraft({ ...draft, taskId, keepDate: false })}
                options={taskList.map((task) => ({
                  value: task.id,
                  label:
                    "#" +
                    task.id +
                    " " +
                    task.title +
                    " · " +
                    (task.dueDate || "无截止") +
                    (task.status === "done" ? " · 已完成" : ""),
                }))}
              />
            )}
            {draft.action === "link" && confirmLinkDate && (
              <div className="att-evidence">
                <Checkbox
                  checked={draft.keepDate}
                  onChange={(e) => setDraft({ ...draft, keepDate: e.target.checked })}
                >
                  确认只关联证据，保留原待办期限（{linked?.dueDate || "无截止日"}）
                </Checkbox>
              </div>
            )}
            {draft.action === "ignore" && <p>所选线索将移至已处理，原文保留。</p>}
          </div>
        </Modal>
      )}
    </div>
  );
}
