import { expect, test } from "vitest";
import type { MatterStatus } from "../types";
import { matterSuggestions } from "./matterSuggestions";

const matter = (id: number, title: string, status: MatterStatus = "active") => ({
  id,
  number: id + 10,
  title,
  status,
});
const row = (title: string, name = "粘贴消息", logId: number | null = null) => ({
  source: { name, content: "当前\n原文", logId },
  clue: { title, topic: title },
});
const shift = matter(3, "轮班安排优化");

test("只根据勾选的线索及材料名推荐，保留同名事项的不同编号", () => {
  const options = [shift, matter(5, shift.title, "waiting"), matter(8, "交付时效跟踪", "not_started")];
  const a = row("核对轮班安排优化的交接记录");
  const b = row("补充交付清单", "交付时效跟踪.md");
  const result = matterSuggestions([b, a], options, [], []);
  expect(result.map((s) => s.matter.number)).toEqual([13, 15, 18]);
  expect(result[0].reason).toContain("所选线索");
  expect(result[2].reason).toContain("材料名称");
  expect(matterSuggestions([b], options, [], []).map((s) => s.matter.id)).toEqual([8]);
  expect(matterSuggestions([], options, [], [])).toEqual([]);
});

test("不推荐完成、搁置、仅部分重合以及缺少具体主题的事项", () => {
  const item = row("整理工作会议纪要、交接时间、确认任务及月度例会周报");
  item.source.content = "其他段落提到轮班安排优化";
  const options = [
    shift,
    matter(4, "交接时间", "done"),
    matter(5, "交接时间", "parked"),
    matter(6, "会议纪要"),
    matter(7, "交接"),
    matter(8, "粘贴消息"),
    matter(9, "确认任务"),
    matter(10, "月度例会"),
  ];
  expect(matterSuggestions([item], options, [], [])).toEqual([]);
});

test("同名待办需要完整主题匹配且明确归属，无关通用词不推荐", () => {
  const same = row("明天汇总排班变更");
  same.clue.topic = "汇总排班变更";
  const tasks = [{ number: 17, title: same.clue.topic, matter: shift }];
  expect(matterSuggestions([same], [shift], tasks, [])[0].reason).toContain("#17");
  expect(matterSuggestions([row("工作汇报")], [shift], [{ ...tasks[0], title: "工作汇报" }], [])).toEqual([]);
  expect(matterSuggestions([row("汇总排班")], [shift], tasks, [])).toEqual([]);
});

test("日志被修改后不再根据旧快照推荐当前归属", () => {
  const item = row("请复核", "日志 #5", 5);
  const log = { id: 5, content: "当前\r\n原文", matter: shift };
  expect(matterSuggestions([item], [shift], [], [log])[0].reason).toContain("日志 #5");
  expect(matterSuggestions([item], [shift], [], [{ ...log, content: "新记录" }])).toEqual([]);
});

test("英文编号兼容全角，不误用更长编号或前后缀", () => {
  const option = matter(11, "LAB-12");
  expect(matterSuggestions([row("复核ｌａｂ-１２的交付")], [option], [], [])).toHaveLength(1);
  expect(matterSuggestions([row("LAB-123 和 XLAB-12")], [option], [], [])).toEqual([]);
});

test("同一事项命中多个证据仅保留一次，最多三个建议，日志优先", () => {
  const options = [shift, matter(8, "评审演练"), matter(9, "交付时效跟踪"), matter(10, "能力验证")];
  const item = row("汇总评审演练、轮班安排优化、交付时效跟踪和能力验证的资料", "日志 #3", 3);
  const result = matterSuggestions(
    [item],
    options,
    [],
    [{ id: 3, content: item.source.content, matter: options[3] }],
  );
  expect(result).toHaveLength(3);
  expect(result[0].matter.id).toBe(10);
  expect(new Set(result.map((s) => s.matter.id)).size).toBe(3);
});
