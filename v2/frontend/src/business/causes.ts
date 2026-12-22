import { request } from "../api";

export type Cause = {
  title: string;
  category: "data" | "business" | "mixed" | "unknown";
  status: "pending" | "confirmed" | "rejected";
  amount: string | null;
  check: string;
  support: string;
  counter: string;
  decision: string;
};
export const statusNames = { pending: "待核", confirmed: "已核实", rejected: "已排除" };
export const categoryNames = {
  unknown: "证据不足",
  data: "数据问题",
  business: "业务变化",
  mixed: "两者并存",
};
export type Snapshot = {
  revision: number;
  created: string | null;
  items: Cause[];
  confirmedAmount: string | null;
  residual: string | null;
  warnings: string[];
};
export type Findings = Snapshot & { history: Snapshot[] };
export function candidate(values?: { title: string; check: string }): Cause {
  return {
    title: "",
    category: "unknown",
    status: "pending",
    amount: null,
    check: "",
    support: "",
    counter: "",
    decision: "",
    ...values,
  };
}
export const pathFor = (id: number) => "/comparisons/" + id + "/explanations/";
export const readFindings = (id: number) => request<Findings>(pathFor(id));
export function version(findings: Findings, revision: string | null) {
  if (revision === null) return findings;
  return [findings, ...findings.history].find((v) => v.revision > 0 && String(v.revision) === revision);
}
export function amount(s: string | null) {
  if (s === null) return "待核";
  const [whole, digits = ""] = s.split(".");
  return whole.replace(/\B(?=(\d{3})+(?!\d))/g, ",") + "." + digits.padEnd(2, "0");
}
export function describeFinding(snapshot: Snapshot) {
  const total =
    snapshot.residual === null
      ? "口径待核，暂不计算归因金额。"
      : "已核实定量合计 " +
        amount(snapshot.confirmedAmount) +
        " 元，未解释差额 " +
        amount(snapshot.residual) +
        " 元。";
  return [
    "原因核查 · 第 " + snapshot.revision + " 版　" + total,
    ...snapshot.warnings,
    ...snapshot.items.map((c, i) =>
      [
        i +
          1 +
          ". " +
          statusNames[c.status] +
          " · " +
          categoryNames[c.category] +
          " · " +
          c.title +
          (c.amount !== null ? " · " + amount(c.amount) + " 元" : ""),
        c.check && "核查思路　" + c.check,
        c.support && "支持证据　" + c.support,
        c.counter && "反证　" + c.counter,
        c.decision && "判断依据　" + c.decision,
      ]
        .filter(Boolean)
        .join("\n"),
    ),
  ].join("\n");
}
