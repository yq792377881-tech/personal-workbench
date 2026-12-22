import { Button, Modal } from "antd";
import dayjs from "dayjs";
import { ArrowRight, ChartNoAxesCombined } from "lucide-react";
import { useState } from "react";
import { useRoute } from "../router";
import type { ForecastItem, Planning, WorkItem } from "./api";
import { firstMissingDay, labels, previewFits, weekSummary } from "./weekModel";
import "./weekForecast.css";

type Props = {
  plan: Planning;
  goalsOnly: boolean;
  busy: boolean;
  onHours: (date: string) => void;
  onEstimate: (task: WorkItem) => void;
  onPreview: (ids: number[], day: string) => void;
  onLocate: (date: string) => void;
};
const stamp = (date: string) => dayjs(date).format("M/D");
const num = (n: number | null) => (n === null ? "未知" : n + " 分");

function WeekTable({
  plan,
  locate,
  hours,
}: {
  plan: Planning;
  locate: (date: string) => void;
  hours: (date: string) => void;
}) {
  return (
    <section className="wf-table">
      <h3>逐日核对工作量</h3>
      <p>截至当天的待排工作和可用空档，单位为分钟。即使总量足够，也可能缺少连续时段。</p>
      <table>
        <thead>
          <tr>
            <th>截至</th>
            <th>累计待排</th>
            <th>累计空档</th>
            <th>总量缺口</th>
            <th>试排/空档</th>
          </tr>
        </thead>
        <tbody>
          {plan.forecast.days.map((row) => {
            const day = plan.days.find((d) => d.date === row.date)!;
            const unknown = day.start === null;
            return (
              <tr key={row.date}>
                <th>
                  <button onClick={() => locate(row.date)} aria-label={"查看 " + row.date + " 的日程"}>
                    {stamp(row.date)}
                  </button>
                </th>
                <td>{row.demand}</td>
                <td>{row.available ?? "未知"}</td>
                <td className={row.shortfall ? "wf-bad" : ""}>
                  {row.shortfall === null ? "待核" : row.shortfall === 0 ? "—" : row.shortfall}
                </td>
                <td>
                  {unknown ? (
                    <button onClick={() => hours(row.date)}>补时段</button>
                  ) : day.start === day.end ? (
                    "休息"
                  ) : (
                    <div className="wf-meter">
                      {row.allocated} / {day.remaining ?? "未知"}
                      {!!day.remaining && (
                        <div aria-hidden="true">
                          <i style={{ width: Math.min(100, (100 * row.allocated) / day.remaining) + "%" }} />
                        </div>
                      )}
                    </div>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <p>
        最后一列是当天试排与当天可用分钟数。等待前置的工作不计入待排时间，原时段仍占用。只累计已知时间，工作时段不全时缺口待核。逾期工作优先尝试补排，工时计入周日的累计需求，原期限保留。
      </p>
    </section>
  );
}

export function WeekForecast({ plan, goalsOnly, busy, onHours, onEstimate, onPreview, onLocate }: Props) {
  const route = useRoute();
  const [open, setOpen] = useState(route.query.get("forecast") === "1");
  const { forecast, tasks, today } = plan;
  if (!forecast) return <p className="wp-alert">暂时无法核对周交付风险。</p>;
  const { index, unresolved, fits, scheduled, timing, overdue, missing, firstShortfall, rows } = weekSummary(
    forecast,
    today,
    tasks,
  );
  const first = forecast.days[0],
    last = forecast.days.at(-1);
  if (!first || !last) return <p>所选周已结束，保留当时的日程，不再预测。</p>;
  const unknown = plan.days.filter((d) => d.date >= first.date && d.start === null).length;
  const batch = previewFits(
    fits.map((r) => r.item),
    tasks,
    goalsOnly,
  );
  function run(fn: () => void) {
    setOpen(false);
    fn();
  }
  const hours = (date: string) => run(() => onHours(date));
  const locate = (date: string) => run(() => onLocate(date));
  const preview = (ids: number[]) => run(() => onPreview(ids, first.date));
  function action(task: WorkItem, item: ForecastItem) {
    const { slot, dueDate } = task;
    if (item.status === "blocked") return <a href={"#/tasks?links=1&focus=" + task.id}>查看前置</a>;
    if (item.status === "estimate")
      return (
        <Button size="small" onClick={() => run(() => onEstimate(task))}>
          补估时
        </Button>
      );
    if (item.status === "prior" && dueDate) return <a href={"#/plan?week=" + dueDate}>查看原周</a>;
    if (slot && (slot.locked || item.status === "scheduled"))
      return (
        <Button size="small" onClick={() => locate(slot.date)}>
          查看日程
        </Button>
      );
    const day = firstMissingDay(plan, task);
    if (item.status === "uncertain" && day)
      return (
        <Button size="small" onClick={() => hours(day)}>
          补时段
        </Button>
      );
    if (goalsOnly && !task.goals?.length) return <small>筛选外</small>;
    return (
      <Button size="small" disabled={busy} onClick={() => preview([task.id])}>
        {item.competing.length ? "优先试排" : slot ? "预览改排" : "单项预览"}
      </Button>
    );
  }
  function row({ item, task }: { item: ForecastItem; task: WorkItem }) {
    const { slot } = task;
    const other = item.competing.map((id) => index.get(id)).filter((t): t is WorkItem => !!t);
    return (
      <article key={item.id} className="wf-row">
        <div className="wf-row-main">
          <div>
            <a href={"#/tasks?focus=" + task.id}>{task.title}</a>
            <span> #{task.id}</span>
          </div>
          <small>
            {task.dueDate && stamp(task.dueDate)} {task.dueDate && task.dueDate < today ? "已逾期" : "截止"} ·{" "}
            {task.minutes ? num(task.minutes) : "未估时"}
            {slot &&
              " · " +
                stamp(slot.date) +
                " " +
                slot.start +
                "–" +
                slot.end +
                (slot.locked ? " 已锁定" : " 已排")}
          </small>
          <div className={"wf-explain " + (["fits", "scheduled"].includes(item.status) ? "" : "wf-bad")}>
            <b>{labels[item.status]}</b>
            {" · "}
            {item.day
              ? stamp(item.day) + " " + item.start + "–" + item.end + " · " + item.reason
              : item.reason}
          </div>
          {!!other.length && (
            <p>
              同一空档已优先试排 {other.map((t) => t.title + " #" + t.id).join("、")}
              。可单独预览这项，比较影响。
            </p>
          )}
        </div>
        {action(task, item)}
      </article>
    );
  }
  return (
    <>
      <div className="wf-strip">
        <div>
          <div className="wf-label">
            <ChartNoAxesCombined size={17} />
            周交付预测
            {!!timing && <span className="wf-bad">{timing} 项需调整</span>}
            {unresolved.length > timing && (
              <span className="wf-bad">{unresolved.length - timing} 项待核</span>
            )}
            {!!overdue && <span className="wf-bad">{overdue} 项已逾期</span>}
          </div>
          <p>
            {[
              "已知空档 " + num(last.available),
              "已估待排 " + num(last.demand),
              "可试排 " + fits.length + " 项",
              missing > 0 && missing + " 项待估时",
              unknown > 0 && unknown + " 天未设时段",
            ]
              .filter(Boolean)
              .join("　")}
            {firstShortfall && (
              <span className="wf-bad">
                　截至 {stamp(firstShortfall.date)} 至少缺 {num(firstShortfall.shortfall)}
              </span>
            )}
          </p>
        </div>
        <button className="wf-open" onClick={() => setOpen(true)}>
          查看周预测 <ArrowRight size={15} />
        </button>
      </div>
      <Modal
        centered
        footer={null}
        className="desk-reader"
        title="周交付预测"
        open={open}
        onCancel={() => setOpen(false)}
        width={760}
        destroyOnHidden
      >
        <div className="wf-body">
          <div className="wf-note">
            <strong>
              {stamp(first.date)} – {stamp(last.date)}
              {" · "}
              {rows.length ? rows.length + " 项到期工作" : "没有需要核对的到期工作"}
            </strong>
            <p>
              从{first.date === today ? "现在" : "周一"}
              起保留已有安排，按截止日、优先级和周目标试排截至周日到期的工作。排不下时，可以换个顺序再试。
            </p>
            {goalsOnly && <p>已开启「只看周目标」，筛选外的待办仍参与风险计算，不会随批次排入。</p>}
          </div>
          {!!unresolved.length && (
            <section>
              <h3>先看这 {unresolved.length} 项</h3>
              {unresolved.map(row)}
            </section>
          )}
          <WeekTable plan={plan} locate={locate} hours={hours} />
          {!!fits.length && (
            <section>
              <div className="wf-head">
                <h3>可试排的工作 · {fits.length}</h3>
                {!!batch.length && batch.length <= 100 && (
                  <Button type="primary" disabled={busy} onClick={() => preview(batch)}>
                    预览可排的 {batch.length} 项
                  </Button>
                )}
              </div>
              <p>
                {batch.length > 100
                  ? "超过单次 100 项上限，请回到待办列表分批勾选。"
                  : "试排不占用日程。点击预览后只处理指定工作，确认后才写入。"}{" "}
              </p>
              {fits.map(row)}
            </section>
          )}
          {!!scheduled.length && (
            <details>
              <summary>已有安排覆盖估时 · {scheduled.length} 项</summary>
              <p>按原时段全长核对估时。正在进行的工作，请另行核实还需要多久。</p>
              {scheduled.map(row)}
            </details>
          )}
        </div>
      </Modal>
    </>
  );
}
