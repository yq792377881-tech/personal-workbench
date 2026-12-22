export const focusEvent = "workbench:focus";
export type FocusRequest = { taskId?: number; minutes?: number };

/** 仅唤起面板。已有计时时优先恢复，避免切换入口丢失进度。 */
export function openFocus(taskId?: number, minutes?: number) {
  window.dispatchEvent(new CustomEvent<FocusRequest>(focusEvent, { detail: { taskId, minutes } }));
}
