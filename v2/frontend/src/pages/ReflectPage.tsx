import { Alert, App, Button, Checkbox, Empty, Input, Modal, Segmented, Skeleton } from "antd";
import { ArrowUpRight, ChevronLeft, ChevronRight, BookOpenCheck, RefreshCw, ListRestart } from "lucide-react";
import dayjs from "dayjs";
import { useState } from "react";
import { request, useApi } from "../api";
import { useWorkbench } from "../context";
import { currentWeekRange } from "../format";
import { navigate, useRoute } from "../router";
import { ReviewAdvisor } from "../advisor/Advisor";
import { DayReplay } from "../planning/DayReplay";
import { announceIsland } from "../island/motion";
import { draftKey, DraftPrompt, DraftStatus, useDraft } from "../drafts/session";
import "./reflect.css";

const labels = {
  goals: "目标进展",
  effort: "时间投入与推迟",
  done: "实际完成",
  open: "仍待处理",
  moves: "排程调整",
  decisions: "决策与跟进",
  logs: "工作日志",
  later: "本期之外完成",
};
const hints: Partial<Record<keyof typeof labels, string>> = {
  effort: "仅显示有工时或推迟至少两次的待办，按确认日期统计推迟次数。私人备注不带入复盘。",
  goals: "仅统计当前直接关联的待办。目标进度和结果由本人核对，可能在期后更新。",
};
type Span = "day" | "week" | "month";
type Group = keyof typeof labels;
type Row = {
  key: string;
  group: Group;
  title: string;
  detail: string;
  source: string;
  task?: number;
  planned?: boolean;
  canPlan?: boolean;
  focus?: number;
  history?: boolean;
  log?: number;
  goal?: number;
};
type Period = {
  start: string;
  end: string;
  today: string;
  title: string;
  revision: string;
  rows: Row[];
  saved: { id: number; title: string }[];
};
type Notes = { extra: string; decision: string; method: string; selected: string[] };
// 切页仍可直接继续。刷新后只读取当前周期的暂存，确认后再填回。
const drafts = new Map<string, { notes: Notes; stored: boolean }>();
const blank: Notes = { extra: "", decision: "", method: "", selected: [] };
function readReview(value: unknown): Notes | null {
  if (!value || typeof value !== "object") return null;
  const { extra, decision, method, selected } = value as Notes;
  if (
    ![extra, decision, method].every((v) => typeof v === "string" && v.length <= 8000) ||
    !Array.isArray(selected) ||
    selected.length > 300 ||
    !selected.every((v) => typeof v === "string") ||
    new Set(selected).size !== selected.length
  )
    return null;
  return { extra, decision, method, selected };
}
function destination(row: Row) {
  if (row.goal) return "#/goals?focus=" + row.goal;
  if (row.task) return "#/tasks?focus=" + row.task;
  if (row.focus) return "#/attention?focus=" + row.focus + (row.history ? "&view=history" : "");
  if (row.log) return "#/logs?highlight=" + row.log;
  return "";
}

export function ReflectPage() {
  const { query } = useRoute();
  const { today } = useWorkbench();
  const date = query.get("date") || today?.date;
  const requested = query.get("span");
  const span = requested === "week" || requested === "month" ? requested : "day";
  if (!date) return <Skeleton active />;
  return <WindowReview key={date + span} date={date} span={span} />;
}

function WindowReview({ date, span }: { date: string; span: Span }) {
  const { message, refresh } = useWorkbench();
  const { modal } = App.useApp();
  const url = "/retrospective/?" + new URLSearchParams({ date, span }).toString();
  const { data, error } = useApi(() => request<Period>(url), [url]);
  // 通过目标、日期选择和前后翻页进入同一周期时，共用这一份草稿。
  const firstDay = span === "week" ? currentWeekRange(dayjs(date))[0] : dayjs(date).startOf(span);
  const key = draftKey("review", span + firstDay.format("YYYY-MM-DD"));
  const [notes, setNotes] = useState<Notes>(() => drafts.get(key)?.notes ?? blank);
  const draft = useDraft(key, readReview);
  const cached = drafts.get(key);
  const pending = !cached && draft.pending;
  const [preview, setPreview] = useState<string>();
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState("");
  if (error)
    return (
      <Alert
        type="error"
        title={error}
        action={
          <>
            <Button onClick={refresh}>重试</Button>
            <Button onClick={() => navigate("/reflect")}>返回今天</Button>
          </>
        }
      />
    );
  if (!data) return <Skeleton active />;
  const { rows, start, end, today } = data;
  const inScope = rows.filter((row) => notes.selected.includes(row.key));
  const checkedOpen = inScope.filter((row) => row.canPlan).map((row) => row.task);
  const selected = new Set(inScope.map((row) => row.key));
  const fact = [...inScope.map((row) => row.title + "　" + row.detail), notes.extra.trim()]
    .filter(Boolean)
    .join("\n");
  const reference = inScope.map((row) => row.source).join(" · ");
  const count = (g: Group) => rows.filter((row) => row.group === g).length;
  const groups = (Object.keys(labels) as Group[]).filter((group) => count(group));
  function update(delta: Partial<Notes>) {
    const next = { ...notes, ...delta };
    setNotes(next);
    if (next.extra || next.method || next.decision || next.selected.length) {
      drafts.set(key, { notes: next, stored: draft.write(next) === "stored" });
    } else {
      drafts.delete(key);
      draft.write(null);
    }
  }
  function select(items: Row[], on: boolean) {
    const keys = new Set(selected);
    for (const item of items) {
      if (on) keys.add(item.key);
      else keys.delete(item.key);
    }
    if (keys.size > 300) {
      message.warning("一次最多选择 300 条，请缩小范围");
      return;
    }
    update({
      selected: [...keys],
    });
  }
  function move(by: number) {
    const next = dayjs(start).add(by, span).format("YYYY-MM-DD");
    navigate("/reflect", { date: next, span });
  }
  async function save() {
    if (!preview || preview !== data?.revision || saving) return;
    setSaving(true);
    setFailed("");
    try {
      const saved = await request<{ id: number; created: boolean }>(url, {
        method: "POST",
        body: JSON.stringify({
          ...notes,
          selected: [...selected],
          revision: preview,
        }),
      });
      drafts.delete(key);
      draft.write(null);
      setPreview(undefined);
      message.success(saved.created ? "已保存到私人复盘" : "已找到这份复盘");
      refresh();
      navigate("/review", { focus: saved.id });
    } catch (err) {
      setFailed(err instanceof Error ? err.message : "保存失败，请重试");
    } finally {
      setSaving(false);
    }
  }
  const missing = notes.selected.length - selected.size;
  return (
    <div className="reflection">
      <div className="journal-title">
        <div>
          <h1>收工回顾</h1>
          <p>勾选要保留的事实，补充自己的判断。私人复盘不会自动进入周报。</p>
        </div>
        <Segmented
          options={[
            { value: "day", label: "日结" },
            { value: "week", label: "周复盘" },
            { value: "month", label: "月复盘" },
          ]}
          value={span}
          onChange={(s) => navigate("/reflect", { date, span: s })}
        />
      </div>
      <div className="reflect-tools">
        <Button
          aria-label="上一期"
          disabled={start === "1900-01-01"}
          icon={<ChevronLeft size={16} />}
          onClick={() => move(-1)}
        />
        <input
          type="date"
          aria-label="回顾日期"
          min="1900-01-01"
          max={today}
          value={date}
          onChange={(e) => {
            if (e.target.value && e.target.value <= today)
              navigate("/reflect", { date: e.target.value, span });
          }}
        />
        <Button
          aria-label="下一期"
          icon={<ChevronRight size={16} />}
          disabled={end >= today}
          onClick={() => move(1)}
        />
        <Button onClick={() => navigate("/reflect", { span })}>
          {span === "month" ? "本月" : span === "week" ? "本周" : "今天"}
        </Button>
        {span !== "day" && (
          <strong>
            {start} 至 {end}
          </strong>
        )}
        <Button type="text" icon={<RefreshCw size={14} />} onClick={refresh}>
          刷新资料
        </Button>
        <a href={"#/effort?span=" + span + "&date=" + start}>查看时间投入 →</a>
      </div>
      {span === "day" && !pending && (
        <DayReplay
          date={start}
          extra={notes.extra}
          append={(line) => {
            const extra = [notes.extra, line].filter(Boolean).join("\n");
            if (extra.length > 8000) {
              message.warning("补充事实超过 8000 字，请先精简。");
              return;
            }
            update({ extra });
            announceIsland("已补充到草稿");
          }}
        />
      )}
      <section className="reflect-totals">
        <div>
          <span>有排期的待办</span>
          <b>{rows.filter((row) => row.planned).length}</b>
        </div>
        <div>
          <span>实际完成</span>
          <b>{count("done")}</b>
        </div>
        <div>
          <span>仍待处理</span>
          <b>{count("open")}</b>
        </div>
        <div>
          <span>排程变动记录</span>
          <b>{count("moves")}</b>
        </div>
      </section>
      {pending && (
        <section className="folio">
          <DraftPrompt
            summary={
              pending.extra ||
              pending.decision ||
              pending.method ||
              "已选取 " + pending.selected.length + " 条记录"
            }
            restore={() => update(pending)}
            discard={() => update(blank)}
          />
        </section>
      )}
      {!pending && (
        <div className="reflect-layout">
          <section className="daily-stack">
            <p className="hint">
              按目前保存的排期和完成时间核对。数量有重叠，变动含已撤销的记录。工作时段不代表实际投入。
            </p>
            {!groups.length && (
              <section className="folio">
                <Empty description="这段时间还没有记录，也可以直接写下收获。" />
              </section>
            )}
            {groups.map((group) => {
              const items = rows.filter((row) => row.group === group);
              const all = items.every((row) => selected.has(row.key));
              return (
                <section className="folio" key={group} id={"reflect-" + group} tabIndex={-1}>
                  <div className="folio-head">
                    <h2>
                      {labels[group]} <em>{items.length}</em>
                    </h2>
                    <Button size="small" type="link" onClick={() => select(items, !all)}>
                      {all ? "取消全选" : "全选此组"}
                    </Button>
                  </div>
                  {hints[group] && <p className="hint reflect-scope">{hints[group]}</p>}
                  {items.map((row) => {
                    const link = destination(row);
                    return (
                      <div key={row.key} className="reflect-row">
                        <Checkbox
                          aria-label={"选取 " + row.title}
                          checked={selected.has(row.key)}
                          onChange={(e) => select([row], e.target.checked)}
                        />
                        <div>
                          <strong>{row.title}</strong>
                          <p>{row.detail}</p>
                          {link ? (
                            <a href={link}>
                              {row.source} <ArrowUpRight size={13} />
                            </a>
                          ) : (
                            <small>{row.source}</small>
                          )}
                        </div>
                      </div>
                    );
                  })}
                  {group === "open" && (
                    <>
                      <Button
                        icon={<ListRestart size={14} />}
                        disabled={!checkedOpen.length || checkedOpen.length > 100}
                        onClick={() => navigate("/plan", { pick: checkedOpen.join(",") })}
                      >
                        去重排所选 {checkedOpen.length} 项
                      </Button>
                      <p className="hint">
                        已锁定或前置待办尚未完成的任务会跳过。最多带入 100
                        项，预览后再确认，原截止日保持不变。
                      </p>
                    </>
                  )}
                </section>
              );
            })}
          </section>
          <section className="folio reflect-write">
            <div className="folio-head">
              <h2>
                <BookOpenCheck size={17} />
                留给下次的判断
              </h2>
              <small>已选 {selected.size} 条</small>
            </div>
            {data.saved.length > 0 && (
              <div className="reflect-saved">
                本期已有复盘，保存不同内容会另存一份。
                <br />
                {data.saved.map((s) => (
                  <a key={s.id} href={"#/review?focus=" + s.id}>
                    查看 #{s.id}　
                  </a>
                ))}
              </div>
            )}
            {missing > 0 && <Alert type="warning" title={missing + " 条原勾选记录已变化，请重新核对。"} />}
            <label>
              补充事实与结果
              <Input.TextArea
                rows={3}
                maxLength={8000}
                value={notes.extra}
                onChange={(e) => update({ extra: e.target.value })}
                placeholder={
                  span === "month"
                    ? "本月交付了什么？下个月要继续推进什么？"
                    : span === "week"
                      ? "本周推进了什么？哪些工作需要结转？"
                      : "今天临时加了什么？原来的安排受到什么影响？"
                }
              />
            </label>
            <label>
              判断与依据
              <Input.TextArea
                rows={3}
                maxLength={8000}
                value={notes.decision}
                onChange={(e) => update({ decision: e.target.value })}
                placeholder="为什么这样取舍？有哪些依据或未解决的问题？"
              />
            </label>
            <label>
              可复用方法与例外
              <Input.TextArea
                rows={3}
                maxLength={8000}
                value={notes.method}
                onChange={(e) => update({ method: e.target.value })}
                placeholder="下次怎么做？哪些情况下不适用？"
              />
            </label>
            <ReviewAdvisor
              readFact={() => fact}
              onUse={(value) => {
                const method = [notes.method, value].filter(Boolean).join("\n\n");
                if (method.length > 8000) {
                  message.warning("方法超过 8000 字，请精简后再试。");
                  return;
                }
                update({ method });
              }}
            />
            <Button
              type="primary"
              size="large"
              block
              disabled={!fact || fact.length > 100000}
              onClick={() => {
                setFailed("");
                setPreview(data.revision);
              }}
            >
              预览私人复盘
            </Button>
            <p className="hint">
              {fact.length > 100000
                ? "所选内容超过 10 万字，请减少选取。"
                : "请选记录或补充事实。切页可继续填写，关闭标签页前请保存。"}
            </p>
            {cached && (
              <div className="folio-head">
                <DraftStatus status={cached.stored ? "stored" : "failed"} />
                <Button
                  size="small"
                  type="text"
                  onClick={() =>
                    modal.confirm({
                      centered: true,
                      title: "清空本期草稿与勾选？",
                      content: "已保存的私人复盘会保留。",
                      cancelText: "继续编辑",
                      okText: "确认清空",
                      okButtonProps: { danger: true },
                      onOk: () => update(blank),
                    })
                  }
                >
                  清空草稿
                </Button>
              </div>
            )}
          </section>
        </div>
      )}
      <Modal
        centered
        open={!!preview}
        width={630}
        title={data.title}
        okText="保存到私人复盘"
        cancelText="返回修改"
        onCancel={() => !saving && setPreview(undefined)}
        onOk={save}
        confirmLoading={saving}
        okButtonProps={{ disabled: preview !== data.revision || !!failed }}
      >
        <div className="reflect-preview">
          <strong>事实与结果</strong>
          <p>{fact}</p>
          {notes.decision.trim() && (
            <>
              <strong>判断与依据</strong>
              <p>{notes.decision}</p>
            </>
          )}
          {notes.method.trim() && (
            <>
              <strong>下次可复用</strong>
              <p>{notes.method}</p>
            </>
          )}
          {reference && (
            <>
              <strong>来源</strong>
              <p>{reference}</p>
            </>
          )}
        </div>
        {(failed || preview !== data.revision) && (
          <Alert
            type="warning"
            title={failed || "资料有变化，请重新预览。"}
            action={
              <Button
                onClick={() => {
                  setPreview(undefined);
                  setFailed("");
                  refresh();
                }}
              >
                刷新资料
              </Button>
            }
          />
        )}
      </Modal>
    </div>
  );
}
