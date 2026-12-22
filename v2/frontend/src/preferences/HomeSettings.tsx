import { Button, Checkbox, Modal, Radio, Select } from "antd";
import { useState } from "react";
import { defaultPreferences, sortLabels, viewLabels, type HomePreferences } from "./model";
import "./settings.css";
import { setMotion } from "../island/motion";

type Props = {
  value: HomePreferences;
  onSave: (value: HomePreferences) => void;
  onClose: () => void;
};

const sections = [
  ["attention", "需要我处理"],
  ["projects", "项目与交付"],
  ["goals", "规划与目标"],
  ["matters", "领域进展"],
] as const;

export function HomeSettings({ value, onSave, onClose }: Props) {
  const [draft, setDraft] = useState(value);
  return (
    <Modal
      open
      centered
      className="home-settings"
      width={460}
      title="首页设置"
      onCancel={onClose}
      footer={
        <div className="home-settings-actions">
          <Button type="text" onClick={() => setDraft(defaultPreferences)}>
            恢复默认
          </Button>
          <Button onClick={onClose}>取消</Button>
          <Button
            type="primary"
            onClick={() => {
              setMotion(draft.motion);
              onSave(draft);
            }}
          >
            保存
          </Button>
        </div>
      }
    >
      <div className="home-settings-fields">
        <label htmlFor="home-view">默认视图</label>
        <Select
          id="home-view"
          value={draft.view}
          options={Object.entries(viewLabels).map(([value, label]) => ({ value, label }))}
          onChange={(view) => setDraft({ ...draft, view })}
        />
        <label htmlFor="home-sort">默认排序</label>
        <Select
          id="home-sort"
          value={draft.sort}
          options={Object.entries(sortLabels).map(([value, label]) => ({ value, label }))}
          onChange={(sort) => setDraft({ ...draft, sort })}
        />
        <span>界面动效</span>
        <Radio.Group
          block
          aria-label="界面动效"
          optionType="button"
          buttonStyle="solid"
          value={draft.motion ?? "rich"}
          options={[
            { value: "rich", label: "丰富" },
            { value: "standard", label: "标准" },
            { value: "reduced", label: "减少" },
          ]}
          onChange={(e) => setDraft({ ...draft, motion: e.target.value })}
        />
        <span>清单密度</span>
        <Radio.Group
          block
          aria-label="清单密度"
          optionType="button"
          buttonStyle="solid"
          options={[
            { value: "standard", label: "标准" },
            { value: "compact", label: "紧凑" },
          ]}
          value={draft.density}
          onChange={(e) => setDraft({ ...draft, density: e.target.value })}
        />
        <span>默认显示</span>
        <Radio.Group
          block
          aria-label="默认显示"
          optionType="button"
          buttonStyle="solid"
          options={[5, 7, 12].map((value) => ({ value, label: value + " 项" }))}
          value={draft.limit}
          onChange={(e) => setDraft({ ...draft, limit: e.target.value })}
        />
      </div>
      <div className="home-settings-sections" role="group" aria-label="其他显示内容">
        {sections.map(([key, label]) => (
          <Checkbox
            key={key}
            checked={draft[key] !== false}
            onChange={(e) => setDraft({ ...draft, [key]: e.target.checked })}
          >
            {label}
          </Checkbox>
        ))}
      </div>
      <p>设置仅保存在当前浏览器，对此工作台地址生效。</p>
    </Modal>
  );
}
