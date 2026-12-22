import { Button, DatePicker, Empty, Input, Popconfirm, Skeleton, Space } from "antd";
import type { Dayjs } from "dayjs";
import { Copy, RefreshCw } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { api, ApiError, bump, useApi } from "../api";
import { useWorkbench } from "../context";
import { buildReportText, describeWeek, isoWeekInfo, REPORT_SECTIONS, weekMonday } from "../format";
import type { Report, ReportSectionKey, ReportSections } from "../types";

export function ReportPage() {
  const { message } = useWorkbench();
  const initial = useMemo(() => isoWeekInfo(), []);
  const [week, setWeek] = useState(initial);
  const [report, setReport] = useState<Report | null>(null);
  const [loading, setLoading] = useState(true);
  const [title, setTitle] = useState("");
  const [sections, setSections] = useState<ReportSections>({ done: "", ongoing: "", risks: "", next: "" });
  const [saveState, setSaveState] = useState<"idle" | "saving" | "saved">("idle");
  const [generating, setGenerating] = useState(false);

  const listState = useApi(() => api.reports.list(), []);

  // 定时器里读到的是最新值，所以标题和四段也放在 ref 里。
  const latest = useRef({ title, sections });
  latest.current = { title, sections };
  const revisionRef = useRef(0);
  const existedRef = useRef(false);
  const savingRef = useRef(false);
  const pendingRef = useRef(false);
  const saveTimer = useRef<number | null>(null);

  async function loadWeek(year: number, weekNumber: number) {
    if (saveTimer.current) {
      window.clearTimeout(saveTimer.current);
    }
    setLoading(true);
    setWeek({ year, week: weekNumber });
    try {
      const data = await api.reports.get(year, weekNumber);
      setReport(data);
      setTitle(data.title);
      setSections(data.sections);
      latest.current = { title: data.title, sections: data.sections };
      revisionRef.current = data.revision;
      existedRef.current = data.exists;
      setSaveState("idle");
    } catch (error) {
      message.error(error instanceof Error ? error.message : "加载失败");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadWeek(initial.year, initial.week);
    // 只在进来时加载一次当前周
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function scheduleSave() {
    if (saveTimer.current) {
      window.clearTimeout(saveTimer.current);
    }
    saveTimer.current = window.setTimeout(() => void flushSave(), 800);
  }

  async function flushSave() {
    if (!report || loading) {
      return;
    }
    if (savingRef.current) {
      pendingRef.current = true;
      return;
    }
    savingRef.current = true;
    try {
      do {
        pendingRef.current = false;
        setSaveState("saving");
        const saved = await api.reports.save(week.year, week.week, {
          title: latest.current.title,
          sections: latest.current.sections,
          revision: revisionRef.current,
        });
        revisionRef.current = saved.revision;
        setReport(saved);
        setSaveState("saved");
        if (!existedRef.current) {
          existedRef.current = true;
          bump();
        }
      } while (pendingRef.current);
    } catch (error) {
      if (error instanceof ApiError && error.status === 409) {
        message.warning("这一周的周报刚被别处改过（可能是智能体润色了），已重新加载最新内容");
        await loadWeek(week.year, week.week);
      } else {
        message.error(error instanceof Error ? error.message : "保存失败");
        setSaveState("idle");
      }
    } finally {
      savingRef.current = false;
    }
  }

  function editTitle(value: string) {
    setTitle(value);
    scheduleSave();
  }

  function editSection(key: ReportSectionKey, value: string) {
    setSections((prev) => ({ ...prev, [key]: value }));
    scheduleSave();
  }

  async function generate() {
    if (!report) {
      return;
    }
    setGenerating(true);
    try {
      const regenerated = await api.reports.generate(week.year, week.week, revisionRef.current);
      revisionRef.current = regenerated.revision;
      setReport(regenerated);
      setTitle(regenerated.title);
      setSections(regenerated.sections);
      latest.current = { title: regenerated.title, sections: regenerated.sections };
      setSaveState("saved");
      if (!existedRef.current) {
        existedRef.current = true;
        bump();
      }
      message.success("已按规则重新生成");
    } catch (error) {
      if (error instanceof ApiError && error.status === 409) {
        message.warning("这一周的周报刚被别处改过，已重新加载最新内容");
        await loadWeek(week.year, week.week);
      } else {
        message.error(error instanceof Error ? error.message : "生成失败");
      }
    } finally {
      setGenerating(false);
    }
  }

  async function copy() {
    const text = buildReportText(latest.current.title, latest.current.sections);
    try {
      await navigator.clipboard.writeText(text);
      message.success("已复制");
    } catch {
      message.error("复制失败，请手动全选复制");
    }
  }

  const hasContent = REPORT_SECTIONS.some(([key]) => (sections[key] ?? "").trim().length > 0);
  // 只有覆盖已经保存过的周报才需要确认；没保存过的周，页面上显示的是现算的草稿。
  const needsConfirm = Boolean(report?.exists) && hasContent;
  const savedList = listState.data?.results ?? [];
  const activeKey = `${week.year}-${week.week}`;
  const statusText =
    saveState === "saving" ? "保存中…" : saveState === "saved" || report?.exists ? "已保存" : "草稿，改动会自动保存";

  return (
    <div>
      <div className="page-head">
        <h1 className="page-title">周报</h1>
        <span className="page-note">一周从周一到周日，改完自动保存</span>
      </div>

      <div className="report-layout">
        <aside className="report-side card">
          <div className="card-title">选一周</div>
          <DatePicker
            picker="week"
            value={weekMonday(week.year, week.week)}
            allowClear={false}
            format={(value: Dayjs) => describeWeek(value.isoWeekYear(), value.isoWeek())}
            onChange={(value) => {
              if (value) {
                const info = isoWeekInfo(value);
                void loadWeek(info.year, info.week);
              }
            }}
            style={{ width: "100%", marginBottom: 12 }}
          />
          <div className="card-title" style={{ marginTop: 6 }}>
            已保存的周报
          </div>
          {savedList.length === 0 ? (
            <div className="report-empty">还没有保存过的周报</div>
          ) : (
            savedList.map((item) => (
              <button
                key={`${item.year}-${item.week}`}
                type="button"
                className={`report-item${`${item.year}-${item.week}` === activeKey ? " active" : ""}`}
                onClick={() => void loadWeek(item.year, item.week)}
              >
                {describeWeek(item.year, item.week)}
                <span className="report-item-title">{item.title}</span>
              </button>
            ))
          )}
        </aside>

        <section className="report-editor card">
          <div className="report-toolbar">
            <span className="report-save-note">{statusText}</span>
            <Space>
              {needsConfirm ? (
                <Popconfirm
                  title="重新生成会覆盖当前内容"
                  okText="重新生成"
                  cancelText="取消"
                  onConfirm={() => void generate()}
                >
                  <Button icon={<RefreshCw size={14} />} loading={generating}>
                    生成
                  </Button>
                </Popconfirm>
              ) : (
                <Button icon={<RefreshCw size={14} />} loading={generating} onClick={() => void generate()}>
                  生成
                </Button>
              )}
              <Button type="primary" icon={<Copy size={14} />} onClick={() => void copy()}>
                复制
              </Button>
            </Space>
          </div>

          {loading ? (
            <Skeleton active paragraph={{ rows: 10 }} />
          ) : (
            <>
              <Input
                className="report-title"
                variant="borderless"
                value={title}
                onChange={(event) => editTitle(event.target.value)}
                aria-label="周报标题"
              />
              {REPORT_SECTIONS.map(([key, heading]) => (
                <div key={key} className="report-section">
                  <h2 className="report-heading">{heading}</h2>
                  <Input.TextArea
                    className="report-textarea"
                    value={sections[key]}
                    onChange={(event) => editSection(key, event.target.value)}
                    autoSize={{ minRows: 4, maxRows: 20 }}
                    placeholder="点「生成」按规则汇总，或直接在这里写"
                    aria-label={heading}
                  />
                </div>
              ))}
              {!report?.exists && !hasContent ? (
                <Empty
                  description="这一周还没生成，点右上角「生成」出初稿"
                  image={Empty.PRESENTED_IMAGE_SIMPLE}
                  style={{ marginTop: 12 }}
                />
              ) : null}
            </>
          )}
        </section>
      </div>
    </div>
  );
}
