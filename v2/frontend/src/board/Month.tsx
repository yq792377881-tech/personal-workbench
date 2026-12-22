import { Button } from "antd";
import dayjs from "dayjs";
import { ChevronLeft, ChevronRight } from "lucide-react";
import type { Task } from "../types";
import { TASK_STATUS_LABELS } from "../labels";
import { eventsByDate, eventLabel, monthDates } from "./model";

export function Month({
  tasks,
  today,
  date,
  select,
  open,
}: {
  tasks: Task[];
  today: string;
  date: string;
  select: (d: string) => void;
  open: (t: Task) => void;
}) {
  const entries = eventsByDate(tasks);
  const current = entries.get(date) ?? [];
  const waiting = tasks.filter((t) => !t.plannedDate && t.status !== "done");
  const shift = (amount: number) => select(dayjs(date).add(amount, "month").format("YYYY-MM-DD"));
  function row(t: Task, noDate: boolean) {
    return (
      <button className="bd-agenda" key={t.id} onClick={() => open(t)}>
        <span>
          {t.title}
          <small>
            {[TASK_STATUS_LABELS[t.status], t.matter?.title, t.dueDate && t.dueDate + " 截止"]
              .filter(Boolean)
              .join(" · ")}
          </small>
        </span>
        <strong>{noDate ? "设执行日" : eventLabel(t, date)}</strong>
      </button>
    );
  }
  return (
    <div className="bd-month">
      <section className="bd-grid-wrap">
        <div className="bd-month-head">
          <h2>{dayjs(date).format("YYYY 年 M 月")}</h2>
          <div>
            <Button icon={<ChevronLeft size={16} />} aria-label="上个月" onClick={() => shift(-1)} />
            <Button onClick={() => select(today)}>今天</Button>
            <Button icon={<ChevronRight size={16} />} aria-label="下个月" onClick={() => shift(1)} />
          </div>
        </div>
        <p className="bd-key">
          <i /> 执行日 <i /> 截止日 <span>选日期查看当天待办，点待办调整执行日。</span>
        </p>
        <div className="bd-dates">
          {["一", "二", "三", "四", "五", "六", "日"].map((day) => (
            <div className="bd-weekday" key={day}>
              {day}
            </div>
          ))}
          {monthDates(date).map((day) => {
            const list = entries.get(day) ?? [];
            return (
              <div
                key={day}
                className={
                  "bd-day" +
                  (day === date ? " is-current" : "") +
                  (day.slice(0, 7) !== date.slice(0, 7) ? " is-muted" : "")
                }
              >
                <button
                  className="bd-day-number"
                  onClick={() => select(day)}
                  aria-current={today === day ? "date" : undefined}
                  aria-pressed={day === date}
                  aria-label={day + "，" + list.length + " 项"}
                >
                  <span>{Number(day.slice(-2))}</span>
                  {!!list.length && <small>{list.length}</small>}
                  <span className="bd-dots">
                    {list.some((t) => t.plannedDate === day) && <i />}
                    {list.some((t) => t.dueDate === day) && <i className="due" />}
                  </span>
                </button>
                {list.slice(0, 2).map((t) => (
                  <button
                    className={
                      "bd-event" +
                      (t.dueDate === day ? " due" : "") +
                      (t.status === "done" ? " completed" : "")
                    }
                    key={t.id}
                    onClick={() => open(t)}
                    title={eventLabel(t, day) + " · " + t.title}
                  >
                    {eventLabel(t, day)} {t.title}
                  </button>
                ))}
                {list.length > 2 && (
                  <button className="bd-day-more" onClick={() => select(day)}>
                    另 {list.length - 2} 项
                  </button>
                )}
              </div>
            );
          })}
        </div>
      </section>
      <div className="bd-day-lists">
        <section>
          <h3>
            {dayjs(date).format("M 月 D 日")} · {current.length} 项
          </h3>
          {current.map((t) => row(t, false))}
          {!current.length && <p>这天没有执行或截止的待办。</p>}
        </section>
        <section>
          <h3>未设执行日 · {waiting.length}</h3>
          {waiting.map((t) => row(t, true))}
          {!waiting.length && <p>当前没有待定执行日。</p>}
        </section>
      </div>
    </div>
  );
}
