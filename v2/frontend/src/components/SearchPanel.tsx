import { Input, Modal, type InputRef } from "antd";
import {
  ArrowUpRight,
  Command,
  FolderPlus,
  ListPlus,
  NotebookPen,
  Plus,
  Search,
  Timer,
  type LucideIcon,
} from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { maxMinutes, validMinutes } from "../focus/clock";
import { openFocus } from "../focus/launch";
import { api } from "../api";
import { describeDay } from "../format";
import { navigate } from "../router";
import type { SearchResults } from "../types";
import "./searchPanel.css";
import { askAgent } from "../agent/assistant";

type Props = {
  initial?: string;
  onClose: () => void;
  onCapture: (action: "task" | "matter" | "focus" | "batch") => void;
};

type Row = {
  group: string;
  title: string;
  run: () => void;
  shortcut?: string;
  number?: number;
  snippet?: string;
  icon?: LucideIcon;
};

const scopes = ["全部", "命令", "记录"] as const;
type Scope = (typeof scopes)[number];

const pages = [
  ["今日", "/today", "首页 今天"],
  ["收集箱", "/inbox", "消息 收件箱"],
  ["Agent 中心", "/agent", "智能体协作 MCP 待审批 提案 确认写入 回执"],
  ["管理 MCP 连接", "/agent?view=connections", "接入智能体 模型配置 Agent"],
  ["规划", "/plan", "日程 排程"],
  ["决策与跟进", "/attention", "等待反馈"],
  ["收工回顾", "/reflect", "日结 周复盘 月复盘"],
  ["全部待办", "/tasks", "任务管理 待办与事项"],
  ["项目管理", "/projects", "协作交付 责任人 责任方 协作单元 逾期 待核对 催交"],
  ["项目列表", "/projects?view=active", "里程碑 交付物 项目阶段 收藏"],
  ["人员与群组", "/projects?view=directory", "通讯录 责任方名录 责任人 协作单元 人员配置 创建群组 删除 恢复"],
  ["新建交付清单", "/projects?create=delivery", "交办 下发 责任人 协作单元"],
  ["看板与月历", "/board", "日历 执行日 筛选"],
  ["工作领域", "/matters", "我的事项 事项分类"],
  ["工作线", "/worklines", "领域进展"],
  ["周期目标", "/goals", "周目标"],
  ["会议", "/meetings", "例会"],
  ["工作模板", "/templates", ""],
  ["私人复盘", "/review", "案例"],
  ["笔记引用", "/knowledge", "知识"],
  ["时间投入", "/effort", "工时"],
  ["工作日志", "/logs", ""],
  ["回收站与备份", "/safety", "数据保护 误删 恢复 找回 校验 快照"],
  ["风险与提醒", "/today?check=1", "遗漏检查 跨领域阻塞 执行日 漏事 决议 跟进 可选建议"],
  ["阶段汇报", "/digest", "月报 季报 年报 专题 汇报素材 汇报核查 成果档案"],
  ["汇报与成果", "/report", "周报"],
];

function commands(query: string, onCapture: Props["onCapture"], minutes?: number): Row[] {
  const actions = [
    ["新建待办", "task", "T", "新增任务", Plus],
    ["新建工作领域", "matter", "", "新建事项 新增事项 新建领域", FolderPlus],
    ["记日志", "focus", "N", "新建日志", NotebookPen],
    ["批量录入", "batch", "B", "批量待办", ListPlus],
  ] as const;
  const match = (name: string, alias: string) =>
    name.includes(query) || alias.toLowerCase().includes(query.toLowerCase());
  return [
    ...actions
      .filter(([name, , , alias]) => match(name, alias))
      .map(([title, action, shortcut, , icon]) => ({
        group: "快速操作",
        title,
        shortcut,
        icon,
        run: () => onCapture(action),
      })),
    ...(match("专注模式", "计时 番茄钟 focus") || (minutes !== undefined && validMinutes(minutes))
      ? [
          {
            group: "快速操作",
            title: minutes ? "专注 " + minutes + " 分钟" : "专注模式",
            shortcut: minutes ? undefined : "F",
            icon: Timer,
            snippet: minutes ? "打开计时设置，确认后开始" : "输入「专注 30」可预设时长",
            run: () => requestAnimationFrame(() => openFocus(undefined, minutes)),
          },
        ]
      : []),
    ...(match("问 Agent", "调用智能体 问助手")
      ? [{ group: "快速操作", title: "问 Agent", icon: Command, run: () => askAgent() }]
      : []),
    ...pages
      .filter(([name, , alias]) => match(name, alias))
      .map(([title, path]) => ({
        group: "前往",
        title,
        icon: ArrowUpRight,
        run: () => navigate(path),
      })),
  ];
}

/** 搜索结果里的日志摘要：去掉 Markdown 符号，压成一行。 */
function plainSnippet(content: string): string {
  return content
    .replace(/[`*_>#~]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 44);
}

const destinations = {
  project: ["项目", "/projects"],
  milestone: ["里程碑", "/projects"],
  goal: ["周期目标", "/goals"],
  meeting: ["会议", "/meetings"],
  follow: ["决策与跟进", "/attention"],
  outcome: ["成果", "/tasks"],
} as const;

function resultRows(results: SearchResults): Row[] {
  return [
    ...results.matters.map((m) => ({
      group: "工作领域",
      number: m.number,
      title: m.title,
      snippet: m.nextStep,
      run: () => navigate("/matters/" + m.id),
    })),
    ...results.tasks.map((t) => ({
      group: "待办",
      number: t.number,
      title: t.title,
      snippet: [t.dueDate && "截止 " + t.dueDate, t.matter && "#" + t.matter.number + " " + t.matter.title]
        .filter(Boolean)
        .join(" · "),
      run: () => navigate("/tasks", { filter: "all", focus: t.id, highlight: t.id }),
    })),
    ...(results.related ?? []).map((item) => ({
      group: destinations[item.kind][0],
      title: item.title,
      number: item.kind === "milestone" ? undefined : item.id,
      snippet: item.hint,
      run: () =>
        navigate(destinations[item.kind][1], { focus: item.id, view: item.closed ? "history" : null }),
    })),
    ...results.logs.map((log) => ({
      group: "日志",
      number: log.number,
      title: plainSnippet(log.content),
      snippet: describeDay(log.date),
      run: () => navigate("/logs", { highlight: log.id }),
    })),
  ];
}

export function SearchPanel({ initial = "", onClose, onCapture }: Props) {
  const [open, setOpen] = useState(true);
  const [trigger] = useState(() => document.activeElement);
  const [query, setQuery] = useState(initial);
  const [scope, setScope] = useState<Scope>(initial ? "记录" : "全部");
  const [results, setResults] = useState<SearchResults | null>(null);
  const [failed, fail] = useState(false);
  const [attempt, retry] = useState(0);
  const [index, select] = useState(0);
  const input = useRef<InputRef>(null);
  const composing = useRef(false);
  const listId = useId();
  const text = query.trim();
  const search = scope !== "命令" && !!text;
  const duration =
    scope !== "记录" &&
    text.match(/^(?:专注(?:模式)?|计时|番茄钟|focus)\s*([+-]?\d+(?:\.\d+)?)\s*(?:分钟|分|min|m)?$/i);
  const minutes = duration ? Number(duration[1]) : undefined;

  function switchScope(next: Scope) {
    if (next !== scope) {
      setScope(next);
      select(0);
      if (next === "命令") fail(false);
    }
    input.current?.focus();
  }

  useEffect(() => {
    if (!open || !search || results) return;
    let active = true;
    const timer = setTimeout(() => {
      api.search(text).then(
        (data) => {
          if (active) setResults(data);
        },
        () => {
          if (active) fail(true);
        },
      );
    }, 300);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [open, text, attempt, search, results]);

  const local = scope === "记录" ? [] : commands(text, onCapture, minutes);
  const records = search && results ? resultRows(results) : [];
  const rows = [...local, ...records];
  const pending = search && !results && !failed;
  const empty =
    minutes !== undefined && !validMinutes(minutes)
      ? "专注时长需为 1 至 " + maxMinutes + " 之间的整数分钟"
      : !text
        ? "输入关键词查找工作记录"
        : "没有找到匹配的" + (scope === "全部" ? "结果" : scope);
  const current = rows[index];
  const activeId = current ? listId + "-" + index : undefined;
  useEffect(() => {
    const list = document.getElementById(listId);
    if (!list) return;
    if (!index) list.scrollTop = 0;
    else if (activeId) document.getElementById(activeId)?.scrollIntoView?.({ block: "nearest" });
  }, [listId, index, activeId, text, scope]);

  function run(row: Row) {
    if (!open) return;
    onClose();
    row.run();
  }

  return (
    <Modal
      open={open}
      centered
      title={
        <span className="command-title">
          <Command size={19} aria-hidden="true" />
          搜索与命令
        </span>
      }
      onCancel={() => setOpen(false)}
      afterClose={() => {
        onClose();
        const restore =
          trigger instanceof HTMLElement && trigger.isConnected && trigger !== document.body
            ? trigger
            : document.querySelector<HTMLElement>(".desk-search");
        restore?.focus({ preventScroll: true });
      }}
      footer={null}
      width={600}
      className="command-panel"
      afterOpenChange={(open) => open && input.current?.focus()}
    >
      <div className="desk-results" data-pending={pending}>
        <Input
          autoFocus
          ref={input}
          role="combobox"
          aria-label="搜索工作台记录"
          aria-controls={listId}
          aria-expanded={true}
          aria-autocomplete="list"
          aria-activedescendant={activeId}
          aria-describedby={listId + "-help"}
          prefix={<Search size={16} />}
          placeholder={
            scope === "记录"
              ? "搜索项目、待办、会议和成果等"
              : scope === "命令"
                ? "输入命令，如「专注 30」"
                : "搜索工作记录，或输入「专注 30」"
          }
          value={query}
          allowClear
          onChange={(event) => {
            const value = event.target.value;
            if (value.trim() !== text) {
              setResults(null);
              fail(false);
              select(0);
            }
            setQuery(value);
          }}
          onCompositionStart={() => {
            composing.current = true;
          }}
          onCompositionEnd={() => {
            composing.current = false;
          }}
          onKeyDown={(event) => {
            if (composing.current || event.nativeEvent.isComposing || event.keyCode === 229) {
              event.stopPropagation();
              return;
            }
            if (
              event.altKey &&
              !event.metaKey &&
              !event.ctrlKey &&
              !event.shiftKey &&
              /^Digit[1-3]$/.test(event.code)
            ) {
              event.preventDefault();
              switchScope(scopes[Number(event.code.slice(-1)) - 1]);
              return;
            }
            if (event.ctrlKey || event.metaKey || event.altKey) return;
            if (event.key === "ArrowDown" || event.key === "ArrowUp") {
              event.preventDefault();
              if (rows.length)
                select((index + (event.key === "ArrowDown" ? 1 : -1) + rows.length) % rows.length);
            }
            if (event.key === "Enter") {
              event.preventDefault();
              if (current && !event.repeat) run(current);
            }
          }}
        />
        <div className="command-filter">
          <div className="command-scopes" role="group" aria-label="搜索范围">
            <i aria-hidden="true" style={{ transform: "translateX(" + scopes.indexOf(scope) * 100 + "%)" }} />
            {scopes.map((name, i) => (
              <button
                type="button"
                key={name}
                aria-pressed={scope === name}
                aria-keyshortcuts={"Alt+" + (i + 1)}
                title={name + " · Alt+" + (i + 1)}
                onClick={() => switchScope(name)}
              >
                {name}
              </button>
            ))}
          </div>
          <span role="status" className="command-status">
            {pending
              ? "检索中…"
              : rows.length
                ? scope === "全部" && text && !failed
                  ? local.length + " 命令 · " + records.length + " 记录"
                  : rows.length + (scope === "记录" ? " 记录" : " 命令")
                : ""}
          </span>
        </div>
        <div className="command-list" role="listbox" id={listId} aria-label="命令及搜索结果">
          {rows.map((row, i) => (
            <div key={row.group + "-" + (row.number ?? row.title)} role="presentation">
              {rows[i - 1]?.group !== row.group && (
                <div className="search-group-title" role="presentation">
                  {row.group}
                </div>
              )}
              <button
                className="search-item"
                type="button"
                id={listId + "-" + i}
                role="option"
                aria-selected={i === index}
                tabIndex={-1}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => run(row)}
              >
                {row.icon ? (
                  <row.icon size={17} aria-hidden="true" />
                ) : row.number === undefined ? (
                  <ArrowUpRight size={16} aria-hidden="true" />
                ) : (
                  <span className="num">#{row.number}</span>
                )}
                <span className="command-copy">
                  {row.title}
                  {row.snippet && <span className="search-snippet">{row.snippet}</span>}
                </span>
                {row.shortcut && <kbd aria-hidden="true">{row.shortcut}</kbd>}
              </button>
            </div>
          ))}
        </div>
        {failed ? (
          <p role="alert">
            搜索记录失败，
            <button
              type="button"
              onClick={() => {
                fail(false);
                retry(attempt + 1);
                input.current?.focus();
              }}
            >
              重新搜索
            </button>
          </p>
        ) : (
          !rows.length &&
          !pending && (
            <div className="command-empty" role="status">
              {empty}
            </div>
          )
        )}
        <div className="command-help" id={listId + "-help"}>
          <span>↑ ↓ 选择　回车打开　Esc 关闭</span>
          <span>Alt + 1 / 2 / 3 切换范围</span>
        </div>
      </div>
    </Modal>
  );
}
