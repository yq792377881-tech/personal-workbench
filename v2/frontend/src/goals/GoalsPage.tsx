import { Alert, Button, DatePicker, Segmented, Skeleton } from "antd";
import { ChevronLeft, ChevronRight, Plus, Target } from "lucide-react";
import { useState } from "react";
import dayjs from "dayjs";
import { api, useApi } from "../api";
import { useWorkbench } from "../context";
import { navigate, useRoute } from "../router";
import { GoalEditor, type Editor } from "./GoalEditor";
import { GoalVerification } from "./GoalVerification";
import { GoalDetail } from "./GoalDetail";
import { getGoals } from "./api";
import {
  goalLink,
  includesDay,
  labels,
  period,
  periodText,
  progress,
  spans,
  validDate,
  type Span,
  type Goal,
} from "./model";
import "./goals.css";

async function load() {
  const [index, tasks, matters] = await Promise.all([
    getGoals(),
    api.tasks.list("all"),
    api.matters.list("all"),
  ]);
  return { ...index, tasks: tasks.results, matters: matters.results };
}

export function GoalsPage() {
  const { query } = useRoute();
  const { refresh } = useWorkbench();
  const { data, error } = useApi(load, []);
  const [editor, edit] = useState<Editor | { mode: "verify"; goal: Goal }>();
  if (error) return <Alert type="error" title={error} action={<Button onClick={refresh}>重试</Button>} />;
  if (!data) return <Skeleton active />;
  const { today, goals, tasks, matters } = data;
  const byId = new Map(tasks.map((t) => [t.id, t]));
  const focus = goals.find((g) => g.id === Number(query.get("focus")));
  const requested = query.get("span") as Span;
  const span = focus?.span ?? (spans.includes(requested) ? requested : "week");
  const date = query.get("date");
  const base = validDate(date) ? date : today;
  const anchor = focus && !includesDay(focus, base) ? focus.start : base;
  const range = period(span, anchor);
  const show = goals
    .filter((g) => g.span === span && g.start === range.start)
    .sort((a, b) => Number(b.status === "active") - Number(a.status === "active") || a.id - b.id);
  const goal = focus ?? show[0];
  const achieved = show.filter((g) => g.status === "done").length;
  const previous = dayjs(range.start).subtract(1, "day").format("YYYY-MM-DD");
  const next = dayjs(range.end).add(1, "day").format("YYYY-MM-DD");
  const move = (d: string, target = span) => navigate("/goals", { date: d, span: target });
  const create = () => edit({ mode: "create", anchor, span });
  function saved(g: Goal) {
    edit(undefined);
    refresh();
    navigate("/goals", { focus: g.id, date: includesDay(g, anchor) ? anchor : undefined });
  }
  return (
    <div className="goals">
      <header className="goal-bar">
        <h1>周期目标</h1>
        <Button type="primary" icon={<Plus size={16} />} onClick={create}>
          新建目标
        </Button>
      </header>
      <div className="goal-bar goal-controls">
        <Segmented
          value={span}
          onChange={(s) => move(anchor, s as Span)}
          options={spans.map((value) => ({ value, label: labels[value] + "目标" }))}
        />
        <div className="goal-pager">
          <Button
            type="text"
            aria-label="上一期"
            disabled={!validDate(previous)}
            icon={<ChevronLeft size={17} />}
            onClick={() => move(previous)}
          />
          <DatePicker
            aria-label="周期内任一天"
            className="goal-date"
            variant="borderless"
            inputReadOnly
            allowClear={false}
            value={dayjs(anchor)}
            format={() => periodText(range)}
            minDate={dayjs("1900-01-01")}
            maxDate={dayjs("9998-12-31")}
            onChange={(d) => d && move(d.format("YYYY-MM-DD"))}
          />
          <Button
            type="text"
            aria-label="下一期"
            disabled={!validDate(next)}
            icon={<ChevronRight size={17} />}
            onClick={() => move(next)}
          />
          <Button onClick={() => move(today)} disabled={includesDay(range, today)}>
            本期
          </Button>
        </div>
      </div>
      {query.has("focus") && !focus && (
        <Alert
          type="warning"
          title="未找到该目标，已显示当前周期。"
          action={<Button onClick={refresh}>刷新</Button>}
        />
      )}
      {goal ? (
        <div className="goal-grid">
          <section className="folio goal-index">
            <div className="folio-head">
              <h2>
                <Target size={18} />
                {labels[span]}目标 <em>{show.length}</em>
              </h2>
            </div>
            <div className="goal-period-progress">
              <span>本期已达成</span>
              <strong>{achieved} / {show.length}</strong>
            </div>
            {show.map((g) => {
              const { prompt, summary } = progress(g, goals, byId);
              return (
                <a
                  key={g.id}
                  href={goalLink(g) + "&date=" + anchor}
                  aria-current={g.id === goal.id ? "true" : undefined}
                >
                  <strong>{g.title}</strong>
                  <small>{[summary, prompt].filter(Boolean).join(" · ")}</small>
                </a>
              );
            })}
            <p>子目标、待办和交付分别统计。核验成果并记录依据后，才算达成目标。</p>
          </section>
          <GoalDetail
            key={goal.id + "-" + goal.revision}
            goal={goal}
            goals={goals}
            tasks={byId}
            matters={matters}
            today={today}
            edit={edit}
            anchor={anchor}
          />
        </div>
      ) : (
        <section className="folio goal-empty">
          <Target size={32} />
          <h2>还没有{labels[span]}目标</h2>
          <p>写下本期要实现的成果和验收条件，可按需拆解、关联工作领域或待办。</p>
          <Button onClick={create}>创建{labels[span]}目标</Button>
        </section>
      )}
      {editor?.mode === "verify" ? (
        <GoalVerification goal={editor.goal} goals={goals} tasks={byId} close={() => edit(undefined)} saved={saved} />
      ) : editor && (
        <GoalEditor
          editor={editor}
          goals={goals}
          matters={matters}
          tasks={tasks}
          close={() => edit(undefined)}
          saved={saved}
        />
      )}
    </div>
  );
}
