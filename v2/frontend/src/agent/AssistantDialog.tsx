import { Button, Modal } from "antd";
import {
  Bot,
  CalendarRange,
  NotebookPen,
  ListChecks,
  ArrowRight,
  ChevronLeft,
  Copy,
  Send,
  Settings2,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useApi } from "../api";
import { useWorkbench } from "../context";
import { getPlanning, type Planning } from "../planning/api";
import { suggestedIds, shanghaiTime } from "../planning/suggest";
import { Connections } from "./Connections";
import { AgentResult } from "./AgentResult";
import {
  beginRun,
  buildRequest,
  channelName,
  directAgents,
  errorMessage,
  getDirectory,
  getLocalChannels,
  hideAgent,
  isDirectAgent,
  modes,
  postAdvisor,
  useAgentState,
  useDefaultDirectAgent,
  useQuickSend,
  type AgentDraft,
  type AskInput,
  type Channel,
  type Kind,
  type LocalChannels,
  type Packet,
  type Run,
} from "./assistant";
import "./assistant.css";

const icons = { ask: Bot, plan: CalendarRange, inbox: ListChecks, review: NotebookPen };
const labels = { ask: "提问或粘贴材料", review: "复盘摘录", inbox: "交给 Agent 的原文" };
const tips = {
  ask: "例如，总结这份材料，标出风险和下一步",
  review: "提供事实与结果、关键判断或值得复用的经验",
  inbox: "粘贴消息、会议记录或文件内容，提取我明确承诺的待办",
};
type Preview = { task: AgentDraft; packet: Packet; channel: Channel };

function PlanFields({ task, update }: { task: AgentDraft; update: (patch: Partial<AgentDraft>) => void }) {
  const [plan, setPlan] = useState<Planning>();
  const [error, fail] = useState("");
  useEffect(() => {
    let alive = true;
    getPlanning(task.day).then(
      (value) => {
        if (!alive) return;
        if (!value.days.some((d) => d.date >= value.today)) {
          fail("这周已结束，请返回规划选择未来的日期。");
          return;
        }
        const requested =
          task.ids ??
          task.planIds ??
          (task.taskId ? [task.taskId] : suggestedIds(value.tasks, value.today, shanghaiTime()));
        const ids = value.tasks
          .filter(
            (t) =>
              requested.includes(t.id) &&
              t.minutes &&
              !t.blockedBy?.length &&
              !t.slot?.locked &&
              !t.slot?.done,
          )
          .map((t) => t.id);
        setPlan(value);
        update({
          ids,
          day: task.day && task.day >= value.today ? task.day : value.today,
          revision: value.revision,
          selected: titles(value, ids),
        });
      },
      (error) => alive && fail(errorMessage(error)),
    );
    return () => {
      alive = false;
    };
  }, []);
  function titles(value: Planning, ids: number[]) {
    return value.tasks.filter((t) => ids.includes(t.id)).map(({ id, title }) => ({ id, title }));
  }
  if (error) return <p role="alert">{error}</p>;
  if (!plan) return <p role="status">正在核对可用时间…</p>;
  const chosen = task.ids ?? [];
  const available = plan.tasks.filter(
    (t) => !t.blockedBy?.length && !t.slot?.locked && !t.slot?.done && t.minutes,
  );
  return (
    <>
      <div className="ad-split">
        <label>
          起排日期
          <select value={task.day} onChange={(event) => update({ day: event.target.value })}>
            {plan.days
              .filter((d) => d.date >= plan.today)
              .map((day) => (
                <option key={day.date}>{day.date}</option>
              ))}
          </select>
        </label>
        <small>已选 {chosen.length} / 25 项</small>
      </div>
      <div className="ad-checklist">
        {available.map((t) => (
          <label key={t.id}>
            <input
              type="checkbox"
              checked={chosen.includes(t.id)}
              disabled={chosen.length >= 25 && !chosen.includes(t.id)}
              onChange={(e) => {
                const ids = e.target.checked ? [...chosen, t.id] : chosen.filter((id) => id !== t.id);
                update({ ids, selected: titles(plan, ids) });
              }}
            />
            <span>
              {chosen.includes(t.id) && "第 " + (chosen.indexOf(t.id) + 1) + " 项 · "}
              {t.title}
              <small>
                {t.minutes} 分钟 · {t.dueDate ? t.dueDate + " 截止" : "无截止日"}
                {t.slot ? " · 已有安排" : ""}
              </small>
            </span>
          </label>
        ))}
        {!available.length && (
          <p>
            暂无具备估时、前置已完成且未锁定的待办。
            <a href="#/plan" onClick={hideAgent}>
              去规划
            </a>
          </p>
        )}
      </div>
      {(task.planIds ?? (task.taskId ? [task.taskId] : [])).some(
        (id) => !available.some((t) => t.id === id),
      ) && <small>未估时、锁定、已完成或有前置的待办已排除。</small>}
      {chosen.length > 25 && <p role="alert">每次最多选择 25 项，请取消部分勾选。</p>}
      <label className="ad-check">
        <input
          type="checkbox"
          checked={!!task.titles}
          onChange={(e) => update({ titles: e.target.checked })}
        />
        附上待办标题
      </label>
      <small>默认仅发送临时编号、期限、优先级、估时和空档。排序建议需在规划中预览并确认。</small>
    </>
  );
}
function Compose({
  input,
  via,
  manualRetry,
  close,
  onKind,
}: {
  input: AskInput;
  via?: string;
  manualRetry?: Run["manualRetry"];
  close: () => void;
  onKind: (kind: Kind) => void;
}) {
  const { runs } = useAgentState();
  const processing = runs.some((run) => run.status === "running" && run.via !== "manual");
  const { demo, message } = useWorkbench();
  const [task, setTask] = useState<AgentDraft>({ ...input, kind: input.kind ?? "ask" });
  const { kind } = task;
  function update(patch: Partial<AgentDraft>) {
    setTask((old) => ({ ...old, ...patch }));
  }
  const [settings, manage] = useState(false);
  const [reload, refresh] = useState(0);
  const directory = useApi(getDirectory, [reload]);
  const [chosen, choose] = useState(via ?? "");
  const [preview, setPreview] = useState<Preview | undefined>(
    manualRetry ? { task, packet: manualRetry.packet, channel: "manual" } : undefined,
  );
  const [busy, wait] = useState(false);
  const [notice, fail] = useState("");
  const [answer, paste] = useState(manualRetry?.answer ?? "");
  const [consent, allow] = useState(false);
  const quickSend = useQuickSend();
  const directDefault = useDefaultDirectAgent();
  const [cli, setCli] = useState<{ via: string; directory?: LocalChannels; error?: string }>();
  const controller = useRef<AbortController | null>(null);
  const connections = (directory.data?.connections ?? []).filter((c) => c.enabled && c.kinds.includes(kind));
  const qwen = connections.find((c) => c.id === "qwen");
  const preferred =
    connections.find((c) => c.id === directory.data?.defaultId) ?? connections.find((c) => c.builtin);
  const selection = chosen || (demo === false ? directDefault : null) || "";
  const agent = connections.find((c) => "mcp-" + c.id === selection) ?? (!selection ? preferred : undefined);
  const channel = selection === "manual" || (demo === false && (isDirectAgent(selection) || selection === "cli"))
    ? selection
    : agent;
  const cliChannel = isDirectAgent(channel) || channel === "cli" ? channel : null;
  const checked = cli?.via === cliChannel ? cli?.directory : undefined;
  const cliStatus = cliChannel === "cli" ? checked : cliChannel ? checked?.[directAgents[cliChannel].status] : null;
  const quick = quickSend && Boolean(channel && channel !== "manual");
  const offline = typeof channel === "object" && channel.builtin;
  const limit = kind === "ask" ? 16000 : 3500;
  const length = Array.from(task.text ?? "").length;
  const valid =
    kind === "plan"
      ? !!task.revision && !!task.ids?.length && task.ids.length <= 25
      : length <= limit &&
        !!(
          task.text?.trim() ||
          (kind === "ask" &&
            agent?.id !== "local" &&
            task.instruction?.trim())
        );

  useEffect(() => () => controller.current?.abort(), []);
  useEffect(() => {
    if (!cliChannel) return;
    let alive = true;
    setCli(undefined);
    getLocalChannels().then(
      (directory) => alive && setCli({ via: cliChannel, directory }),
      () => alive && setCli({ via: cliChannel, error: "无法检查 CLI，请切换连接。" }),
    );
    return () => {
      alive = false;
    };
  }, [cliChannel, reload]);

  async function prepare() {
    if (!channel || !valid || controller.current || (quick && processing) || (cliChannel && !cliStatus?.ready)) return;
    const active = new AbortController();
    controller.current = active;
    wait(true);
    fail("");
    try {
      const packet = await postAdvisor<Packet>("prepare", buildRequest(task, channel), active.signal);
      if (!active.signal.aborted) {
        if (quick) {
          if (!beginRun(task, packet, channel)) fail("已有任务正在运行，完成后可重新发送。");
        } else {
          setPreview({ task, packet, channel });
        }
      }
    } catch (error) {
      if (!active.signal.aborted) fail(errorMessage(error));
    } finally {
      if (controller.current === active) {
        controller.current = null;
        wait(false);
      }
    }
  }

  function send() {
    if (!preview || ((!consent || processing) && preview.channel !== "manual")) return;
    beginRun(preview.task, preview.packet, preview.channel, answer);
  }
  function switchKind(kind: Kind) {
    if (kind === task.kind) return;
    setTask((old) => ({
      ...old,
      kind,
      title: undefined,
      ids: undefined,
      revision: undefined,
      selected: undefined,
      day: kind === input.kind ? input.day : undefined,
    }));
    if ((chosen === "cli" && kind === "ask") || (chosen.startsWith("mcp-") && !agent?.kinds.includes(kind)))
      choose("");
    onKind(kind);
    fail("");
  }
  const problem = (error: string) => (
    <div role="alert">
      {error}{" "}
      <button
        className="ad-link"
        onClick={() => {
          fail("");
          if (kind === "plan") update({ revision: undefined });
          refresh((v) => v + 1);
        }}
      >
        重新读取
      </button>
    </div>
  );
  if (preview) {
    const { packet, channel } = preview;
    const manual = channel === "manual";
    const local = typeof channel !== "string" && channel.builtin;
    const name = channelName(channel);
    return (
      <div className="ad-stack" key="preview">
        <div className="ad-split">
          <button
            type="button"
            className="ad-link"
            onClick={() => {
              setPreview(undefined);
              allow(false);
              paste("");
            }}
          >
            <ChevronLeft size={15} />
            重新选择
          </button>
          <small>本机预览 · 15 分钟内有效</small>
        </div>
        <strong>{name}</strong>
        {typeof channel !== "string" && channel.id === "local" && (
          <small>本机规则助手 · 不调用生成式模型，不解析补充要求。</small>
        )}
        {typeof channel !== "string" && (
          <small>
            {channel.transport === "stdio" ? "本机 stdio" : "Streamable HTTP"} · {channel.target} · 参数{" "}
            {channel.input}
          </small>
        )}
        <label>
          本次请求全文
          <textarea readOnly rows={7} value={packet.prompt} onFocus={(e) => e.currentTarget.select()} />
        </label>
        {manual ? (
          <>
            <button
              className="ad-link"
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(packet.prompt);
                  message.success("已复制，请粘贴到信任的对话");
                } catch {
                  message.warning("请手动选中并复制请求");
                }
              }}
            >
              <Copy size={15} />
              复制请求
            </button>
            <label>
              已有对话的回复
              <textarea
                rows={4}
                maxLength={32768}
                value={answer}
                onChange={(e) => paste(e.target.value)}
                placeholder={kind === "ask" ? "粘贴文本回复" : "粘贴完整的 JSON 回复"}
              />
            </label>
          </>
        ) : (
          <label className="ad-check">
            <input type="checkbox" checked={consent} onChange={(e) => allow(e.target.checked)} />
            <span>
              {local
                ? "同意本次由所选本机助手处理以上内容。"
                : "同意将以上请求发送给 " + name + "，可能由外部服务处理并产生费用。"}
            </span>
          </label>
        )}
        {processing && !manual && <small role="status">已有任务正在运行，完成后可发送本次请求。</small>}
        <div className="ad-actions">
          <button onClick={close}>取消</button>
          <button
            className="ad-accept"
            disabled={manual ? !answer.trim() : !consent || processing}
            onClick={send}
          >
            <Send size={15} />
            {manual ? "校验答复" : "确认发送"}
          </button>
        </div>
      </div>
    );
  }
  return (
    <div className="ad-stack">
      <div role="group" aria-label="任务类型" className="ad-tabs" data-kind={kind}>
        {(Object.keys(modes) as Kind[]).map((key) => {
          const Icon = icons[key];
          return (
            <button
              type="button"
              key={key}
              aria-pressed={kind === key}
              disabled={busy}
              onClick={() => switchKind(key)}
            >
              <Icon size={16} />
              {modes[key]}
            </button>
          );
        })}
      </div>
      <fieldset key={kind} disabled={busy}>
        {kind === "plan" ? (
          <PlanFields key={reload} task={task} update={update} />
        ) : (
          <>
            <label>
              <span className="ad-split">
                {labels[kind]}
                <small>
                  {length} / {limit}
                </small>
              </span>
              <textarea
                rows={5}
                value={task.text ?? ""}
                autoFocus
                placeholder={tips[kind]}
                onChange={(e) => update({ text: e.target.value })}
              />
            </label>
            {kind === "review" && task.readFact && (
              <button
                type="button"
                className="ad-link"
                disabled={!!task.text}
                onClick={() => update({ text: task.readFact?.() })}
              >
                带入「事实与结果」前 3500 字
              </button>
            )}
            {length > limit && (
              <div role="alert">
                内容超过 {limit} 字，请精简后预览。
                <button
                  type="button"
                  className="ad-link"
                  onClick={() =>
                    update({
                      text: Array.from(task.text ?? "")
                        .slice(0, limit)
                        .join(""),
                    })
                  }
                >
                  仅保留前 {limit} 字
                </button>
              </div>
            )}
            {kind === "inbox" && (
              <label className="ad-inline">
                材料日期（可选）
                <input type="date" value={task.day ?? ""} onChange={(e) => update({ day: e.target.value })} />
              </label>
            )}
          </>
        )}
        {kind !== "inbox" && (
          <label>
            补充要求（可选）
            <input
              type="text"
              value={task.instruction ?? ""}
              maxLength={300}
              placeholder={kind === "plan" ? "例如，上午优先处理第 2 项" : "可以指定目标、结构或重点"}
              onChange={(e) => update({ instruction: e.target.value })}
            />
          </label>
        )}
        <div className="ad-inline ad-connection">
          <label>
            处理方式
            <select
              aria-label="选择 Agent"
              value={
                selection === "manual" || isDirectAgent(selection) || selection === "cli"
                  ? selection
                  : agent
                    ? "mcp-" + agent.id
                    : ""
              }
              onChange={(e) => choose(e.target.value)}
            >
              <option value="" disabled>
                选择连接
              </option>
              {connections.map((c) => (
                <option key={c.id} value={"mcp-" + c.id}>
                  {c.name} · MCP
                </option>
              ))}
              <option value="manual">已有对话 · 手动回填</option>
              {demo === false && (
                <>
                  <option value="local-codex">Codex · 本机配置</option>
                  <option value="zcode">ZCode CLI · 本机配置</option>
                  {kind !== "ask" && <option value="cli">Codex CLI · OpenAI（已登录时）</option>}
                </>
              )}
            </select>
          </label>
          <button className="ad-link" type="button" onClick={() => manage(true)}>
            <Settings2 size={16} />
            连接管理
          </button>
        </div>
        {directory.data && !channel && <small>没有匹配的连接，请重新选择或使用手动回填。</small>}
        {directory.error && problem("连接列表读取失败。可选手动回填。")}
        {cliChannel && (cliStatus?.ready
          ? <small>{cliStatus.message}</small>
          : cliStatus || cli?.error
            ? problem(cliStatus?.message ?? cli?.error ?? "无法检查连接。")
            : <small role="status">正在检查本机连接…</small>)}
        {agent?.id === "local" ? (
          <div className="ad-hint">
            <small>
              {kind === "ask"
                ? "本机规则助手只做摘录和行动识别。问答或拆解请切换到已连接的模型。"
                : "本机规则助手不使用模型，不解析补充要求。需按指令推理时可切换模型。"}
            </small>
            {qwen && (
              <button type="button" className="ad-link" onClick={() => choose("mcp-" + qwen.id)}>
                本次改用 Qwen3
              </button>
            )}
          </div>
        ) : (
          agent && (
            <small>
              {agent.id === "qwen"
                ? "Qwen3 在本机推理，首次加载可能较慢。完整请求含格式和指令，最多 22,000 字节。中文材料建议控制在约 6,500 字以内。"
                : "仅发送本次选择的材料，请确认信任该服务。"}{" "}
            </small>
          )
        )}
      </fieldset>
      <Modal
        open={settings}
        title="连接管理"
        centered
        destroyOnHidden
        width={760}
        mask={{ closable: false }}
        onCancel={() => manage(false)}
        styles={{ body: { maxHeight: "68dvh", overflow: "auto" } }}
        footer={<Button onClick={() => manage(false)}>返回请求</Button>}
      >
        <div className="agent-inbox">
          <Connections demo={demo !== false} onChooseDirect={(via) => { choose(via); manage(false); }} />
        </div>
      </Modal>
      {notice && problem(notice)}
      <div className="ad-actions">
        <small>
          {quick && channel
            ? processing
              ? "已有任务正在运行，完成后可发送。"
              : offline
                ? "本机处理。应用建议仍需你确认。"
                : `将发送给 ${channelName(channel)}，可能由外部模型处理并产生费用。`
            : channel === "manual" ? "先预览，再复制到已有对话。" : "先预览，再确认发送。"}
        </small>
        <button
          type="button"
          className="ad-accept"
          onClick={prepare}
          disabled={
            !channel ||
            !valid ||
            busy ||
            (quick && processing) ||
            (!!cliChannel && !cliStatus?.ready)
          }
        >
          {busy ? "准备中…" : quick ? "发送请求" : "预览请求"}
          {quick ? <Send size={16} /> : <ArrowRight size={16} />}
        </button>
      </div>
    </div>
  );
}

export function AssistantDialog() {
  const { dialog, runs } = useAgentState();
  const [closing, close] = useState<number>();
  const [selected, choose] = useState<{ key: number; kind: Kind }>();
  if (!dialog) return null;
  const run = runs.find((r) => r.id === dialog.runId);
  const dismiss = () => close(dialog.key);
  const initial = dialog.input?.kind ?? "ask";
  const title = run
    ? modes[run.task.kind]
    : selected?.key === dialog.key && selected.kind !== initial
      ? modes[selected.kind]
      : (dialog.input?.title ?? (initial === "ask" ? "问 Agent" : modes[initial]));
  return (
    <Modal
      closable={!run?.submitting}
      keyboard={!run?.submitting}
      open={closing !== dialog.key}
      centered
      width={592}
      zIndex={1150}
      className="assistant-dialog ad-glass"
      mask={{ closable: false }}
      destroyOnHidden
      title={
        <span className="ad-head">
          <Bot size={20} />
          {title}
        </span>
      }
      footer={null}
      onCancel={dismiss}
      afterClose={() => {
        if (closing === dialog.key) hideAgent();
      }}
    >
      {run ? (
        <AgentResult key={dialog.key} run={run} close={dismiss} />
      ) : (
        <Compose
          key={dialog.key}
          input={dialog.input ?? {}}
          via={dialog.via}
          manualRetry={dialog.manualRetry}
          onKind={(kind) => choose({ key: dialog.key, kind })}
          close={dismiss}
        />
      )}
    </Modal>
  );
}
