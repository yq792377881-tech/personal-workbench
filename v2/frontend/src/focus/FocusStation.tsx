import {
  ArrowLeftRight,
  Check,
  ChevronDown,
  Clock3,
  Maximize2,
  Minimize2,
  Orbit,
  Pause,
  Play,
  Square,
  X,
} from "lucide-react";
import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { api, useApi } from "../api";
import { dependencyGroups } from "../dependencies/model";
import { TimeEditor } from "../effort/TimeEditor";
import {
  change,
  focusInterval,
  maxMinutes,
  minute,
  persist,
  restore,
  start,
  timeLeft,
  timeText,
  validMinutes,
  type Session,
} from "./clock";
import { focusEvent, type FocusRequest } from "./launch";
import "./focus.css";
import { focusTransition, motionEnabled } from "../island/motion";

const presets = [15, 25, 45, 60];
const labels = {
  ready: "准备专注",
  running: "专注中",
  paused: "已暂停",
  ended: "本次已结束",
  complete: "专注完成",
};
type Phase = keyof typeof labels;
const marks = Array.from({ length: 60 }, (_, i) => (
  <path
    key={i}
    d={"M0 -167v" + (i % 5 === 0 ? 10 : 5)}
    transform={"rotate(" + i * 6 + ")"}
    strokeWidth={i % 5 === 0 ? 2.3 : 1.4}
    opacity={i % 5 === 0 ? 1 : 0.56}
  />
));

function Dial({
  phase,
  seconds,
  elapsedSeconds = 0,
  fraction,
  caption,
}: {
  phase: Phase;
  seconds: number | null;
  elapsedSeconds?: number;
  fraction: number;
  caption: string;
}) {
  const id = useId();
  const showHand = phase === "running" || phase === "paused";
  const second = elapsedSeconds % 60;
  return (
    <div className="zen-dial" data-phase={phase}>
      <svg viewBox="-180 -180 360 360" aria-hidden="true" fill="none">
        <defs>
          <linearGradient id={id} x1="0%" y1="0%" x2="100%" y2="100%">
            <stop stopColor="var(--zen-start)" />
            <stop offset="1" stopColor="var(--zen-signal)" />
          </linearGradient>
          <linearGradient id={id + "-trail"}>
            <stop stopColor="currentColor" stopOpacity="0" />
            <stop offset="1" stopColor="currentColor" />
          </linearGradient>
        </defs>
        <g stroke="currentColor" strokeLinecap="round">
          <circle r="174" strokeOpacity=".2" />
          <circle r="174" pathLength="4" strokeDasharray=".18 .82" strokeWidth="2" transform="rotate(-8.1)" />
          <g className="zen-marks">{marks}</g>
          <circle r="133" strokeOpacity=".3" strokeDasharray="1 4" />
          <circle r="123" pathLength="12" strokeDasharray=".8 .2" strokeOpacity=".18" transform="rotate(3)" />
        </g>
        <circle r="146" stroke="#a7bfff" strokeOpacity=".19" strokeWidth="5" />
        <circle
          className="zen-arc"
          r="146"
          pathLength="1"
          stroke={"url(#" + id + ")"}
          strokeWidth="5"
          strokeLinecap="round"
          strokeDasharray="1"
          strokeDashoffset={1 - fraction}
          transform="rotate(-90)"
        />
        <g className="zen-dot" style={{ transform: "rotate(" + fraction * 360 + "deg)" }}>
          <circle cy="-146" r="10" fill="currentColor" opacity=".26" />
          <circle cy="-146" r="4.5" fill="white" />
        </g>
        {showHand && (
          <g className="zen-hand" transform={"rotate(" + second * 6 + ")"}>
            {/* 只补间当前这一格，切回后台标签或跨分钟时不会倒转整圈。 */}
            <g key={second} className="zen-pointer">
              <path d="M-123 -123A174 174 0 0 1 0 -174" stroke={"url(#" + id + "-trail)"} strokeWidth="3" />
              <path d="M-5 -177H5L0 -160Z" fill="currentColor" />
              <circle cy="-174" r="2.7" fill="white" />
            </g>
          </g>
        )}
      </svg>
      <span role="status">
        {phase === "complete" && <Check aria-hidden="true" size={18} />}
        {phase === "paused" && <Pause aria-hidden="true" size={14} fill="currentColor" />}
        {labels[phase]}
      </span>
      <strong role="timer" aria-label={caption}>
        {seconds === null ? "--:--" : timeText(seconds)}
      </strong>
      <small>{caption}</small>
    </div>
  );
}

function Scene({ shrink, close, children }: { shrink: boolean; close: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  const leaving = useRef(false);
  const exit = () => {
    const panel = ref.current;
    if (!panel?.animate || !motionEnabled()) {
      close();
      return;
    }
    if (leaving.current) return;
    leaving.current = true;
    const motion =
      (shrink && focusTransition(panel, true)) ||
      panel.animate([{ opacity: 1 }, { opacity: 0, transform: "translateY(5px)" }], {
        duration: 175,
        easing: "ease-in",
        fill: "both",
      });
    motion.finished.then(close, () => {
      if (panel.isConnected) close();
    });
  };
  useLayoutEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    if (shrink) focusTransition(dialog);
    return () => dialog.close();
  }, []);
  return (
    <dialog
      className="zen-sky"
      ref={ref}
      aria-label="专注模式"
      onKeyDown={(e) => e.stopPropagation()}
      onCancel={(e) => {
        e.preventDefault();
        exit();
      }}
    >
      <div className="zen-orbits" aria-hidden="true">
        <i />
        <i />
        <i />
      </div>
      <header>
        <span>
          <Orbit size={22} /> 专注模式
        </span>
        <button onClick={exit} aria-label={shrink ? "收起专注" : "关闭专注"}>
          {shrink ? (
            <>
              <Minimize2 size={17} /> 收起
            </>
          ) : (
            <X size={20} />
          )}
        </button>
      </header>
      <div className="zen-stage">{children}</div>
    </dialog>
  );
}

function Setup({
  request,
  begin,
}: {
  request: FocusRequest;
  begin: (session: Session, title?: string) => void;
}) {
  const [taskId, select] = useState(request.taskId);
  const [duration, setDuration] = useState(String(request.minutes ?? 25));
  const [custom, setCustom] = useState(!presets.includes(Number(duration)));
  const minutes = Number(duration);
  const valid = validMinutes(minutes);
  const [retry, refresh] = useState(0);
  const { data, error } = useApi(() => api.tasks.list("active"), [retry]);
  const ready = dependencyGroups(data?.results ?? []).ready;
  const task = ready.find((item) => item.id === taskId);
  const missing = taskId !== undefined && !task;
  return (
    <>
      <Dial phase="ready" seconds={valid ? minutes * 60 : null} fraction={1} caption="分 · 秒" />
      <form
        className="zen-controls"
        onSubmit={(e) => {
          e.preventDefault();
          if (valid && !missing) begin(start(task?.id, minutes, Date.now()), task?.title);
        }}
      >
        <label className="zen-select">
          <Orbit size={17} />
          <select
            aria-label="关联待办"
            value={taskId ?? ""}
            onChange={(e) => select(Number(e.target.value) || undefined)}
          >
            <option value="">自由专注</option>
            {missing && (
              <option disabled value={taskId}>
                {!data && !error ? "读取待办中…" : "原待办不可用，请重新选择"}
              </option>
            )}
            {ready.map((t) => (
              <option value={t.id} key={t.id}>
                #{t.id}　{t.title}
              </option>
            ))}
          </select>
          <ChevronDown size={16} />
        </label>
        {error && (
          <small role="alert">
            待办加载失败，仍可自由专注。
            <button type="button" onClick={() => refresh(retry + 1)}>
              重试
            </button>
          </small>
        )}
        <div className="zen-durations">
          {presets.map((n) => (
            <button
              type="button"
              aria-pressed={!custom && minutes === n}
              key={n}
              onClick={() => {
                setCustom(false);
                setDuration(String(n));
              }}
            >
              {n} 分
            </button>
          ))}
          <label className={custom ? "zen-custom" : undefined}>
            <input
              type="number"
              inputMode="numeric"
              min={1}
              max={maxMinutes}
              required={custom}
              placeholder="自定义"
              aria-label="自定义分钟数"
              value={custom ? duration : ""}
              onFocus={(e) => e.target.select()}
              onChange={(e) => {
                setCustom(true);
                setDuration(e.target.value);
              }}
            />
            {custom && "分钟"}
          </label>
        </div>
        {!valid && <small role="alert">请输入 1 至 {maxMinutes} 之间的整数分钟。</small>}
        <button className="zen-main" disabled={!valid || missing}>
          <Play size={17} fill="currentColor" />
          开始专注
        </button>
        <small>仅在当前标签页计时，结束后可手动登记工时</small>
      </form>
    </>
  );
}

function Capsule({
  embedded,
  phase,
  seconds,
  fraction,
  open,
}: {
  phase: Phase;
  seconds: number | null;
  fraction: number;
  open: () => void;
  embedded?: boolean;
}) {
  const [left, setLeft] = useState(false);
  const statusId = useId();
  const Glyph = phase === "complete" ? Check : phase === "paused" ? Pause : Maximize2;
  return (
    <div data-phase={phase} className={"zen-capsule" + (left ? " zen-left" : "")}>
      <button onClick={open} aria-label="展开专注" aria-describedby={statusId}>
        <span className="zen-mini" aria-hidden="true">
          <svg viewBox="0 0 30 30" fill="none" stroke="currentColor" strokeWidth="2">
            <circle cx="15" cy="15" r="13" opacity=".2" />
            <circle
              className="zen-remainder"
              cx="15"
              cy="15"
              r="13"
              transform="rotate(-90 15 15)"
              pathLength="1"
              strokeLinecap="round"
              strokeDasharray="1"
              strokeDashoffset={1 - fraction}
            />
          </svg>
          <Glyph size={13} strokeWidth={2.5} />
        </span>
        <span id={statusId} role="status">
          {labels[phase]}
        </span>
        {seconds !== null && <b>{timeText(seconds)}</b>}
      </button>
      {!embedded && (
        <button aria-label={left ? "移至右侧" : "移至左侧"} onClick={() => setLeft(!left)}>
          <ArrowLeftRight size={16} />
        </button>
      )}
    </div>
  );
}

export function FocusStation({ embedded = false }: { embedded?: boolean } = {}) {
  const [request, setRequest] = useState<FocusRequest | null>(null);
  const [session, update] = useState(restore);
  const [title, setTitle] = useState<string>();
  const [now, setNow] = useState(Date.now);
  const [editing, edit] = useState(false);
  const [stored, setStored] = useState(true);
  const taskId = session?.taskId;
  useEffect(() => {
    if (!taskId || title || !request) return;
    let active = true;
    api.tasks.get(taskId).then(
      (task) => {
        if (active && task.id === taskId) setTitle(task.title);
      },
      () => {},
    );
    return () => {
      active = false;
    };
  }, [taskId, title, request]);

  useEffect(() => {
    function open(event: Event) {
      setRequest((current) => current ?? (event as CustomEvent<FocusRequest>).detail);
    }
    window.addEventListener(focusEvent, open);
    return () => window.removeEventListener(focusEvent, open);
  }, []);

  useEffect(() => {
    setStored(persist(session));
  }, [session]);
  useEffect(() => {
    if (!session || session.deadline === null) return;
    let timer: number;
    const sync = () => {
      window.clearTimeout(timer);
      const current = Date.now();
      const remaining = timeLeft(session, current);
      setNow(current);
      if (!remaining) update(change(session, "finish", current));
      else timer = window.setTimeout(sync, remaining % 1000 || 1000);
    };
    sync();
    document.addEventListener("visibilitychange", sync);
    window.addEventListener("pageshow", sync);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", sync);
      window.removeEventListener("pageshow", sync);
    };
  }, [session]);

  function dismiss() {
    setRequest(null);
    if (session?.finished) update(null);
  }
  function act(action: "pause" | "resume" | "finish") {
    const current = Date.now();
    setNow(current);
    if (session) update(change(session, action, current));
  }
  if (!session) {
    if (!request) return null;
    return createPortal(
      <Scene shrink={false} close={dismiss}>
        <Setup
          request={request}
          begin={(next, taskTitle) => {
            setTitle(taskTitle);
            setNow(Date.now());
            update(next);
          }}
        />
      </Scene>,
      document.body,
    );
  }

  const left = timeLeft(session, now);
  const elapsed = session.minutes * minute - left;
  const paused = session.deadline === null;
  const finished = session.finished;
  const phase = finished ? (left ? "ended" : "complete") : paused ? "paused" : "running";
  const fraction = (finished ? elapsed : left) / (session.minutes * minute);
  const seconds = Math.ceil(left / 1000);
  const canRecord = elapsed >= minute;
  if (!request) {
    const compact = (
      <Capsule
        embedded={embedded}
        phase={phase}
        fraction={fraction}
        seconds={finished ? null : seconds}
        open={() => setRequest({})}
      />
    );
    return embedded ? compact : createPortal(compact, document.body);
  }
  if (editing)
    return (
      <TimeEditor
        taskId={session.taskId}
        suggestion={focusInterval(session)}
        close={() => requestAnimationFrame(() => edit(false))}
        saved={() => {
          edit(false);
          dismiss();
        }}
      />
    );

  return createPortal(
    <Scene shrink={!finished} close={dismiss}>
      <Dial
        phase={phase}
        elapsedSeconds={Math.floor(elapsed / 1000)}
        seconds={finished ? Math.floor(elapsed / 1000) : seconds}
        fraction={fraction}
        caption={finished ? "实际投入 · 分秒" : "目标 " + session.minutes + " 分钟"}
      />
      <div className="zen-controls">
        <strong className="zen-task">
          {session.taskId ? "#" + session.taskId + " " + (title ?? "") : "自由专注"}
        </strong>
        <div className="zen-row">
          {finished ? (
            <>
              <button className={!canRecord ? "zen-main" : ""} onClick={dismiss}>
                完成
              </button>
              {canRecord && (
                <button className="zen-main" onClick={() => edit(true)}>
                  <Clock3 size={17} />
                  登记工时
                </button>
              )}
            </>
          ) : (
            <>
              <button onClick={() => act("finish")}>
                <Square size={14} fill="currentColor" />
                结束
              </button>
              <button className="zen-main" autoFocus onClick={() => act(paused ? "resume" : "pause")}>
                {paused ? (
                  <>
                    <Play size={17} fill="currentColor" />
                    继续
                  </>
                ) : (
                  <>
                    <Pause size={16} fill="currentColor" />
                    暂停
                  </>
                )}
              </button>
            </>
          )}
        </div>
        {!stored && <small role="alert">浏览器未能暂存计时，刷新后可能丢失进度。</small>}
        <small>
          {finished
            ? canRecord
              ? "未自动登记，请在工时表核对实际时段"
              : "不足 1 分钟，未登记工时"
            : paused
              ? "暂停时间不计入本次投入"
              : "按 Esc 收起，计时继续"}
        </small>
      </div>
    </Scene>,
    document.body,
  );
}
