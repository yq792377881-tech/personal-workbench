import { ChevronLeft, ChevronRight, Play, X } from "lucide-react";
import { useId, useRef, useState, type CSSProperties, type KeyboardEvent } from "react";
import { openFocus } from "../focus/launch";
import type { PlanDay } from "../planning/api";
import { dayGaps, type focusOptions } from "./model";
import "./dayScale.css";

export const minute = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));

export function positionOnDay(from: string, to: string) {
  const start = minute(from);
  const duration = minute(to) - start;
  return (value: string) => Math.min(100, Math.max(0, ((minute(value) - start) * 100) / duration));
}

export function dayScale(day: PlanDay, now?: string) {
  if (!day.start || !day.end || day.end <= day.start) return null;
  const position = positionOnDay(day.start, day.end);
  return {
    cursor: now && day.start <= now && now < day.end ? position(now) : null,
    bars: day.slots.flatMap((slot) => {
      const left = position(slot.start);
      const width = position(slot.end) - left;
      return width > 0 ? [{ id: slot.id, left, width, fixed: !slot.taskId, done: slot.done }] : [];
    }),
  };
}

function ticks(start: string, end: string) {
  const duration = minute(end) - minute(start);
  const step = [1, 2, 5, 10, 15, 20, 30, 60, 120, 180, 240, 360].find((n) => n * 4 >= duration) ?? 360;
  const labels = [{ time: start, left: 0 }];
  // 为末端的时间标签留出空间，窄屏也不重叠。
  for (let offset = step; offset <= duration * 0.8; offset += step) {
    const value = minute(start) + offset;
    const time = String(Math.floor(value / 60)).padStart(2, "0") + ":" + String(value % 60).padStart(2, "0");
    labels.push({ time, left: (offset * 100) / duration });
  }
  labels.push({ time: end, left: 100 });
  return { labels, spacing: (Math.max(1, step / 4) * 100) / duration };
}

function ribbon(day: PlanDay, now?: string) {
  const scale = dayScale(day, now);
  if (!scale || !day.start || !day.end) return null;
  const slots = new Map(day.slots.map((s) => [s.id, s]));
  const booked = scale.bars.map(({ id, left, width, fixed, done }) => {
    const slot = slots.get(id)!;
    const status = fixed ? "固定占用" : done ? "已完成" : slot.locked ? "锁定的工作" : "计划工作";
    return {
      key: "slot-" + id,
      kind: fixed ? "fixed" : done ? "done" : "planned",
      left,
      width,
      range: slot.start + "–" + slot.end,
      title: slot.title,
      caption: status + " · " + (minute(slot.end) - minute(slot.start)) + " 分钟",
      current: scale.cursor !== null && !!now && slot.start <= now && now < slot.end,
      remaining: 0,
    };
  });
  // 全天的空档和已排时段共用同一比例。只有当前这一段从现在起计算可用时间。
  const position = positionOnDay(day.start, day.end);
  const gaps = dayGaps(day, day.start).map(({ from, to, length }) => {
    const remaining = now && from <= now && now < to ? minute(to) - minute(now) : 0;
    const past = now && to <= now;
    return {
      key: "gap-" + from + "-" + to,
      kind: past ? "past" : "gap",
      left: position(from),
      width: position(to) - position(from),
      range: from + "–" + to,
      title: remaining ? "当前空档" : past ? "已过空档" : "空档",
      caption: (remaining ? "还剩 " + remaining : "共 " + length) + " 分钟",
      current: remaining > 0,
      remaining,
    };
  });
  const items = [...booked, ...gaps].sort((a, b) => a.left - b.left);
  return { items, cursor: scale.cursor, ...ticks(day.start, day.end) };
}

type Candidate = ReturnType<typeof focusOptions>[number];
export function tentativePosition(day: PlanDay, now?: string, option?: Candidate) {
  if (
    !now ||
    !option?.time ||
    !option.end ||
    !day.start ||
    !day.end ||
    day.start >= day.end ||
    !option.task.minutes
  )
    return null;
  const duration = option.task.minutes;
  const gap = dayGaps(day, now).find((g) => g.length >= duration);
  if (!gap || minute(gap.from) + duration !== minute(option.end)) return null;
  const position = positionOnDay(day.start, day.end);
  return { left: position(gap.from), width: position(option.end) - position(gap.from) };
}

export function DayScale({ day, now, candidate }: { day: PlanDay; now?: string; candidate?: Candidate }) {
  const track = useRef<HTMLDivElement>(null);
  const detailId = useId();
  const [expanded, expand] = useState<string>();
  const [preview, inspect] = useState<string>();
  const [focused, setFocused] = useState<string>();
  const scale = ribbon(day, now);
  if (!scale) return null;

  const { items, cursor, labels, spacing } = scale;
  const draft = tentativePosition(day, now, candidate);
  const index = items.findIndex((item) => item.key === expanded);
  const selected = items[index];
  const hint = items.find((item) => item.key === preview && item !== selected);
  const tabStop =
    items.find((item) => item.key === focused) ?? selected ?? items.find((item) => item.current) ?? items[0];

  function close() {
    track.current?.querySelector<HTMLButtonElement>('[aria-expanded="true"]')?.focus();
    expand(undefined);
    inspect(undefined);
  }

  function navigate(event: KeyboardEvent<HTMLButtonElement>, i: number) {
    const next = { ArrowLeft: i - 1, ArrowRight: i + 1, Home: 0, End: items.length - 1 }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    if (!items[next]) return;
    track.current?.querySelectorAll("button")[next]?.focus();
    if (selected) expand(items[next].key);
  }

  return (
    <div className="time-ribbon" onKeyDown={(e) => e.key === "Escape" && close()}>
      {cursor !== null && (
        <time
          className="ribbon-now"
          aria-label={"现在 " + now}
          style={{ left: `clamp(18px, ${cursor}%, 100% - 18px)` }}
        >
          {now}
        </time>
      )}
      <div
        className="day-scale"
        ref={track}
        role="toolbar"
        aria-label={day.date + " 工作时段，左右方向键切换，回车查看详情"}
      >
        {items.map((item, i) => (
          <button
            key={item.key}
            type="button"
            className={item.kind}
            style={
              {
                left: item.left + "%",
                width: item.width + "%",
                ...(item.remaining && cursor !== null
                  ? { "--elapsed": ((cursor - item.left) / item.width) * 100 + "%" }
                  : {}),
              } as CSSProperties
            }
            aria-label={[item.range, item.title, item.caption].join("，")}
            aria-current={item.current ? "time" : undefined}
            aria-expanded={item === selected}
            aria-controls={item === selected ? detailId : undefined}
            tabIndex={item === tabStop ? 0 : -1}
            onMouseEnter={() => inspect(item.key)}
            onMouseLeave={() => inspect(undefined)}
            onFocus={() => {
              setFocused(item.key);
              inspect(item.key);
            }}
            onBlur={() => {
              setFocused(undefined);
              inspect(undefined);
            }}
            onKeyDown={(e) => navigate(e, i)}
            onClick={() => {
              expand(item === selected ? undefined : item.key);
              inspect(undefined);
            }}
          />
        ))}
        {draft && (
          <div
            key={candidate?.task.id}
            aria-hidden="true"
            className="ribbon-draft"
            style={{ left: draft.left + "%", width: draft.width + "%" }}
          />
        )}
        {cursor !== null && <i aria-hidden="true" style={{ left: cursor + "%" }} />}
        {hint && (
          <div className="ribbon-hint" aria-hidden="true">
            <time>{hint.range}</time> {hint.title} · {hint.caption}
          </div>
        )}
      </div>
      <div className="ribbon-ticks" aria-hidden="true" style={{ backgroundSize: spacing + "% 3px" }}>
        {labels.map(({ time, left }) => (
          <time key={time} style={{ left: left + "%" }}>
            {time}
          </time>
        ))}
      </div>
      {draft && candidate && (
        <div className="ribbon-projection" key={candidate.task.id}>
          <span>建议</span>
          <time>{candidate.time}</time>
          <b>{candidate.task.title}</b>
        </div>
      )}
      {selected && (
        <div className="ribbon-detail" id={detailId}>
          <div className="ribbon-copy" aria-live="polite" aria-atomic="true">
            <b>{selected.title}</b>
            <div>
              <time>{selected.range}</time> · {selected.caption}
            </div>
          </div>
          <div className="ribbon-controls">
            {items.length > 1 && (
              <>
                <button
                  type="button"
                  aria-label="上一时段"
                  disabled={!index}
                  onClick={() => expand(items[index - 1].key)}
                >
                  <ChevronLeft size={16} />
                </button>
                <button
                  type="button"
                  aria-label="下一时段"
                  disabled={index === items.length - 1}
                  onClick={() => expand(items[index + 1].key)}
                >
                  <ChevronRight size={16} />
                </button>
              </>
            )}
            <button type="button" aria-label="收起时段详情" onClick={close}>
              <X size={15} />
            </button>
          </div>
          {selected.remaining > 0 && (
            <button
              type="button"
              className="ribbon-start"
              onClick={() => openFocus(undefined, Math.min(25, selected.remaining))}
            >
              <Play size={13} fill="currentColor" /> 开始专注
            </button>
          )}
        </div>
      )}
    </div>
  );
}
