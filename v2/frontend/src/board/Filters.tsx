import { Alert, Button, Select } from "antd";
import { Star, X } from "lucide-react";
import { useState } from "react";
import type { Task } from "../types";
import { useWorkbench } from "../context";
import { readFavorites, sameFilter, type Filter, type Project } from "./model";

function Favorites({
  storage,
  current,
  valid,
  describe,
  apply,
}: {
  storage: string | null;
  current: Filter;
  valid: boolean;
  describe: (f: Filter) => string;
  apply: (f: Filter) => void;
}) {
  const [saved, setSaved] = useState(() => readFavorites(storage));
  const [failed, fail] = useState(false);
  const selected = saved.some((f) => sameFilter(f, current));
  function toggle(target: Filter) {
    if (!storage) return;
    const rest = saved.filter((f) => !sameFilter(f, target));
    const next = rest.length === saved.length ? [target, ...saved] : rest;
    try {
      localStorage.setItem(storage, JSON.stringify(next));
      setSaved(next);
      fail(false);
    } catch {
      fail(true);
    }
  }
  return (
    <>
      <Button
        icon={<Star size={15} fill={selected ? "currentColor" : "none"} />}
        aria-pressed={selected}
        title="仅在当前浏览器保存项目和领域编号"
        disabled={!storage || !valid || (!current.project && !current.matter)}
        onClick={() => toggle(current)}
      >
        {selected ? "取消常用" : "存为常用"}
      </Button>
      {failed && (
        <div role="alert" className="bd-warn">
          浏览器无法保存常用筛选，原有设置未改动。
        </div>
      )}
      {!!saved.length && (
        <div className="bd-favorites" role="group" aria-label="常用筛选">
          常用筛选
          {saved.map((f) => (
            <span key={f.project + "-" + f.matter} className={sameFilter(f, current) ? "is-current" : ""}>
              <button title={describe(f)} aria-pressed={sameFilter(f, current)} onClick={() => apply(f)}>
                {describe(f)}
              </button>
              <button aria-label={"移除常用筛选 " + describe(f)} onClick={() => toggle(f)}>
                <X size={13} />
              </button>
            </span>
          ))}
        </div>
      )}
    </>
  );
}

export function Filters({
  tasks,
  projects,
  filter,
  apply,
}: {
  tasks: Task[];
  projects: Project[];
  filter: Filter;
  apply: (f: Filter) => void;
}) {
  const { demo } = useWorkbench();
  const storage =
    typeof demo === "boolean"
      ? "lab-workbench.board.v1:" + (demo ? "demo:" : "daily:") + location.pathname
      : null;
  const project = projects.find((p) => p.id === filter.project);
  const matters = new Map<number, string>();
  projects.forEach((p) => p.matters?.forEach((m) => matters.set(m.id, m.title)));
  tasks.forEach((t) => {
    if (t.matter) matters.set(t.matter.id, t.matter.title);
  });
  const available = project ? [...new Set(project.matterIds)] : [...matters.keys()];
  const missingProject = !!filter.project && !project;
  const missingMatter =
    !!filter.matter && !(filter.matter === -1 && !filter.project) && !available.includes(filter.matter);
  function projectLabel(p: Project) {
    return p.title + (p.archived ? "（已归档）" : "");
  }
  function matterLabel(id: number) {
    return id === -1 ? "未关联领域" : (matters.get(id) ?? "领域 #" + id);
  }
  function describe(f: Filter) {
    const p = projects.find((item) => item.id === f.project);
    return [
      f.project ? (p ? projectLabel(p) : "项目 #" + f.project) : "",
      f.matter ? matterLabel(f.matter) : "",
    ]
      .filter(Boolean)
      .join(" / ");
  }
  return (
    <div className="bd-filters">
      <Select<number>
        aria-label="按项目筛选"
        showSearch={{ optionFilterProp: "label" }}
        value={filter.project}
        options={[
          { value: 0, label: "全部项目" },
          ...projects.map((p) => ({ value: p.id, label: projectLabel(p) })),
          ...(missingProject ? [{ value: filter.project, label: "项目不可用" }] : []),
        ]}
        onChange={(project) => apply({ project, matter: 0 })}
      />
      <Select<number>
        aria-label="按领域筛选"
        showSearch={{ optionFilterProp: "label" }}
        value={filter.matter}
        disabled={missingProject}
        options={[
          { value: 0, label: "全部领域" },
          ...(!filter.project ? [{ value: -1, label: "未关联领域" }] : []),
          ...available.map((id) => ({ value: id, label: matterLabel(id) })),
          ...(missingMatter ? [{ value: filter.matter, label: "领域不可用" }] : []),
        ]}
        onChange={(matter) => apply({ ...filter, matter })}
      />
      {!!(filter.project || filter.matter) && (
        <Button type="text" onClick={() => apply({ project: 0, matter: 0 })}>
          清除筛选
        </Button>
      )}
      <Favorites
        key={storage}
        storage={storage}
        current={filter}
        valid={!missingProject && !missingMatter}
        describe={describe}
        apply={apply}
      />
      {(missingProject || missingMatter) && (
        <Alert
          className="bd-filter-warning"
          type="warning"
          title="项目或领域已不在当前范围内，请重新筛选。"
        />
      )}
    </div>
  );
}
