import { Button } from "antd";
import { ListOrdered, NotebookPen } from "lucide-react";
import { useLayoutEffect, useRef, useState } from "react";
import { askAgent, inspectRun, useAgentState } from "../agent/assistant";
import type { WorkItem } from "../planning/api";

export function ScheduleAdvisor({
  day,
  chosen,
  disabled,
}: {
  day: string;
  chosen: WorkItem[];
  disabled: boolean;
}) {
  return (
    <Button
      icon={<ListOrdered size={16} />}
      disabled={disabled}
      onClick={() =>
        askAgent({
          kind: "plan",
          title: "安排所选待办",
          day,
          planIds: chosen.map((t) => t.id),
        })
      }
    >
      请 Agent 排序
    </Button>
  );
}

type Props = { readFact: () => string; onUse: (method: string) => void };
export function ReviewAdvisor(props: Props) {
  const current = useRef<Props | null>(null);
  useLayoutEffect(() => {
    current.current = props;
    return () => {
      current.current = null;
    };
  }, [props]);
  const [append] = useState(() => (value: string) => {
    if (!current.current) return false;
    current.current.onUse(value);
    return true;
  });
  const { runs } = useAgentState();
  const active = runs.find(
    (run) => run.task.append === append && (run.status === "ready" || run.status === "running"),
  );
  function open() {
    if (active) {
      inspectRun(active.id);
      return;
    }
    askAgent({
      kind: "review",
      title: "提炼复盘方法",
      append,
      readFact: () =>
        Array.from(current.current?.readFact() ?? "")
          .slice(0, 3500)
          .join(""),
    });
  }
  return (
    <Button type="link" icon={<NotebookPen size={15} />} onClick={open}>
      {active ? (active.status === "ready" ? "查看提炼结果" : "查看提炼进度") : "请 Agent 提炼方法"}
    </Button>
  );
}
