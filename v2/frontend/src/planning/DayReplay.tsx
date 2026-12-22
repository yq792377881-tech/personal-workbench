import { Alert, Button, Skeleton } from "antd";
import { Check, ChevronDown, History, Pause, Play, Plus, SkipBack, SkipForward } from "lucide-react";
import { useEffect, useState } from "react";
import { request, useApi } from "../api";
import { minutes } from "../effort/summary";
import { asClock, asMinute } from "./insertion";
import "./dayReplay.css";

const kinds = {
  plan: "计划时段",
  fixed: "固定占用",
  actual: "登记工时",
  created: "新增待办",
  placed: "排入日程",
  moved: "改排",
  done: "完成待办",
};
type Item = { title: string; source: string };
type Event = Item & { kind: keyof typeof kinds; time: string; end?: string; detail?: string };
type Replay = { date: string; planned: number; actual: number | null; events: Event[]; pending: Item[] };
type Props = { date: string; extra: string; append: (text: string) => void };

function time(event: Event) {
  return event.time + (event.end ? "–" + event.end : "");
}

function fact(event: Event) {
  return [time(event), kinds[event.kind], event.title, event.detail, event.source]
    .filter(Boolean)
    .join(" · ");
}

// 排期、实记和变更共用同一时间刻度。相同分钟的多条记录仍能用前后键逐条核对。
function Ruler({ events, index, jump }: { events: Event[]; index: number; jump: (index: number) => void }) {
  const left = Math.floor(asMinute(events[0].time) / 60) * 60;
  const last = events.reduce((end, item) => Math.max(end, asMinute(item.end ?? item.time)), left);
  const right = Math.max(left + 60, Math.ceil(last / 60) * 60);
  const position = (minute: number) => (100 * (minute - left)) / (right - left);
  const event = events[index];
  const current = asMinute(event.time);
  function seek(target: number) {
    let nearest = 0;
    for (let i = 1; i < events.length; i++) {
      if (Math.abs(asMinute(events[i].time) - target) < Math.abs(asMinute(events[nearest].time) - target))
        nearest = i;
    }
    jump(nearest);
  }
  return (
    <div className="replay-ruler">
      <div aria-hidden="true">
        {events.map((item, i) => {
          const at = asMinute(item.time);
          return (
            <i
              key={i}
              data-kind={item.kind}
              data-active={index === i}
              style={{
                left: position(at) + "%",
                width: item.end ? position(asMinute(item.end)) - position(at) + "%" : undefined,
              }}
            />
          );
        })}
        <b style={{ transform: "translateX(" + position(current) + "%)" }} />
      </div>
      <input
        type="range"
        aria-label="拖动回放时间"
        min={left}
        max={right}
        value={current}
        aria-valuetext={time(event) + " " + kinds[event.kind] + " " + event.title}
        onKeyDown={(e) => {
          const next = {
            ArrowLeft: index - 1,
            ArrowDown: index - 1,
            ArrowRight: index + 1,
            ArrowUp: index + 1,
            Home: 0,
            End: events.length - 1,
          }[e.key];
          if (next !== undefined) {
            e.preventDefault();
            jump(Math.min(events.length - 1, Math.max(0, next)));
          }
        }}
        onChange={(e) => seek(e.target.valueAsNumber)}
      />
      <footer aria-hidden="true">
        {[0, 1, 2, 3, 4].map((i) => (
          <time key={i}>{asClock(left + ((right - left) * i) / 4)}</time>
        ))}
      </footer>
    </div>
  );
}

function Player({ data, extra, append }: { data: Replay } & Pick<Props, "extra" | "append">) {
  const { events, pending } = data;
  const [step, setStep] = useState(0);
  const [playing, play] = useState(false);
  const index = Math.min(step, events.length - 1);
  const event = events[index];
  const last = index === events.length - 1;
  function jump(next: number) {
    play(false);
    setStep(next);
  }
  useEffect(() => {
    if (!playing) return;
    if (last) {
      play(false);
      return;
    }
    const pause = () => {
      if (document.hidden) play(false);
    };
    document.addEventListener("visibilitychange", pause);
    const timer = window.setTimeout(() => setStep(index + 1), 2700);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", pause);
    };
  }, [playing, last, index]);
  if (!event && !pending.length) return null;
  const line = event && fact(event);
  const added = !!line && extra.split("\n").includes(line);
  return (
    <section className="day-replay" aria-label="日程回放">
      <header>
        <h2>
          <History size={18} />
          日程回放
        </h2>
        <span>
          待办排期 {minutes(data.planned)}　工时 {minutes(data.actual)}
        </span>
      </header>
      {event ? (
        <>
          <div className="replay-transport">
            <div className="replay-controls">
              <button type="button" aria-label="上一条记录" disabled={!index} onClick={() => jump(index - 1)}>
                <SkipBack size={16} />
              </button>
              <button
                type="button"
                className="replay-play"
                aria-label={playing ? "暂停回放" : last ? "重新播放" : "播放回放"}
                disabled={events.length < 2}
                onClick={() => {
                  if (last) setStep(0);
                  play(!playing);
                }}
              >
                {playing ? <Pause fill="currentColor" size={17} /> : <Play fill="currentColor" size={17} />}
              </button>
              <button type="button" aria-label="下一条记录" disabled={last} onClick={() => jump(index + 1)}>
                <SkipForward size={16} />
              </button>
            </div>
            <Ruler events={events} index={index} jump={jump} />
          </div>
          <div className="replay-current">
            <div aria-live="polite" aria-atomic="true">
              <small>
                <time>{time(event)}</time>　{kinds[event.kind]}　{event.source}
              </small>
              <strong>{event.title}</strong>
              {event.detail && <span>{event.detail}</span>}
            </div>
            {events.length > 1 && (
              <label className="replay-jump">
                {index + 1} / {events.length}
                <ChevronDown size={14} />
                <select
                  aria-label="选择回放记录"
                  value={index}
                  onFocus={() => play(false)}
                  onChange={(e) => jump(Number(e.target.value))}
                >
                  {events.map((item, i) => (
                    <option key={i} value={i}>
                      {time(item)} · {kinds[item.kind]} · {item.title}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <button
              type="button"
              disabled={added}
              onClick={() => {
                play(false);
                append(line);
              }}
            >
              {added ? (
                <>
                  <Check size={15} />
                  已补充
                </>
              ) : (
                <>
                  <Plus size={15} />
                  补充到草稿
                </>
              )}
            </button>
          </div>
        </>
      ) : (
        <p>这一天没有带时间的记录。</p>
      )}
      <footer>
        <span>排期按现存时段，工时按本人登记，改排按确认时间。</span>
        {!!pending.length && (
          <button
            type="button"
            onClick={() => {
              play(false);
              const group = document.getElementById("reflect-open");
              group?.focus({ preventScroll: true });
              group?.scrollIntoView({ block: "nearest" });
            }}
          >
            仍待处理 {pending.length} 项 ↓
          </button>
        )}
      </footer>
    </section>
  );
}

export function DayReplay({ date, extra, append }: Props) {
  const [attempt, retry] = useState(0);
  const { data, error } = useApi(
    () => request<Replay>("/planning/replay/?date=" + encodeURIComponent(date)),
    [date, attempt],
  );
  if (error)
    return (
      <Alert
        type="warning"
        title={"回放不可用 · " + error}
        action={<Button onClick={() => retry((i) => i + 1)}>重试</Button>}
      />
    );
  if (!data || data.date !== date) return <Skeleton active title={false} paragraph={{ rows: 2 }} />;
  return <Player key={date} data={data} extra={extra} append={append} />;
}
