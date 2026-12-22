import type { LogEntry, Matter, Task } from "../types";
import type { Clue, Source } from "./api";

type Evidence = {
  source: Pick<Source, "name" | "logId" | "content">;
  clue: Pick<Clue, "title" | "topic">;
};
type Candidate = Pick<Matter, "id" | "number" | "title" | "status">;

function key(value: string) {
  return value.normalize("NFKC").trim().replace(/\s+/gu, " ").toLowerCase();
}

// 简单过滤常见的通用描述。直接关联的日志不依赖标题。
function specific(name: string) {
  const subject = name.replace(
    /今天|明天|每天|每周|每月|年度|季度|月度|每日|本周|下周|本月|下月|日常|工作|管理|事项|领域|任务|待办|项目|进展|处理|跟进|核对|确认|检查|安排|整理|更新|会议|例会|纪要|记录|日志|材料|资料|粘贴|消息|清单|计划|总结|汇报|报告|其他|其它|相关|日程|[\p{N}\p{P}\p{S}\s]/gu,
    "",
  );
  return name.length >= 4 && subject.length >= 2;
}

function mentions(text: string, name: string) {
  // 避免把编号 LAB-12 命中为 LAB-123 的前缀。
  for (let i = text.indexOf(name); i !== -1; i = text.indexOf(name, i + 1)) {
    if (/^[a-z0-9]/.test(name) && /[a-z0-9]/.test(text.charAt(i - 1))) continue;
    if (/[a-z0-9]$/.test(name) && /[a-z0-9]/.test(text.charAt(i + name.length))) continue;
    return true;
  }
  return false;
}

export function matterSuggestions(
  chosen: Evidence[],
  matters: Candidate[],
  tasks: Pick<Task, "number" | "title" | "matter">[],
  logs: Pick<LogEntry, "id" | "content" | "matter">[],
) {
  if (!chosen.length || !matters.length) return [];
  const names = new Set(chosen.flatMap(({ clue }) => [key(clue.topic), key(clue.title)]));
  const sources = [...new Set(chosen.map(({ source }) => source))];
  const materials = sources.filter((s) => s.logId === null).map((s) => key(s.name));
  const byLog = new Map(logs.map((log) => [log.id, log]));
  const linkedLogs = new Map<number, number>();
  for (const source of sources) {
    if (source.logId === null) continue;
    const log = byLog.get(source.logId);
    if (log?.matter && log.content.replace(/\r\n?/g, "\n") === source.content) {
      linkedLogs.set(log.matter.id, log.id);
    }
  }
  const sameTasks = new Map<number, number>();
  for (const task of tasks) {
    if (!task.matter) continue;
    const title = key(task.title);
    if (names.has(title) && specific(title)) sameTasks.set(task.matter.id, task.number);
  }

  // 只读勾选的线索，不从材料的其他段落推断归属。每个领域只显示最直接的依据。
  const titles = [...names];
  return matters
    .filter((m) => m.status !== "done" && m.status !== "parked")
    .flatMap((matter) => {
      const log = linkedLogs.get(matter.id);
      if (log) return [{ matter, rank: 0, reason: "来源日志 #" + log + " 当前归属此领域" }];
      const name = key(matter.title);
      const exact = specific(name);
      if (exact && titles.some((title) => mentions(title, name)))
        return [{ matter, rank: 1, reason: "所选线索提到了领域全名" }];
      const task = sameTasks.get(matter.id);
      if (task) return [{ matter, rank: 2, reason: "同名待办 #" + task + " 归属此领域" }];
      if (exact && materials.some((value) => mentions(value, name)))
        return [{ matter, rank: 3, reason: "材料名称中包含领域全名" }];
      return [];
    })
    .sort(
      (a, b) => a.rank - b.rank || b.matter.title.length - a.matter.title.length || a.matter.id - b.matter.id,
    )
    .slice(0, 3);
}
