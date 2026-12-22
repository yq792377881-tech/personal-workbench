import { Alert, App, Button, Checkbox, Input, Modal, Skeleton } from "antd";
import {
  ArrowUpRight,
  Bot,
  PlugZap,
  CalendarRange,
  CircleCheck,
  CircleX,
  ClipboardCheck,
  Copy,
  FileText,
  History,
  Inbox,
  RefreshCw,
  Search,
  TriangleAlert,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { api, useApi } from "../api";
import { useWorkbench } from "../context";
import { PRIORITY_LABELS } from "../labels";
import { navigate, useRoute } from "../router";
import {
  actionName,
  changesFor,
  previewSelection,
  selectionFor,
  validPreview,
  type Preview,
  type Selection,
  decide,
  detail,
  focusId,
  listProposals,
  methodFields,
  methodProblem,
  outcomeName,
  receiptPlan,
  resultLink,
  statuses,
  summary,
  title,
  type Action,
  type Decision,
  type Detail,
  type Outcome,
} from "./proposals";
import { InlineEdit, UpdateDiff } from "./InlineEdit";
import { askAgent } from "./assistant";
import { Connections } from "./Connections";
import { Runs } from "./Runs";
import "./agent.css";
import "./hub.css";

function when(value: string) {
  return new Date(value).toLocaleString("zh-CN", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
}

const prompts = [
  [
    "会议转待办",
    "把下面纪要里我负责的行动整理成待办，核对已有工作领域和截止日，提交到工作台等我确认。",
    "在示例后粘贴纪要，提交后到这里核对。",
  ],
  [
    "调整待办",
    "请查找我接下来指定的未完成待办，对照当前内容提交调整建议。保留已有排期，同名时先让我选。",
    "补充待办名称和要调整的日期、优先级或所属领域。",
  ],
  [
    "提炼方法",
    "仅根据我提供的案例和原始出处，提炼事实与结果、判断依据、可复用方法、适用条件与例外。缺少必要信息请先问我，不要编造。提交私人复盘建议到工作台等我核对，保留待验证状态，不改写原笔记。",
    "附上案例和原始出处，例如笔记名和章节。只粘贴你愿意交给模型的片段。",
  ],
  ["今日重点", "查看工作台里今天的重点和逾期待办，结合前置依赖告诉我先做哪三件事，说明理由。"],
  ["本周总结", "根据工作台记录起草本周周报，列明已完成的工作、进展、风险和下周计划。只在对话里输出，不写回。"],
] as const;

function Guide({ demo }: { demo?: boolean }) {
  const { message } = useWorkbench();
  const [choice, choose] = useState(0);
  const prompt = "$lab-workbench " + prompts[choice][1];
  if (demo)
    return (
      <div className="proposal-guide">
        当前是临时演示库。可以通过「问 Agent」使用内置连接。项目外部智能体仅连接日常库。
      </div>
    );
  async function copy() {
    try {
      await navigator.clipboard.writeText(prompt);
      message.success("已复制，可粘贴到工作台项目的 Codex 对话");
    } catch {
      message.warning("无法访问剪贴板，请选中示例文字复制。");
    }
  }
  return (
    <div className="proposal-guide">
      <strong>在本项目的 Codex 对话中试一试</strong>
      <div className="proposal-switch" role="group" aria-label="选择示例">
        {prompts.map(([label], index) => (
          <button key={label} type="button" aria-pressed={index === choice} onClick={() => choose(index)}>
            {label}
          </button>
        ))}
      </div>
      <p>{prompt}</p>
      <div className="proposal-line">
        <small>{prompts[choice][2] ?? "结果只在对话中显示，不会生成待核对建议。"}</small>
        <Button icon={<Copy size={14} />} onClick={copy}>
          复制示例
        </Button>
      </div>
      <small>只粘贴需要整理的内容。材料和查询结果可能交给当前对话使用的模型处理。</small>
    </div>
  );
}

function ResultLink({ result }: { result: Outcome }) {
  if (!Number.isSafeInteger(result.id) || result.id <= 0) return <small>回执编号无效</small>;
  return (
    <a className="proposal-result" href={resultLink(result)}>
      {outcomeName(result)} {result.week ?? "#" + result.id}
      {result.revision != null && " · 版本 " + result.revision}
      <ArrowUpRight size={14} />
    </a>
  );
}
function PlanLink({ plan }: { plan: NonNullable<ReturnType<typeof receiptPlan>> }) {
  return (
    <Button
      className="proposal-plan"
      type="primary"
      icon={<CalendarRange size={16} />}
      href={plan.href}
      title={"带 " + plan.count + " 条待办去规划，手动安排时段"}
    >
      去排程
    </Button>
  );
}
type Original = { text: string; revision: number };
async function reportVersions(value: Detail) {
  const reports: Record<string, Original | null> = {};
  if (value.status === "pending")
    await Promise.all(
      value.actions.map(async (action) => {
        if (action.kind !== "report" || !action.revision) return;
        const [year, week] = action.week.split("-W").map(Number);
        try {
          reports[action.week] = await api.reports.get(year, week);
        } catch {
          reports[action.week] = null;
        }
      }),
    );
  return reports;
}
function Row({
  action: a,
  index,
  result,
  original,
  changed = false,
}: {
  action: Action;
  index?: number;
  result?: Outcome;
  original?: Original | null;
  changed?: boolean;
}) {
  return (
    <article className="proposal-action">
      {index !== undefined && (
        <small>
          第 {index + 1} 条 · {actionName(a)}
        </small>
      )}
      <strong>{title(a)}</strong>
      {a.kind === "task_update" && <UpdateDiff action={a} />}
      {(a.kind === "task" || a.kind === "log" || a.kind === "method") && (
        <div className="proposal-meta">
          {a.kind === "log" && <span>日志日期　{a.date}</span>}
          {a.matterId ? (
            <a target="_blank" rel="noopener noreferrer" href={"#/matters/" + a.matterId}>
              领域 #{a.matterId} {a.matterTitle}
            </a>
          ) : (
            <span>未关联领域</span>
          )}
        </div>
      )}
      {a.kind === "method" &&
        methodFields.map(([key, label]) =>
          key !== "title" && a[key] ? (
            <div key={key}>
              <small>{label}</small>
              <p>{a[key]}</p>
            </div>
          ) : null,
        )}
      {(a.kind === "matter" || a.kind === "task") && (
        <div className="proposal-meta">
          <span>{PRIORITY_LABELS[a.priority]}优先级</span>
          {a.kind === "task" && (
            <>
              <span>执行日　{a.plannedDate || "未定"}</span>
              <span>截止日　{a.dueDate || "未定"}</span>
            </>
          )}
        </div>
      )}
      {a.kind === "task" && a.notes && <p>备注　{a.notes}</p>}
      {!changed && a.kind === "task" && a.existingId && (
        <p>
          仅复用{" "}
          <a href={"#/tasks?focus=" + a.existingId} target="_blank" rel="noopener noreferrer">
            已有待办 #{a.existingId}
          </a>
          ，保留原待办的所有字段。
        </p>
      )}
      {a.kind === "matter" && a.nextStep && <p>下一步　{a.nextStep}</p>}
      {a.kind === "report" && (
        <>
          <small>{a.revision ? "整份替换 · 审核基于版本 " + a.revision : "新建整份周报"}</small>
          {original === null && <Alert type="warning" title="原周报暂时无法加载，请刷新明细。" />}
          {original && (
            <>
              {a.revision !== original.revision && (
                <Alert type="warning" title="原周报版本已变化，请取消勾选此项或驳回整批。" />
              )}
              <b>原周报 · 版本 {original.revision}</b>
              <p className="proposal-report">{original.text}</p>
            </>
          )}
          <b>建议稿</b>
          <p className="proposal-report">{a.text}</p>
        </>
      )}
      {result && <ResultLink result={result} />}
    </article>
  );
}

function Audit({ id, close }: { id: number; close: (history: boolean) => void }) {
  const { refresh, message } = useWorkbench();
  const { modal } = App.useApp();
  const [open, setOpen] = useState(true);
  const [skipped, skip] = useState(new Set<number>());
  const [edits, change] = useState(new Map<number, Action>());
  const [editing, edit] = useState<number>();
  const [preview, show] = useState<{ review: Preview; selection: Selection[] }>();
  const [warning, warn] = useState("");
  const snapshot = useRef("");
  const top = useRef<HTMLDivElement>(null);
  function scroll() {
    requestAnimationFrame(() => {
      top.current?.scrollIntoView?.({ block: "start" });
      top.current?.focus({ preventScroll: true });
    });
  }
  const [value, setValue] = useState<Detail>();
  const [originals, setOriginals] = useState<Record<string, Original | null>>({});
  const [error, fail] = useState("");
  const [load, reload] = useState(0);
  const [decision, setDecision] = useState<Decision>();
  const [overwrite, agree] = useState(false);
  const [busy, setBusy] = useState(false);
  const saving = useRef(false);
  useEffect(() => {
    let live = true;
    detail(id).then(
      async (next) => {
        if (!live) return;
        if (next.id !== id) {
          fail("建议编号不一致，请重新加载。");
          return;
        }
        const raw = JSON.stringify(next.actions);
        if (snapshot.current && raw !== snapshot.current) {
          change(new Map());
          skip(new Set());
          edit(undefined);
          warn("建议原稿已变化，请重新勾选并核对。");
        }
        snapshot.current = raw;
        setValue(next);
        const versions = await reportVersions(next);
        if (live) {
          setOriginals(versions);
        }
      },
      (err) => {
        if (live) fail(err instanceof Error ? err.message : "暂时无法读取建议。");
      },
    );
    return () => {
      live = false;
    };
  }, [id, load]);
  function retry() {
    if (saving.current) return;
    setDecision(undefined);
    setValue(undefined);
    setOriginals({});
    warn("");
    show(undefined);
    agree(false);
    fail("");
    reload((n) => n + 1);
    refresh();
  }
  const pending = value?.status === "pending";
  const ready = !!(pending && value?.token && !error);
  const count = value?.actions.length ?? 0;
  const actions = value?.actions ?? [];
  const selection = selectionFor(actions, skipped, edits);
  const review = preview?.review ?? value?.review;
  const chosen = review?.actions ?? selection.map((s) => actions[s.index]);
  const replaces = chosen.filter((a) => a.kind === "report" && a.revision > 0).length;
  const stale = chosen.some(
    (a) => a.kind === "report" && a.revision > 0 && originals[a.week]?.revision !== a.revision,
  );
  let problem = "";
  for (const { index } of selection) {
    const a = edits.get(index) ?? actions[index];
    if (a.kind === "method") problem = methodProblem(a);
    else if (!title(a).trim() || (a.kind === "log" && !a.date) || (a.kind === "report" && !a.text.trim()))
      problem = "请补全标题、日志日期或正文。";
    if (problem) {
      problem = "第 " + (index + 1) + " 条，" + problem;
      break;
    }
  }
  const invalid = !!problem;
  const needsAgreement = decision === "approve" && !!replaces;
  const disabled =
    !ready ||
    !decision ||
    (needsAgreement && !overwrite) ||
    (decision === "approve" && (!preview || !chosen.length || stale));
  const alerts = review?.warnings ?? value?.warnings ?? [];
  const picking = pending && !decision;
  async function prepare() {
    if (!value?.token || saving.current || !ready || invalid || stale || !selection.length) return;
    setBusy(true);
    saving.current = true;
    warn("");
    try {
      const reply = await previewSelection(id, value.token, selection);
      if (!validPreview(reply, selection, actions))
        throw new Error("预览与当前选择不一致，请刷新明细后重试。");
      show({ review: reply, selection });
      setDecision("approve");
      agree(false);
    } catch (err) {
      warn(err instanceof Error ? err.message : "未能预览，请刷新明细后重试。");
    } finally {
      saving.current = false;
      setBusy(false);
      scroll();
    }
  }
  async function commit() {
    if (disabled || saving.current || !value?.token || !decision) return;
    saving.current = true;
    setBusy(true);
    try {
      const result = await decide(
        id,
        value.token,
        decision === "approve"
          ? { decision, selection: preview!.selection, previewToken: preview!.review.previewToken }
          : { decision },
      );
      if (result.id !== id || result.status !== (decision === "approve" ? "approved" : "rejected"))
        throw new Error("处理结果与请求不一致，请重新核对。");
      setOriginals({});
      change(new Map());
      skip(new Set());
      edit(undefined);
      setValue({ ...result, token: null });
      message.success(decision === "approve" ? "已执行 " + chosen.length + " 项" : "已驳回整批建议");
    } catch (err) {
      fail(err instanceof Error ? err.message : "暂时无法确认处理结果。");
    } finally {
      saving.current = false;
      setBusy(false);
      setDecision(undefined);
      show(undefined);
      warn("");
      scroll();
      agree(false);
      refresh();
    }
  }
  function leave() {
    if (saving.current) return;
    if (decision) {
      setDecision(undefined);
      show(undefined);
      warn("");
      scroll();
      agree(false);
      return;
    }
    if (pending && (edits.size || skipped.size)) {
      modal.confirm({
        centered: true,
        title: "放弃本次勾选和修改？",
        content: "原建议仍会保留，关闭后需重新核对。",
        okText: "放弃修改",
        cancelText: "继续核对",
        okButtonProps: { danger: true },
        onOk: () => setOpen(false),
      });
      return;
    }
    setOpen(false);
  }
  const mismatch =
    value?.status === "approved" &&
    (value.results.length !== chosen.length || value.results.some((r, i) => r.kind !== chosen[i]?.kind));
  const plan = value && receiptPlan(value);
  const step =
    decision === "approve"
      ? "执行预览"
      : decision === "reject"
        ? "确认驳回"
        : value && statuses[value.status];
  return (
    <Modal
      open={open}
      afterClose={() => close(!!value && !pending)}
      className="proposal-modal"
      centered
      width={680}
      title={"建议 #" + id + (step ? " · " + step : "")}
      mask={{ closable: false }}
      keyboard={!busy}
      closable={!busy}
      onCancel={leave}
      footer={
        <div className="proposal-footer">
          {error || (pending && !value?.token) ? (
            <>
              <Button onClick={leave}>关闭</Button>
              <Button type="primary" onClick={retry}>
                重新加载并核对
              </Button>
            </>
          ) : !ready ? (
            <>
              {plan && <span className="proposal-plan-count">本批 {plan.count} 条待办</span>}
              <Button onClick={leave}>关闭</Button>
              {plan && <PlanLink plan={plan} />}
            </>
          ) : decision ? (
            <>
              <div
                className="proposal-last"
                role="status"
                data-caution={decision === "reject" || needsAgreement}
              >
                <strong>
                  {decision === "approve"
                    ? count === chosen.length
                      ? "确认执行全部 " + chosen.length + " 项？"
                      : "执行 " + chosen.length + " 项，跳过 " + (count - chosen.length) + " 项并关闭整批？"
                    : "驳回全部 " + count + " 项？"}
                </strong>
                <span>
                  {decision === "approve" ? summary(chosen) : "不会写入本批记录，也不会向智能体发送消息。"}
                </span>
                {needsAgreement && (
                  <Checkbox checked={overwrite} disabled={busy} onChange={(e) => agree(e.target.checked)}>
                    已核对周次和正文，同意整份覆盖 {replaces} 份周报
                  </Checkbox>
                )}
              </div>
              <Button disabled={busy} onClick={leave}>
                返回核对
              </Button>
              <Button
                type="primary"
                danger={decision === "reject" || needsAgreement}
                loading={busy}
                disabled={disabled}
                onClick={() => void commit()}
              >
                {decision === "approve" ? "确认执行 " : "确认驳回 "}
                {decision === "approve" ? chosen.length : count} 项
              </Button>
            </>
          ) : (
            <>
              <Button
                disabled={busy}
                danger
                onClick={() => {
                  setDecision("reject");
                  warn("");
                  scroll();
                }}
              >
                驳回整批
              </Button>
              <Button disabled={busy} onClick={leave}>
                稍后处理
              </Button>
              <Button
                type="primary"
                disabled={!selection.length || stale || invalid}
                loading={busy}
                onClick={() => void prepare()}
              >
                预览 {selection.length} 项
              </Button>
            </>
          )}
        </div>
      }
    >
      <div ref={top} tabIndex={-1} className="proposal-detail" role="region" aria-label={step ?? "建议详情"}>
        {warning && <Alert type="warning" title={warning} />}
        {error ? (
          <Alert type="warning" title={error} description="请重新加载并核对最新状态，不会自动重试。" />
        ) : !value ? (
          <Skeleton active />
        ) : null}
        {value && (
          <>
            <div className="proposal-line proposal-origin">
              <strong>
                <FileText size={15} /> 来源　{value.source}
              </strong>
              {picking && (
                <Button
                  type="text"
                  size="small"
                  disabled={busy}
                  icon={<RefreshCw size={14} />}
                  onClick={retry}
                >
                  刷新明细
                </Button>
              )}
            </div>
            <small className="proposal-timing">
              提交于 {when(value.createdAt)}
              {value.handledAt && " · 处理于 " + when(value.handledAt)}
              <span>请求编号　{value.requestId}</span>
            </small>
            {pending && !value.token && !error && (
              <Alert type="warning" title="审核凭据不可用，请重新加载。" />
            )}
            {picking && (
              <>
                <div className="proposal-line proposal-pick">
                  <strong>
                    已选 {selection.length} / {count} 项
                  </strong>
                  <div>
                    <Button size="small" disabled={busy || !skipped.size} onClick={() => skip(new Set())}>
                      全选
                    </Button>
                    <Button
                      size="small"
                      disabled={busy || !selection.length}
                      onClick={() => skip(new Set(actions.map((_, i) => i)))}
                    >
                      清空
                    </Button>
                  </div>
                </div>
                <small>
                  确认后整批关闭，未选项将跳过。
                  {actions.some((a) => a.kind === "task_update") && "待办调整仅供核对。"}
                </small>
                {invalid && <Alert type="warning" title={problem} />}
                {stale && (
                  <Alert type="warning" title="已选周报尚未核对通过，可取消勾选该周报后预览其他项。" />
                )}
              </>
            )}
            {pending && decision !== "reject" && chosen.some((a) => a.kind === "method") && (
              <small>
                确认后，方法将存入私人复盘，标为待验证。不会自动进入推荐或周报，也不会改写原笔记。
              </small>
            )}
            {review && (
              <div className="proposal-pick proposal-line">
                <strong>
                  {preview ? "执行预览" : "实际执行"} · {chosen.length} 项
                </strong>
                <span>
                  修订 {review.edited.length} 项 · 跳过 {count - chosen.length} 项
                </span>
              </div>
            )}
            {pending && decision !== "reject" && !!replaces && (
              <Alert type="warning" title="此批会覆盖已有周报全文，请先确认没有尚未保存的修改。" />
            )}
            {alerts.length > 0 && (
              <Alert
                type="warning"
                title={review ? "本次执行提醒" : "原建议提醒"}
                description={
                  <ul>
                    {alerts.map((w, i) => (
                      <li key={i}>{w}</li>
                    ))}
                  </ul>
                }
              />
            )}
            {value.status === "rejected" && <p>已驳回，以下建议未执行。</p>}
            {mismatch && (
              <div className="proposal-meta">
                {value.results.map((r, i) => (
                  <ResultLink key={i} result={r} />
                ))}
              </div>
            )}
            {value.actions.map((a, i) => {
              const pos = review ? review.indices.indexOf(i) : i;
              if (pos < 0)
                return (
                  <details key={i} className="proposal-skipped">
                    <summary>
                      第 {i + 1} 条 · {preview ? "将跳过" : "已跳过"} ·{" "}
                      {a.kind === "method" ? actionName(a) : title(a).slice(0, 50)}
                    </summary>
                    <Row action={a} />
                  </details>
                );
              const seen = review?.actions[pos] ?? (picking ? edits.get(i) : undefined) ?? a;
              const edited = review ? review.edited.includes(i) : picking && edits.has(i);
              return (
                <div key={i} className="proposal-block" data-skipped={picking && skipped.has(i)}>
                  {picking && (
                    <div className="proposal-line">
                      <Checkbox
                        disabled={busy || !!error}
                        aria-label={"选择第 " + (i + 1) + " 条"}
                        checked={!skipped.has(i)}
                        onChange={(e) => {
                          const next = new Set(skipped);
                          if (e.target.checked) next.delete(i);
                          else next.add(i);
                          skip(next);
                          warn("");
                        }}
                      >
                        第 {i + 1} 条 ·{" "}
                        {edited && a.kind === "task" ? "待办 · 预览时核对是否复用" : actionName(a)}
                        {skipped.has(i) ? " · 将跳过" : ""}
                      </Checkbox>
                      {a.kind !== "task_update" && (
                        <div className="proposal-meta">
                          {edited && (
                            <Button
                              size="small"
                              disabled={busy}
                              onClick={() => {
                                const next = new Map(edits);
                                next.delete(i);
                                change(next);
                                warn("");
                              }}
                            >
                              撤销修改
                            </Button>
                          )}
                          <Button
                            size="small"
                            disabled={busy || !!error}
                            onClick={() => edit(editing === i ? undefined : i)}
                          >
                            {editing === i ? "收起编辑" : "编辑"}
                          </Button>
                        </div>
                      )}
                    </div>
                  )}
                  {picking && editing === i ? (
                    <InlineEdit
                      action={seen}
                      busy={busy}
                      change={(updated) => {
                        const next = new Map(edits);
                        if (changesFor(a, updated)) next.set(i, updated);
                        else next.delete(i);
                        change(next);
                        warn("");
                      }}
                    />
                  ) : (
                    <Row
                      original={a.kind === "report" && decision !== "reject" ? originals[a.week] : undefined}
                      action={seen}
                      index={picking ? undefined : i}
                      changed={picking && !!edited}
                      result={value.status === "approved" && !mismatch ? value.results[pos] : undefined}
                    />
                  )}
                  {edited && (
                    <details className="proposal-original">
                      <summary>已修改 · 对照原稿</summary>
                      <Row action={a} />
                    </details>
                  )}
                </div>
              );
            })}
          </>
        )}
      </div>
    </Modal>
  );
}

export function AgentPage({ pendingCount, demo }: { pendingCount?: number; demo?: boolean } = {}) {
  const { query } = useRoute();
  const { refresh } = useWorkbench();
  const { data, error } = useApi(listProposals, [pendingCount]);
  const focus = focusId(query);
  const section = focus === null ? query.get("view") : null;
  const paper = useRef<HTMLElement>(null);
  const previousFocus = useRef(focus);
  useEffect(() => {
    const previous = previousFocus.current;
    previousFocus.current = focus;
    if (!previous || focus) return;
    // 处理后原按钮可能已移到历史记录，深链打开时也没有原始触发元素。
    const trigger =
      paper.current?.querySelector<HTMLButtonElement>('[data-open-proposal="' + previous + '"]') ??
      paper.current?.querySelector<HTMLButtonElement>('.proposal-tabs [aria-pressed="true"]');
    trigger?.focus();
  }, [focus]);
  const [term, search] = useState("");
  const all = data?.results ?? [];
  const pending = all.filter((p) => p.status === "pending");
  const history = all.filter((p) => p.status !== "pending");
  const current = all.find((p) => p.id === focus);
  const past = current ? current.status !== "pending" : query.get("view") === "history";
  const match = term.trim().toLowerCase();
  const rows = (past ? history : pending).filter((p) =>
    [
      p.source,
      p.requestId,
      "#" + p.id,
      ...[...p.actions, ...(p.review?.actions ?? [])].flatMap((a) => [
        a.kind === "method" ? actionName(a) + " 方法" : title(a),
        a.kind === "report" ? a.text : "",
        a.kind === "task" ? (a.notes ?? "") : "",
        a.kind === "matter" ? (a.nextStep ?? "") : "",
      ]),
    ].some((t) => t.toLowerCase().includes(match)),
  );
  function view(showHistory: boolean) {
    search("");
    navigate("/agent", { view: showHistory ? "history" : undefined });
  }
  return (
    <div className="agent-inbox">
      <header className="proposal-line proposal-head">
        <div>
          <h1>Agent 中心</h1>
          <small>提问、整理材料、安排待办，或从复盘中提炼方法。</small>
        </div>
        <div className="proposal-tools">
          <Button
            type="text"
            className="ah-refresh"
            aria-label="刷新列表"
            title="刷新列表"
            icon={<RefreshCw size={15} />}
            onClick={refresh}
          >
            <span className="ah-refresh-text">刷新列表</span>
          </Button>
          <Button className="proposal-inbox" href="#/inbox" icon={<Inbox size={16} />}>
            从材料整理
          </Button>
          <Button className="ah-ask" icon={<Bot size={16} />} onClick={() => askAgent()}>
            问 Agent
          </Button>
        </div>
      </header>
      <nav className="ah-nav" aria-label="Agent 中心">
        <a href="#/agent" aria-current={section !== "runs" && section !== "connections" ? "page" : undefined}>
          <ClipboardCheck size={16} />
          建议与审批
        </a>
        <a href="#/agent?view=runs" aria-current={section === "runs" ? "page" : undefined}>
          <History size={16} />
          任务记录
        </a>
        <a href="#/agent?view=connections" aria-current={section === "connections" ? "page" : undefined}>
          <PlugZap size={16} />
          连接管理
        </a>
      </nav>
      {section === "runs" ? (
        <Runs />
      ) : section === "connections" ? (
        <Connections demo={demo !== false} />
      ) : (
        <>
          <section className="proposal-paper" ref={paper} aria-label="智能体建议">
            <div className="proposal-line proposal-filter">
              <div className="proposal-tabs" role="group" aria-label="建议状态">
                <button type="button" aria-pressed={!past} onClick={() => view(false)}>
                  <ClipboardCheck size={16} /> 待核对 <span>{pending.length}</span>
                </button>
                <button type="button" aria-pressed={past} onClick={() => view(true)}>
                  <History size={16} /> 已处理 <span>{history.length}</span>
                </button>
              </div>
              {!!all.length && (
                <Input
                  prefix={<Search size={15} />}
                  aria-label="搜索建议"
                  placeholder="搜索来源、编号或建议内容"
                  allowClear
                  value={term}
                  onChange={(e) => search(e.target.value)}
                />
              )}
            </div>
            {focus === 0 && (
              <Alert
                type="warning"
                title="建议编号无效，请从列表重新打开。"
                action={<Button onClick={() => view(past)}>返回列表</Button>}
              />
            )}
            {error ? (
              <Alert type="error" title={error} action={<Button onClick={refresh}>重试</Button>} />
            ) : !data ? (
              <Skeleton active />
            ) : !rows.length ? (
              <div className="proposal-empty">
                {match ? <Search size={28} /> : past ? <History size={28} /> : <ClipboardCheck size={28} />}
                <h2>{match ? "没有匹配的建议" : past ? "还没有处理记录" : "暂无待核对的建议"}</h2>
                {match ? (
                  <Button onClick={() => search("")}>清除搜索</Button>
                ) : past ? (
                  <small>确认执行或驳回后，可以在这里查看记录。</small>
                ) : (
                  <>
                    {!demo && <small>点「问 Agent」提取待办，或从收集箱选择材料。核对后才能写入。</small>}
                    <Guide demo={demo} />
                  </>
                )}
              </div>
            ) : (
              rows.map((p) => {
                const actions = p.review?.actions ?? p.actions;
                const plan = receiptPlan(p);
                const StatusIcon =
                  p.status === "approved" ? CircleCheck : p.status === "rejected" ? CircleX : ClipboardCheck;
                return (
                  <article key={p.id} className="proposal-card">
                    <div className="proposal-info">
                      <small className="proposal-source">
                        <span>
                          <FileText size={14} /> {p.source}
                        </span>
                        <span>
                          #{p.id} · {when(p.handledAt || p.createdAt)}
                        </span>
                      </small>
                      <h2>
                        {actions
                          .slice(0, 3)
                          .map((a) => (a.kind === "method" ? "私人内容，打开查看" : title(a)))
                          .join(" · ")}
                        {actions.length > 3 ? "…" : ""}
                      </h2>
                      <small className="proposal-summary">
                        {summary(actions, p.status === "approved" ? p.results : undefined)}
                      </small>
                    </div>
                    <div className="proposal-status" data-status={p.status}>
                      <span>
                        <StatusIcon size={15} /> {statuses[p.status]}
                      </span>
                      {p.status === "pending" && !!p.warnings.length && (
                        <small className="proposal-warn">
                          <TriangleAlert size={14} /> {p.warnings.length} 条核对提醒
                        </small>
                      )}
                      {p.review && (
                        <small>
                          修改 {p.review.edited.length} 项 · 跳过 {p.actions.length - actions.length} 项
                        </small>
                      )}
                    </div>
                    <div className="proposal-tools">
                      <Button
                        data-open-proposal={p.id}
                        type={past ? "default" : "primary"}
                        onClick={() =>
                          navigate("/agent", { focus: p.id, view: past ? "history" : undefined })
                        }
                      >
                        {past ? "查看记录" : "核对建议"}
                      </Button>
                      {plan && <PlanLink plan={plan} />}
                    </div>
                  </article>
                );
              })
            )}
          </section>
          {!!all.length && (past || !!match || !!pending.length) && (
            <details className="proposal-help">
              <summary>查看对话示例</summary>
              <Guide demo={demo} />
            </details>
          )}
          {!!focus && <Audit key={focus} id={focus} close={view} />}
        </>
      )}
    </div>
  );
}
