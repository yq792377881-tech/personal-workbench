import { afterEach, expect, test, vi } from "vitest";
import { defaultPreferences, readPreferences, savePreferences } from "./model";

afterEach(() => {
  vi.unstubAllGlobals();
});

test("只保存首页展示选项，额外传入的工作内容不会落盘", () => {
  const store = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    setItem: (key: string, value: string) => store.set(key, value),
    getItem: (key: string) => store.get(key) ?? null,
  });
  expect(readPreferences()).toEqual(defaultPreferences);
  const prefs = {
    density: "compact",
    view: "day",
    sort: "weekly",
    limit: 12,
    attention: false,
    matters: false,
    goals: true,
  } as const;
  const withExtra = { ...prefs, title: "测试待办", taskId: 4 };
  expect(savePreferences(withExtra)).toBe(true);
  expect([...store.values()].map((v) => JSON.parse(v))).toEqual([prefs]);
  expect(readPreferences()).toEqual(prefs);
});

test("已有偏好逐项校验，未知视图与无效数据不影响合法字段", () => {
  const raw = {
    density: "compact",
    view: "toString",
    sort: ["weekly"],
    limit: "12",
    goals: false,
    matters: 0,
  };
  vi.stubGlobal("localStorage", { getItem: () => JSON.stringify(raw) });
  expect(readPreferences()).toEqual({ ...defaultPreferences, density: "compact", goals: false });
});

test("损坏的偏好只回退到默认值，不主动覆盖", () => {
  const setItem = vi.fn();
  vi.stubGlobal("localStorage", { getItem: () => "{", setItem });
  expect(readPreferences()).toEqual(defaultPreferences);
  expect(setItem).not.toHaveBeenCalled();
});

test("存储被禁用时可使用默认设置，写入失败如实返回", () => {
  const deny = () => {
    throw new Error("访问被拒绝");
  };
  vi.stubGlobal("localStorage", { getItem: deny, setItem: deny });
  expect(readPreferences()).toEqual(defaultPreferences);
  expect(savePreferences(defaultPreferences)).toBe(false);
});

test("兼容未设置动效的旧配置，标准与减少偏好可以恢复", () => {
  let saved = "";
  vi.stubGlobal("localStorage", {
    getItem: () => saved,
    setItem: (_: string, v: string) => {
      saved = v;
    },
  });
  for (const motion of ["standard", "reduced", "rich"] as const) {
    expect(savePreferences({ ...defaultPreferences, motion })).toBe(true);
    expect(readPreferences().motion ?? "rich").toBe(motion);
  }
  expect(JSON.parse(saved)).toEqual(defaultPreferences);
  saved = '{"motion":"none"}';
  expect(readPreferences()).toEqual(defaultPreferences);
});

test("旧版关闭个人跟进仍默认显示项目，显式隐藏项目后可以恢复", () => {
  let saved = '{"attention":false}';
  vi.stubGlobal("localStorage", {
    getItem: () => saved,
    setItem: (_: string, v: string) => { saved = v; },
  });
  expect(readPreferences().projects).not.toBe(false);
  savePreferences({ ...readPreferences(), projects: false });
  expect(readPreferences()).toMatchObject({ projects: false, attention: false });
  savePreferences(defaultPreferences);
  expect(readPreferences()).toEqual(defaultPreferences);
});
