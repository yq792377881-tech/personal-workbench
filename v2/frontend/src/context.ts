import { createContext, useContext } from "react";
import type { App as AntdApp } from "antd";
import type { Task, TodayData } from "./types";

export type AntdMessage = ReturnType<typeof AntdApp.useApp>["message"];

export interface Workbench {
  demo?: boolean;
  remind?: (task: Task) => void;
  outcome?: (task: Task) => void;
  today: TodayData | null;
  /** 写操作成功后调用：所有页面重新取数，导航角标同步更新。 */
  refresh: () => void;
  /** 打开搜索面板。快捷键 `/` 和顶栏图标共用。 */
  openSearch: () => void;
  /** 聚焦快速记录框。快捷键 `n` 用。 */
  focusCapture: () => void;
  message: AntdMessage;
}

export const WorkbenchContext = createContext<Workbench | null>(null);

export function useWorkbench(): Workbench {
  const context = useContext(WorkbenchContext);
  if (!context) {
    throw new Error("useWorkbench 必须在 WorkbenchContext.Provider 里使用");
  }
  return context;
}
