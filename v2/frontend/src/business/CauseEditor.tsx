import { Alert, Button, Drawer, Input, Radio, Select, Space } from "antd";
import { useState } from "react";
import { request } from "../api";
import { useWorkbench } from "../context";
import { amount, categoryNames, statusNames, pathFor, type Snapshot, type Cause } from "./causes";
import type { Comparison } from "./BusinessPage";

export type Edit = { entry: Cause; index: number; remove?: boolean };
export function CauseEditor({
  edit,
  item,
  base,
  close,
  saved,
}: {
  edit: Edit;
  item: Comparison;
  base: Snapshot;
  close: () => void;
  saved: () => void;
}) {
  const { message } = useWorkbench();
  const [draft, set] = useState(edit.entry);
  const [preview, show] = useState<Snapshot>();
  const [error, report] = useState("");
  const [busy, wait] = useState(false);
  const heading = edit.remove ? "撤下原因" : edit.index === base.items.length ? "新增原因" : "编辑原因";
  const status = draft.status;
  function change(value: Partial<Cause>) {
    set({ ...draft, ...value });
    report("");
  }
  async function submit() {
    if (busy) return;
    const items = [...base.items];
    if (edit.remove) items.splice(edit.index, 1);
    else
      items[edit.index] = {
        ...draft,
        amount: status === "confirmed" && draft.amount?.trim() ? draft.amount.trim() : null,
      };
    wait(true);
    report("");
    try {
      const result = await request<Snapshot>(pathFor(item.id) + (preview ? "" : "preview/"), {
        method: "POST",
        body: JSON.stringify({ revision: base.revision, items: preview?.items ?? items }),
      });
      if (preview) {
        message.success(
          result.revision === base.revision
            ? "内容未变，保留当前版本"
            : "已保存第 " + result.revision + " 版核查记录",
        );
        saved();
      } else show(result);
    } catch (e) {
      report(e instanceof Error ? e.message : "请求失败，未能确认保存结果。");
    } finally {
      wait(false);
    }
  }
  const next = preview?.items[edit.index];
  return (
    <Drawer
      open
      size={545}
      onClose={close}
      keyboard={!busy}
      closable={!busy}
      mask={{ closable: false }}
      title={preview ? "核对本次变更" : heading}
      footer={
        <>
          {error && <Alert showIcon type="error" title={error} style={{ marginBottom: 10 }} />}
          <Space>
            <Button onClick={submit} loading={busy} type="primary" danger={edit.remove}>
              {preview ? (edit.remove ? "确认撤下" : "确认保存") : "预览变更"}
            </Button>
            {preview && (
              <Button
                onClick={() => {
                  show(undefined);
                  report("");
                }}
                disabled={busy}
              >
                返回修改
              </Button>
            )}
            <Button disabled={busy} onClick={close}>
              取消
            </Button>
          </Space>
        </>
      }
    >
      <div className="cx-form">
        <p>
          {item.name} · {item.period} 对比 {item.base} · 比较 #{item.id}
        </p>
        {edit.remove ? (
          <Alert
            type="warning"
            title={"将从当前清单撤下「" + draft.title + "」"}
            description="保留原版本。若判断不成立，可改为「已排除」并写明反证。"
          />
        ) : preview && next ? (
          <div className="cx-evidence">
            <strong>{next.title}</strong>
            <p>
              {statusNames[next.status]} · {categoryNames[next.category]} ·{" "}
              {next.amount === null ? "未计金额" : amount(next.amount) + " 元"}
            </p>
            <Evidence row={next} />
          </div>
        ) : (
          <>
            <label>
              可能原因
              <Input
                value={draft.title}
                maxLength={160}
                onChange={(e) => change({ title: e.target.value })}
                placeholder="请写具体影响因素，一项只记录一个原因"
              />
            </label>
            <label>
              核查思路
              <Input.TextArea
                value={draft.check}
                maxLength={1000}
                autoSize={{ minRows: 2, maxRows: 5 }}
                onChange={(e) => change({ check: e.target.value })}
                placeholder="哪些资料能支持或推翻这个判断？"
              />
            </label>
            <div>
              核查状态
              <Radio.Group
                value={status}
                options={Object.entries(statusNames).map(([value, label]) => ({
                  value,
                  label,
                  disabled: value === "confirmed" && !item.confirmed,
                }))}
                onChange={(e) => change({ status: e.target.value })}
                optionType="button"
              />
            </div>
            {!item.confirmed && <p>口径待核，请先另存核实后的比较再确认原因。</p>}
            <div>
              原因分类
              <Select
                aria-label="原因分类"
                value={draft.category}
                options={Object.entries(categoryNames).map(([value, label]) => ({ value, label }))}
                onChange={(category) => change({ category })}
              />
            </div>
            {status === "confirmed" && (
              <>
                <label>
                  影响金额（元）
                  <Input
                    maxLength={16}
                    value={draft.amount ?? ""}
                    onChange={(e) => change({ amount: e.target.value })}
                    placeholder="增加填正数，减少填负数，尚未量化留空"
                  />
                </label>
                <p>只填共同范围内的影响。已经用于调整口径的项目不要再次计入。留空不参加加总。</p>
              </>
            )}
            <label>
              支持证据与出处{status === "confirmed" && "（必填）"}
              <Input.TextArea
                maxLength={2000}
                value={draft.support}
                onChange={(e) => change({ support: e.target.value })}
                autoSize={{ minRows: 2, maxRows: 6 }}
                placeholder="注明资料版本、工作表和行号，写清计算或核对过程"
              />
            </label>
            <label>
              反驳证据与出处{status === "rejected" && "（必填）"}
              <Input.TextArea
                maxLength={2000}
                value={draft.counter}
                onChange={(e) => change({ counter: e.target.value })}
                autoSize={{ minRows: 2, maxRows: 6 }}
                placeholder="哪些记录与这个解释不符？"
              />
            </label>
            <label>
              判断依据{status !== "pending" && "（必填）"}
              <Input.TextArea
                maxLength={2000}
                value={draft.decision}
                onChange={(e) => change({ decision: e.target.value })}
                autoSize={{ minRows: 2, maxRows: 6 }}
                placeholder="为什么采信或排除？哪些问题仍未解决？"
              />
            </label>
          </>
        )}
        {preview && (
          <>
            <strong>对当前核查清单的影响</strong>
            <div>
              原因数量　{base.items.length} → {preview.items.length}
            </div>
            {item.confirmed && (
              <>
                <div>
                  已核实定量合计　{amount(base.confirmedAmount)} → {amount(preview.confirmedAmount)} 元
                </div>
                <div>
                  未解释差额　{amount(base.residual)} → {amount(preview.residual)} 元
                </div>
              </>
            )}
            {preview.warnings.map((w) => (
              <Alert key={w} type="warning" title={w} />
            ))}
            <p>保存只更新这份比较的核查记录，原始数字、已登记的跟进和复盘快照保持不变。</p>
          </>
        )}
      </div>
    </Drawer>
  );
}

export function Evidence({ row }: { row: Cause }) {
  return (
    <dl>
      {row.check && (
        <>
          <dt>核查思路</dt>
          <dd>{row.check}</dd>
        </>
      )}
      {row.support && (
        <>
          <dt>支持证据</dt>
          <dd>{row.support}</dd>
        </>
      )}
      {row.counter && (
        <>
          <dt>反驳证据</dt>
          <dd>{row.counter}</dd>
        </>
      )}
      {row.decision && (
        <>
          <dt>判断依据</dt>
          <dd>{row.decision}</dd>
        </>
      )}
    </dl>
  );
}
