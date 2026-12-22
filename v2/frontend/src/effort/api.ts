import { request } from "../api";

export type TimeEntry = {
  id: number;
  task: number | null;
  title: string;
  day: string;
  start: number;
  end: number;
  note: string;
  revision: number;
};

export type TimeData = { today: string; now: string; entries: TimeEntry[] };
export type TimeFields = Pick<TimeEntry, "task" | "day" | "start" | "end" | "note">;

const path = "/planning/time/";
export const getTime = () => request<TimeData>(path);

export function saveTime(fields: TimeFields, entry?: TimeEntry) {
  return request<TimeEntry>(entry ? path + entry.id + "/" : path, {
    method: entry ? "PUT" : "POST",
    body: JSON.stringify({ ...fields, revision: entry?.revision }),
  });
}

export function deleteTime(entry: TimeEntry) {
  return request<void>(path + entry.id + "/", {
    method: "DELETE",
    body: JSON.stringify({ revision: entry.revision }),
  });
}
