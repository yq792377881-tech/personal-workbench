import { useEffect, useRef, useLayoutEffect } from "react";
import { readPreferences, type HomePreferences } from "../preferences/model";

export function setMotion(preference: HomePreferences["motion"]) {
  document.documentElement.dataset.motion = preference ?? "rich";
  window.dispatchEvent(new Event("personal-motion"));
}
export function motionEnabled() {
  return (
    document.documentElement.dataset.motion !== "reduced" &&
    !window.matchMedia?.("(prefers-reduced-motion: reduce)").matches
  );
}
export function initializeMotion() {
  setMotion(readPreferences().motion);
}
export function announceIsland(label: string) {
  window.dispatchEvent(new CustomEvent("personal-receipt", { detail: label }));
}

// 从视口中的真实按钮位置展开。计算只发生在转场开始，内容保持原始宽高。
function seal(node: HTMLElement, trigger: DOMRect) {
  const box = node.getBoundingClientRect();
  const height = Math.min(trigger.height, box.height);
  const width = Math.min(trigger.width, box.width);
  const dx = trigger.left + trigger.width / 2 - box.left - box.width / 2;
  const dy = trigger.top + trigger.height / 2 - box.top - box.height / 2;
  return {
    clipPath:
      "inset(" +
      (box.height - height) / 2 +
      "px " +
      (box.width - width) / 2 +
      "px round " +
      height / 2 +
      "px)",
    transform: "translate3d(" + dx + "px," + dy + "px,0)",
  };
}
const opened = { clipPath: "inset(0px 0px round 20px)", transform: "translate3d(0px,0px,0)" };

export function focusTransition(panel: HTMLElement, exit = false) {
  if (!motionEnabled() || !panel.animate) return;
  const target = document.querySelector(".pulse-island")?.getBoundingClientRect();
  if (!target?.width) return;
  const start = seal(panel, target);
  return panel.animate(
    exit
      ? [
          { ...opened, opacity: 1 },
          { ...start, opacity: 0.92 },
        ]
      : [
          { ...start, opacity: 0.92 },
          { ...opened, opacity: 1 },
        ],
    { duration: exit ? 290 : 390, easing: "cubic-bezier(.22,.86,.25,1)", fill: exit ? "forwards" : "none" },
  );
}

export function useMaterialMotion() {
  useEffect(() => {
    let source: DOMRect | undefined;
    let when = 0;
    function capture(e: MouseEvent) {
      if (e.detail === 0 || !(e.target instanceof Element)) {
        source = undefined;
        return;
      }
      source = e.target.closest("button,a,[role=button]")?.getBoundingClientRect();
      when = performance.now();
    }
    const origins = new WeakMap<HTMLElement, DOMRect>();
    const motions = new WeakMap<HTMLElement, Animation>();
    function transition(e: AnimationEvent) {
      const node = e.target;
      if (!(node instanceof HTMLElement) || !node.matches(".ant-modal")) return;
      const entering = node.matches(".ant-zoom-appear-active,.ant-zoom-enter-active");
      if (!entering && !node.matches(".ant-zoom-leave-active")) return;
      // 复用弹窗通过键盘或低动效模式再次打开时，也要释放上次收起留下的裁切。
      const prior = motions.get(node);
      const from =
        prior?.playState === "running"
          ? { transform: getComputedStyle(node).transform, clipPath: getComputedStyle(node).clipPath }
          : undefined;
      prior?.cancel();
      if (entering) origins.delete(node);
      if (!motionEnabled()) return;
      const island = node.classList.contains("assistant-dialog");
      const keyboard = node.classList.contains("command-panel");
      if (keyboard || (!island && document.documentElement.dataset.motion !== "rich") || !node.animate)
        return;
      const trigger = island
        ? document.querySelector(".pulse-main")?.getBoundingClientRect()
        : entering
          ? performance.now() - when < 550
            ? source
            : undefined
          : origins.get(node);
      if (!trigger?.width || !trigger.height) return;
      if (entering) origins.set(node, trigger);
      const start = seal(node, trigger);
      const animation = node.animate(entering ? [from ?? start, opened] : [from ?? opened, start], {
        duration: entering ? (island ? 360 : 245) : island ? 235 : 170,
        easing: "cubic-bezier(.23,1,.32,1)",
        fill: entering ? "none" : "forwards",
      });
      motions.set(node, animation);
      animation.onfinish = () => {
        if (!entering && (!node.isConnected || !node.getClientRects().length)) animation.cancel();
      };
    }
    document.addEventListener("click", capture, true);
    document.addEventListener("animationstart", transition, true);
    return () => {
      document.removeEventListener("click", capture, true);
      document.removeEventListener("animationstart", transition, true);
    };
  }, []);
}

// 同一份清单中的 DOM 节点继续使用，焦点和复选框状态不会随换位丢失。
export function useListMotion(sequence: string) {
  const section = useRef<HTMLElement>(null);
  const prior = useRef(new Map<string, number>());
  useLayoutEffect(() => {
    const rows = section.current?.querySelectorAll<HTMLElement>(".desk-task[data-item]");
    if (!rows) return;
    const next = new Map<string, number>();
    const run = motionEnabled() && document.documentElement.dataset.motion === "rich";
    const changes = Array.from(rows, (row) => {
      const id = row.dataset.item!;
      const y = row.offsetTop;
      next.set(id, y);
      return { row, dy: (prior.current.get(id) ?? y) - y };
    });
    prior.current = next;
    if (!run) return;
    const transitions = changes.flatMap(({ row, dy }) =>
      !dy || Math.abs(dy) > 450 || !row.animate
        ? []
        : [
            row.animate([{ translate: "0 " + dy + "px" }, { translate: "0 0" }], {
              duration: 305,
              easing: "cubic-bezier(.21,.93,.31,1)",
            }),
          ],
    );
    return () => transitions.forEach((a) => a.cancel());
  }, [sequence]);
  return section;
}
