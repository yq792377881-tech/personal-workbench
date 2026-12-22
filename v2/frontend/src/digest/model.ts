import dayjs from "dayjs";
export const spans = { month: "月度", quarter: "季度", year: "年度", custom: "自定义 / 专题" };
export type Span = keyof typeof spans;
export const groups = {
  done: "期内完成",
  milestone: "里程碑",
  ongoing: "当前未完成",
  risk: "风险",
  next: "下一步",
};
export type Group = keyof typeof groups;
export interface Fact {
  key: string;
  group: Group;
  title: string;
  date: string | null;
  dateKind?: "排期" | "计划" | "截止" | "目标" | null;
  detail: string;
  evidence: string;
  task: number | null;
  matter: number | null;
  project: number | null;
  verified: boolean;
  warnings: string[];
}
export interface Digest {
  start: string;
  end: string;
  today: string;
  nextStart: string;
  nextEnd: string;
  projects: { id: number; title: string; archived: boolean; matterIds: number[] }[];
  matters: { id: number; title: string }[];
  results: Fact[];
}
export interface Scope {
  start: string;
  end: string;
  project?: number;
  matter?: number;
}
export function period(span: Exclude<Span, "custom">, anchor: string) {
  const date = dayjs(anchor);
  const month = date.startOf("month");
  const quarter = Math.floor(date.month() / 3);
  const start =
    span === "year" ? date.startOf("year") : span === "quarter" ? month.month(quarter * 3) : month;
  const end = start.add(span === "year" ? 12 : span === "quarter" ? 3 : 1, "month").subtract(1, "day");
  return { start: start.format("YYYY-MM-DD"), end: end.format("YYYY-MM-DD") };
}
export function pathFor({ start, end, project, matter }: Scope) {
  const params = new URLSearchParams({ start, end });
  if (project != null) params.set("project", String(project));
  if (matter != null) params.set("matter", String(matter));
  return "/digest/?" + params.toString();
}
export function reference(f: Fact) {
  return [f.project && "项目 #" + f.project, f.matter && "领域 #" + f.matter, f.task && "待办 #" + f.task]
    .filter(Boolean)
    .join(" · ");
}
export function destination(f: Fact) {
  return f.task
    ? "#/tasks?focus=" + f.task
    : f.matter
      ? "#/matters/" + f.matter
      : f.project
        ? "#/projects?focus=" + f.project
        : undefined;
}

export interface Inclusion {
  fact: Fact;
  detail?: boolean;
  evidence?: boolean;
}
export function selectedRows(data: Digest, choices: Map<string, Inclusion>) {
  // 刷新后同一编号的内容可能变化，勾选和个人内容授权只对核对过的版本有效。
  return data.results.flatMap((f) => {
    const picked = choices.get(f.key);
    return picked && (picked.fact === f || JSON.stringify(picked.fact) === JSON.stringify(f)) ? [picked] : [];
  });
}
export function timestamp(f: Fact, today: string) {
  if (f.group === "done") return f.date ? "完成 " + f.date : "完成日期待核";
  const day = f.date ? " · " + (f.dateKind ?? "相关日期") + " " + f.date : "";
  if (f.group === "next") return "下期安排（按 " + today + " 记录）" + day;
  if (f.group === "milestone")
    return "当前进度 · " + today + " · " + (f.date ? "目标 " + f.date : "目标日期未定");
  return "当前状态 · " + today + day;
}
function literal(value: string) {
  return value
    .replace(/\s+/g, " ")
    .trim()
    .replace(/[\\*_<>\[\]`]/g, (c) => "\\" + c);
}
export function markdown(data: Digest, heading: string, scope: string, chosen: Inclusion[]) {
  const lines = ["# " + literal(heading), "", "期间　" + data.start + " 至 " + data.end];
  if (scope) lines.push("", "范围　" + literal(scope));
  for (const key of Object.keys(groups) as Group[]) {
    const rows = chosen.filter((p) => p.fact.group === key);
    if (!rows.length) continue;
    lines.push("", "## " + groups[key] + "（" + rows.length + " 条）", "");
    for (const { fact: f, detail, evidence } of rows) {
      lines.push(
        "- " +
          literal(f.title) +
          "　（" +
          [timestamp(f, data.today), reference(f)].filter(Boolean).join(" · ") +
          "）",
      );
      if (detail && f.detail) lines.push("  - " + literal(f.detail));
      if (evidence && f.evidence) lines.push("  - 依据　" + literal(f.evidence));
    }
  }
  return lines.join("\n") + "\n";
}
