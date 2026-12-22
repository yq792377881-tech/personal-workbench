import { useEffect, useState, type RefObject } from "react";
import type { CaptureHandle } from "../components/QuickCapture";
import type { AntdMessage } from "../context";

type Action = "focus" | "task" | "batch";

function editing() {
  const active = document.activeElement;
  return (
    document.querySelector('.ant-drawer-open, .ant-modal-wrap:not([style*="display: none"]), dialog[open]') ||
    active?.matches("input, textarea, select, [role=textbox]") ||
    (active instanceof HTMLElement && active.isContentEditable)
  );
}

export function useCaptureLink(path: string, capture: RefObject<CaptureHandle | null>, message: AntdMessage) {
  const [pending, setPending] = useState<Action>();

  useEffect(() => {
    let previous = "";
    function receive() {
      const hash = window.location.hash;
      if (!hash.startsWith("#/today?")) {
        previous = hash;
        return;
      }
      const query = new URLSearchParams(hash.slice("#/today?".length));
      const actions = query.getAll("capture");
      if (!actions.length) {
        previous = hash;
        return;
      }
      query.delete("capture");
      const clean = "#/today" + (query.size ? "?" + query.toString() : "");
      const blocked = editing();
      // 先移除一次性参数，防止 StrictMode 重放、刷新或后退时再次唤起。
      previous = blocked && previous ? previous : clean;
      window.history.replaceState(window.history.state, "", previous);
      const [action] = actions;
      if (actions.length !== 1 || (action !== "task" && action !== "log" && action !== "batch")) return;
      if (blocked) {
        message.info("请先完成当前编辑，再打开快速录入。");
        return;
      }
      setPending(action === "log" ? "focus" : action);
    }
    receive();
    // 在路由订阅更新前检查旧页上的弹窗和输入焦点，避免切页卸载表单。
    window.addEventListener("hashchange", receive, true);
    return () => window.removeEventListener("hashchange", receive, true);
  }, [message]);

  useEffect(() => {
    if (!pending) return;
    setPending(undefined);
    // 等待今日页提交，避免带入上一页的领域。链接只选弹窗，不填入或保存内容。
    if (path === "/today" && !editing()) capture.current?.[pending]();
  }, [capture, path, pending]);
}
