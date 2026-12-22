import type { AttentionItem } from "./api";

export type MatterScope = number | "none" | "all";

export function matterScope(query: URLSearchParams): MatterScope | "invalid" {
  const values = query.getAll("matter");
  if (!values.length) return "all";
  if (values.length !== 1) return "invalid";
  const value = values[0];
  if (value === "none") return value;
  return /^[1-9]\d*$/.test(value) && Number.isSafeInteger(Number(value)) ? Number(value) : "invalid";
}

export function inScope(item: Pick<AttentionItem, "matter" | "comparison">, scope: MatterScope) {
  if (scope === "all") return true;
  if (item.comparison !== null) return false;
  return scope === "none" ? item.matter === null : item.matter === scope;
}

export function attentionParams(scope: MatterScope, closed: boolean, focus?: number) {
  return { matter: scope === "all" ? undefined : scope, view: closed ? "history" : undefined, focus };
}
