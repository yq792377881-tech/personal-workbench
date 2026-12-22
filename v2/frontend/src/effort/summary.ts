export type Scope = "day" | "week" | "month";
export type Breakdown = { title: string; matter: number | null; planned: number; actual: number | null };
export type Activity = Breakdown & { task: number | null; delays: number; dates: string[]; missing: boolean };
export type Effort = {
  today: string;
  start: string;
  end: string;
  planned: number;
  actual: number | null;
  missing: number;
  groups: (Breakdown & { missing: number })[];
  tasks: Activity[];
};
export type Filter = "all" | "missing" | "delays";
export const effortUrl = (span: Scope, date: string) =>
  "/effort/?" + new URLSearchParams({ date, span }).toString();
export function minutes(value: number | null) {
  if (value === null) return "未登记";
  if (value < 60) return value + " 分钟";
  const min = value % 60;
  return Math.floor(value / 60) + " 小时" + (min ? " " + min + " 分" : "");
}
export function visibleTasks(tasks: Activity[], filter: Filter, matter: number | null | undefined) {
  return tasks
    .filter(
      (t) =>
        (matter === undefined || t.matter === matter) &&
        (filter === "missing" ? t.missing : filter === "delays" ? t.delays >= 2 : true),
    )
    .sort((a, b) => b.delays - a.delays || Number(b.missing) - Number(a.missing) || b.planned - a.planned);
}
