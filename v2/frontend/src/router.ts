import { useSyncExternalStore } from "react";

export interface Route {
  path: string;
  query: URLSearchParams;
}

// 旧书签不再进入已停用的专题，也不触发复盘或跟进的新建表单。
export function personalRoute(raw: string): Route {
  const [path, search = ""] = raw.split("?");
  const query = new URLSearchParams(search);
  if (path === "/business" || path === "/causes") return { path: "/today", query: new URLSearchParams() };
  if ((path === "/attention" || path === "/review") && query.has("comparison"))
    return { path, query: new URLSearchParams() };
  return { path: path || "/today", query };
}

// useSyncExternalStore 要求快照是稳定引用：同一个 hash 必须返回同一个对象，
// 否则 React 会认为状态一直在变，陷入死循环。这里按原始字符串缓存。
let cachedRaw: string | null = null;
let cachedRoute: Route = { path: "/today", query: new URLSearchParams() };

function snapshot(): Route {
  const raw = window.location.hash.replace(/^#/, "") || "/today";
  if (raw !== cachedRaw) {
    cachedRaw = raw;
    cachedRoute = personalRoute(raw);
  }
  return cachedRoute;
}

function subscribe(notify: () => void) {
  window.addEventListener("hashchange", notify);
  return () => window.removeEventListener("hashchange", notify);
}

export function useRoute(): Route {
  return useSyncExternalStore(subscribe, snapshot, snapshot);
}

export function navigate(path: string, params: Record<string, string | number | null | undefined> = {}) {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null && value !== "") {
      search.set(key, String(value));
    }
  }
  const text = search.toString();
  window.location.hash = text ? `${path}?${text}` : path;
}
