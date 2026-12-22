import { motionEnabled } from "./motion";
import { useLayoutEffect, useEffect, useRef, useState, type ReactNode } from "react";
import {
  ChevronDown,
  Check,
  TriangleAlert,
  CalendarRange,
  NotebookPen,
  Inbox,
  Plug,
  MessageCirclePlus,
} from "lucide-react";
import { askAgent, useAssistant } from "../agent/assistant";
import { FocusStation } from "../focus/FocusStation";
import mark from "../art/orbit-mark.png";

export function Brand({ small = false }: { small?: boolean }) {
  return (
    <span aria-hidden="true" className={"personal-mark" + (small ? " mini" : "")}>
      <img alt="" src={mark} />
      <i />
    </span>
  );
}
function Counter({ start }: { start: number }) {
  const [now, set] = useState(Date.now);
  useEffect(() => {
    const n = window.setInterval(() => set(Date.now()), 1000);
    return () => clearInterval(n);
  }, []);
  const s = Math.max(0, Math.floor((now - start) / 1000));
  return (
    <time aria-hidden="true">
      {String(Math.floor(s / 60)).padStart(2, "0")}:{String(s % 60).padStart(2, "0")}
    </time>
  );
}

export function Island({ pending = 0 }: { pending?: number }) {
  const assistant = useAssistant();
  const [menu, expand] = useState(false);
  const [feedback, flash] = useState("");
  const [seen, dismiss] = useState<number>();
  const trigger = useRef<HTMLButtonElement>(null);
  const container = useRef<HTMLDivElement>(null);
  const hover = useRef<number>(undefined);
  const hoverOpen = useRef(false);
  function dismissMenu() {
    clearTimeout(hover.current);
    hoverOpen.current = false;
    expand(false);
  }
  const active = assistant.status === "done" && assistant.startedAt === seen ? "idle" : assistant.status;
  const brief = active === "idle" && feedback;
  const status = brief ? "done" : active;
  const label = brief || (active === "idle" ? "问 Agent" : assistant.title);
  const priorWidth = useRef(0);
  useLayoutEffect(() => {
    const node = container.current?.querySelector<HTMLElement>(".pulse-main");
    if (!node) return;
    const before = priorWidth.current,
      after = node.offsetWidth;
    priorWidth.current = after;
    if (!before || !after || after === before || !node.animate || !motionEnabled()) return;
    const x = Math.min(1.55, Math.max(0.65, before / after));
    const anim = node.animate(
      [
        { transform: "scaleX(" + x + ")" },
        { transform: "scaleX(" + (x < 1 ? 1.025 : 0.985) + ")", offset: 0.72 },
        { transform: "scaleX(1)" },
      ],
      { duration: 345, easing: "cubic-bezier(.21,.75,.26,1)", pseudoElement: "::before" },
    );
    return () => anim.cancel();
  }, [label, status, pending]);
  useEffect(() => () => clearTimeout(hover.current), []);
  useEffect(() => {
    if (assistant.status !== "done" || !assistant.startedAt) return;
    const timer = window.setTimeout(() => dismiss(assistant.startedAt), 2200);
    return () => clearTimeout(timer);
  }, [assistant.status, assistant.startedAt]);
  useEffect(() => {
    let timer: number;
    function receive(e: Event) {
      clearTimeout(timer);
      flash((e as CustomEvent<string>).detail);
      timer = window.setTimeout(() => flash(""), 2300);
    }
    window.addEventListener("personal-receipt", receive);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("personal-receipt", receive);
    };
  }, []);
  useEffect(() => {
    if (!menu) return;
    const outside = (e: Event) => {
      if (!container.current?.contains(e.target as Node)) expand(false);
    };
    function key(e: KeyboardEvent) {
      if (e.key === "Escape") {
        expand(false);
        trigger.current?.focus();
      }
    }
    document.addEventListener("pointerdown", outside, true);
    document.addEventListener("focusin", outside, true);
    document.addEventListener("keydown", key);
    return () => {
      document.removeEventListener("pointerdown", outside, true);
      document.removeEventListener("focusin", outside, true);
      document.removeEventListener("keydown", key);
    };
  }, [menu]);
  useEffect(() => {
    if (assistant.visible) dismissMenu();
  }, [assistant.visible]);
  let icon: ReactNode = <Brand small />;
  if (status === "running")
    icon = (
      <span aria-hidden="true" className="pulse-wave">
        {[0, 1, 2, 3, 4, 5, 6].map((i) => (
          <i key={i} style={{ animationDelay: -(i * 0.11) + "s" }} />
        ))}
      </span>
    );
  if (status === "ready" || status === "done") icon = <Check className="pulse-tick" size={20} />;
  if (status === "error") icon = <TriangleAlert size={18} />;
  return (
    <div
      ref={container}
      onPointerEnter={() => clearTimeout(hover.current)}
      onPointerLeave={() => {
        clearTimeout(hover.current);
        if (hoverOpen.current) hover.current = window.setTimeout(dismissMenu, 240);
      }}
      className="pulse-island"
      data-state={status}
      data-expanded={menu}
    >
      <div className="pulse-main">
        <button
          className="pulse-ask"
          onClick={() => {
            dismissMenu();
            assistant.open();
          }}
          title={label + " · 打开 Agent"}
          aria-haspopup="dialog"
          aria-label={active === "idle" ? "问 Agent" : label}
        >
          <span className="pulse-face" key={status}>
            {icon}
          </span>
          <span aria-live="polite" className="pulse-copy" key={label}>
            <span>{label}</span>
            <span className="pulse-short">
              {status === "idle"
                ? "问 Agent"
                : status === "ready"
                  ? "待查看"
                  : status === "running"
                    ? "处理中"
                    : status === "error"
                      ? "调用失败"
                      : "已完成"}
            </span>
          </span>
          {status === "running" && assistant.startedAt && <Counter start={assistant.startedAt} />}
          {pending > 0 && active === "idle" && <b title={pending + " 条提案待核对"}>{pending}</b>}
        </button>
        <button
          ref={trigger}
          className="pulse-more"
          aria-label="Agent 快捷操作"
          aria-expanded={menu}
          onPointerEnter={(e) => {
            if (menu || e.pointerType !== "mouse") return;
            clearTimeout(hover.current);
            hover.current = window.setTimeout(() => {
              hoverOpen.current = true;
              expand(true);
            }, 260);
          }}
          onPointerLeave={() => clearTimeout(hover.current)}
          onClick={() => {
            clearTimeout(hover.current);
            if (hoverOpen.current) {
              hoverOpen.current = false;
              return;
            }
            expand((v) => !v);
          }}
        >
          <ChevronDown size={15} />
        </button>
      </div>
      <FocusStation embedded />
      {menu && (
        <div className="pulse-menu" role="group" aria-label="Agent 快捷操作" onClick={dismissMenu}>
          <button onClick={() => askAgent()}>
            <MessageCirclePlus />
            新建请求
          </button>
          <button onClick={() => askAgent({ kind: "plan", title: "安排今天" })}>
            <CalendarRange />
            安排今天
          </button>
          <button onClick={() => askAgent({ kind: "inbox", title: "从材料提取待办" })}>
            <Inbox />
            提取待办
          </button>
          <button onClick={() => askAgent({ kind: "review" })}>
            <NotebookPen />
            提炼复盘方法
          </button>
          <a href="#/agent">
            待核对提案 <b>{pending}</b>
          </a>
          <a href="#/agent?view=runs">任务与记录</a>
          <a href="#/agent?view=connections">
            <Plug />
            管理 MCP 连接
          </a>
        </div>
      )}
    </div>
  );
}
