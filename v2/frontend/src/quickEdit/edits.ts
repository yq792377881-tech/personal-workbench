import { request, type TaskInput } from "../api";
import type { Task } from "../types";

export type Changes = Pick<TaskInput, "dueDate" | "priority" | "matterId">;
type Update = Pick<Task, "id" | "updatedAt"> & { changes: Changes };
type Saved = { results: Task[]; undoToken: string };

export function changesFor(t: Task, values: Changes) {
  const changes: Changes = {},
    before: Changes = {};
  if (values.dueDate !== undefined && values.dueDate !== t.dueDate) {
    changes.dueDate = values.dueDate;
    before.dueDate = t.dueDate;
  }
  if (values.priority !== undefined && values.priority !== t.priority) {
    changes.priority = values.priority;
    before.priority = t.priority;
  }
  if (values.matterId !== undefined && values.matterId !== (t.matter?.id ?? null)) {
    changes.matterId = values.matterId;
    before.matterId = t.matter?.id ?? null;
  }
  return { changes, before };
}

function submit(items: Update[], undoToken?: string) {
  return request<Saved>("/tasks/quick-edit/", { method: "POST", body: JSON.stringify({ items, undoToken }) });
}

export async function applyEdits(tasks: Task[], values: Changes) {
  const previous = new Map<number, Changes>();
  const items: Update[] = [];
  for (const task of tasks) {
    const { changes, before } = changesFor(task, values);
    if (!Object.keys(changes).length) continue;
    items.push({ id: task.id, updatedAt: task.updatedAt, changes });
    previous.set(task.id, before);
  }
  if (!items.length) return null;
  const saved = await submit(items);
  const undoItems = saved.results.map(({ id, updatedAt }) => ({ id, updatedAt, changes: previous.get(id)! }));
  const token = saved.undoToken;
  return { count: items.length, undo: () => submit(undoItems, token) };
}
