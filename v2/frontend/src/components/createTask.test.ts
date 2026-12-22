import { afterEach, expect, test, vi } from "vitest";
import { createTask } from "./createTask";
afterEach(() => {
  vi.unstubAllGlobals();
});
const input = { title: "核对交接", matterId: 4 };
function mock(status: number, minutes: number | null = null) {
  const call = vi
    .fn()
    .mockResolvedValueOnce(Response.json({ ...input, id: 2 }, { status }))
    .mockResolvedValueOnce(
      Response.json({ today: "2026-12-17", revision: "r", tasks: [{ id: 2, minutes }] }),
    );
  vi.stubGlobal("fetch", call);
  return call;
}
test("输入估时不合法时，尚未创建待办", async () => {
  const call = mock(201);
  await expect(createTask(input, 1.5)).rejects.toThrow("整分钟");
  expect(call).not.toHaveBeenCalled();
});
test("重复待办不覆盖估时", async () => {
  const call = mock(200);
  expect((await createTask(input, 15)).created).toBe(false);
  expect(call).toHaveBeenCalledTimes(1);
});
test("刚创建的待办使用新版本写入估时", async () => {
  const call = mock(201).mockResolvedValueOnce(Response.json({}));
  expect((await createTask(input, 15)).estimateSaved).toBe(true);
  expect(JSON.parse(call.mock.calls[2][1].body)).toEqual({
    revision: "r",
    action: "estimate",
    taskId: 2,
    minutes: 15,
  });
});
test("其他窗口已填估时则保留原值", async () => {
  const call = mock(201, 30);
  expect((await createTask(input, 15)).estimateSaved).toBe(false);
  expect(call).toHaveBeenCalledTimes(2);
});
test("估时保存失败仍返回新待办", async () => {
  mock(201).mockRejectedValueOnce(new Error("断网"));
  expect(await createTask(input, 15)).toMatchObject({ created: true, task: { id: 2 }, estimateSaved: false });
});
