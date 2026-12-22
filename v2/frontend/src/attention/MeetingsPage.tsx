import { Alert, Button, Select, Skeleton } from "antd";
import { CalendarDays, FileSearch, Plus } from "lucide-react";
import { useEffect, useState } from "react";
import { api, request, useApi } from "../api";
import { useWorkbench } from "../context";
import { navigate, useRoute } from "../router";
import { getItems, type ImportResult } from "./api";
import { MeetingDialog } from "./MeetingDialog";
import { nextDay, priorMeeting, type Meeting } from "./meetingPrep";
import "./attention.css";

const path = "/attention/meetings/";
const empty: Meeting = {
  id: 0,
  revision: 0,
  series: "",
  day: "",
  minutes: "",
  decisions: "",
  progress: "",
  nextAgenda: "",
  tasks: [],
  items: [],
  linked: [],
  pending: 0,
};

async function load() {
  const [{ meetings, today }, tasks, attention] = await Promise.all([
    request<{ meetings: Meeting[]; today: string }>(path),
    api.tasks.list("all"),
    getItems(),
  ]);
  return { meetings, today, tasks: tasks.results, items: [...attention.items, ...attention.resolved] };
}

export function MeetingsPage() {
  const loaded = useApi(load, []);
  const { message, refresh } = useWorkbench();
  const [editor, setEditor] = useState<{ initial: Meeting; source: Awaited<ReturnType<typeof load>> }>();
  const data = loaded.data ?? editor?.source;
  const [selected, setSelected] = useState<number>();
  const [filter, setFilter] = useState<string>();
  const focus = useRoute().query.get("focus");
  useEffect(() => {
    if (focus) {
      setFilter(undefined);
      setSelected(Number(focus));
    }
  }, [focus]);
  const [busy, setBusy] = useState(false);
  const [checked, setChecked] = useState<ImportResult & { meeting: number; revision: number }>();

  if (loaded.error && !editor)
    return <Alert type="error" title={loaded.error} action={<Button onClick={refresh}>重试</Button>} />;
  if (!data) return <Skeleton active />;
  const { meetings, today, tasks, items } = data;
  const visible = meetings.filter((m) => !filter || filter === m.series);
  const current = visible.find((m) => m.id === selected) ?? visible[0];
  const previous = current && priorMeeting(meetings, current);
  const series = Array.from(new Set(meetings.map((m) => m.series)));

  function start(group = "", next = false) {
    if (data)
      setEditor({
        initial: { ...empty, series: group, day: next ? nextDay(meetings, group, today) : today },
        source: data,
      });
  }

  async function save(draft: Meeting) {
    if (busy) return;
    setBusy(true);
    try {
      const result = await request<Meeting>(draft.id ? path + draft.id + "/" : path, {
        method: draft.id ? "PUT" : "POST",
        body: JSON.stringify({
          series: draft.series.trim(),
          day: draft.day,
          minutes: draft.minutes,
          decisions: draft.decisions,
          progress: draft.progress,
          nextAgenda: draft.nextAgenda,
          revision: draft.revision,
          tasks: draft.tasks,
          items: draft.items,
        }),
      });
      setEditor(undefined);
      setSelected(result.id);
      if (filter) setFilter(result.series);
      refresh();
      message.success("已保存会议");
    } catch (err) {
      message.error(err instanceof Error ? err.message : "保存失败");
      refresh();
    } finally {
      setBusy(false);
    }
  }

  async function scan(m: Meeting) {
    if (busy) return;
    setBusy(true);
    try {
      const result = await request<ImportResult>(path + m.id + "/check/?includeSignals=1", {
        method: "POST",
        body: JSON.stringify({ revision: m.revision }),
      });
      setChecked({ ...result, meeting: m.id, revision: m.revision });
      message.success(result.created ? "已送至收集箱" : "相同版本已检查，未重复导入");
      refresh();
    } catch (err) {
      message.error(err instanceof Error ? err.message : "检查失败");
      refresh();
    } finally {
      setBusy(false);
    }
  }

  function links(m: Meeting) {
    const taskIds = new Set([...m.tasks, ...m.linked]);
    return (
      <>
        {tasks
          .filter((t) => taskIds.has(t.id))
          .map((t) => (
            <button
              className="att-meeting-ref"
              key={t.id}
              onClick={() => navigate("/tasks", { filter: "all", highlight: t.id })}
            >
              <span>{t.title}</span>
              <small>{t.status === "done" ? "已完成" : "未完成"}</small>
            </button>
          ))}
        {items
          .filter((i) => m.items.includes(i.id))
          .map((i) => (
            <button
              className="att-meeting-ref"
              key={i.id}
              onClick={() => navigate("/attention", { focus: i.id, view: i.resolved ? "history" : null })}
            >
              <span>
                {i.title}
                {i.conclusion && " · " + i.conclusion}
              </span>
              <small>{i.resolved ? "已记录" : i.kind === "decision" ? "等我决定" : "等反馈"}</small>
            </button>
          ))}
        {!!m.pending && (
          <Button type="link" size="small" onClick={() => navigate("/inbox")}>
            收集箱还有 {m.pending} 条待判断线索
          </Button>
        )}
      </>
    );
  }

  return (
    <div className="att-root">
      <header className="att-line">
        <h1>会议记录</h1>
        <Button type="primary" icon={<Plus size={16} />} onClick={() => start(filter)}>
          登记会议
        </Button>
      </header>
      {!current ? (
        <section className="att-panel">
          <p className="att-empty">登记第一次会议。下次打开同一系列，可回看决议、行动进展和待议问题。</p>
        </section>
      ) : (
        <div className="att-cols att-meetings">
          <section className="att-panel">
            <Select
              aria-label="会议系列筛选"
              style={{ width: "100%" }}
              allowClear
              placeholder="全部会议系列"
              value={filter}
              onChange={setFilter}
              options={series.map((value) => ({ value, label: value }))}
            />
            {visible.map((m) => (
              <button
                key={m.id}
                onClick={() => setSelected(m.id)}
                className={"att-meeting" + (m.id === current.id ? " current" : "")}
              >
                <small>{m.day}</small>
                <strong>{m.series}</strong>
              </button>
            ))}
          </section>
          <section className="att-panel">
            <div className="att-line">
              <h2>
                <CalendarDays size={17} />
                {current.series}
              </h2>
              <small>{current.day}</small>
            </div>
            <div className="att-controls">
              <Button type="primary" onClick={() => setEditor({ initial: current, source: data })}>
                补充记录
              </Button>
              <Button onClick={() => start(current.series, true)}>登记下次会议</Button>
            </div>
            {previous && (
              <article className="att-entry">
                <div className="att-line">
                  <strong>会前回看</strong>
                  <Button size="small" type="link" onClick={() => setSelected(previous.id)}>
                    查看 {previous.day} 的会议
                  </Button>
                </div>
                <p>上次决议 · {previous.decisions || "未记录"}</p>
                <p>最近进展 · {previous.progress || "未记录"}</p>
                <p>本次待议 · {previous.nextAgenda || "未记录"}</p>
                {links(previous)}
              </article>
            )}
            <article className="att-entry">
              <strong>本次决议</strong>
              <p>{current.decisions || "暂无决议"}</p>
              {current.progress && <p>进展 · {current.progress}</p>}
              {links(current)}
              <p>下次待议 · {current.nextAgenda || "未记录"}</p>
            </article>
            {current.minutes && (
              <article className="att-entry">
                <div className="att-line">
                  <strong>纪要原文</strong>
                  <Button icon={<FileSearch size={15} />} loading={busy} onClick={() => scan(current)}>
                    提取行动线索
                  </Button>
                </div>
                <p className="att-source">{current.minutes}</p>
                {checked && checked.meeting === current.id && checked.revision === current.revision ? (
                  <div role="status" className="att-highlight">
                    <small>
                      本次有 {checked.count} 条明确承诺，{checked.signalCount} 条分类线索。
                    </small>
                    <div className="att-controls">
                      {!!checked.signalCount && (
                        <Button onClick={() => navigate("/inbox", { view: "signals", source: checked.id })}>
                          查看本次分类线索
                        </Button>
                      )}
                      {(!!checked.count || !checked.signalCount) && (
                        <Button onClick={() => navigate("/inbox")}>打开收集箱</Button>
                      )}
                    </div>
                  </div>
                ) : (
                  <small>检查明确承诺和分类线索。在收集箱确认后，待办会回到本次会议。</small>
                )}
              </article>
            )}
          </section>
        </div>
      )}
      {editor && (
        <MeetingDialog
          key={editor.initial.id}
          initial={editor.initial}
          data={data}
          busy={busy}
          save={save}
          close={() => setEditor(undefined)}
          edit={(initial) => setEditor({ initial, source: data })}
        />
      )}
    </div>
  );
}
