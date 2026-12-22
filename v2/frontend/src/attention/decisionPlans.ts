export const dimensions = ["收益", "成本", "风险", "约束", "依据", "缺口"] as const;
export function emptyPlan() {
  return { name: "", 收益: "", 成本: "", 风险: "", 约束: "", 依据: "", 缺口: "" };
}
export type Plan = ReturnType<typeof emptyPlan>;
export interface Plans {
  plans: Plan[];
  preferred: number | null;
  why: string;
}
export function emptyPlans(): Plans {
  return { plans: [emptyPlan(), emptyPlan()], preferred: null, why: "" };
}
const reserved = "【个人方案比较";
const start = reserved + " · v1】";
const end = reserved + "结束 · v1】";
const invalid = "方案比较区段不完整、重复或已被手动改动。已保留原文，请先核对判断依据。";

export function problem(value: Plans) {
  const { plans, preferred, why } = value;
  if (plans.length < 2 || plans.length > 4) return "请保留 2 至 4 个方案。";
  if (plans.some((p) => !p.name.trim() || /[\r\n]/.test(p.name))) return "请为每个方案填写名称。";
  if (new Set(plans.map((p) => p.name.trim().normalize("NFKC").toLowerCase())).size !== plans.length)
    return "请用不同的名称区分方案。";
  if (preferred !== null && (!Number.isInteger(preferred) || !plans[preferred])) return "请重新选择倾向。";
  if ([why, ...plans.flatMap((p) => Object.values(p))].some((s) => s.includes(reserved) || s.includes("\r")))
    return "内容中包含区段标记或特殊换行，请修改后再试。";
  return "";
}

// 段内多行文本以两个全角空格续行，区段外原文（含后续追加的线索）不参与编码。
function encode(value: Plans) {
  const line = (label: string, text: string) => label + "　" + text.replaceAll("\n", "\n　　");
  return [
    start,
    line("当前倾向", value.preferred === null ? "暂不选择" : "方案 " + (value.preferred + 1)),
    line("判断理由", value.why),
    ...value.plans.flatMap((p, i) => [
      line("方案 " + (i + 1), p.name),
      ...dimensions.map((key) => line(key, p[key])),
    ]),
    end,
  ].join("\n");
}

export function readPlans(reason: string) {
  if (!reason.includes(reserved)) return null;
  const offset = reason.indexOf(start);
  const limit = reason.indexOf(end) + end.length;
  if (
    reason.split(reserved).length !== 3 ||
    offset < 0 ||
    limit <= offset ||
    (offset > 0 && reason[offset - 1] !== "\n") ||
    (limit < reason.length && reason[limit] !== "\n")
  )
    throw new Error(invalid);
  const block = reason.slice(offset, limit);
  const lines = block.split("\n");
  let at = 1;
  function field(label: string) {
    const prefix = label + "　";
    const row = lines[at++];
    if (!row?.startsWith(prefix)) throw new Error(invalid);
    const values = [row.slice(prefix.length)];
    while (lines[at]?.startsWith("　　")) values.push(lines[at++].slice(2));
    return values.join("\n");
  }
  const choice = field("当前倾向");
  const preferred = choice === "暂不选择" ? null : Number(choice.slice(3)) - 1;
  const why = field("判断理由");
  const plans: Plan[] = [];
  while (at < lines.length - 1 && plans.length < 4) {
    const plan = emptyPlan();
    plan.name = field("方案 " + (plans.length + 1));
    for (const key of dimensions) plan[key] = field(key);
    plans.push(plan);
  }
  const value = { plans, preferred, why };
  if (problem(value) || encode(value) !== block) throw new Error(invalid);
  return { offset, limit, value };
}

export function applyPlans(original: string, current: string, value: Plans) {
  if (current !== original) throw new Error("判断依据已变更，请核对原文后重新比较。");
  const found = readPlans(current);
  const error = problem(value);
  if (error) throw new Error(error);
  const block = encode(value);
  return found
    ? current.slice(0, found.offset) + block + current.slice(found.limit)
    : current + (current ? "\n\n" : "") + block;
}
export function appendChoice(current: string, value: Plans) {
  if (value.preferred === null || problem(value)) throw new Error("请先选择倾向方案。");
  const text =
    "选择方案　" + value.plans[value.preferred].name + (value.why.trim() ? "\n判断理由　" + value.why : "");
  if (current === text || current.endsWith("\n\n" + text)) return current;
  return current + (current ? "\n\n" : "") + text;
}

// 只拆出紧邻区段的一组分隔换行。原文自身的空行及区段后附加的引文保持原位。
export function reasonParts(reason: string) {
  const found = readPlans(reason);
  if (!found) return null;
  const head = reason.slice(0, found.offset);
  const tail = reason.slice(found.limit);
  const left = head.match(/(?:\r?\n){1,2}$/)?.[0] ?? "";
  const right = tail.match(/^(?:\r?\n){1,2}/)?.[0] ?? "";
  const before = head.slice(0, head.length - left.length);
  const after = tail.slice(right.length);
  const block = reason.slice(found.offset, found.limit);
  return {
    before,
    after,
    hasTail: !!tail,
    value: found.value,
    update: (which: "before" | "after", text: string) => {
      if (text.includes(reserved))
        throw new Error("文字中含有方案区段标记，请去除标记后重试。原内容已保留。");
      if (which === "before") return text + (left || (text ? "\n\n" : "")) + block + tail;
      return head + block + (right || (text ? "\n\n" : "")) + text;
    },
  };
}
