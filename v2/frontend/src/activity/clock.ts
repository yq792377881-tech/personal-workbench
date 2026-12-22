const minute = 60_000;
export function shanghai(ms: number) {
  return new Date(ms + 480 * minute).toISOString().slice(0, 16);
}
export function later(now: number, after: number | "tomorrow") {
  return after === "tomorrow"
    ? shanghai(now + 1440 * minute).slice(0, 10) + "T09:00"
    : shanghai(Math.ceil(now / minute) * minute + after * minute);
}
export function absolute(input: string) {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(input)) return null;
  const ms = Date.parse(input + ":00+08:00");
  return Number.isFinite(ms) && shanghai(ms) === input ? new Date(ms).toISOString() : null;
}
export function dueKeys(rows: { taskId: number; revision: number; at: string }[], now: string) {
  return rows.filter((r) => Date.parse(r.at) <= Date.parse(now)).map((r) => r.taskId + "-" + r.revision);
}
