import { Plus, Folder, ChevronRight } from "lucide-react";
import { api, useApi } from "../api";
import { useWorkbench } from "../context";

export function MatterRail({ current, create }: { current: number | null; create: () => void }) {
  const { data, error } = useApi(() => api.matters.list("all"), []);
  const { refresh } = useWorkbench();
  const active = data?.results.filter((m) => m.status !== "done" && m.status !== "parked") ?? [];
  const latest = active.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || b.id - a.id).slice(0, 6);
  return (
    <section className="matter-rail" aria-label="工作领域">
      <div className="rail-caption">
        <a href="#/matters">
          工作领域 <ChevronRight size={14} />
        </a>
        <button type="button" aria-label="新建工作领域" title="新建工作领域" onClick={create}>
          <Plus size={17} />
        </button>
      </div>
      {error ? (
        <button type="button" onClick={refresh}>
          读取失败，点此重试
        </button>
      ) : !data ? (
        <span role="status">读取中…</span>
      ) : latest.length ? (
        latest.map((m) => (
          <a
            key={m.id}
            className="rail-matter"
            title={m.title}
            href={"#/matters/" + m.id}
            aria-current={m.id === current ? "page" : undefined}
          >
            <Folder size={15} />
            <span>{m.title}</span>
          </a>
        ))
      ) : (
        <button type="button" onClick={create}>
          创建第一个领域
        </button>
      )}
      <a className="rail-all" href="#/matters">
        管理全部领域
      </a>
    </section>
  );
}
