import { OrbitClock } from "../brief/OrbitClock";
import { openFocus } from "../focus/launch";
import { Button } from "antd";
import { ClipboardList, Clock3, FolderPlus, Plus, Play } from "lucide-react";
import "./FirstDay.css";

type Props = {
  onClock?: () => void;
  onHours: () => void;
  onTask: () => void;
  onBatch: () => void;
  onMatter: () => void;
  hasMatter: boolean;
  hasHours: boolean;
};

export function FirstDay({ onClock, onTask, onBatch, onMatter, onHours, hasMatter, hasHours }: Props) {
  return (
    <section className="first-day" aria-labelledby="first-day-heading">
      <div className="orbit-light" aria-hidden="true">
        <i />
        <i />
        <i />
      </div>
      {onClock && <OrbitClock onOpen={onClock} />}
      <div className="first-day-intro">
        <h2 id="first-day-heading">今天先做哪件事？</h2>
        <p>只填标题就能保存，所属领域和时间可以后补。</p>
        <button className="launch-focus" onClick={() => openFocus()}>
          <Play size={13} fill="currentColor" />
          进入专注 <kbd>F</kbd>
        </button>
      </div>
      <div className="first-day-actions">
        <Button type="primary" icon={<Plus size={16} />} onClick={onTask}>
          记一件待办
        </Button>
        <Button icon={<ClipboardList size={16} />} onClick={onBatch}>
          粘贴多条待办
        </Button>
      </div>
      {(!hasMatter || !hasHours) && (
        <div className="first-day-options">
          {!hasMatter && (
            <Button type="link" icon={<FolderPlus size={15} />} onClick={onMatter}>
              新建工作领域
            </Button>
          )}
          {!hasHours && (
            <Button type="link" onClick={onHours} icon={<Clock3 size={15} />}>
              设置工作时段
            </Button>
          )}
        </div>
      )}
    </section>
  );
}
