import { Alert, Button, Empty, Input, Popconfirm, Skeleton } from "antd";
import { ArrowRight, Folder, Plus, Search } from "lucide-react";
import { useState } from "react";
import { api, request, useApi } from "../api";
import { MatterDrawer } from "../components/MatterDrawer";
import { TaskDrawer } from "../components/TaskDrawer";
import { useWorkbench } from "../context";
import { MATTER_STATUS_LABELS, MatterStatusTag, NumberMark } from "../labels";
import { navigate, type Route } from "../router";
import type { Matter, MatterFilter } from "../types";
import type { Lines } from "../worklines/model";
import "./areas.css";

const views = {
  current: "在用",
  done: MATTER_STATUS_LABELS.done,
  parked: MATTER_STATUS_LABELS.parked,
  all: "全部",
  active: MATTER_STATUS_LABELS.active + "与" + MATTER_STATUS_LABELS.waiting,
  not_started: MATTER_STATUS_LABELS.not_started,
};
type View = "current" | MatterFilter;

function inView(matter: Matter, view: View) {
  if (view === "current") return matter.status !== "done" && matter.status !== "parked";
  if (view === "active") return matter.status === "active" || matter.status === "waiting";
  return view === "all" || matter.status === view;
}

export function MattersPage({ route }: { route: Route }) {
  const { refresh, message } = useWorkbench();
  const requested = route.query.get("status");
  const view = requested && Object.hasOwn(views, requested) ? requested as View : "current";
  const [search, setSearch] = useState("");
  const [editor, setEditor] = useState<Matter | null | undefined>();
  const [task, setTask] = useState<number | null>(null);
  const { data, error } = useApi(() => request<Lines>("/worklines/"));
  // 兼容旧的状态书签。目录默认包含以前建好但没有启动过的分类。
  const tabs: View[] = ["current", "done", "parked", "all"];
  if (!tabs.includes(view)) tabs.push(view);
  const query = search.trim().toLowerCase();
  const rows = data?.lines.filter(({ matter }) =>
    inView(matter, view) && (!query || ("#" + matter.number + " " + matter.title).toLowerCase().includes(query)),
  ).sort((a, b) => b.lastDate.localeCompare(a.lastDate) || b.matter.id - a.matter.id);

  async function remove(matter: Matter) {
    try {
      await api.matters.remove(matter.id);
      refresh();
      message.success(
        <span>
          领域已移入回收站　<a href="#/safety">查看回收站</a>
        </span>,
        5,
      );
    } catch (error) {
      message.error(error instanceof Error ? error.message : "删除失败");
    }
  }

  return (
    <div className="area-directory">
      <div className="page-head">
        <h1 className="page-title">工作领域</h1>
        <a href="#/worklines" className="more">查看工作线 <ArrowRight size={14} /></a>
      </div>
      <p>用长期分类归拢工作。比如在「培训管理」下，待办记录「核对签到表」，周期目标记录「本月完成全员培训」。</p>
      <div className="area-tools">
        <div role="group" aria-label="按领域状态筛选">
          {tabs.map((key) => (
            <Button
              key={key}
              type={view === key ? "default" : "text"}
              aria-pressed={view === key}
              onClick={() => navigate("/matters", { status: key === "current" ? null : key })}
            >
              {views[key]}
            </Button>
          ))}
        </div>
        <Input
          allowClear
          prefix={<Search size={15} />}
          placeholder="搜索名称或编号"
          aria-label="搜索工作领域"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
        />
        <Button type="primary" icon={<Plus size={15} />} onClick={() => setEditor(null)}>
          新建工作领域
        </Button>
      </div>
      {error ? (
        <Alert type="error" title="工作领域读取失败" description={error} action={<Button onClick={refresh}>重试</Button>} />
      ) : !rows ? (
        <Skeleton active />
      ) : rows.length ? (
        <div className="card area-list">
          {rows.map(({ matter, tasks, followUps, goals }) => (
            <article key={matter.id}>
              <div className="area-name">
                <Folder aria-hidden size={19} />
                <div>
                  <a href={"#/matters/" + matter.id}>
                    {matter.title} <NumberMark id={matter.number} before />
                  </a>
                  {matter.status !== "active" && <MatterStatusTag status={matter.status} />}
                  {matter.notes && <p>{matter.notes}</p>}
                </div>
              </div>
              <div className="area-links">
                <a href={"#/tasks?matter=" + matter.id}>未完待办 {tasks.length}</a>
                <a href={"#/attention?matter=" + matter.id}>决策与跟进 {followUps.length}</a>
                <a href={"#/worklines?view=all&focus=" + matter.id}>本周目标 {goals.length} <ArrowRight size={13} /></a>
              </div>
              <div className="area-actions">
                <Button size="small" type="link" icon={<Plus size={14} />} onClick={() => setTask(matter.id)}>
                  添加待办
                </Button>
                <Button size="small" type="text" onClick={() => setEditor(matter)}>编辑</Button>
                <Popconfirm
                  title="将领域移入回收站？"
                  description="待办、日志、目标、项目、交付清单、决策跟进和复盘都会保留，与此领域的关联将解除。"
                  onConfirm={() => remove(matter)}
                  okText="移入回收站"
                  cancelText="取消"
                  okButtonProps={{ danger: true }}
                >
                  <Button size="small" type="text" danger>删除</Button>
                </Popconfirm>
              </div>
            </article>
          ))}
        </div>
      ) : (
        <Empty
          image={Empty.PRESENTED_IMAGE_SIMPLE}
          description={data?.lines.length ? "没有符合条件的工作领域" : "还没有领域。可以先建一个常用分类，也可以直接记待办。"}
        >
          {!!data?.lines.length && (
            <Button onClick={() => { setSearch(""); navigate("/matters", { status: "all" }); }}>
              查看全部
            </Button>
          )}
        </Empty>
      )}
      <MatterDrawer open={editor !== undefined} matter={editor ?? null} onClose={() => setEditor(undefined)} />
      {task !== null && <TaskDrawer open task={null} defaultMatterId={task} onClose={() => setTask(null)} />}
    </div>
  );
}
