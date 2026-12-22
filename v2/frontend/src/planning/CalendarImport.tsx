import { Alert, Button, Checkbox, Modal } from "antd";
import { CalendarPlus } from "lucide-react";
import { useRef, useState } from "react";
import { ApiError } from "../api";
import { useWorkbench } from "../context";
import { changePlanning } from "./api";
import type { Planning } from "./api";
import { overlaps, parseCalendar } from "./ics";
import type { BusyPreview, Interval } from "./ics";

export function CalendarImport({ plan, disabled }: { plan: Planning; disabled: boolean }) {
  const { message, refresh } = useWorkbench();
  const [open, setOpen] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const [preview, setPreview] = useState<BusyPreview & { revision: string }>();
  const [error, setError] = useState("");
  const [reading, setReading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [selected, setSelected] = useState<Interval[]>([]);
  const stale = !!preview && preview.revision !== plan.revision;

  function reset() {
    setPreview(undefined);
    setSelected([]);
    setError("");
  }
  function close() {
    if (reading) return;
    setOpen(false);
    reset();
  }
  async function read(file: File) {
    reset();
    if (!file.name.toLowerCase().endsWith(".ics") || file.size > 5 * 1024 * 1024) {
      setError("请选择不超过 5 MB 的 .ics 日历文件。");
      return;
    }
    setReading(true);
    try {
      const text = await file.text();
      setPreview({ ...parseCalendar(text, plan.days), revision: plan.revision });
    } catch (e) {
      setError(e instanceof Error && !(e instanceof DOMException) ? e.message : "无法读取日历文件。");
    } finally {
      setReading(false);
    }
  }

  async function save() {
    if (!preview || stale || !selected.length || saving || reading) return;
    setSaving(true);
    try {
      await changePlanning(plan.days[0].date, preview.revision, {
        action: "importBusy",
        intervals: selected,
      });
      message.success("已添加 " + selected.length + " 段固定占用");
      close();
      refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : "导入失败，请重试。");
      if (e instanceof ApiError && e.status === 409) refresh();
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
      <Button disabled={disabled} icon={<CalendarPlus size={15} />} onClick={() => setOpen(true)}>
        导入日历
      </Button>
      <Modal
        open={open}
        title="导入日历忙闲"
        okText={"确认导入 " + selected.length + " 段"}
        okButtonProps={{ disabled: stale || !selected.length || reading }}
        confirmLoading={saving}
        onOk={save}
        onCancel={() => {
          if (!saving) close();
        }}
        cancelText="取消"
      >
        <div className="wp-form">
          <p>
            {plan.days[0].date} 至 {plan.days[6].date} · 北京时间
            <br />
            本地读取 .ics（最多 5 MB），支持 UTC
            和上海时区的单次日程。只保存你勾选的时间，统一标为「日历忙碌」。文件和会议详情不会上传，已有安排保持原样。
          </p>
          <input
            type="file"
            accept=".ics,text/calendar"
            aria-label="选择日历文件"
            ref={fileInput}
            hidden
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = "";
              if (file) void read(file);
            }}
          />
          <Button onClick={() => fileInput.current?.click()} loading={reading} disabled={saving}>
            {preview ? "重新选择 .ics 文件" : "选择 .ics 文件"}
          </Button>
          {(error || stale) && (
            <Alert type="warning" title={stale ? "日程已变化，请重新选择文件核对。" : error} />
          )}
          {preview && !stale && (
            <>
              <div>
                <strong>{preview.rows.length ? "勾选要固定的时段" : "所选周没有可导入的时段"}</strong>
                {!!preview.skipped.size && (
                  <p>
                    已跳过{" "}
                    {Array.from(preview.skipped, ([reason, count]) => reason + " " + count + " 项").join(
                      "、",
                    )}
                    。
                  </p>
                )}
                {selected.length >= 100 && <p className="wp-alert">每次最多选择 100 段。</p>}
              </div>
              {!!preview.rows.length && (
                <div className="wp-intervals">
                  {preview.rows.map(({ interval, reason }) => {
                    const checked = selected.includes(interval);
                    const conflict =
                      reason ||
                      (!checked && selected.some((s) => overlaps(s, interval)) ? "与已勾选时段冲突" : "");
                    return (
                      <div className="wp-item" key={interval.day + interval.start + interval.end}>
                        <Checkbox
                          checked={checked}
                          disabled={saving || !!conflict || (!checked && selected.length >= 100)}
                          onChange={(e) =>
                            setSelected(
                              e.target.checked
                                ? [...selected, interval]
                                : selected.filter((s) => s !== interval),
                            )
                          }
                        >
                          {interval.day.slice(5)}　{interval.start} – {interval.end}
                        </Checkbox>
                        {conflict && <small className="wp-alert">{conflict}</small>}
                      </div>
                    );
                  })}
                </div>
              )}
            </>
          )}
        </div>
      </Modal>
    </>
  );
}
