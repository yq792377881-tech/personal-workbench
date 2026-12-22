import { Alert, Button, Checkbox, Input } from "antd";
import { ArrowUpRight, FileText, Search } from "lucide-react";
import { useState } from "react";
import {
  destination,
  groups,
  markdown,
  reference,
  selectedRows,
  timestamp,
  type Digest,
  type Inclusion,
} from "./model";
import { Preview, type ReviewNote } from "./Preview";

export function Materials({ data, heading, scope }: { data: Digest; heading: string; scope: string }) {
  const [choices, setChoices] = useState(new Map<string, Inclusion>());
  const [category, select] = useState("all");
  const [term, search] = useState("");
  const [limit, setLimit] = useState(50);
  const [preview, show] = useState<{ initial: string; personal: number; warnings: ReviewNote[] }>();
  const selected = selectedRows(data, choices);
  const picks = new Map(selected.map((p) => [p.fact.key, p]));
  const match = term.trim().toLowerCase();
  const rows = data.results.filter(
    (f) =>
      (category === "all" || category === f.group || (category === "selected" && picks.has(f.key))) &&
      [f.title, f.detail, f.evidence, reference(f), f.date || ""].some((v) =>
        v.toLowerCase().includes(match),
      ),
  );
  const all = rows.length > 0 && rows.every((f) => picks.has(f.key));
  function toggle() {
    const next = new Map(picks);
    for (const fact of rows) {
      if (all) next.delete(fact.key);
      else if (!next.has(fact.key)) next.set(fact.key, { fact });
    }
    setChoices(next);
  }
  function prepare() {
    show({
      initial: markdown(data, heading, scope, selected),
      personal: selected.filter((s) => s.fact.task && s.fact.group === "done" && (s.evidence || s.detail))
        .length,
      warnings: selected
        .filter(({ fact }) => fact.warnings.length || !fact.verified)
        .map(({ fact }) => ({
          key: fact.key,
          title: fact.title,
          source: reference(fact),
          reasons: fact.warnings.length ? fact.warnings : ["请核对来源和内容。"],
        })),
    });
  }
  return (
    <section className="digest-panel">
      <div className="digest-row">
        <h2>选择素材</h2>
        <small>
          {data.start} 至 {data.end} · {data.results.length} 条
        </small>
      </div>
      <p className="digest-hint">
        按实际完成日归期，其他状态截至 {data.today}。下期为 {data.nextStart} 至 {data.nextEnd}
        。切换范围会清空选材。个人成果和依据需单独勾选。
      </p>
      <div className="digest-switch" role="group" aria-label="素材分类">
        {Object.entries({ all: "全部", ...groups, selected: "已选" }).map(([key, label]) => (
          <button
            key={key}
            type="button"
            aria-pressed={category === key}
            onClick={() => {
              select(key);
              setLimit(50);
            }}
          >
            {label}{" "}
            <span>
              {key === "all"
                ? data.results.length
                : key === "selected"
                  ? picks.size
                  : data.results.filter((f) => f.group === key).length}
            </span>
          </button>
        ))}
      </div>
      <div className="digest-row">
        <Input
          aria-label="搜索素材"
          prefix={<Search size={15} />}
          allowClear
          value={term}
          onChange={(e) => {
            search(e.target.value);
            setLimit(50);
          }}
          placeholder="搜索标题、内容或来源编号"
        />
        <Button disabled={!rows.length} onClick={toggle}>
          {all ? "取消勾选当前结果" : "勾选筛选结果"} {rows.length}
        </Button>
      </div>
      {choices.size !== picks.size && (
        <Alert type="warning" title="部分记录发生变化，已排除，请重新核对后勾选。" />
      )}
      {!rows.length && (
        <p className="digest-empty">
          {data.results.length
            ? "当前筛选没有素材，可切换分类或清除搜索。"
            : "这个范围暂无素材，可调整日期或项目。"}
        </p>
      )}
      {rows.slice(0, limit).map((f) => {
        const picked = picks.get(f.key);
        const link = destination(f);
        const checks = f.warnings.filter((w) => w !== "当前状态，不能据此还原历史进度。");
        const id = "digest-pick-" + f.key;
        return (
          <article key={f.key} className="digest-fact" data-picked={!!picked}>
            <Checkbox
              id={id}
              aria-label={"选取 " + f.title}
              checked={!!picked}
              onChange={(e) => {
                const next = new Map(picks);
                if (e.target.checked) next.set(f.key, { fact: f });
                else next.delete(f.key);
                setChoices(next);
              }}
            />
            <div>
              <div className="digest-row">
                <h3>
                  <label htmlFor={id}>{f.title}</label>
                </h3>
                {link && (
                  <a href={link} target="_blank" rel="noopener noreferrer">
                    {reference(f)} <ArrowUpRight size={13} />
                  </a>
                )}
              </div>
              <div className="digest-row digest-info">
                <small>
                  {groups[f.group]}　{timestamp(f, data.today)}
                </small>
              </div>
              {(f.detail || f.evidence || checks.length > 0) && (
                <details>
                  <summary>
                    核对详情与依据{picked?.detail || picked?.evidence ? " · 已选内容" : ""}
                    {checks.length > 0 && <span className="digest-warn">　{checks.length} 项提示</span>}
                  </summary>
                  {checks.length > 0 && <p className="digest-warn">{checks.join("　")}</p>}
                  {(["detail", "evidence"] as const).map(
                    (k) =>
                      f[k] && (
                        <div key={k}>
                          <p>{f[k]}</p>
                          <Checkbox
                            disabled={!picked}
                            checked={!!picked?.[k]}
                            onChange={(e) => {
                              if (picked)
                                setChoices(new Map(picks).set(f.key, { ...picked, [k]: e.target.checked }));
                            }}
                          >
                            {k === "detail"
                              ? f.group === "done" && f.task
                                ? "带入个人成果"
                                : "带入详情"
                              : "带入依据"}
                          </Checkbox>
                        </div>
                      ),
                  )}
                </details>
              )}
            </div>
          </article>
        );
      })}
      {rows.length > limit && (
        <Button onClick={() => setLimit(limit + 50)}>
          再看 {Math.min(50, rows.length - limit)} 条 · 还剩 {rows.length - limit} 条
        </Button>
      )}
      <div className="digest-bar digest-row">
        <strong>已选 {picks.size} 条</strong>
        <Button type="primary" icon={<FileText size={15} />} disabled={!picks.size} onClick={prepare}>
          预览汇报
        </Button>
      </div>
      {preview && (
        <Preview
          {...preview}
          fileName={"阶段汇报-" + data.start + "-" + data.end + ".md"}
          close={() => show(undefined)}
        />
      )}
    </section>
  );
}
