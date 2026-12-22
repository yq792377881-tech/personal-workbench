import { useEffect, useId, useRef, useState, type PointerEvent } from "react";
import {
  ArrowUpRight,
  ChevronLeft,
  ChevronRight,
  CalendarRange,
  Play,
  SlidersHorizontal,
} from "lucide-react";
import { Modal } from "antd";
import dayjs from "dayjs";
import { shanghaiTime } from "../planning/suggest";
import type { PlanDay, Planning } from "../planning/api";
import { openFocus } from "../focus/launch";
import { minutes } from "../effort/summary";
import { dayGaps } from "./model";
import { dayScale, minute, positionOnDay } from "./DayScale";
import { Globe } from "./Globe";

const ticks = Array.from({ length: 60 }, (_, i) => (
  <path
    key={i}
    d={i % 5 ? "M0 -89v3" : "M0 -90v8"}
    opacity={i % 5 ? 0.48 : 1}
    transform={"rotate(" + 6 * i + ")"}
  />
));

export function OrbitClock({ onOpen }: { onOpen: () => void }) {
  const [time, setTime] = useState(shanghaiTime);
  const hand = useRef<SVGGElement>(null);
  useEffect(() => {
    let timer: number;
    const sync = () => {
      clearTimeout(timer);
      if (document.hidden) return;
      const now = Date.now();
      setTime(shanghaiTime());
      const rotation = hand.current?.getAnimations?.()[0];
      if (rotation) rotation.currentTime = now % 60000;
      timer = window.setTimeout(sync, 60000 - (now % 60000) + 20);
    };
    sync();
    const preference = window.matchMedia?.("(prefers-reduced-motion: reduce)");
    preference?.addEventListener("change", sync);
    window.addEventListener("personal-motion", sync);
    document.addEventListener("visibilitychange", sync);
    return () => {
      clearTimeout(timer);
      preference?.removeEventListener("change", sync);
      window.removeEventListener("personal-motion", sync);
      document.removeEventListener("visibilitychange", sync);
    };
  }, []);
  return (
    <button
      type="button"
      className="orbit-clock"
      aria-label="打开日程时钟"
      title="上海时间 · 查看本周日程与空档"
      onClick={onOpen}
    >
      <div className="orbit-instrument">
        <div className="orbit-planet">
          <Globe />
        </div>
        <svg viewBox="-100 -100 200 200" fill="none" aria-hidden="true">
          <g className="orbit-ecliptic" transform="rotate(-19)">
            <ellipse rx="143" ry="26" stroke="#72dcff" strokeOpacity=".5" strokeDasharray="2 3" />
            <ellipse rx="130" ry="21" stroke="#97edff" strokeOpacity=".8" />
            <ellipse rx="113" ry="17" stroke="#d7baff" strokeOpacity=".9" />
            <g className="orbit-moon">
              <g transform="translate(130 0)" className="orbit-spark">
                <circle r="4" fill="white" />
                <circle r="9" fill="#8beeff" opacity=".3" />
              </g>
            </g>
          </g>
          <g stroke="#b4f7ff" strokeWidth="1.5">
            {ticks}
          </g>
          <circle r="76" stroke="#88d8ff" opacity=".6" />
          <circle r="95" stroke="#a1d7ff" opacity=".5" strokeDasharray="65 84.225" strokeWidth="1.5" />
          <g ref={hand} className="orbit-hand">
            <circle cy="-89" r="3.5" fill="white" />
            <circle cy="-89" r="6.5" fill="#33faff" opacity=".38" />
          </g>
        </svg>
        <time>
          {time}
          <ArrowUpRight size={13} />
        </time>
      </div>
    </button>
  );
}

export function dayReadout(day: PlanDay, today: string, now: string) {
  const past = day.date < today;
  const current = day.date === today;
  const gaps = dayGaps(day, current ? now : "00:00");
  const active = gaps.find((g) => current && g.from === now);
  const total = gaps.reduce((sum, g) => sum + g.length, 0);
  const status =
    !day.start || !day.end
      ? "未设置时段"
      : day.start === day.end
        ? "休息日"
        : current && day.end <= now
          ? "工作时段已结束"
          : null;
  return {
    active,
    status,
    gaps,
    available: status ? null : total,
    caption: current ? "剩余空档" : past ? "当天空档" : "全天空档",
  };
}

type Segment = {
  key: string;
  from: string;
  to: string;
  title: string;
  kind: "gap" | "done" | "fixed" | "locked" | "planned";
};
type ChartProps = { day: PlanDay; now: string; today: string; readout: ReturnType<typeof dayReadout> };

function OrbitBody({ day, now, today, readout }: ChartProps) {
  const { available, caption, status, active, gaps } = readout;
  const [hover, inspect] = useState<string>();
  const [pinned, pin] = useState<string>();
  const list = useRef<HTMLDivElement>(null);
  const scale = dayScale(day, day.date === today ? now : undefined);
  const position = scale && day.start && day.end ? positionOnDay(day.start, day.end) : undefined;
  const id = useId();
  const free: Segment[] = gaps.map((g) => ({
    key: "gap-" + g.to,
    from: g.from,
    to: g.to,
    title: g === active ? "当前空档" : "空档",
    kind: "gap",
  }));
  const booked: Segment[] = day.slots
    .slice()
    .sort((a, b) => a.start.localeCompare(b.start))
    .map((s) => ({
      key: "slot-" + s.id,
      from: s.start,
      to: s.end,
      title: s.title,
      kind: !s.taskId ? "fixed" : s.done ? "done" : s.locked ? "locked" : "planned",
    }));
  const segments = [...free, ...booked];
  const selected = segments.find((s) => s.key === (hover ?? pinned));
  function enter(event: PointerEvent, key: string) {
    if (event.pointerType === "mouse") inspect(key);
  }
  function toggle(key: string) {
    pin(key === pinned ? undefined : key);
  }
  function lineProps({ key }: Segment) {
    return {
      type: "button" as const,
      "data-segment": key,
      "data-highlight": selected?.key === key,
      "aria-pressed": pinned === key,
      onPointerEnter: (event: PointerEvent) => enter(event, key),
      onPointerLeave: () => inspect(undefined),
      onClick: () => {
        inspect(undefined);
        toggle(key);
      },
    };
  }
  function jump(key: string) {
    toggle(key);
    list.current
      ?.querySelector<HTMLElement>('[data-segment="' + key + '"]')
      ?.scrollIntoView?.({ block: "nearest" });
  }
  return (
    <div className="orbit-week-body">
      <div className="orbit-context">
        <div className="orbit-chart">
          <svg viewBox="-104 -104 208 208" fill="none" aria-hidden="true">
            <defs>
              <linearGradient id={id}>
                <stop stopColor="#a88bff" />
                <stop offset="1" stopColor="#738cff" />
              </linearGradient>
            </defs>
            <g stroke="#9de3ff" strokeWidth=".8">
              {ticks}
            </g>
            <circle r="98" stroke="#b6deff" strokeOpacity=".25" strokeDasharray="5 3" />
            <g transform="rotate(-90)">
              <circle r="73" stroke={scale ? "#44d9df" : "#4e5982"} strokeOpacity=".8" strokeWidth="9" />
              {scale?.bars.map((bar) => (
                <circle
                  key={bar.id}
                  pathLength={100}
                  r="73"
                  stroke={bar.fixed ? "#ffc375" : bar.done ? "#7889a2" : "url(#" + id + ")"}
                  strokeWidth="10"
                  strokeDasharray={bar.width + " 100"}
                  strokeDashoffset={-bar.left}
                />
              ))}
              {scale && day.date === today && day.start && now >= day.start && (
                <circle
                  pathLength={100}
                  r="73"
                  stroke="#09132b"
                  strokeOpacity=".55"
                  strokeWidth="11"
                  strokeDasharray={(scale.cursor ?? 100) + " 100"}
                />
              )}
              {scale && scale.cursor !== null && (
                <g transform={"rotate(" + scale.cursor * 3.6 + ")"}>
                  <path d="M60 0H97" stroke="white" strokeWidth="2" />
                  <circle cx="73" r="4" fill="white" />
                </g>
              )}
              {position &&
                segments.map((s) => {
                  const start = position(s.from),
                    length = position(s.to) - start;
                  const range = {
                    pathLength: 100,
                    strokeDasharray: length + " 100",
                    strokeDashoffset: -start,
                  };
                  return (
                    length > 0 && (
                      <g key={s.key}>
                        <circle
                          className="orbit-arc"
                          r="73"
                          {...range}
                          strokeWidth="24"
                          onPointerEnter={(e) => enter(e, s.key)}
                          onPointerLeave={() => inspect(undefined)}
                          onClick={() => {
                            inspect(undefined);
                            jump(s.key);
                          }}
                        />
                        {selected?.key === s.key && (
                          <circle
                            className="orbit-edge"
                            r="83"
                            {...range}
                            strokeWidth="3"
                            pointerEvents="none"
                            stroke="#e3ffff"
                          />
                        )}
                      </g>
                    )
                  );
                })}
            </g>
          </svg>
          <div className="orbit-readout" key={selected?.key ?? "day"} aria-live="polite" aria-atomic="true">
            {selected ? (
              <>
                <span className="orbit-selection">{selected.title}</span>
                <strong>
                  {selected.from}–{selected.to}
                </strong>
                <span>{minute(selected.to) - minute(selected.from)} 分钟</span>
              </>
            ) : (
              <>
                <span>{day.date === today ? "今天" : dayjs(day.date).format("M月D日")}</span>
                {available === null ? (
                  <strong>{status}</strong>
                ) : (
                  <>
                    <b>{available}</b>
                    <span>{caption} · 分钟</span>
                  </>
                )}
              </>
            )}
          </div>
        </div>
        <div className="orbit-legend">
          <span>空档</span>
          <span>待办</span>
          <span>固定</span>
          <span>已完成</span>
        </div>
      </div>
      <div className="orbit-details" ref={list}>
        <div className="orbit-range">
          <strong>
            {day.start && day.end && day.start !== day.end ? day.start + " – " + day.end : status}
          </strong>
          <span>上海时间 {now}</span>
        </div>
        {free.length > 0 && (
          <div className="orbit-gaps">
            {free.map((s) => (
              <button key={s.key} {...lineProps(s)}>
                <time>
                  {s.from}–{s.to}
                </time>
                {s.title} · {minutes(minute(s.to) - minute(s.from))}
              </button>
            ))}
          </div>
        )}
        <h3>
          当日安排 <b>{booked.length}</b>
        </h3>
        {!booked.length && (
          <p>{status === "未设置时段" ? "可先设置工作时段，再到规划安排待办。" : "这天还没有安排。"}</p>
        )}
        {booked.map((s) => (
          <button key={s.key} {...lineProps(s)} className={"orbit-booking " + s.kind}>
            <time>
              {s.from}–{s.to}
            </time>
            <span>
              {s.title}
              <small>
                {s.kind === "fixed"
                  ? "固定占用"
                  : s.kind === "done"
                    ? "已完成"
                    : s.kind === "locked"
                      ? "锁定的工作"
                      : "计划工作"}
              </small>
            </span>
          </button>
        ))}
      </div>
    </div>
  );
}

type WeekProps = { plan: Planning; now: string; onHours: (date: string) => void; onClose: () => void };
export function OrbitWeek({ plan, now, onHours, onClose }: WeekProps) {
  const [choice, setChoice] = useState(plan.today);
  const [open, show] = useState(true);
  const next = useRef<() => void>(undefined);
  const index = Math.max(
    0,
    plan.days.findIndex((d) => d.date === choice),
  );
  const day = plan.days[index];
  const readout = dayReadout(day, plan.today, now);
  const { active } = readout;
  function leave(action?: () => void) {
    next.current = action;
    show(false);
  }
  return (
    <Modal
      open={open}
      title={
        <span className="orbit-week-title">
          <CalendarRange size={19} />
          日程时钟
        </span>
      }
      width={735}
      className="orbit-week"
      centered
      footer={null}
      onCancel={() => leave()}
      afterClose={() => {
        onClose();
        next.current?.();
      }}
    >
      <div
        className="orbit-dates"
        role="group"
        aria-label="查看本周日程"
        onKeyDown={(e) => {
          if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
          e.preventDefault();
          const target = index + (e.key === "ArrowRight" ? 1 : -1);
          if (!plan.days[target]) return;
          setChoice(plan.days[target].date);
          e.currentTarget.querySelectorAll("button")[target + 1].focus();
        }}
      >
        <button disabled={!index} onClick={() => setChoice(plan.days[index - 1].date)} aria-label="前一天">
          <ChevronLeft size={16} />
        </button>
        {plan.days.map((d) => (
          <button
            key={d.date}
            aria-pressed={day.date === d.date}
            aria-label={"日程 " + d.date}
            onClick={() => setChoice(d.date)}
          >
            {d.date === plan.today ? "今天" : dayjs(d.date).format("ddd")}
            <b>{Number(d.date.slice(-2))}</b>
          </button>
        ))}
        <button
          disabled={index === plan.days.length - 1}
          onClick={() => setChoice(plan.days[index + 1].date)}
          aria-label="后一天"
        >
          <ChevronRight size={16} />
        </button>
      </div>
      <OrbitBody key={day.date} day={day} now={now} today={plan.today} readout={readout} />
      <div className="orbit-actions">
        {day.date >= plan.today && (
          <button onClick={() => leave(() => onHours(day.date))}>
            <SlidersHorizontal size={14} />
            {day.start ? "调整时段" : "设置工作时段"}
          </button>
        )}
        {active && (
          <button
            className="orbit-primary"
            onClick={() => leave(() => openFocus(undefined, Math.min(active.length, 25)))}
          >
            <Play size={14} />
            专注 {Math.min(active.length, 25)} 分钟
          </button>
        )}
        <a href={"#/plan?week=" + day.date}>
          查看规划 <ArrowUpRight size={15} />
        </a>
      </div>
    </Modal>
  );
}
