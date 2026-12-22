type Cause = {
  title: string;
  status: "pending" | "confirmed" | "rejected";
  support: string;
  counter: string;
  decision: string;
  amount: string | null;
};

type Version = { revision: number; items: Cause[] };
export type ExplanationLog = Version & { history: Version[] };
type Reference = { comparison: number; revision: number; cause: number };

function positive(value: string | null) {
  return value && /^[1-9]\d*$/.test(value) && Number.isSafeInteger(Number(value)) ? Number(value) : null;
}

export function readCause(query: URLSearchParams): Reference | null {
  if (!query.has("revision") && !query.has("cause")) return null;
  const [comparison, revision, cause] = ["comparison", "revision", "cause"].map((key) =>
    query.getAll(key).length === 1 ? positive(query.get(key)) : null,
  );
  if (!comparison || !revision || !cause || cause > 30) {
    throw new Error("核查链接缺少有效的比较编号、版本或原因序号，请回到原因核查重新选择。");
  }
  return { comparison, revision, cause };
}

function excerpt(value: string) {
  const line = value.replace(/\s+/g, " ").trim();
  return line.length > 120 ? line.slice(0, 120) + "…" : line;
}

// 跟进仍关联原经营比较。首行留存版本和一基序号，正文可独立修改。
export function causeDraft(log: ExplanationLog, ref: Reference, period: string) {
  const version = log.revision === ref.revision ? log : log.history.find((v) => v.revision === ref.revision);
  const item = version?.items[ref.cause - 1];
  if (!item) throw new Error("未找到指定版本的原因，请回到原因核查重新选择。");
  const pending = item.status === "pending";
  const confirmed = item.status === "confirmed";
  const state = pending ? "待核，暂不归因" : confirmed ? "已核实" : "已排除";
  const title = (pending ? "核查" : confirmed ? "跟进" : "复查排除依据") + " · " + item.title;
  const amount = confirmed && item.amount !== null ? " · 已核实金额 " + item.amount + " 元" : "";
  const reason = [
    "【原因核查 · 比较 #" + ref.comparison + " · 版本 " + ref.revision + " · 第 " + ref.cause + " 项】",
    period + " · " + state + amount + " · " + item.title,
    item.support && "支持依据 · " + excerpt(item.support),
    item.counter && "反驳依据 · " + excerpt(item.counter),
    item.decision && (pending ? "核查方向 · " : "裁定依据 · ") + excerpt(item.decision),
  ]
    .filter(Boolean)
    .join("\n");
  return { title, reason };
}

export function savedCause(comparison: number | null, reason: string) {
  const [line, ...rest] = reason.split("\n");
  const match = /^【原因核查 · 比较 #([1-9]\d*) · 版本 ([1-9]\d*) · 第 ([1-9]\d*) 项】$/.exec(line);
  if (
    !match ||
    !comparison ||
    positive(match[1]) !== comparison ||
    !positive(match[2]) ||
    !positive(match[3]) ||
    Number(match[3]) > 30
  )
    return null;
  return {
    line,
    body: rest.join("\n"),
    href: "#/causes?focus=" + comparison + "&revision=" + match[2],
  };
}
