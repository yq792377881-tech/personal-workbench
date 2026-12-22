import {AgentAction} from "../island/AgentAction";
import { Alert, Button, DatePicker, Empty, Input, Popconfirm, Skeleton, Space } from "antd";
import type { Dayjs } from "dayjs";
import { Copy, RefreshCw } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { api, ApiError, bump, useApi } from "../api";
import { useWorkbench } from "../context";
import { buildReportText, describeWeek, isoWeekInfo, REPORT_SECTIONS, weekMonday } from "../format";
import type { Report } from "../types";

type Week = Pick<Report, "year" | "week">;
type Draft = Pick<Report, "title" | "sections" | "revision">;
const weekId = (value: Week) => `report:${value.year}:${value.week}`;

// 每周在当前标签页单独暂存。切换页面后，尚未返回的请求仍归原周。
const drafts = new Map<string, Draft>();
const requests = new Map<string, Promise<void>>();

function readDraft(key: string): Draft | null {
  if (drafts.has(key)) return drafts.get(key)!;
  try {
    const draft = JSON.parse(sessionStorage.getItem(key) ?? "null");
    if (typeof draft?.title !== "string" || !Number.isInteger(draft.revision)) return null;
    return REPORT_SECTIONS.every(([name]) => typeof draft.sections?.[name] === "string") ? draft : null;
  } catch {
    return null;
  }
}

function cacheDraft(key: string, draft: Draft | null) {
  if (draft) drafts.set(key, draft);
  else drafts.delete(key);
  try {
    if (draft) sessionStorage.setItem(key, JSON.stringify(draft));
    else sessionStorage.removeItem(key);
  } catch {
    // 禁用标签页存储时仍可在当前页面切换周次。
  }
}

function sameText(a: Draft, b: Draft) {
  return a.title === b.title && REPORT_SECTIONS.every(([name]) => a.sections[name] === b.sections[name]);
}

function WeeklyEditor({ year, week }: Week) {
  const key = weekId({ year, week });
  const { message } = useWorkbench();
  const [report, setReport] = useState<Report | null>(null);
  const [draft, setDraft] = useState<Draft | null>(() => readDraft(key));
  const [state, setState] = useState<"loading" | "ready" | "saving" | "generating" | "error">("loading");
  const [failure, setFailure] = useState("");
  const timer = useRef<number | undefined>(undefined);
  const mounted = useRef(false);
  const conflict = report && draft && draft.revision !== report.revision;
  const content = draft ?? report;

  function edit(value: Draft) {
    // 缓存只含正文、标题和基础版本，避免把其他响应字段提交给 API。
    const next = { title: value.title, sections: value.sections, revision: value.revision };
    cacheDraft(key, next);
    setDraft(next);
    window.clearTimeout(timer.current);
    if (!conflict && state !== "error") {
      timer.current = window.setTimeout(() => submit(false), 800);
    }
  }

  function showError(error: unknown) {
    if (!mounted.current) return;
    setState("error");
    setFailure(error instanceof Error ? error.message : "操作失败");
  }

  async function load() {
    setState("loading");
    try {
      await requests.get(key);
      const saved = await api.reports.get(year, week);
      if (!mounted.current) return;
      const local = readDraft(key);
      if (local && sameText(saved, local)) cacheDraft(key, null);
      setDraft(readDraft(key));
      setReport(saved);
      setState("ready");
    } catch (error) {
      showError(error);
    }
  }

  function submit(generate: boolean) {
    window.clearTimeout(timer.current);
    timer.current = undefined;
    if (requests.has(key)) return;
    const send = async () => {
      try {
        if (mounted.current) setState(generate ? "generating" : "saving");
        // 写入期间继续键入时，下一份正文以刚保存的版本为基准。
        do {
          const pending = readDraft(key);
          if (!generate && !pending) break;
          const saved = generate
            ? await api.reports.generate(year, week, report!.revision)
            : await api.reports.save(year, week, pending!);
          const latest = readDraft(key);
          const remaining = !generate && latest && pending && !sameText(latest, pending)
            ? { ...latest, revision: saved.revision }
            : null;
          cacheDraft(key, remaining);
          if (mounted.current) {
            setReport(saved);
            setDraft(remaining);
          }
          if (!remaining) break;
        } while (true);
        if (mounted.current) setState("ready");
        bump();
      } catch (error) {
        if (error instanceof ApiError && error.status === 409 && mounted.current) {
          // 保留本地文字，读回对方的最新版本供用户比较。
          if (!readDraft(key) && report) cacheDraft(key, report);
          void load();
        } else {
          showError(error);
        }
      } finally {
        requests.delete(key);
      }
    };
    if (generate || readDraft(key)) requests.set(key, send());
  }

  useEffect(() => {
    mounted.current = true;
    void load();
    return () => {
      mounted.current = false;
      if (timer.current !== undefined) submit(false);
    };
    // 父级按周次重新挂载，切周后旧请求无法更新新编辑器。
  }, []);

  function chooseVersion(keepDraft: boolean) {
    if (!draft || !report) return;
    const chosen = keepDraft ? { ...draft, revision: report.revision } : null;
    cacheDraft(key, chosen);
    setDraft(chosen);
    if (keepDraft) submit(false);
  }

  async function copy() {
    if (!content) return;
    try {
      await navigator.clipboard.writeText(buildReportText(content.title, content.sections));
      message.success("已复制");
    } catch {
      message.error("复制失败，请手动复制");
    }
  }

  const status = state === "loading" ? "正在读取…" : state === "generating" ? "正在生成…" :
    state === "saving" ? "保存中…" : state === "error" ? "同步失败" : conflict ? "有版本冲突" :
    draft ? "待保存" : report?.exists ? "已保存" : "草稿，改动会自动保存";
  const hasContent = content && REPORT_SECTIONS.some(([name]) => content.sections[name].trim());
  const locked = state === "loading" || state === "generating";
  const canGenerate = report && state === "ready" && !draft;
  return (
    <section className="report-editor card">
      <div className="report-toolbar">
        <span className="report-save-note" role="status">{status}</span>
        <Space wrap>
          <AgentAction label="Agent 提炼周报" disabled={!hasContent||locked} request={()=>({
           title:"提炼工作周报",text:content?buildReportText(content.title,content.sections):"",
           instruction:"保留可核对的依据，提炼本周成果、风险和下周计划。不要补写未提供的数据。"
          })}/>
          {draft && state === "ready" && !conflict && <Button onClick={() => submit(false)}>立即保存</Button>}
          {report?.exists ? (
            <Popconfirm title="重新生成会覆盖当前内容" okText="重新生成" cancelText="取消"
              disabled={!canGenerate} onConfirm={() => submit(true)}>
              <Button icon={<RefreshCw size={14} />} disabled={!canGenerate}>生成</Button>
            </Popconfirm>
          ) : (
            <Button icon={<RefreshCw size={14} />} disabled={!canGenerate} onClick={() => submit(true)}>生成</Button>
          )}
          <Button type="primary" icon={<Copy size={14} />} disabled={!content} onClick={() => void copy()}>复制</Button>
        </Space>
      </div>

      {state === "error" && (
        <Alert type="error" title={failure} description={draft ? "本周修改尚未同步，已暂存于当前标签页。请勿关闭标签页。" : undefined}
          action={<Button onClick={() => void load()}>重新读取</Button>} />
      )}
      {conflict && state === "ready" && (
        <Alert type="warning" title="本周周报已在别处修改，下方保留了你的草稿"
          description={<>
            <details>
              <summary>对比已保存版本</summary>
              <pre style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{report.text}</pre>
            </details>
            <Space wrap>
              <Popconfirm title="用下方草稿覆盖已保存版本？" okText="覆盖" cancelText="取消" onConfirm={() => chooseVersion(true)}>
                <Button>保存我的草稿</Button>
              </Popconfirm>
              <Popconfirm title="舍弃本地草稿？" okText="舍弃" cancelText="取消" onConfirm={() => chooseVersion(false)}>
                <Button>采用已保存版本</Button>
              </Popconfirm>
            </Space>
          </>} />
      )}
      {content ? (
        <>
          <Input className="report-title" variant="borderless" value={content.title} readOnly={locked}
            onChange={(event) => edit({ ...content, title: event.target.value })} aria-label="周报标题" />
          {REPORT_SECTIONS.map(([name, heading]) => (
            <div key={name} className="report-section">
              <h2 className="report-heading">{heading}</h2>
              <Input.TextArea className="report-textarea" value={content.sections[name]} readOnly={locked}
                onChange={(event) => edit({ ...content, sections: { ...content.sections, [name]: event.target.value } })}
                autoSize={{ minRows: 4, maxRows: 20 }} placeholder="点「生成」按规则汇总，或直接在这里写" aria-label={heading} />
            </div>
          ))}
          {!report?.exists && !hasContent && <Empty description="这一周还没生成，点右上角「生成」出初稿"
            image={Empty.PRESENTED_IMAGE_SIMPLE} style={{ marginTop: 12 }} />}
        </>
      ) : state === "loading" ? <Skeleton active paragraph={{ rows: 10 }} /> : null}
    </section>
  );
}

export function ReportPage({ initialWeek }: { initialWeek?: string | null }) {
  const [week, setWeek] = useState(() => {
    if (initialWeek && /^(20\d\d|2100)-W\d\d$/.test(initialWeek)) {
      const [year, week] = initialWeek.split("-W").map(Number);
      const parsed = isoWeekInfo(weekMonday(year, week));
      if (year === parsed.year && week === parsed.week) return parsed;
    }
    return isoWeekInfo();
  });
  const listState = useApi(() => api.reports.list(), []);
  const savedList = listState.data?.results ?? [];
  return (
    <div>
      <div className="page-head">
        <h1 className="page-title">周报</h1>
        <span className="page-note">一周从周一到周日，改完自动保存</span>
      </div>
      <div className="report-layout">
        <aside className="report-side card">
          <div className="card-title">选一周</div>
          <DatePicker picker="week" value={weekMonday(week.year, week.week)} allowClear={false}
            format={(value: Dayjs) => describeWeek(value.isoWeekYear(), value.isoWeek())}
            onChange={(value) => { if (value) setWeek(isoWeekInfo(value)); }}
            style={{ width: "100%", marginBottom: 12 }} />
          <div className="card-title" style={{ marginTop: 6 }}>已保存的周报</div>
          {listState.error ? <Alert type="error" title="列表加载失败" action={<Button onClick={bump}>重试</Button>} />
            : savedList.length === 0 ? <div className="report-empty">还没有保存过的周报</div>
            : savedList.map((item) => (
              <button key={weekId(item)} type="button" className={`report-item${weekId(item) === weekId(week) ? " active" : ""}`}
                onClick={() => setWeek({ year: item.year, week: item.week })}>
                {describeWeek(item.year, item.week)}
                <span className="report-item-title">{item.title}</span>
              </button>
            ))}
        </aside>
        <WeeklyEditor key={weekId(week)} {...week} />
      </div>
    </div>
  );
}
