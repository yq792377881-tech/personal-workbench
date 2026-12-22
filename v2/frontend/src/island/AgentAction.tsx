import { Button } from "antd";
import { Sparkles } from "lucide-react";
import { askAgent, type AskInput } from "../agent/assistant";
export function AgentAction({
  label,
  request,
  disabled,
}: {
  label: string;
  request: () => AskInput;
  disabled?: boolean;
}) {
  return (
    <Button
      className="agent-action"
      disabled={disabled}
      icon={<Sparkles size={15} />}
      onClick={() => askAgent(request())}
    >
      {label}
    </Button>
  );
}
