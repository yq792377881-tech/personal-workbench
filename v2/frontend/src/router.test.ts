import { expect, test } from "vitest";
import { personalRoute } from "./router";

test("停用的专题书签回到今日，不带入同编号的其他记录", () => {
  for (const raw of ["/business?focus=2", "/causes?focus=2&revision=3"]) {
    const route = personalRoute(raw);
    expect(route.path).toBe("/today");
    expect(route.query.size).toBe(0);
  }
});

test("旧关联链接不会再启动创建流程", () => {
  for (const path of ["/attention", "/review"]) {
    const route = personalRoute(path + "?comparison=2&revision=3&cause=1&new=1");
    expect(route.path).toBe(path);
    expect(route.query.size).toBe(0);
  }
});

test("普通记录链接、笔记引用和月复盘仍可使用", () => {
  for (const raw of ["/attention?focus=3&view=history", "/review?fromNote=1", "/reflect?span=month"]) {
    const route = personalRoute(raw);
    expect(route.path + "?" + route.query.toString()).toBe(raw);
  }
});
