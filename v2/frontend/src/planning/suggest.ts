import type { WorkItem } from "./api";

const rank = { high: 0, medium: 1, low: 2 };

export function shanghaiTime() {
  return new Intl.DateTimeFormat("zh-CN", {
    timeZone: "Asia/Shanghai",
    hourCycle: "h23",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date());
}

export function needsSchedule(task: WorkItem, today: string, now: string) {
  if (task.blockedBy?.length) return false;
  const slot = task.slot;
  return !slot || (!slot.done && (slot.date < today || (slot.date === today && slot.end <= now)));
}

export function pickedIds(tasks: WorkItem[], pick: string) {
  const requested = new Set(pick.split(",").map((id) => id.trim()));
  return tasks
    .filter(
      (task) =>
        requested.has(String(task.id)) && !task.slot?.locked && !task.slot?.done && !task.blockedBy?.length,
    )
    .map((task) => task.id);
}

/** 筛选只在当前列表内排程。保留筛选外已勾选的待办，切回全部时可继续选择。 */
export function selectionForView(tasks: WorkItem[], selected: number[], goalsOnly: boolean) {
  const goalTasks = tasks.filter((t) => t.goals?.length);
  const eligible = tasks.filter(
    (t) => selected.includes(t.id) && !t.slot?.locked && !t.slot?.done && !t.blockedBy?.length,
  );
  return {
    goalCount: goalTasks.length,
    visible: goalsOnly ? goalTasks : tasks,
    chosen: goalsOnly ? eligible.filter((t) => t.goals?.length) : eligible,
    excluded: goalsOnly ? eligible.filter((t) => !t.goals?.length).map((t) => t.id) : [],
  };
}

/** 本地只预选三件重点，排序建议和应用安排是独立的用户操作。 */
export function suggestedIds(tasks: WorkItem[], today: string, now: string) {
  const urgent = (t: WorkItem) => Boolean(t.dueDate && t.dueDate <= today);
  const deadline = (t: WorkItem) => t.dueDate ?? "9999-12-31";
  return tasks
    .filter((t) => t.minutes && !t.slot?.locked && needsSchedule(t, today, now))
    .sort((a, b) => {
      if (urgent(a) !== urgent(b)) return urgent(a) ? -1 : 1;
      if (!urgent(a)) {
        const requested = (t: WorkItem) => (t.plannedDate && t.plannedDate <= today ? 0 : 1);
        if (requested(a) !== requested(b)) return requested(a) - requested(b);
      }
      const byDate = deadline(a).localeCompare(deadline(b));
      const byRank = rank[a.priority] - rank[b.priority];
      const byGoal = Number(!!b.goals?.length) - Number(!!a.goals?.length);
      return (urgent(a) ? byDate || byRank : byRank || byDate) || byGoal || a.id - b.id;
    })
    .slice(0, 3)
    .map((t) => t.id);
}
