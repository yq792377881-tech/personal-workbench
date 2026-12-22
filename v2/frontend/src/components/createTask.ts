import { api, type TaskInput } from "../api";
import { getPlanning, changePlanning } from "../planning/api";

export async function createTask(input: TaskInput, minutes?: number | null) {
  if (minutes != null && (!Number.isInteger(minutes) || minutes < 1 || minutes > 1440)) {
    throw new Error("预计用时请填 1 到 1440 之间的整分钟数。");
  }
  const { value: task, status } = await api.tasks.createWithStatus(input);
  const created = status === 201;
  if (!created || minutes == null) return { task, created, estimateSaved: minutes == null };
  // 单项估时与日程共用版本。只写这次创建的待办，不更改旧记录或并发填写的估时。
  try {
    const plan = await getPlanning();
    const item = plan.tasks.find((t) => t.id === task.id);
    if (item?.minutes !== null) return { task, created, estimateSaved: item?.minutes === minutes };
    await changePlanning(plan.today, plan.revision, { action: "estimate", taskId: task.id, minutes });
    return { task, created, estimateSaved: true };
  } catch {
    return { task, created, estimateSaved: false };
  }
}
