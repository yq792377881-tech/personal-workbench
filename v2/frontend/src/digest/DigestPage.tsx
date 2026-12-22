import { Alert, Button, Input, Select, Skeleton } from "antd";
import dayjs from "dayjs";
import { useState } from "react";
import { request, useApi } from "../api";
import { useWorkbench } from "../context";
import { useRoute } from "../router";
import { period, spans, pathFor, type Digest, type Span } from "./model";
import { Materials } from "./Materials";
import "./digest.css";

export function DigestPage() {
  const { query } = useRoute();
  const { today } = useWorkbench();
  const project = query.get("project");
  return (
    <StageReport
      key={project ?? "all"}
      today={today?.date ?? dayjs().format("YYYY-MM-DD")}
      project={project}
    />
  );
}

function StageReport({ today, project }: { today: string; project: string | null }) {
  const { refresh } = useWorkbench();
  const [span, chooseSpan] = useState<Span>("month");
  const [anchor, setAnchor] = useState(today.slice(0, 7));
  const [custom, setCustom] = useState(() => period("month", today));
  const [projectId, selectProject] = useState<number | undefined>(() =>
    project === null ? undefined : /^[1-9]\d*$/.test(project) ? Number(project) : -1,
  );
  const [matterId, selectMatter] = useState<number>();
  const [title, editTitle] = useState("");
  const range = span === "custom" ? custom : period(span, anchor + "-01");
  const { start, end } = range;
  const url = pathFor({ ...range, project: projectId, matter: matterId });
  const year = anchor.split("-")[0];
  const quarter = Math.ceil(Number(anchor.split("-")[1]) / 3);
  const label =
    span === "month"
      ? year + "年" + Number(anchor.slice(5)) + "月"
      : span === "quarter"
        ? year + "年第" + quarter + "季度"
        : span === "year"
          ? year + "年度"
          : "专题";
  const disabled =
    !start ||
    !end ||
    start > end ||
    (span !== "custom" && !/^\d{4}-(0[1-9]|1[0-2])$/.test(anchor)) ||
    !/^\d{4}-\d{2}-\d{2}$/.test(start);
  const tooLong = !disabled && dayjs(end).diff(dayjs(start), "day") >= 366;
  const badId = projectId !== undefined && (!Number.isSafeInteger(projectId) || projectId < 1);
  const valid = !disabled && !tooLong && !badId;
  const { data: response, error } = useApi(
    async () => (valid ? { url, report: await request<Digest>(url) } : null),
    [valid, url],
  );
  const data = response?.url === url ? response.report : null;
  const projects = response?.report.projects ?? [];
  const selected = projects.find((p) => p.id === projectId);
  const available =
    response?.report.matters.filter((m) => projectId === undefined || selected?.matterIds.includes(m.id)) ??
    [];
  const matter = available.find((m) => m.id === matterId);
  const scope = [selected?.title, matter?.title].filter(Boolean).join(" · ");
  const unavailable = (projectId !== undefined && !selected) || (matterId !== undefined && !matter);
  return (
    <div className="digest">
      <header>
        <h1>阶段汇报</h1>
        <small>仅整理本人勾选的事实，编辑后可复制或下载。</small>
      </header>
      <section className="digest-panel">
        <div role="group" aria-label="汇报周期" className="digest-switch">
          {(Object.keys(spans) as Span[]).map((key) => (
            <button key={key} type="button" aria-pressed={span === key} onClick={() => chooseSpan(key)}>
              {spans[key]}
            </button>
          ))}
        </div>
        <div className="digest-scope">
          <div>
            <span>汇报期间</span>
            {span === "month" ? (
              <Input
                type="month"
                aria-label="月份"
                value={anchor}
                onChange={(e) => {
                  if (e.target.value) setAnchor(e.target.value);
                }}
              />
            ) : span === "custom" ? (
              <div className="digest-pair">
                <Input
                  type="date"
                  aria-label="开始日期"
                  value={custom.start}
                  onChange={(e) => setCustom({ ...custom, start: e.target.value })}
                />
                <Input
                  type="date"
                  aria-label="结束日期"
                  value={custom.end}
                  onChange={(e) => setCustom({ ...custom, end: e.target.value })}
                />
              </div>
            ) : (
              <div className="digest-pair">
                <Input
                  type="number"
                  min={1900}
                  max={9999}
                  aria-label="年份"
                  value={year}
                  onChange={(e) => setAnchor(e.target.value + "-" + anchor.split("-")[1])}
                />
                {span === "quarter" && (
                  <Select
                    aria-label="季度"
                    value={quarter}
                    options={[1, 2, 3, 4].map((q) => ({ value: q, label: "第" + q + "季度" }))}
                    onChange={(q) => setAnchor(year + "-" + String((q - 1) * 3 + 1).padStart(2, "0"))}
                  />
                )}
              </div>
            )}
          </div>
          <div>
            <span>项目</span>
            <Select
              aria-label="筛选项目"
              allowClear
              showSearch={{ optionFilterProp: "label" }}
              placeholder="全部项目"
              value={selected?.id}
              loading={valid && !data && !error}
              options={projects.map((p) => ({
                value: p.id,
                label: p.title + (p.archived ? " · 已归档" : ""),
              }))}
              onChange={(id) => {
                selectProject(id);
                selectMatter(undefined);
              }}
            />
          </div>
          <div>
            <span>领域</span>
            <Select
              aria-label="筛选领域"
              allowClear
              showSearch={{ optionFilterProp: "label" }}
              placeholder={selected ? "项目内全部领域" : "全部领域"}
              value={matterId}
              options={available.map((m) => ({ value: m.id, label: m.title }))}
              onChange={selectMatter}
            />
          </div>
        </div>
        <Input
          value={title}
          aria-label="汇报标题"
          maxLength={200}
          onChange={(e) => editTitle(e.target.value)}
          placeholder={"汇报标题（可选） · " + label + "工作汇报"}
        />
      </section>
      {disabled || tooLong ? (
        <Alert
          type="warning"
          title={tooLong ? "单次最多选择 366 天（含首尾）。" : "请检查期间，结束日期不能早于开始日期。"}
        />
      ) : valid && !error && !data ? (
        <Skeleton active />
      ) : error || unavailable || !data ? (
        <Alert
          type="warning"
          title={error || "指定项目或领域不存在，无法加载此范围。"}
          action={
            <>
              {" "}
              {error && <Button onClick={refresh}>重试</Button>}
              <Button
                onClick={() => {
                  selectProject(undefined);
                  selectMatter(undefined);
                }}
              >
                查看全部
              </Button>
            </>
          }
        />
      ) : (
        <Materials key={url} data={data} heading={title.trim() || label + "工作汇报"} scope={scope} />
      )}
    </div>
  );
}
