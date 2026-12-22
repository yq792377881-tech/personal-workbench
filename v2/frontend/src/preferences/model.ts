export const viewLabels = {
  open: "全部",
  day: "今天要做",
  today: "今天到期",
  ready: "待安排",
  blocked: "等前置",
};

export const sortLabels = {
  default: "默认顺序",
  priority: "高优先级在前",
  weekly: "周目标在前",
  manual: "手动顺序",
};

export type HomePreferences = {
  motion?: "rich" | "standard" | "reduced";
  density: "standard" | "compact";
  view: keyof typeof viewLabels;
  sort: keyof typeof sortLabels;
  limit: 5 | 7 | 12;
  attention: boolean;
  projects?: boolean;
  goals: boolean;
  matters: boolean;
};

export const defaultPreferences: HomePreferences = {
  density: "standard",
  view: "open",
  sort: "default",
  limit: 7,
  attention: true,
  goals: true,
  matters: true,
};

const key = "lab-workbench.home.v1";

// 仅保留展示偏好，避免额外传入的工作内容被写入浏览器。
function normalize(value: unknown): HomePreferences {
  if (!value || typeof value !== "object") return { ...defaultPreferences };
  const p = value as Partial<HomePreferences>;
  return {
    ...(p.motion === "standard" || p.motion === "reduced" ? { motion: p.motion } : {}),
    density: p.density === "compact" ? "compact" : defaultPreferences.density,
    view: typeof p.view === "string" && Object.hasOwn(viewLabels, p.view) ? p.view : defaultPreferences.view,
    sort: typeof p.sort === "string" && Object.hasOwn(sortLabels, p.sort) ? p.sort : defaultPreferences.sort,
    limit: p.limit === 5 || p.limit === 12 ? p.limit : defaultPreferences.limit,
    attention: typeof p.attention === "boolean" ? p.attention : defaultPreferences.attention,
    ...(p.projects === false ? { projects: false } : {}),
    goals: typeof p.goals === "boolean" ? p.goals : defaultPreferences.goals,
    matters: typeof p.matters === "boolean" ? p.matters : defaultPreferences.matters,
  };
}

export function readPreferences(): HomePreferences {
  try {
    return normalize(JSON.parse(localStorage.getItem(key) ?? "null"));
  } catch {
    return { ...defaultPreferences };
  }
}

export function savePreferences(value: HomePreferences): boolean {
  try {
    localStorage.setItem(key, JSON.stringify(normalize(value)));
    return true;
  } catch {
    return false;
  }
}
