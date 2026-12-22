import { clock } from "../effort/interval";

export const minute = 60_000;
export const maxMinutes = 180;

export interface Session {
  taskId?: number;
  // 暂停后不再把本次投入视为一个连续的工时时段。
  startedAt?: number;
  minutes: number;
  remaining: number;
  deadline: number | null;
  finished: boolean;
}

export function validMinutes(value: number) {
  return Number.isInteger(value) && value >= 1 && value <= maxMinutes;
}

export function start(taskId: number | undefined, minutes: number, now: number): Session {
  const remaining = minutes * minute;
  return { taskId, startedAt: now, minutes, remaining, deadline: now + remaining, finished: false };
}

export function timeLeft(session: Session, now: number) {
  if (session.deadline === null) return session.remaining;
  return Math.max(0, Math.min(session.remaining, session.deadline - now));
}

export function change(session: Session, action: "pause" | "resume" | "finish", now: number): Session {
  if (session.finished) return session;
  const remaining = timeLeft(session, now);
  if (action === "resume" && remaining > 0)
    return { ...session, startedAt: undefined, deadline: now + remaining };
  const finished = action === "finish" || !remaining;
  const startedAt = finished && session.deadline !== null ? session.startedAt : undefined;
  return { ...session, startedAt, remaining, deadline: null, finished };
}

const shanghai = new Intl.DateTimeFormat("sv-SE", {
  timeZone: "Asia/Shanghai",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

function localTime(timestamp: number) {
  const p = Object.fromEntries(shanghai.formatToParts(timestamp).map((part) => [part.type, part.value]));
  return { day: p.year + "-" + p.month + "-" + p.day, minute: Number(p.hour) * 60 + Number(p.minute) };
}

export function focusInterval(session: Session): { day: string; start: string; end: string } | undefined {
  const { startedAt, finished, minutes, remaining } = session;
  const elapsed = minutes * minute - remaining;
  if (!finished || startedAt === undefined || elapsed < minute) return;
  const first = localTime(startedAt);
  // 先按真实结束时间检查跨日，再按完整分钟截取，避免把零头进位。
  if (first.day !== localTime(startedAt + elapsed).day) return;
  return {
    day: first.day,
    start: clock(first.minute),
    end: clock(first.minute + Math.floor(elapsed / minute)),
  };
}

export function timeText(seconds: number) {
  const digits = (n: number) => String(n).padStart(2, "0");
  return digits(Math.floor(seconds / 60)) + ":" + digits(seconds % 60);
}

// 仅保留编号和时钟，不缓存待办原文。暂停、继续等状态切换才落盘。
function key() {
  return "workbench:focus:v1:" + location.pathname;
}

export function persist(session: Session | null) {
  try {
    if (session) sessionStorage.setItem(key(), JSON.stringify(session));
    else sessionStorage.removeItem(key());
    return true;
  } catch {
    return false;
  }
}

export function restore(): Session | null {
  try {
    const data = JSON.parse(sessionStorage.getItem(key()) ?? "null");
    if (!data || !validMinutes(data.minutes)) return null;
    const { taskId, minutes, remaining, deadline, finished } = data;
    if (taskId !== undefined && (!Number.isSafeInteger(taskId) || taskId < 1)) return null;
    if (!Number.isInteger(remaining) || remaining < 0 || remaining > minutes * minute) return null;
    if (typeof finished !== "boolean" || (!finished && !remaining)) return null;
    if (deadline !== null && (!Number.isSafeInteger(deadline) || deadline <= 0 || finished)) return null;
    const startedAt =
      Number.isSafeInteger(data.startedAt) &&
      data.startedAt > 0 &&
      Number.isFinite(+new Date(data.startedAt + minutes * minute)) &&
      (finished || deadline === data.startedAt + minutes * minute)
        ? data.startedAt
        : undefined;
    const session = { taskId, startedAt, minutes, remaining, deadline, finished };
    const now = Date.now();
    return timeLeft(session, now) === 0 ? change(session, "finish", now) : session;
  } catch {
    return null;
  }
}
