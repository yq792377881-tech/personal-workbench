import { Alert, Button, Checkbox, Modal } from "antd";
import dayjs from "dayjs";
import { useState } from "react";
import { ApiError } from "../api";
import { useWorkbench } from "../context";
import { changePlanning, getPlanning, type Planning } from "./api";
import "./homeHours.css";

type Props = { plan: Planning; date?: string; onClose: () => void };

const dayLabel = (date: string) => dayjs(date).format("M月D日 ddd");
const interval = (start: string | null, end: string | null) =>
  !start || !end ? "未设置" : start === end ? "休息日" : start + "–" + end;

export function HomeHours({ plan, date = plan.today, onClose }: Props) {
  const { message, refresh } = useWorkbench();
  // 预览范围与提交版本必须对应同一份数据，不能在刷新后静默扩大选择。
  const [snapshot, setSnapshot] = useState(plan);
  const day = snapshot.days.find((item) => item.date === date);
  const isRest = day?.start === "00:00" && day.end === "00:00";
  const [rest, setRest] = useState(isRest);
  const [start, setStart] = useState(isRest ? "09:00" : (day?.start ?? "09:00"));
  const [end, setEnd] = useState(isRest ? "18:00" : (day?.end ?? "18:00"));
  const [extend, setExtend] = useState(false);
  const [working, setWorking] = useState(false);
  const [conflict, setConflict] = useState(false);
  const [error, setError] = useState("");
  const extra = snapshot.days.filter(
    (item) =>
      item.date !== date &&
      item.date >= snapshot.today &&
      item.start === null &&
      item.end === null &&
      dayjs(item.date).day() >= 1 &&
      dayjs(item.date).day() <= 5,
  );
  const included = extra.length > 0 && extend && !rest;
  const dates = [date, ...(included ? extra.map((item) => item.date) : [])].sort();
  const from = rest ? "00:00" : start;
  const to = rest ? "00:00" : end;
  const unavailable = !day || date < snapshot.today;
  const issue = unavailable
    ? "只能设置本周今天及以后的日期。"
    : !rest && (!start || !end || start >= end)
      ? "请填写同一天的起止时间，结束应晚于开始。"
      : day.slots.some((slot) => slot.start < from || slot.end > to)
        ? "已有安排超出所选时段，请调整时间或先去规划修改安排。"
        : "";

  async function confirm() {
    if (working || (!conflict && issue)) return;
    setWorking(true);
    setError("");
    try {
      if (conflict) {
        const latest = await getPlanning(date);
        setSnapshot(latest);
        setExtend(false);
        setConflict(false);
        message.info("已更新当前时段。请核对日期和时间，再确认保存。");
        return;
      }
      await changePlanning(date, snapshot.revision, { action: "hours", days: dates, start: from, end: to });
      message.success(rest ? "已设为休息日" : "已保存 " + dates.length + " 天的工作时段");
      refresh();
      onClose();
    } catch (cause) {
      if (cause instanceof ApiError && cause.status === 409) {
        setConflict(true);
        setError("日程已变化，请重新核对。填写的时间会保留。");
      } else {
        setError(cause instanceof Error ? cause.message : "暂时无法更新工作时段，请重试。");
      }
    } finally {
      setWorking(false);
    }
  }

  return (
    <Modal
      open
      centered
      className="home-hours"
      width={460}
      title="设置工作时段"
      closable={!working}
      keyboard={!working}
      mask={{ closable: false }}
      onCancel={() => !working && onClose()}
      footer={
        <>
          <Button disabled={working} onClick={onClose}>
            取消
          </Button>
          <Button type="primary" loading={working} disabled={!conflict && !!issue} onClick={confirm}>
            {conflict ? "重新核对" : "确认保存"}
          </Button>
        </>
      }
    >
      {!unavailable && (
        <>
          <div className="home-hours-current">
            <strong>{dayLabel(date)}</strong>
            <span>当前 · {interval(day.start, day.end)}</span>
          </div>
          <Checkbox
            disabled={working}
            checked={rest}
            onChange={(event) => {
              setRest(event.target.checked);
              setExtend(false);
            }}
          >
            设为休息日
          </Checkbox>
          {!rest && (
            <>
              <div className="home-hours-range">
                <label>
                  开始时间
                  <input
                    type="time"
                    disabled={working}
                    value={start}
                    onChange={(e) => setStart(e.target.value)}
                  />
                </label>
                <label>
                  结束时间
                  <input
                    type="time"
                    disabled={working}
                    value={end}
                    onChange={(e) => setEnd(e.target.value)}
                  />
                </label>
              </div>
              {extra.length > 0 && (
                <Checkbox
                  disabled={working}
                  checked={extend}
                  onChange={(event) => setExtend(event.target.checked)}
                >
                  一并设置本周其余空白工作日（{extra.length} 天）
                </Checkbox>
              )}
            </>
          )}
          <div className="home-hours-preview" aria-live="polite">
            <strong>
              {rest
                ? "休息日"
                : start && end && start < end
                  ? interval(start, end) + " · 上海时间"
                  : "待填写"}
            </strong>
            <span>将应用到 {dates.length} 天</span>
            <div>{dates.map(dayLabel).join("、")}</div>
          </div>
        </>
      )}
      {(error || issue) && <Alert role="alert" type={error ? "error" : "warning"} title={error || issue} />}
    </Modal>
  );
}
