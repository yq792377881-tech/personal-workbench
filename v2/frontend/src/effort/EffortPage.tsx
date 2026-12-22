import { Alert, Button, DatePicker, Segmented, Skeleton } from "antd";
import { ChevronLeft, ChevronRight, Clock3, History, Plus } from "lucide-react";
import { useState } from "react";
import dayjs from "dayjs";
import { request, useApi } from "../api";
import { useWorkbench } from "../context";
import { navigate, useRoute } from "../router";
import { getGoals } from "../goals/api";
import { getTime, type TimeEntry } from "./api";
import { TimeEditor } from "./TimeEditor";
import { clock } from "./interval";
import { effortUrl, minutes, visibleTasks, type Scope, type Effort, type Filter } from "./summary";
import "./effort.css";

type Editor = { taskId?: number; entry?: TimeEntry };
const names = { day: "今天", week: "本周", month: "本月" };

export function EffortPage() {
  const { query } = useRoute();
  const { today } = useWorkbench();
  const date = query.get("date") || today?.date;
  const raw = query.get("span");
  const span = raw === "day" || raw === "month" ? raw : "week";
  const goal = query.get("goal");
  if (!date) return <Skeleton active />;
  return <Summary key={goal || span + date} goal={goal} date={date} span={span} />;
}

function Summary({ goal, date, span }: { goal: string | null; date: string; span: Scope }) {
  const { refresh } = useWorkbench();
  const [editor, edit] = useState<Editor>();
  const [filter, choose] = useState<Filter>("all");
  const [matter, pick] = useState<number | null>();
  const [records, showRecords] = useState(false);
  const url = goal ? "/effort/?goal=" + encodeURIComponent(goal) : effortUrl(span, date);
  const { data, error } = useApi(() => request<Effort>(url), [url]);
  const target = useApi(
    async () => (goal ? ((await getGoals()).goals.find((g) => g.id === Number(goal)) ?? null) : null),
    [goal],
  );
  if (error)
    return (
      <Alert
        type="error"
        title={error}
        action={
          <>
            <Button onClick={refresh}>重试</Button> <a href="#/effort">回到本周</a>
          </>
        }
      />
    );
  if (!data) return <Skeleton active />;
  const { today, start, end, groups, tasks, missing, actual, planned } = data;
  const max = Math.max(1, ...groups.map((g) => Math.max(g.planned, g.actual ?? 0)));
  const current = groups.find((g) => g.matter === matter);
  const selected = visibleTasks(tasks, filter, current?.matter);
  const delays = tasks.filter((t) => t.delays >= 2).length;
  const move = (date: string, unit: Scope = span) => navigate("/effort", { date, span: unit });
  const reviewSpan = goal ? target.data?.span : span;
  const canReview = reviewSpan === "month" || reviewSpan === "week" || reviewSpan === "day";
  function save(day: string) {
    edit(undefined);
    if (day < start || day > end) move(day, "day");
    else if (filter === "missing") choose("all");
  }
  return (
    <div className="effort">
      <header className="ef-between">
        <h1>时间投入</h1>
        <div className="ef-inline">
          {canReview && <a href={"#/reflect?span=" + reviewSpan + "&date=" + start}>回顾本期 →</a>}
          {!goal && (
            <Button type="primary" icon={<Plus size={16} />} onClick={() => edit({})}>
              登记工时
            </Button>
          )}
        </div>
      </header>
      {goal ? (
        <div className="ef-between ef-switch">
          <a href={"#/goals?focus=" + goal}>← {target.data?.title || "返回目标"}</a>
          <a href="#/effort">全部领域</a>
        </div>
      ) : (
        <div className="ef-between ef-switch">
          <Segmented
            value={span}
            options={[
              { label: "按日", value: "day" },
              { label: "按周", value: "week" },
              { label: "按月", value: "month" },
            ]}
            onChange={(s) => move(date, s as Scope)}
          />
          <div className="ef-inline">
            <Button
              aria-label="上一期"
              disabled={start <= "1900-01-01"}
              icon={<ChevronLeft size={15} />}
              onClick={() => move(dayjs(start).subtract(1, "day").format("YYYY-MM-DD"))}
            />
            <DatePicker
              aria-label="投入日期"
              value={dayjs(date)}
              allowClear={false}
              inputReadOnly
              minDate={dayjs("1900-01-01")}
              maxDate={dayjs(today)}
              onChange={(d) => d && move(d.format("YYYY-MM-DD"))}
            />
            <Button
              aria-label="下一期"
              disabled={end >= today}
              icon={<ChevronRight size={15} />}
              onClick={() => move(dayjs(end).add(1, "day").format("YYYY-MM-DD"))}
            />
            <Button disabled={end >= today} onClick={() => move(today)}>
              {names[span]}
            </Button>
          </div>
        </div>
      )}
      <section className="folio ef-stats">
        <div className="ef-between">
          <strong>
            {start}
            {end !== start ? " 至 " + end : ""}
          </strong>
          <small>
            {goal ? "仅计直接关联的待办，共享待办请勿跨目标累加。" : "按上海时间统计，当前周期截至今天。"}
          </small>
        </div>
        <div className="ef-values">
          <div>
            计划用时<b>{planned ? minutes(planned) : "无排期"}</b>
          </div>
          <div>
            已登记用时<b>{minutes(actual)}</b>
          </div>
          <div>
            未登记工时<b>{missing} 项</b>
          </div>
          <div>
            反复推迟<b>{delays} 项</b>
          </div>
        </div>
      </section>
      <div className="ef-grid">
        <section className="folio ef-chart">
          <div className="folio-head">
            <h2>按领域查看</h2>
            {current && (
              <Button type="link" size="small" onClick={() => pick(undefined)}>
                清除筛选
              </Button>
            )}
          </div>
          <div className="ef-key">
            <span>计划</span>
            <span>已登记</span>
            <small>单位为分钟</small>
          </div>
          {groups.map((g) => (
            <button
              type="button"
              key={String(g.matter)}
              aria-pressed={current?.matter === g.matter}
              className="ef-bar"
              onClick={() => {
                pick(current === g ? undefined : g.matter);
                showRecords(false);
                choose("all");
              }}
            >
              <strong>{g.title}</strong>
              <span>
                <i style={{ width: (g.planned * 100) / max + "%" }} />
                <b>{g.planned || "无排期"}</b>
              </span>
              <span>
                <i style={{ width: ((g.actual ?? 0) * 100) / max + "%" }} />
                <b>{g.actual ?? "未登记"}</b>
              </span>
            </button>
          ))}
          <p className="hint">
            按待办当前所属领域归组。计划取本期保留的任务时段，不含固定占用。已登记只汇总本人填写的时间。
          </p>
        </section>
        <section className="folio ef-list">
          <div className="folio-head">
            <h2>{records ? "登记记录" : "待办明细"}</h2>
            <Button
              type="link"
              onClick={() => showRecords(!records)}
              icon={records ? <Clock3 size={15} /> : <History size={15} />}
            >
              {records ? "返回明细" : "登记记录"}
            </Button>
          </div>
          {records ? (
            <HistoryList summary={data} scoped={!!goal} edit={edit} />
          ) : (
            <>
              {current && (
                <button className="ef-chip" onClick={() => pick(undefined)}>
                  {current.title} ×
                </button>
              )}
              <Segmented
                options={[
                  { label: "全部", value: "all" },
                  { label: "未登记", value: "missing" },
                  { label: "反复推迟", value: "delays" },
                ]}
                value={filter}
                onChange={(v) => choose(v as Filter)}
              />
              <p className="hint">
                {filter === "delays"
                  ? "本期内确认推迟至少两次。首次安排、提前和已撤销的改排不计入。"
                  : "未登记指本期有排期或已完成，但没有工时记录的待办。"}
              </p>
              {selected.map((t, k) => (
                <div key={t.task ?? "gone" + k} className="ef-row">
                  <div className="ef-between">
                    {t.task ? (
                      <a href={"#/tasks?focus=" + t.task}>{t.title}</a>
                    ) : (
                      <span>{t.title} · 待办已删除</span>
                    )}
                    {t.task && (
                      <Button size="small" onClick={() => edit({ taskId: t.task! })}>
                        {t.actual === null ? "登记工时" : "补记时段"}
                      </Button>
                    )}
                  </div>
                  <small>
                    {t.planned ? "计划 " + minutes(t.planned) : "无排期"}　·　
                    {t.actual === null ? "未登记" : "已登记 " + minutes(t.actual)}
                  </small>
                  {t.delays > 0 && (
                    <details className={t.delays >= 2 ? "ef-late" : ""}>
                      <summary>推迟 {t.delays} 次 · 查看改排</summary>
                      {t.dates.map((line, i) => (
                        <p key={i}>{line}</p>
                      ))}
                    </details>
                  )}
                </div>
              ))}
              {!selected.length && (
                <p className="hint">
                  {tasks.length ? "当前筛选下没有待办。" : "本期暂无排期、完成或工时记录。"}
                </p>
              )}
            </>
          )}
        </section>
      </div>
      {editor && <TimeEditor {...editor} day={end} close={() => edit(undefined)} saved={save} />}
    </div>
  );
}

function HistoryList({
  summary,
  scoped,
  edit,
}: {
  summary: Effort;
  scoped: boolean;
  edit: (editor: Editor) => void;
}) {
  const { data, error } = useApi(getTime, []);
  if (error) return <Alert type="error" title={error} />;
  if (!data) return <Skeleton active />;
  const tasks = new Set(summary.tasks.map((t) => t.task));
  const entries = data.entries.filter(
    (e) => summary.start <= e.day && e.day <= summary.end && (!scoped || tasks.has(e.task)),
  );
  return (
    <>
      <p className="hint">
        本期{scoped ? "目标" : "全部领域"}共 {entries.length} 段。标题取登记当时，私人备注仅在修正时显示。
      </p>
      {entries.map((e) => (
        <div className="ef-row" key={e.id}>
          <div className="ef-between">
            <strong>
              {e.title}
              {!e.task && " · 待办已删除"}
            </strong>
            <Button onClick={() => edit({ entry: e })} size="small">
              修正记录
            </Button>
          </div>
          <small>
            {e.day}　{clock(e.start)}–{clock(e.end)}　·　{minutes(e.end - e.start)}
          </small>
        </div>
      ))}
    </>
  );
}
