import { Alert, Button, Modal, Popconfirm, Skeleton, Switch } from "antd";
import { ArrowDownLeft, ArrowUpRight, CheckCircle2, Copy, PlugZap, Plus, RefreshCw, Send } from "lucide-react";
import { useRef, useState } from "react";
import { useApi } from "../api";
import { useWorkbench } from "../context";
import {
  askAgent,
  directAgents,
  errorMessage,
  getDirectory,
  getLocalChannels,
  modes,
  setAutoConfirm,
  setDefaultDirectAgent,
  postAdvisor,
  useDefaultDirectAgent,
  useQuickSend,
  type AgentTool,
  type Connection,
  type Directory,
  type DirectAgent,
  type Kind,
} from "./assistant";
import "./assistant.css";

type Entry = Omit<Connection, "id" | "builtin" | "revision"> &
  Partial<Pick<Connection, "id" | "builtin" | "revision">>;
type Action = "enable" | "disable" | "delete" | "default";
const blank: Entry = {
  name: "",
  transport: "http",
  target: "",
  tool: "",
  input: "",
  kinds: ["ask"],
  enabled: true,
};
const discover = ({ target, transport }: Entry) =>
  postAdvisor<{ tools: AgentTool[] }>("discover", { target, transport, consent: true });

function Editor({
  entry,
  directory,
  close,
  saved,
}: {
  entry: Entry;
  directory: Directory;
  close: () => void;
  saved: () => void;
}) {
  const [form, setForm] = useState(entry);
  const [error, fail] = useState("");
  const [tools, setTools] = useState<AgentTool[]>();
  const [busy, wait] = useState<"testing" | "saving">();
  const running = useRef(false);
  const servers = directory.localServers.filter((alias) => alias !== "personal" && alias !== "qwen");
  const windows = directory.command.toLowerCase().endsWith(".exe");
  const example = windows ? "C:\\Tools\\mcp-server.exe" : "/path/to/mcp-server";
  const chosen = tools?.find((t) => t.name === form.tool);
  const changed = entry.target !== form.target || entry.transport !== form.transport;
  const valid = !!(
    form.name.trim() &&
    form.tool &&
    form.input &&
    form.target &&
    form.kinds.length &&
    (tools ? chosen?.inputs.includes(form.input) : entry.id && !changed)
  );
  function update(change: Partial<Entry>) {
    fail("");
    setForm((prev) => ({ ...prev, ...change }));
  }
  function endpoint(transport: Entry["transport"], target = "") {
    setTools(undefined);
    update({ transport, target, tool: "", input: "" });
  }
  async function test() {
    if (!form.target || running.current) return;
    running.current = true;
    fail("");
    wait("testing");
    setTools(undefined);
    try {
      const { tools } = await discover(form);
      setTools(tools);
      if (!tools.some((t) => t.name === form.tool && t.inputs.includes(form.input)))
        update({ tool: "", input: "" });
    } catch (e) {
      fail(errorMessage(e));
    } finally {
      running.current = false;
      wait(undefined);
    }
  }
  async function save() {
    if (!valid || running.current) return;
    running.current = true;
    fail("");
    wait("saving");
    try {
      await postAdvisor("connections", { action: "save", connection: { ...form, name: form.name.trim() } });
      saved();
    } catch (e) {
      fail(errorMessage(e));
    } finally {
      running.current = false;
      wait(undefined);
    }
  }
  return (
    <Modal
      centered
      width={590}
      open
      className="ad-glass"
      footer={null}
      mask={{ closable: false }}
      closable={!busy}
      keyboard={!busy}
      onCancel={close}
      title={
        <span className="ad-head">
          <PlugZap size={20} />
          {entry.id ? "编辑连接" : "添加 MCP 连接"}
        </span>
      }
    >
      <div className="ad-stack">
        <fieldset disabled={!!busy}>
          <label>
            连接名称
            <input
              autoFocus
              type="text"
              placeholder="给 Agent 起个名字"
              value={form.name}
              maxLength={48}
              onChange={(e) => update({ name: e.target.value })}
            />
          </label>
          {entry.builtin ? (
            <small>
              内置连接 · stdio · {entry.target} · {entry.tool}({entry.input})
            </small>
          ) : (
            <>
              <label>
                接入方式
                <select
                  value={form.transport}
                  onChange={(e) => endpoint(e.target.value === "http" ? "http" : "stdio")}
                >
                  <option value="http">Streamable HTTP</option>
                  <option value="stdio">本机 stdio</option>
                </select>
              </label>
              {form.transport === "http" ? (
                <>
                  <label>
                    MCP 服务地址
                    <input
                      type="url"
                      maxLength={512}
                      value={form.target}
                      placeholder="https://example.org/mcp"
                      onChange={(e) => endpoint("http", e.target.value)}
                    />
                  </label>
                  <small>
                    使用 HTTPS 或本机回环 HTTP。无需登录的服务适用。请勿填写密钥、账号、查询参数或片段。
                  </small>
                </>
              ) : (
                <>
                  {directory.registryWarning && <p role="alert">{directory.registryWarning}</p>}
                  <label>
                    已登记的本机服务
                    <select
                      disabled={!servers.length}
                      value={form.target}
                      onChange={(e) => endpoint("stdio", e.target.value)}
                    >
                      <option value="" disabled>
                        {servers.length ? "请选择服务" : "请先登记本机服务"}
                      </option>
                      {servers.map((s) => (
                        <option value={s} key={s}>
                          {s}
                        </option>
                      ))}
                    </select>
                  </label>
                  <details open={!servers.length}>
                    <summary>如何登记本机服务</summary>
                    <p>
                      只登记可信任的程序。手动将别名、程序绝对路径和参数合并到以下文件。不要放入凭据，也不要开放他人写权限。完成后关闭此窗，刷新连接列表。
                    </p>
                    {windows && <p>使用 .exe 程序的完整路径，按示例写双反斜杠，以 UTF-8 保存。</p>}
                    <pre>{directory.registry}</pre>
                    <pre>{JSON.stringify({ "my-agent": { command: example, args: [] } }, null, 2)}</pre>
                  </details>
                </>
              )}
              <div className="ad-inline">
                <button type="button" disabled={!form.target.trim()} onClick={test}>
                  {busy === "testing" ? "正在发现…" : "连接并发现工具"}
                </button>
                <small>访问上述服务，只读取工具列表。</small>
              </div>
              {tools ? (
                <>
                  <small role="status">
                    服务可达 · 共 {tools.length} 个工具，{tools.filter((t) => t.inputs.length).length}{" "}
                    个支持单个文本参数
                  </small>
                  <label>
                    推理工具
                    <select
                      value={form.tool}
                      onChange={(e) => {
                        const tool = tools.find((t) => t.name === e.target.value);
                        update({ tool: tool?.name ?? "", input: tool?.inputs[0] ?? "" });
                      }}
                    >
                      <option value="" disabled>
                        选择支持单个文本参数的推理工具
                      </option>
                      {tools.map((t) => (
                        <option key={t.name} value={t.name} disabled={!t.inputs.length}>
                          {t.name}
                          {!t.inputs.length ? "（不兼容）" : ""}
                        </option>
                      ))}
                    </select>
                  </label>
                  {chosen && (
                    <>
                      <small>{chosen.description}</small>
                      <label>
                        请求参数
                        <select value={form.input} onChange={(e) => update({ input: e.target.value })}>
                          {chosen.inputs.map((i) => (
                            <option key={i} value={i}>
                              {i}
                            </option>
                          ))}
                        </select>
                      </label>
                    </>
                  )}
                </>
              ) : (
                form.tool && (
                  <small>
                    当前工具 · {form.tool}({form.input})
                  </small>
                )
              )}
            </>
          )}
          <div>允许使用</div>
          <div className="ad-grants">
            {(Object.keys(modes) as Kind[]).map((k) => (
              <label key={k} className="ad-check">
                <input
                  type="checkbox"
                  checked={form.kinds.includes(k)}
                  onChange={(e) =>
                    update({
                      kinds: e.target.checked ? [...form.kinds, k] : form.kinds.filter((item) => item !== k),
                    })
                  }
                />
                {modes[k]}
              </label>
            ))}
          </div>
          <label className="ad-check">
            <input
              type="checkbox"
              checked={form.enabled}
              onChange={(e) => update({ enabled: e.target.checked })}
            />
            启用连接
          </label>
        </fieldset>
        {error && <p role="alert">{error}</p>}
        <div className="ad-actions">
          <button type="button" onClick={close} disabled={!!busy}>
            取消
          </button>
          <button className="ad-accept" type="button" disabled={!valid || !!busy} onClick={save}>
            {busy === "saving" ? "保存中…" : "保存连接"}
          </button>
        </div>
      </div>
    </Modal>
  );
}

// 工具发现只说明形状兼容；实测需要另外确认，不发送用户材料。
function Check({ row }: { row: Connection }) {
  const [busy, wait] = useState<"discover" | "verify">();
  const [compatible, setCompatible] = useState<boolean>();
  const [error, fail] = useState("");
  const [verified, setVerified] = useState(false);
  const running = useRef(false);
  async function run(kind: "discover" | "verify") {
    if (running.current) return;
    running.current = true;
    wait(kind);
    fail("");
    setVerified(false);
    try {
      if (kind === "discover") {
        setCompatible(undefined);
        const { tools } = await discover(row);
        setCompatible(tools.some((t) => t.name === row.tool && t.inputs.includes(row.input)));
      } else {
        const result = await postAdvisor<{ verified: boolean }>("verify", {
          id: row.id,
          revision: row.revision,
          consent: true,
        });
        setVerified(result.verified);
      }
    } catch (e) {
      fail(errorMessage(e));
    } finally {
      running.current = false;
      wait(undefined);
    }
  }
  return (
    <div className="ah-check">
      <Button disabled={!!busy} loading={busy === "discover"} onClick={() => void run("discover")}>
        检测连接
      </Button>
      {compatible !== undefined && (
        <small role="status">服务可达 · {compatible ? "工具兼容" : "工具或参数不兼容"}</small>
      )}
      {compatible && (
        <Popconfirm
          title={"验证 " + row.name + " 的回复？"}
          description={
            <span>
              仅发送固定测试文字，要求回复 WORKBENCH_OK。
              <br />
              不含工作材料，可能产生费用。
            </span>
          }
          okText="发送测试"
          cancelText="取消"
          onConfirm={() => void run("verify")}
        >
          <Button disabled={!!busy} loading={busy === "verify"}>
            验证回复
          </Button>
        </Popconfirm>
      )}
      {verified && (
        <span role="status" className="ah-ok">
          <CheckCircle2 size={15} />
          固定回复通过
        </span>
      )}
      {error && (
        <small className="ah-error" role="alert">
          {error}
        </small>
      )}
    </div>
  );
}

function ExportConfig({ command, commandArgs = ["agent", "mcp"] }: Pick<Directory, "command" | "commandArgs">) {
  const { message } = useWorkbench();
  const [allow, permit] = useState(false);
  const [toml, useToml] = useState(false);
  const args = allow ? commandArgs : [...commandArgs, "--read-only"];
  const code = toml
    ? [
        "[mcp_servers.lab_workbench]",
        "command = " + JSON.stringify(command),
        "args = " + JSON.stringify(args),
        "startup_timeout_sec = 20",
        "tool_timeout_sec = 40",
      ].join("\n")
    : JSON.stringify({ mcpServers: { lab_workbench: { command, args } } }, null, 2);
  async function copy() {
    try {
      await navigator.clipboard.writeText(code);
      message.success("已复制配置片段，未改动本机设置");
    } catch {
      message.warning("无法访问剪贴板，请选中配置文字复制。");
    }
  }
  return (
    <details className="ah-export">
      <summary>
        <ArrowDownLeft size={19} />
        让外部 Agent 访问工作台
      </summary>
      <p>
        把 stdio 配置合并到可信客户端的当前项目，重启客户端并检查 wb_today 等工具。Codex 使用项目内
        .codex/config.toml，已有同名配置请核对后合并。
      </p>
      <small>
        仅生成片段，不改动现有权限。连接会读取日常库，工具返回内容可能进入当前模型。默认片段为只读，允许提案后也需本人逐项审批。
      </small>
      <div className="proposal-line">
        <div className="proposal-switch" role="group" aria-label="配置格式">
          <button aria-pressed={!toml} onClick={() => useToml(false)}>
            通用 JSON
          </button>
          <button aria-pressed={toml} onClick={() => useToml(true)}>
            Codex TOML
          </button>
        </div>
        <label>
          <input type="checkbox" checked={allow} onChange={(e) => permit(e.target.checked)} />
          允许提交提案
        </label>
        <Button icon={<Copy size={15} />} onClick={copy}>
          复制配置
        </Button>
      </div>
      <pre>{code}</pre>
    </details>
  );
}

function DirectAgents({ onChoose }: { onChoose?: (via: DirectAgent) => void }) {
  const { message } = useWorkbench();
  const [checks, refresh] = useState(0);
  const { data, error } = useApi(getLocalChannels, [checks]);
  const current = useDefaultDirectAgent();
  const quick = useQuickSend();
  return (
    <section className="ah-item ah-direct" aria-label="本机直连 Agent">
      <div className="proposal-line">
        <div>
          <strong>本机直连 Agent</strong>
          <small>无需填写 MCP 地址。调用本机程序，推理由各程序配置的模型服务处理。</small>
        </div>
        <Button icon={<RefreshCw size={14} />} onClick={() => refresh((n) => n + 1)}>
          重新检测
        </Button>
      </div>
      <div className="ah-direct-grid">
        {(Object.keys(directAgents) as DirectAgent[]).map((key) => {
          const agent = directAgents[key];
          const state = data?.[agent.status];
          const selected = current === key;
          return (
            <article className="ah-direct-card" aria-label={agent.name} key={key}>
              <strong>
                {agent.name}
                {selected && <span className="ah-chip">默认</span>}
              </strong>
              <small>
                {state?.message ?? (error ? "暂时无法读取状态。" : "正在检测本机配置…")}
              </small>
              <div className="proposal-tools">
                <Button
                  icon={<Send size={14} />}
                  disabled={!state?.ready}
                  onClick={() => onChoose ? onChoose(key) : askAgent({}, key)}
                  aria-label={`${onChoose ? "选用" : "用"}${agent.short}${onChoose ? "处理本次任务" : "发起任务"}`}
                >
                  {onChoose ? "本次选用" : "发起任务"}
                </Button>
                <Button
                  disabled={!selected && !state?.ready}
                  onClick={() => {
                    if (!setDefaultDirectAgent(selected ? null : key)) {
                      message.warning("浏览器暂时无法保存默认 Agent。");
                    }
                  }}
                  aria-label={selected ? `取消默认 Agent ${agent.short}` : `将 ${agent.short} 设为默认 Agent`}
                >
                  {selected ? "取消默认" : "设为默认"}
                </Button>
              </div>
            </article>
          );
        })}
      </div>
      <div className="ah-send-pref proposal-line">
        <div>
          <strong>快捷发送</strong>
          <small>点击发送请求即交给所选 Agent。关闭后先预览再确认。应用建议和写入记录仍需核对。</small>
        </div>
        <Switch
          checked={quick}
          onChange={(checked) => {
            if (!setAutoConfirm(checked)) message.warning("浏览器暂时无法保存发送偏好。");
          }}
          aria-label="快捷发送"
        />
      </div>
    </section>
  );
}

export function Connections({ demo, onChooseDirect }: { demo?: boolean; onChooseDirect?: (via: DirectAgent) => void }) {
  const { refresh, message } = useWorkbench();
  const { data, error } = useApi(getDirectory);
  const [entry, edit] = useState<Entry>();
  const [busy, wait] = useState(false);
  const [problem, fail] = useState("");
  const directDefault = useDefaultDirectAgent();
  const running = useRef(false);
  async function change(row: Connection, action: Action) {
    if (running.current || demo) return;
    running.current = true;
    wait(true);
    fail("");
    try {
      await postAdvisor("connections", { action, id: row.id, revision: row.revision });
      if (action === "default" && directDefault && !setDefaultDirectAgent(null)) {
        message.warning("已保存 MCP 默认连接，但浏览器暂时无法清除本机直连偏好。");
      }
      refresh();
    } catch (e) {
      fail(errorMessage(e));
    } finally {
      running.current = false;
      wait(false);
    }
  }
  if (error) return <Alert type="error" title={error} action={<Button onClick={refresh}>重新读取</Button>} />;
  if (!data) return <Skeleton active />;
  return (
    <section className="ah-panel" aria-label="连接管理">
      <div className="proposal-line">
        <div>
          <h2>
            <ArrowUpRight size={19} />
            工作台调用 Agent
          </h2>
          <small>
            {demo
              ? "演示库可检测并使用内置连接，不能保存配置。"
              : "选择已安装的本机 Agent，也可以接入提供推理工具的 MCP 服务。"}
          </small>
        </div>
        {!demo && (
          <Button disabled={busy} type="primary" icon={<Plus size={15} />} onClick={() => edit(blank)}>
            添加连接
          </Button>
        )}
      </div>
      {!demo && <DirectAgents onChoose={onChooseDirect} />}
      {data.registryWarning && !demo && (
        <Alert
          type="warning"
          title={data.registryWarning}
          description={data.registry}
          action={<Button onClick={refresh}>重新读取</Button>}
        />
      )}
      {problem && (
        <Alert
          type="error"
          title={problem}
          action={
            <Button icon={<RefreshCw size={15} />} onClick={refresh}>
              刷新
            </Button>
          }
        />
      )}
      {data.connections.map((row) => (
        <article key={row.id + row.revision} className="ah-item">
          <div className="proposal-line">
            <strong>
              {row.name}
              {row.id === data.defaultId && !directDefault && <span className="ah-chip">默认</span>}
              {!row.enabled && <span className="ah-chip off">已停用</span>}
            </strong>
            <div className="proposal-tools">
              {!demo && (
                <>
                  {row.enabled && (directDefault || row.id !== data.defaultId) && (
                    <Button disabled={busy} onClick={() => void change(row, "default")}>
                      设为默认
                    </Button>
                  )}
                  <Button disabled={busy} onClick={() => edit(row)}>
                    编辑
                  </Button>
                  <Button
                    disabled={busy}
                    onClick={() => void change(row, row.enabled ? "disable" : "enable")}
                  >
                    {row.enabled ? "停用" : "启用"}
                  </Button>
                  {!row.builtin && (
                    <Popconfirm
                      title={"删除连接「" + row.name + "」？"}
                      description="仅移除本机连接配置，已有提案不变。"
                      okText="删除连接"
                      cancelText="取消"
                      onConfirm={() => void change(row, "delete")}
                    >
                      <Button danger disabled={busy}>
                        删除
                      </Button>
                    </Popconfirm>
                  )}
                </>
              )}
            </div>
          </div>
          <small>
            {row.id === "local"
              ? "内置规则助手 · 结构化整理"
              : row.id === "qwen"
                ? "本机模型 · 首次加载可能较慢"
                : row.transport === "http"
                  ? "Streamable HTTP"
                  : "本机 stdio"}
            {" · " + row.target + " · " + row.tool + "(" + row.input + ")"}
          </small>
          <small>已授权　{row.kinds.map((k) => modes[k]).join(" · ")}</small>
          {row.enabled && <Check row={row} />}
        </article>
      ))}
      <small>检测连接只读取工具清单。固定回复通过仅表示测试文本已成功往返，无法保证其他任务的结果。</small>
      {!demo && <ExportConfig command={data.command} commandArgs={data.commandArgs} />}
      {!demo && entry && (
        <Editor
          entry={entry}
          directory={data}
          close={() => edit(undefined)}
          saved={() => {
            edit(undefined);
            refresh();
            message.success("已保存连接");
          }}
        />
      )}
    </section>
  );
}
