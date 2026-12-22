import { expect, test } from "vitest";
import type { TaskRef } from "../types";
import { cannotReopen, dependencyGroups, isBlocked } from "./model";

const done: TaskRef = { id: 1, title: "核对", dueDate: null, status: "done" };
const pending: TaskRef = { ...done, id: 2, status: "todo" };
const middle = { ...pending, id: 3, prerequisites: [done, pending], dependents: [{ ...pending, id: 4 }] };

test("可推进与等待前置只统计未完成项，影响后续可同时有前置", () => {
  const scope = [done, pending, middle];
  const groups = dependencyGroups(scope);
  expect(groups.all).toEqual(scope);
  expect(groups.ready).toEqual([pending]);
  expect(groups.blocked).toEqual([middle]);
  expect(groups.upstream).toEqual([middle]);
  expect(isBlocked({ ...middle, prerequisites: [done] })).toBe(false);
});
test("只有存在已完成的后续才禁止撤销完成", () => {
  expect(cannotReopen({ ...done, dependents: [pending] })).toBe(false);
  expect(cannotReopen({ ...done, dependents: [pending, { ...done, id: 4 }] })).toBe(true);
});
