import { Dropdown, Popconfirm } from "antd";
import { ArrowDown, ArrowUp, GripVertical } from "lucide-react";
import { useEffect, useState, type DragEvent } from "react";
import type { Task } from "../types";
import { activeOrder, moveVisible, orderKey, readOrder, saveOrder } from "./order";
import "./manualOrder.css";

type Options = {
  enabled: boolean;
  demo?: boolean;
  tasks: Task[];
  filtered: Task[];
  recent?: number[];
  limit?: number;
};

type Drag = { source: number; target: number; scope: string };
const dragType = "application/x-workbench-manual-order";

export function useManualOrder({ enabled, demo, tasks, filtered, recent, limit }: Options) {
  const key = orderKey(demo);
  const [saved, setSaved] = useState(() => readOrder(key));
  if (saved.key !== key) setSaved(readOrder(key));
  const [drag, setDrag] = useState<Drag>();
  const [announcement, announce] = useState("");
  useEffect(() => {
    function update(event: StorageEvent) {
      if (key && (event.key === key || event.key === null)) {
        setSaved(readOrder(key));
        setDrag(undefined);
      }
    }
    window.addEventListener("storage", update);
    return () => window.removeEventListener("storage", update);
  }, [key]);

  const full = enabled
    ? activeOrder(
        tasks.filter((t) => t.status !== "done").map((t) => t.id),
        saved.ids,
        recent,
      )
    : [];
  const byId = new Map(filtered.map((t) => [t.id, t]));
  const shown = enabled ? full.flatMap((id) => byId.get(id) ?? []) : filtered;
  const visible = shown.slice(0, limit).map((t) => t.id);
  const movable = enabled && !!key && visible.length > 1;
  const scope = key + ":" + visible.join(",");
  const source = drag?.scope === scope ? drag.source : undefined;

  function move(from: number, to: number) {
    if (!movable || !key) return;
    const next = moveVisible(full, visible, from, to);
    if (next === full) return;
    setSaved(saveOrder(key, next));
    announce("已将" + byId.get(from)?.title + "移至当前列表第 " + (visible.indexOf(to) + 1) + " 位");
  }

  function row(id: number) {
    if (!movable || source === undefined) return {};
    const target = source !== id && drag?.target === id;
    return {
      "data-order-drop": target
        ? visible.indexOf(source) < visible.indexOf(id)
          ? "after"
          : "before"
        : undefined,
      onDragOver(event: DragEvent) {
        if (!event.dataTransfer.types.includes(dragType)) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = "move";
        if (drag?.target !== id) setDrag({ source, target: id, scope });
      },
      onDrop(event: DragEvent) {
        if (!event.dataTransfer.types.includes(dragType)) return;
        event.preventDefault();
        setDrag(undefined);
        move(source, id);
      },
    };
  }

  function handle(task: Task, index: number) {
    if (!movable) return null;
    return (
      <Dropdown
        trigger={["click"]}
        menu={{
          items: [
            { key: "up", label: "上移一位", icon: <ArrowUp size={15} />, disabled: index === 0 },
            {
              key: "down",
              label: "下移一位",
              icon: <ArrowDown size={15} />,
              disabled: index === visible.length - 1,
            },
          ],
          onClick: ({ key }) => move(task.id, visible[index + (key === "up" ? -1 : 1)]),
        }}
      >
        <button
          type="button"
          className="manual-grip"
          aria-label={"移动 " + task.title}
          title="拖动排序，点按或用方向键上下移动"
          aria-keyshortcuts="ArrowUp ArrowDown"
          draggable
          onKeyDownCapture={(event) => {
            if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
            event.preventDefault();
            event.stopPropagation();
            move(task.id, visible[index + (event.key === "ArrowUp" ? -1 : 1)]);
          }}
          onDragStart={(event) => {
            event.dataTransfer.effectAllowed = "move";
            event.dataTransfer.setData(dragType, "move");
            setDrag({ source: task.id, target: task.id, scope });
          }}
          onDragEnd={() => setDrag(undefined)}
        >
          <GripVertical aria-hidden size={17} />
        </button>
      </Dropdown>
    );
  }

  const hint = enabled && (
    <div className="manual-hint">
      <span>拖动或点按手柄调整本机顺序，排期和优先级不变。</span>
      {!!saved.ids.length && key && (
        <Popconfirm
          title="重置全部待办的手动顺序？"
          description="包含被筛选隐藏的待办。"
          okText="确认重置"
          cancelText="取消"
          onConfirm={() => {
            setSaved(saveOrder(key, []));
            announce("已重置手动顺序");
          }}
        >
          <button type="button">重置顺序</button>
        </Popconfirm>
      )}
      {saved.warning && <span role="alert">{saved.warning}</span>}
      <span role="status" className="manual-announce">
        {announcement}
      </span>
    </div>
  );
  return { shown, handle, row, hint, movable };
}
