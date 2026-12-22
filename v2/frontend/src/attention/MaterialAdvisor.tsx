import { Button } from "antd";
import { Bot } from "lucide-react";
import { askAgent } from "../agent/assistant";
import type { Material } from "./intake";

export function MaterialAdvisor({ material, disabled }: { material: Material; disabled?: boolean }) {
  return (
    <Button
      icon={<Bot size={16} />}
      disabled={disabled || !material.text.trim()}
      onClick={() =>
        askAgent({
          kind: "inbox",
          title: "整理材料",
          text: material.text,
          day: material.date,
          source: material.source,
        })
      }
    >
      Agent 提取
    </Button>
  );
}
