import { act, useEffect, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { AssistantDialog } from "./AssistantDialog";
import { Connections } from "./Connections";
import { Runs } from "./Runs";
import {
  askAgent,
  beginRun,
  buildRequest,
  cancelRun,
  forgetRun,
  getAgentPlan,
  hideAgent,
  inspectRun,
  setAutoConfirm,
  setDefaultDirectAgent,
  useAgentState,
  useAssistant,
  type Connection,
  type Directory,
  type Run,
} from "./assistant";

vi.mock("../context", () => ({
  useWorkbench: () => ({ demo: false, refresh: vi.fn(), message: { success: vi.fn(), warning: vi.fn() } }),
}));
vi.mock("antd", async (original) => {
  const antd = await original<typeof import("antd")>();
  return {
    ...antd,
    Modal: ({
      open,
      title,
      children,
      afterClose,
      footer,
    }: {
      open: boolean;
      title: ReactNode;
      children: ReactNode;
      afterClose?: () => void;
      footer?: ReactNode;
    }) => {
      useEffect(() => {
        if (!open) afterClose?.();
      }, [open]);
      return open ? (
        <section role="dialog">
          {title}
          {children}
          {footer}
        </section>
      ) : null;
    },
  };
});

const local: Connection = {
  id: "local",
  revision: "rev1",
  name: "本机助手",
  target: "personal",
  tool: "assist",
  input: "prompt",
  builtin: true,
  enabled: true,
  transport: "stdio",
  kinds: ["ask", "plan", "review", "inbox"],
};
const remote: Connection = {
  ...local,
  id: "second",
  builtin: false,
  name: "第二个连接",
  transport: "http",
  target: "https://example.org/mcp",
  revision: "rev2",
  kinds: ["ask"],
};
const directory: Directory = {
  connections: [
    local,
    { ...local, id: "qwen", name: "本机 Qwen3", target: "qwen", revision: "qrev" },
    remote,
    { ...remote, id: "disabled", name: "已停用", enabled: false },
  ],
  defaultId: "local",
  localServers: ["personal", "registered"],
  command: "/test folder/wb",
  registry: "/test/mcp-servers.json",
};
const packet = { ticket: "signed-for-this-request", prompt: "预览文本" };
let runs: Run[] = [];
let topbar: ReturnType<typeof useAssistant>;
let root: ReturnType<typeof createRoot>;
let host: HTMLElement;
let runResult: () => Promise<Response>;
let manualResult: () => Response;
const calls = vi.fn();

function TestContents() {
  runs = useAgentState().runs;
  topbar = useAssistant();
  return (
    <>
      <AssistantDialog />
      <Runs />
    </>
  );
}

beforeEach(async () => {
  localStorage.clear();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  runResult = async () => Response.json({ text: "已整理" });
  manualResult = () => Response.json({ text: "已校验" });
  vi.stubGlobal("fetch", async (path: string, init: RequestInit = {}) => {
    const body = init.body ? JSON.parse(String(init.body)) : undefined;
    calls(path, body);
    if (path === "/api/advisor/connections/") return Response.json(directory);
    if (path === "/api/advisor/status/") return Response.json({
      ready: false,
      message: "OpenAI 未登录",
      localCodex: { ready: true, message: "Codex 可用" },
      zcode: { ready: true, message: "ZCode 可用" },
    });
    if (path === "/api/advisor/prepare/") return Response.json(packet);
    if (path === "/api/advisor/run/") return runResult();
    if (path === "/api/advisor/cancel/") return Response.json({ cancelled: true });
    if (path === "/api/advisor/receive/") return manualResult();
    if (path === "/api/advisor/discover/")
      return Response.json({
        tools: [
          { name: "assist", description: "整理文本", inputs: ["prompt"] },
          { name: "other", inputs: [] },
        ],
      });
    if (path === "/api/agent/proposals/") return Response.json({ id: 9, requestId: body.requestId });
    if (path === "/api/planning/")
      return Response.json({
        today: "2026-07-14",
        revision: "version",
        days: [{ date: "2026-07-14" }],
        tasks: [
          { id: 1, title: "不应附上", priority: "high", minutes: 30 },
          { id: 2, title: "未估时", priority: "low", minutes: null },
        ],
      });
    throw Error(path);
  });
  history.replaceState(null, "", "#/agent");
  host = document.createElement("div");
  root = createRoot(host);
  await act(async () => root.render(<TestContents />));
});
afterEach(async () => {
  await act(async () => {
    for (const run of runs) {
      cancelRun(run.id);
      forgetRun(run.id);
    }
    hideAgent();
    root.unmount();
  });
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

function button(label: string) {
  const elem = Array.from(host.querySelectorAll("button")).find(
    (item) => item.textContent.replaceAll(" ", "") === label.replaceAll(" ", ""),
  );
  if (!elem) throw Error("找不到按钮 " + label);
  return elem;
}
async function click(text: string) {
  await act(async () => button(text).click());
}
async function setValue(selector: string, value: string) {
  const elem = host.querySelector<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>(selector)!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(elem), "value")!.set!.call(elem, value);
    elem.dispatchEvent(new Event(elem.tagName === "SELECT" ? "change" : "input", { bubbles: true }));
  });
}
async function confirm() {
  expect(button("确认发送").disabled).toBe(true);
  await act(async () => host.querySelector<HTMLInputElement>(".ad-check input")!.click());
  await click("确认发送");
}
test("默认 MCP 不探测 CLI，预览绑定所选连接，回复不自动保存", async () => {
  setAutoConfirm(false);
  await act(async () => askAgent({ text: "允许发送", taskId: 111, source: "不发送", title: "入口名称" }));
  expect(host.querySelector("select")!.textContent).not.toContain("已停用");
  await setValue("select", "mcp-second");
  await click("预览请求");
  expect(calls.mock.calls).toEqual([
    ["/api/advisor/connections/", undefined],
    [
      "/api/advisor/prepare/",
      { kind: "ask", excerpt: "允许发送", connectionId: "second", connectionRevision: "rev2" },
    ],
  ]);
  expect(host.textContent).toContain(remote.target);
  await confirm();
  expect(calls).toHaveBeenCalledTimes(3);
  expect(calls).toHaveBeenLastCalledWith("/api/advisor/run/", {
    ...packet,
    consent: true,
    connectionId: "second",
    revision: "rev2",
  });
  expect(topbar.status).toBe("ready");
  expect(host.textContent).toContain("已整理");
  expect(host.textContent).toContain("模型可能出错，数字与结论请核对原文");
  expect(host.textContent).not.toContain(packet.ticket);
  await click("已阅");
  expect(topbar.status).toBe("done");
  expect(host.textContent).not.toContain("已整理");
});
test("规则助手明确能力，临时切换 Qwen3 与更换任务均不改默认配置", async () => {
  setAutoConfirm(false);
  await act(async () => askAgent({ text: "拆解这项工作" }));
  expect(host.textContent).toContain("本机规则助手只做摘录");
  await click("本次改用 Qwen3");
  await click("提炼方法");
  expect(host.querySelector("select")?.value).toBe("mcp-qwen");
  await click("预览请求");
  expect(calls).toHaveBeenLastCalledWith("/api/advisor/prepare/", {
    kind: "review",
    excerpt: "拆解这项工作",
    connectionId: "qwen",
    connectionRevision: "qrev",
  });
  expect(calls).toHaveBeenCalledTimes(2);
  await act(async () => askAgent());
  expect(host.querySelector("select")?.value).toBe("mcp-local");
});
test("收起后切页仍可查看，取消丢弃迟到回复，同一票据不重发", async () => {
  let finish!: (value: Response) => void;
  runResult = () =>
    new Promise((resolve) => {
      finish = resolve;
    });
  await act(async () => {
    beginRun({ kind: "ask" }, packet, local);
    expect(beginRun({ kind: "ask" }, packet, local)).toBeUndefined();
  });
  expect(topbar.status).toBe("running");
  await click("收起");
  expect(topbar.visible).toBe(false);
  history.replaceState(null, "", "#/today");
  await act(async () => topbar.open());
  expect(host.querySelector('[role="dialog"]')).not.toBeNull();
  await click("取消任务");
  await act(async () => finish(Response.json({ text: "迟到回复" })));
  expect(calls.mock.calls).toHaveLength(2);
  expect(calls).toHaveBeenLastCalledWith("/api/advisor/cancel/", { ticket: packet.ticket });
  expect(runs[0].status).toBe("cancelled");
  expect(runs[0].result).toBeUndefined();
});
test("手动回填失败可修改原回复，保留原预览，绝不自动切换 MCP", async () => {
  manualResult = () => Response.json({ detail: "请输入回复" }, { status: 400 });
  await act(async () => askAgent({ text: "整理会议" }));
  await setValue("select", "manual");
  await click("预览请求");
  await setValue("textarea:not([readonly])", "第一次回复");
  await click("校验答复");
  expect(topbar.status).toBe("error");
  await click("修改答复");
  expect(host.querySelector<HTMLTextAreaElement>("textarea:not([readonly])")!.value).toBe("第一次回复");
  manualResult = () => Response.json({ text: "第二次回复" });
  await setValue("textarea:not([readonly])", "第二次回复");
  await click("校验答复");
  expect(calls).toHaveBeenLastCalledWith("/api/advisor/receive/", { ...packet, answer: "第二次回复" });
  expect(calls.mock.calls.filter(([path]) => path.endsWith("/run/"))).toHaveLength(0);
  expect(topbar.status).toBe("ready");
});
test("只在点击去核对时提交带原句的提案，重新打开不可重复提交", async () => {
  const quote = "我负责核对口径";
  runResult = async () =>
    Response.json({
      request: "ab12",
      watch: "日期待核",
      tasks: [{ title: "核对口径", quote, dueDate: null }],
    });
  await act(async () => askAgent({ kind: "inbox", text: quote, source: "会议", instruction: "应排除" }));
  expect(host.querySelector("select")!.textContent).not.toContain("第二个连接");
  await click("发送请求");
  expect(calls).toHaveBeenNthCalledWith(2, "/api/advisor/prepare/", {
    kind: "inbox",
    excerpt: quote,
    connectionId: "local",
    connectionRevision: "rev1",
  });
  expect(calls).toHaveBeenCalledTimes(3);
  await click("去核对1项");
  expect(calls).toHaveBeenLastCalledWith("/api/agent/proposals/", {
    source: "收集箱 · 会议",
    requestId: "inbox-ab12",
    actions: [{ kind: "task", title: "核对口径", dueDate: null, notes: "原文依据　" + quote }],
  });
  expect(location.hash).toBe("#/agent?focus=9");
  await act(async () => inspectRun(runs[0].id));
  await click("查看提案");
  expect(calls).toHaveBeenCalledTimes(4);
});
test("排序默认排除无估时待办，不附标题或材料，跳转规划前未执行排程", async () => {
  setAutoConfirm(false);
  runResult = async () => Response.json({ order: [1], reason: "截止日", watch: "风险" });
  await act(async () => askAgent({ kind: "plan", planIds: [1, 2], text: "勿传递" }));
  expect(host.textContent).toContain("不应附上");
  await click("预览请求");
  expect(calls).toHaveBeenLastCalledWith("/api/advisor/prepare/", {
    kind: "plan",
    ids: [1],
    day: "2026-07-14",
    revision: "version",
    connectionId: "local",
    connectionRevision: "rev1",
  });
  await confirm();
  expect(getAgentPlan(runs[0].id)).toEqual({ order: [1], date: "2026-07-14", revision: "version" });
  await click("按建议预览日程");
  expect(location.hash.startsWith("#/plan?week=2026-07-14&pick=1&agentRun=")).toBe(true);
  expect(calls.mock.calls.filter(([path, body]) => path.startsWith("/api/planning/") && body)).toHaveLength(
    0,
  );
});
test("手工登记损坏时显示具体提醒，仍可检测内置服务", async () => {
  directory.registryWarning = "无法读取本机服务登记";
  try {
    await act(async () => root.render(<Connections />));
    expect(host.textContent).toContain(directory.registryWarning);
    expect(host.textContent).toContain(directory.registry);
    await click("检测连接");
    expect(host.textContent).toContain("服务可达 · 工具兼容");
  } finally {
    delete directory.registryWarning;
  }
});
test("演示库只能检测连接，普通库可发现工具和导出只读配置，显式勾选允许提案", async () => {
  await act(async () => root.render(<Connections demo />));
  expect(host.textContent).not.toContain("添加连接");
  expect(host.textContent).not.toContain("复制配置");
  await click("检测连接");
  expect(host.textContent).toContain("服务可达 · 工具兼容");
  expect(calls).toHaveBeenLastCalledWith("/api/advisor/discover/", {
    target: "personal",
    transport: "stdio",
    consent: true,
  });
  await act(async () => root.render(<Connections />));
  const code = () => host.querySelector(".ah-export pre")!.textContent;
  expect(JSON.parse(code()).mcpServers.lab_workbench.args).toEqual(["agent", "mcp", "--read-only"]);
  await click("Codex TOML");
  expect(code()).toContain('command = "/test folder/wb"');
  await act(async () => host.querySelector<HTMLInputElement>(".ah-export input")!.click());
  expect(code()).not.toContain("--read-only");
  await click("添加连接");
  await setValue(".ad-stack input[type=text]", "新 Agent");
  await setValue(".ad-stack input[type=url]", "https://example.org/new");
  expect(button("保存连接").disabled).toBe(true);
  await click("连接并发现工具");
  expect(host.textContent).toContain("other（不兼容）");
  await setValue(".ad-stack fieldset label:nth-of-type(4) select", "assist");
  await click("保存连接");
  expect(calls).toHaveBeenLastCalledWith("/api/advisor/connections/", {
    action: "save",
    connection: {
      name: "新 Agent",
      transport: "http",
      target: "https://example.org/new",
      tool: "assist",
      input: "prompt",
      kinds: ["ask"],
      enabled: true,
    },
  });
});
test("Windows 配置片段保留含空格中文路径、独立参数和默认只读选项", async () => {
  const previous = directory.command;
  const app = "C:\\工作目录\\Personal Workbench\\app";
  directory.command = app + "\\runtime\\python.exe";
  directory.commandArgs = ["-IB", "-X", "utf8", app + "\\agent\\server.py"];
  try {
    await act(async () => root.render(<Connections />));
    const code = () => host.querySelector(".ah-export pre")!.textContent;
    const args = [...directory.commandArgs, "--read-only"];
    expect(JSON.parse(code()).mcpServers.lab_workbench).toEqual({ command: directory.command, args });
    await click("Codex TOML");
    expect(code()).toContain("command = " + JSON.stringify(directory.command));
    expect(code()).toContain("args = " + JSON.stringify(args));
    await act(async () => host.querySelector<HTMLInputElement>(".ah-export input")!.click());
    expect(code()).toContain("args = " + JSON.stringify(directory.commandArgs));
    await click("添加连接");
    await setValue(".ad-stack select", "stdio");
    expect(host.textContent).toContain("C:\\\\Tools\\\\mcp-server.exe");
  } finally {
    directory.command = previous;
    delete directory.commandArgs;
  }
});
test("复盘只经明确选择带入原文，管理连接保留草稿，确认后追加到原编辑器", async () => {
  setAutoConfirm(false);
  const readFact = vi.fn(() => "核查结果");
  const append = vi.fn(() => true);
  runResult = async () => Response.json({ method: "先核口径", watch: "待验证", reason: "依据" });
  await act(async () => askAgent({ kind: "review", readFact, append }));
  expect(readFact).not.toHaveBeenCalled();
  await click("带入「事实与结果」前 3500 字");
  await click("连接管理");
  await click("返回请求");
  expect(host.querySelector("textarea")?.value).toBe("核查结果");
  await click("预览请求");
  await confirm();
  expect(append).not.toHaveBeenCalled();
  await click("带入复盘草稿");
  expect(append).toHaveBeenCalledExactlyOnceWith("先核口径\n适用性核查　待验证");
  expect(location.hash).toBe("#/agent");
});
test("快捷发送默认启用，选定接收方后一次点击发送且不自动保存", async () => {
  await act(async () => askAgent({ text: "合成测试材料" }));
  await setValue("select", "mcp-second");
  expect(host.textContent).toMatch(/将发送给\s*第二个连接/);
  expect(calls.mock.calls).toEqual([["/api/advisor/connections/", undefined]]);
  await click("发送请求");
  expect(calls.mock.calls).toEqual([
    ["/api/advisor/connections/", undefined],
    ["/api/advisor/prepare/", { kind: "ask", excerpt: "合成测试材料", connectionId: "second", connectionRevision: "rev2" }],
    ["/api/advisor/run/", { ...packet, consent: true, connectionId: "second", revision: "rev2" }],
  ]);
  expect(topbar.status).toBe("ready");
});
test("连接中心可发起本机直连任务，本机默认可以撤销，手动选择优先", async () => {
  await act(async () => root.render(<><TestContents /><Connections /></>));
  expect(host.textContent).toContain("Codex 可用");
  expect(host.textContent).toContain("ZCode 可用");
  const use = async (label: string) => {
    const button = host.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`);
    expect(button?.disabled).toBe(false);
    await act(async () => button!.click());
  };
  await use("将 Codex 设为默认 Agent");
  await act(async () => askAgent({ text: "模拟请求" }));
  expect(host.querySelector("select")?.value).toBe("local-codex");
  await use("用ZCode发起任务");
  expect(host.querySelector("select")?.value).toBe("zcode");
  await setValue("select", "mcp-qwen");
  expect(host.querySelector("select")?.value).toBe("mcp-qwen");
  await use("取消默认 Agent Codex");
  await act(async () => askAgent());
  expect(host.querySelector("select")?.value).toBe("mcp-local");
  expect(calls.mock.calls.every(([path]) => !path.endsWith("/run/"))).toBe(true);
});
test("设置里的快捷发送开关即时还原完整预览和确认", async () => {
  setDefaultDirectAgent("local-codex");
  await act(async () => askAgent({ text: "保留草稿" }));
  await click("连接管理");
  await act(async () => host.querySelector<HTMLButtonElement>("[role=switch][aria-label=快捷发送]")!.click());
  await click("返回请求");
  await click("预览请求");
  expect(calls).toHaveBeenLastCalledWith("/api/advisor/prepare/", {
    kind: "ask", excerpt: "保留草稿", channel: "local-codex",
  });
  await confirm();
  expect(calls).toHaveBeenLastCalledWith("/api/advisor/run/", { ...packet, channel: "local-codex", consent: true });
});
test("请求不掺入其他模式数据，越权通道不发出", async () => {
  expect(
    buildRequest({ kind: "review", text: "摘录", day: "2026-05-23", ids: [4], revision: "v" }, "manual"),
  ).toEqual({
    kind: "review",
    excerpt: "摘录",
  });
  expect(beginRun({ kind: "plan" }, packet, remote)).toBeUndefined();
  expect(calls).not.toHaveBeenCalled();
});
