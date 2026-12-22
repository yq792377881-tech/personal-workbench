import { Alert, Button, DatePicker, Input, Modal, Popconfirm, Select, Skeleton } from "antd";
import dayjs from "dayjs";
import { useId, useState } from "react";
import { api, useApi } from "../api";
import { useWorkbench } from "../context";
import { deleteTime, getTime, saveTime, type TimeEntry } from "./api";
import { checkInterval, clock, minutes } from "./interval";
import "./time-editor.css";

type Props = {
  entry?: TimeEntry;
  taskId?: number;
  day?: string;
  suggestion?: { day: string; start: string; end: string };
  close: () => void;
  saved: (day: string) => void;
};

export function TimeEditor({ entry, taskId, day, suggestion, close, saved }: Props) {
  const { message, refresh } = useWorkbench();
  const id = useId();
  const [task, setTask] = useState(entry ? entry.task : (taskId ?? null));
  const [date, setDate] = useState(entry?.day ?? suggestion?.day ?? day);
  const [start, setStart] = useState(entry ? clock(entry.start) : (suggestion?.start ?? ""));
  const [end, setEnd] = useState(entry ? clock(entry.end) : (suggestion?.end ?? ""));
  const [note, setNote] = useState(entry?.note ?? "");
  const [busy, setBusy] = useState<"save" | "delete">();
  const [error, setError] = useState("");
  const source = useApi(async () => {
    const [time, tasks] = await Promise.all([getTime(), entry ? null : api.tasks.list("all")]);
    return { today: time.today, tasks: tasks?.results ?? [] };
  }, []);
  const today = source.data?.today;
  const chosen = date ?? today;
  const options =
    source.data?.tasks.map((t) => ({
      value: t.id,
      label: "#" + t.id + " " + t.title + (t.status === "done" ? " · 已完成" : ""),
    })) ?? [];
  const missingTask = !entry && task !== null && !options.some((t) => t.value === task);
  const from = minutes(start);
  const until = minutes(end, true);
  const duration = from !== null && until !== null && until > from ? until - from : null;

  async function commit(remove: boolean) {
    if (busy || !chosen) return;
    setBusy(remove ? "delete" : "save");
    setError("");
    try {
      if (remove && entry) {
        await deleteTime(entry);
        message.success("已删除工时记录，待办和排期保持不变");
        refresh();
        saved(entry.day);
      } else {
        // 在确认时获取当前上海时间和其他工时，跨分钟或跨标签页也能重新核对。
        const check = checkInterval({ task, day: chosen, start, end, note }, await getTime(), entry);
        if (!check.fields) {
          setError(check.error);
          return;
        }
        const record = await saveTime(check.fields, entry);
        message.success("已保存工时记录");
        refresh();
        saved(record.day);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "操作失败，请重试。");
    } finally {
      setBusy(undefined);
    }
  }

  return (
    <Modal
      open
      title={entry ? "修正工时" : "登记工时"}
      width={480}
      onCancel={close}
      closable={!busy}
      keyboard={!busy}
      mask={{ closable: !busy }}
      footer={
        <div className="time-editor-actions">
          {entry && (
            <Popconfirm
              title="删除这条工时记录？"
              description={entry.day + " " + clock(entry.start) + "–" + clock(entry.end) + "，备注也会删除。"}
              okText="确认删除"
              cancelText="取消"
              okButtonProps={{ danger: true }}
              disabled={!!busy}
              onConfirm={() => commit(true)}
            >
              <Button danger type="text" disabled={!!busy} loading={busy === "delete"}>
                删除记录
              </Button>
            </Popconfirm>
          )}
          <Button style={{ marginLeft: "auto" }} disabled={!!busy} onClick={close}>
            取消
          </Button>
          <Button
            type="primary"
            loading={busy === "save"}
            disabled={!source.data || missingTask || busy === "delete"}
            onClick={() => commit(false)}
          >
            保存工时
          </Button>
        </div>
      }
    >
      {source.error ? (
        <Alert type="error" title={source.error} action={<Button onClick={refresh}>重试</Button>} />
      ) : !source.data ? (
        <Skeleton active />
      ) : (
        <div className="time-editor">
          {entry ? (
            <div className="time-editor-task">
              {entry.task === null ? "原待办已删除" : "待办 #" + entry.task} · {entry.title}
            </div>
          ) : (
            <div>
              <label htmlFor={id + "-task"}>关联待办</label>
              <Select
                id={id + "-task"}
                value={task}
                showSearch={{ optionFilterProp: "label" }}
                options={options}
                placeholder="按标题或编号查找，可选已完成待办"
                notFoundContent="没有匹配的待办"
                disabled={!!busy}
                onChange={(value) => {
                  setTask(value);
                  setError("");
                }}
              />
              {missingTask && <p role="alert">原待办已不存在，请重新选择。</p>}
              {!options.length && <p>请先创建一条待办，再登记实际投入。</p>}
            </div>
          )}
          <div>
            <label htmlFor={id + "-date"}>日期</label>
            <DatePicker
              id={id + "-date"}
              value={dayjs(chosen)}
              maxDate={dayjs(today)}
              minDate={dayjs("1900-01-01")}
              disabled={!!busy}
              allowClear={false}
              onChange={(d) => {
                if (d) setDate(d.format("YYYY-MM-DD"));
                setError("");
              }}
            />
          </div>
          <div>
            {!entry && suggestion && <p>已按连续专注的整分钟预填，请核对或修改后再保存。</p>}
            <div className="time-editor-range">
              <div>
                <label htmlFor={id + "-start"}>开始时间</label>
                <Input
                  id={id + "-start"}
                  placeholder="如 09:30"
                  inputMode="numeric"
                  autoComplete="off"
                  disabled={!!busy}
                  value={start}
                  onChange={(e) => {
                    setStart(e.target.value);
                    setError("");
                  }}
                  onBlur={() => {
                    if (from !== null) setStart(clock(from));
                  }}
                />
              </div>
              <div>
                <label htmlFor={id + "-end"}>结束时间</label>
                <Input
                  id={id + "-end"}
                  placeholder="如 10:15"
                  inputMode="numeric"
                  autoComplete="off"
                  disabled={!!busy}
                  value={end}
                  onChange={(e) => {
                    setEnd(e.target.value);
                    setError("");
                  }}
                  onBlur={() => {
                    if (until !== null) setEnd(clock(until));
                  }}
                />
              </div>
            </div>
            <p aria-live="polite">
              {duration && <strong>共 {duration} 分钟 · </strong>}按上海时间记录。跨日请分开填写，前一天可填至
              24:00。
            </p>
          </div>
          <div>
            <label htmlFor={id + "-note"}>私人备注（可选）</label>
            <Input.TextArea
              id={id + "-note"}
              value={note}
              maxLength={500}
              rows={2}
              disabled={!!busy}
              placeholder="只留在工时明细中"
              onChange={(e) => {
                setNote(e.target.value);
                setError("");
              }}
            />
          </div>
          {error && <Alert role="alert" type="error" title={error} showIcon />}
        </div>
      )}
    </Modal>
  );
}
