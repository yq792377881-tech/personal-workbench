import { Alert, Button, Select, Skeleton } from "antd";
import { ArrowLeft, ArrowRight, Plus } from "lucide-react";
import { useState } from "react";
import { useApi } from "../api";
import { useWorkbench } from "../context";
import { navigate, useRoute } from "../router";
import { readCases } from "./BusinessPage";
import { CauseEditor, Evidence, type Edit } from "./CauseEditor";
import {
  statusNames,
  categoryNames,
  version,
  candidate,
  readFindings,
  amount,
  type Snapshot,
} from "./causes";
import "./causes.css";

export function CausesPage() {
  const { query } = useRoute();
  const id = Number(query.get("focus"));
  const { refresh } = useWorkbench();
  const { data, error } = useApi(async () => {
    if (!Number.isSafeInteger(id) || id < 1) throw Error("请选择经营比较。");
    const [cases, snapshots] = await Promise.all([readCases(), readFindings(id)]);
    const item = cases.find((c) => c.id === id);
    if (!item) throw Error("找不到经营比较。");
    return { item, snapshots };
  }, [id]);
  const [editing, edit] = useState<{ base: Snapshot; change: Edit }>();
  const back = (
    <a href={"#/business?focus=" + id}>
      <ArrowLeft size={15} /> 返回经营管理
    </a>
  );
  if (error)
    return (
      <div className="cx-page">
        {back}
        <Alert type="error" title={error} action={<Button onClick={refresh}>重试</Button>} />
      </div>
    );
  if (!data || data.item.id !== id) return <Skeleton active />;
  const { item, snapshots } = data;
  const selected = version(snapshots, query.get("revision"));
  if (!selected) return <Alert type="error" title="找不到指定核查版本" action={back} />;
  const latest = selected.revision === snapshots.revision;
  const rows = selected.items;
  const start = (change: Edit) => edit({ base: selected, change });
  const go = (revision?: number) => navigate("/causes", { focus: id, revision });
  return (
    <div className="cx-page">
      <div className="cx-bar">
        {back}
        {snapshots.revision > 0 && (
          <Select
            aria-label="核查版本"
            value={selected.revision}
            onChange={(rev) => go(rev === snapshots.revision ? undefined : rev)}
            options={[snapshots, ...snapshots.history].map((s) => ({
              value: s.revision,
              label: (s === snapshots ? "当前 · " : "历史 · ") + "第 " + s.revision + " 版",
            }))}
          />
        )}
      </div>
      <header className="cx-bar">
        <div>
          <h1>原因核查</h1>
          <p>
            {item.name} · {item.metric === "cost" ? "成本" : "收入"} · 比较 #{id}　{item.period} 对比{" "}
            {item.base}
          </p>
        </div>
        {latest && rows.length < 30 && (
          <div className="cx-buttons">
            <Button
              type="primary"
              icon={<Plus size={15} />}
              onClick={() => start({ entry: candidate(), index: rows.length })}
            >
              新增原因
            </Button>
          </div>
        )}
      </header>
      {!latest && (
        <Alert
          type="info"
          title="正在回看历史版本，仅供核对和引用。"
          action={<Button onClick={() => go()}>返回当前版</Button>}
        />
      )}
      <section className="folio cx-equation">
        <div>
          <span>可比差额（元）</span>
          <b>{amount(item.delta)}</b>
        </div>
        <i>−</i>
        <div>
          <span>已核实定量合计（元）</span>
          <b>{amount(selected.confirmedAmount)}</b>
        </div>
        <i>＝</i>
        <div>
          <span>未解释差额（元）</span>
          <b>{amount(selected.residual)}</b>
        </div>
      </section>
      {selected.warnings.map((w) => (
        <Alert key={w} type="warning" title={w} showIcon />
      ))}
      <div className="cx-grid">
        <section className="folio">
          <div className="folio-head">
            <h2>
              核查清单 <em>{rows.length}</em>
            </h2>
            {selected.created && (
              <small>
                {new Date(selected.created).toLocaleString("zh-CN", {
                  timeZone: "Asia/Shanghai",
                  hour12: false,
                })}{" "}
                保存
              </small>
            )}
          </div>
          {rows.map((r, i) => (
            <div className="cx-entry cx-evidence" key={selected.revision + "-" + i}>
              <div className="cx-bar">
                <div>
                  <span className={"cx-tag " + r.status}>{statusNames[r.status]}</span>
                  <strong>{r.title}</strong>
                </div>
                <span>
                  {r.amount === null
                    ? r.status === "confirmed"
                      ? "尚未量化"
                      : "不计金额"
                    : amount(r.amount) + " 元"}
                </span>
              </div>
              <small>{categoryNames[r.category]}</small>
              <Evidence row={r} />
              <div className="cx-buttons">
                {latest && (
                  <>
                    <Button size="small" onClick={() => start({ index: i, entry: r })}>
                      编辑核查
                    </Button>
                    <Button
                      size="small"
                      type="text"
                      onClick={() => start({ index: i, entry: r, remove: true })}
                    >
                      撤下
                    </Button>
                  </>
                )}
                <a
                  href={
                    "#/attention?comparison=" + id + "&revision=" + selected.revision + "&cause=" + (i + 1)
                  }
                >
                  登记跟进 <ArrowRight size={13} />
                </a>
              </div>
            </div>
          ))}
          {!rows.length && (
            <p className="hint">还没有核查记录。可先列出一个需要核实的问题，再补支持证据、反证和判断依据。</p>
          )}
          {rows.length >= 30 && <p className="hint">已达 30 项。请核对是否有重复原因。</p>}
        </section>
        <aside className="folio cx-evidence">
          <div className="folio-head">
            <h2>比较依据</h2>
          </div>
          <dl>
            <dt>原表差额</dt>
            <dd>{amount(item.rawDelta)} 元</dd>
            <dt>本期调整</dt>
            <dd>
              {amount(item.adjustment)} 元{!item.confirmed && "（待核）"}
            </dd>
            <dt>原始依据</dt>
            <dd>{item.source}</dd>
            <dt>共同范围</dt>
            <dd>{item.scope || "待核实"}</dd>
          </dl>
          <p className="hint">调整项只用于统一口径。核查时避免重复计入。差额对平后仍需核实证据和待核问题。</p>
          <Button
            block
            onClick={() => navigate("/review", { comparison: id, revision: selected.revision || null })}
          >
            带入私人复盘
          </Button>
        </aside>
      </div>
      {editing && (
        <CauseEditor
          item={item}
          base={editing.base}
          edit={editing.change}
          close={() => edit(undefined)}
          saved={() => {
            edit(undefined);
            go();
            refresh();
          }}
        />
      )}
    </div>
  );
}
