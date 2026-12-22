import { useLayoutEffect, useRef, useState } from "react";
import { ListPlus, Search, Sparkles, ListTree, BookMarked } from "lucide-react";
import { askAgent } from "../agent/assistant";

type Snippet = { text: string; rect: DOMRect; region?: DOMRect };
function snippet(): Snippet | undefined {
  if (document.querySelector("dialog[open],.ant-modal-wrap:not([style*='display: none'])")) return;
  const active = document.activeElement;
  if (active instanceof HTMLTextAreaElement && active.readOnly && active.closest(".workspace")) {
    const text = active.value.slice(active.selectionStart, active.selectionEnd).trim();
    if (text) return { text, rect: active.getBoundingClientRect() };
  }
  if (active?.matches("input,textarea,[contenteditable=true]")) return;
  const selection = window.getSelection();
  if (!selection?.rangeCount || selection.isCollapsed) return;
  const range = selection.getRangeAt(0);
  const root = range.commonAncestorContainer;
  const parent = root instanceof Element ? root : root.parentElement;
  if (!parent?.closest(".workspace") || parent.closest("input,textarea,button,[contenteditable=true]"))
    return;
  const text = selection.toString().trim();
  if (text)
    return {
      text,
      rect: range.getBoundingClientRect(),
      region: parent?.closest(".focus-choice,.day-focus,.desk-task,tr")?.getBoundingClientRect(),
    };
}
type Props = { create: (text: string) => void; search: (text: string) => void };
export function SelectionMenu({ create, search }: Props) {
  const [sample, set] = useState<Snippet>();
  const bar = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    let frame = 0,
      dragging = false;
    const hide = () => {
      cancelAnimationFrame(frame);
      set(undefined);
    };
    const schedule = () => {
      if (dragging || bar.current?.contains(document.activeElement)) return;
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => set(snippet()));
    };
    function down(e: PointerEvent) {
      if (bar.current?.contains(e.target as Node)) return;
      dragging = true;
      hide();
    }
    function up(e: PointerEvent) {
      dragging = false;
      if (!bar.current?.contains(e.target as Node)) schedule();
    }
    function key(e: KeyboardEvent) {
      if (e.key === "Escape") hide();
      else if (e.altKey && e.key.toLowerCase() === "a" && bar.current) {
        e.preventDefault();
        bar.current.querySelector("button")?.focus();
      }
    }
    document.addEventListener("selectionchange", schedule);
    document.addEventListener("pointerdown", down, true);
    document.addEventListener("pointerup", up, true);
    document.addEventListener("pointercancel", up, true);
    document.addEventListener("keydown", key);
    window.addEventListener("resize", hide);
    window.addEventListener("scroll", hide, true);
    window.addEventListener("hashchange", hide);
    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener("selectionchange", schedule);
      document.removeEventListener("pointerdown", down, true);
      document.removeEventListener("pointerup", up, true);
      document.removeEventListener("pointercancel", up, true);
      document.removeEventListener("keydown", key);
      window.removeEventListener("resize", hide);
      window.removeEventListener("scroll", hide, true);
      window.removeEventListener("hashchange", hide);
    };
  }, []);
  useLayoutEffect(() => {
    if (!sample || !bar.current) return;
    const { region, rect } = sample;
    const el = bar.current;
    el.style.left =
      Math.max(8, Math.min(innerWidth - el.offsetWidth - 8, rect.left + (rect.width - el.offsetWidth) / 2)) +
      "px";
    const top =
      region && region.bottom + el.offsetHeight + 18 <= innerHeight && region.bottom - rect.bottom < 125
        ? region.bottom + 9
        : rect.top - el.offsetHeight > 12
          ? rect.top - el.offsetHeight - 9
          : rect.bottom + 9;
    el.style.top = Math.max(8, Math.min(innerHeight - el.offsetHeight - 8, top)) + "px";
  }, [sample]);
  if (!sample) return null;
  const { text } = sample;
  return (
    <div
      className="selection-actions"
      ref={bar}
      role="group"
      aria-label="处理选中文本"
      onMouseDown={(e) => e.preventDefault()}
      onClick={() => {
        set(undefined);
        window.getSelection()?.removeAllRanges();
      }}
    >
      <button
        onClick={() =>
          askAgent({
            text,
            title: "拆解行动",
            instruction: "把材料拆成可执行的步骤，列出先后关系、还需确认的内容和完成标准。",
          })
        }
      >
        <ListTree />
        拆解
      </button>
      <button
        onClick={() =>
          askAgent({
            text,
            title: "总结选中内容",
            instruction: "总结核心事实、决定和待确认项，保留关键依据。",
          })
        }
      >
        <Sparkles />
        总结
      </button>
      <button onClick={() => create(text)}>
        <ListPlus />
        转待办
      </button>
      <button onClick={() => search(text.replace(/\s+/g, " ").slice(0, 60))}>
        <Search />
        找关联
      </button>
      <button onClick={() => askAgent({ text, title: "提炼方法", kind: "review" })}>
        <BookMarked />
        提炼方法
      </button>
    </div>
  );
}
