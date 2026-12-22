import { request } from "../api";
import type { Delivery } from "../collaboration/api";
import type { Goal } from "./model";

const endpoint = "/planning/goals/";
export const getGoals = () => request<{ today: string; goals: Goal[] }>(endpoint);
export const getGoalDeliveries = (id: number) =>
  request<{ deliveries: Delivery[] }>(endpoint + id + "/deliveries/");

export function writeGoal(path: string, values: object, method: "POST" | "PUT" = "POST") {
  return request<Goal>(endpoint + path, { method, body: JSON.stringify(values) });
}
