// 只保存活动待办编号。浏览器按来源隔离，额外区分同地址下的路径和数据环境。
export function orderKey(demo: boolean | undefined, path = location.pathname) {
  return typeof demo === "boolean" ? "lab-workbench.order.v1:" + (demo ? "demo:" : "daily:") + path : null;
}

export function readOrder(key: string | null) {
  if (!key) return { key, ids: [] as number[], warning: "暂时无法确认数据环境，已暂停手动排序。" };
  try {
    const value: unknown = JSON.parse(localStorage.getItem(key) ?? "[]");
    if (!Array.isArray(value)) throw new Error();
    const ids = new Set<number>();
    for (const id of value) if (Number.isSafeInteger(id) && id > 0) ids.add(id);
    return { key, ids: [...ids], warning: "" };
  } catch {
    return { key, ids: [] as number[], warning: "无法读取本机排序，当前使用默认顺序。" };
  }
}

export function saveOrder(key: string, ids: number[]) {
  try {
    if (ids.length) localStorage.setItem(key, JSON.stringify(ids));
    else localStorage.removeItem(key);
    return { key, ids, warning: "" };
  } catch {
    return { key, ids, warning: "浏览器无法保存排序，本次调整仅在当前页面有效。" };
  }
}

// 首次按原清单顺序展示。新建项优先显示，已手动移过的项不再被置顶。
export function activeOrder(active: number[], saved: number[], recent: number[] = []) {
  const remaining = new Set(active);
  const ranked = saved.filter((id) => remaining.delete(id));
  const fresh = recent.filter((id) => remaining.delete(id));
  return [...fresh, ...ranked, ...remaining];
}

// 只交换当前屏幕上参与排序的位置，未展开和被筛除的项保持原位。
export function moveVisible(full: number[], visible: number[], from: number, to: number) {
  const start = visible.indexOf(from);
  const end = visible.indexOf(to);
  if (start < 0 || end < 0 || start === end) return full;
  const moved = [...visible];
  moved.splice(start, 1);
  moved.splice(end, 0, from);
  const slots = new Set(visible);
  let i = 0;
  return full.map((id) => (slots.has(id) ? moved[i++] : id));
}
