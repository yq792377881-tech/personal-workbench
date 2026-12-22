import { expect, test } from "vitest";
import { attentionParams, inScope, matterScope } from "./matterScope";

test("只接受明确的单个事项编号或未归属筛选，避免从链接误绑其他事项", () => {
  const parse = (query: string) => matterScope(new URLSearchParams(query));
  expect(parse("")).toBe("all");
  expect(parse("new=waiting&matter=13")).toBe(13);
  expect(parse("matter=none")).toBe("none");
  for (const raw of ["", "-1", "0", "1e2", "12&matter=23", "9007199254740992", "none&matter=12"]) {
    expect(parse("matter=" + raw)).toBe("invalid");
  }
});

test("按事项编号匹配，旧专题保留在全部记录，不计入未归属或个人事项", () => {
  const linked = { matter: 3, comparison: null };
  const none = { matter: null, comparison: null };
  const old = { matter: null, comparison: 1 };
  expect([linked, none, old].filter((i) => inScope(i, "all"))).toEqual([linked, none, old]);
  expect([linked, none, old].filter((i) => inScope(i, "none"))).toEqual([none]);
  expect([linked, none, old].filter((i) => inScope(i, 3))).toEqual([linked]);
  expect(inScope(linked, 4)).toBe(false);
});

test("切换视图和保存时保留筛选与定位，不重新触发新建", () => {
  expect(attentionParams("all", false)).toEqual({ matter: undefined, view: undefined, focus: undefined });
  expect(attentionParams(5, true, 9)).toEqual({ matter: 5, view: "history", focus: 9 });
  expect(attentionParams("none", false, 6)).toEqual({ matter: "none", view: undefined, focus: 6 });
});
