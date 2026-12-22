export const validityLabels = { pending: "待验证", valid: "已验证", retired: "已停用" } as const;
export type Validity = keyof typeof validityLabels;

export interface ReviewInput {
  title: string;
  fact: string;
  decision: string;
  method: string;
  reference: string;
  matter: number | null;
  applicability: string;
  validity: Validity;
  validation: string;
}
export interface Review extends ReviewInput {
  id: number;
  date: string;
  revision: number;
  validatedOn: string | null;
}

export function reviewPayload(input: ReviewInput, original: Review | null, checkedAgain = false) {
  const { title, fact, decision, method, reference, matter, applicability, validity, validation } = input;
  const checked = validity !== "pending";
  const revalidate =
    checked &&
    (checkedAgain ||
      original?.validity !== validity ||
      original.method !== method ||
      original.applicability !== applicability ||
      original.validation !== validation);
  return {
    title,
    fact,
    decision,
    method,
    reference,
    matter: matter ?? null,
    applicability,
    validity,
    validation: checked ? validation : "",
    revision: original?.revision,
    ...(revalidate ? { revalidate: true } : {}),
  };
}

export function matchesReview(item: Review, text: string, status: Validity | "all", matter: string) {
  if (status !== "all" && (!item.method.trim() || item.validity !== status)) return false;
  const query = text.trim().toLowerCase();
  return [
    item.title,
    item.fact,
    item.method,
    item.reference,
    item.decision,
    item.date,
    item.applicability,
    item.validation,
    item.validatedOn,
    matter,
  ].some((value) => value?.toLowerCase().includes(query));
}

export function reviewMarkdown(item: Review, matter: string) {
  const lines = ["# " + item.title, item.date];
  if (matter) lines.push("关联领域 " + matter);
  lines.push("## 事实与结果", item.fact);
  if (item.decision) lines.push("## 判断与依据", item.decision);
  if (item.method) {
    lines.push(
      "## 可复用的方法与例外",
      validityLabels[item.validity] + (item.validatedOn ? " · " + item.validatedOn : ""),
      item.method,
    );
  }
  if (item.applicability) lines.push("## 适用条件", item.applicability);
  if (item.validation)
    lines.push(item.validity === "retired" ? "## 停用原因" : "## 验证依据", item.validation);
  if (item.reference) lines.push("## 相关资料", item.reference);
  return lines.join("\n\n");
}
