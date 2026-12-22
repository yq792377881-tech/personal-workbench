import { useEffect, useState } from "react";
import { Alert, Button, Checkbox, Empty, Form, Input, Modal, Select, Skeleton } from "antd";
import { Plus } from "lucide-react";
import { request, useApi } from "../api";
import { useWorkbench } from "../context";
import { navigate, useRoute } from "../router";
import { getItems, type AttentionItem } from "../attention/api";
import { AmountImport } from "./AmountImport";
import { amount } from "./causes";
export interface Comparison {
  id: number;
  name: string;
  metric: "cost" | "income";
  period: string;
  base: string;
  current: string;
  previous: string;
  adjustment: string;
  source: string;
  scope: string;
  confirmed: boolean;
  rawDelta: string;
  adjusted: string | null;
  delta: string | null;
  rate: string | null;
}
const required = [{ required: true, whitespace: true, message: "请填写这一项" }];
export const readCases = () => request<Comparison[]>("/comparisons/");
const failure = (e: unknown) => (e instanceof Error ? e.message : "未能保存");
function summary(c: Comparison) {
  const raw = "原表差额 " + amount(c.rawDelta) + " 元。";
  return c.confirmed
    ? raw +
        "本期调整 " +
        amount(c.adjustment) +
        " 元。可比差额 " +
        amount(c.delta) +
        " 元，" +
        (c.rate === null ? "基期为零或负值，不计算相对变化。" : "相对变化 " + c.rate + "%。")
    : raw + "口径待核，尚不能认定经营变化。";
}

function followUpText(item: AttentionItem) {
  return [
    item.improvement && "改进措施　" + item.improvement,
    item.criterion && "验证判据　" + item.criterion,
    item.resolved
      ? "记录结果　" + item.conclusion
      : "待核实" + (item.date ? " · " + item.date + " 回看" : ""),
    item.reviewDate && "复查日　" + item.reviewDate,
  ]
    .filter(Boolean)
    .join("\n");
}

function useFollowUps() {
  const state = useApi(getItems, []);
  const items = state.data ? [...state.data.items, ...state.data.resolved] : [];
  return {
    error: state.error,
    loading: !state.error && !state.data,
    related: (id: number) => items.filter((item) => item.comparison === id),
  };
}

interface PriorMethod {
  id: number;
  title: string;
  method: string;
  period: string;
  same: boolean;
  comparison: number;
  confirmed: boolean;
}

function PriorMethods({ item, close }: { item: Comparison; close: () => void }) {
  const { refresh } = useWorkbench();
  const { data, error } = useApi(
    () => request<PriorMethod[]>("/comparisons/" + item.id + "/methods/"),
    [item.id],
  );
  return (
    <Modal open title="回看往期方法" onCancel={close} footer={null} width={590}>
      <p>
        只列 {item.period} 以前的{item.metric === "cost" ? "成本" : "收入"}
        复盘，优先显示同名专题，最多三条。请先核对方法是否适用于本期。
      </p>
      {error ? (
        <Alert type="error" title={error} action={<Button onClick={refresh}>重试</Button>} />
      ) : !data ? (
        <Skeleton active />
      ) : !data.length ? (
        <Empty description="还没有关联同类指标的往期方法" />
      ) : (
        data.map((m) => (
          <article className="ledger-note" style={{ marginBottom: 12, overflowWrap: "anywhere" }} key={m.id}>
            <strong>{m.title}</strong>
            <div>
              {m.period} · {m.same ? "同名专题" : "同一指标"} ·{" "}
              {m.confirmed ? "已核实原比较口径" : "原比较口径待核"}
            </div>
            <p style={{ whiteSpace: "pre-wrap" }}>{m.method}</p>
            <a href={"#/review?focus=" + m.id}>回看当时的复盘</a>　
            <a href={"#/templates?review=" + m.id}>转为工作模板</a>
          </article>
        ))
      )}
      <a href="#/knowledge">从本地笔记查找更多依据</a>
    </Modal>
  );
}

export function BusinessPage() {
  const [past, setPast] = useState<Comparison | null>(null);
  const cases = useApi(readCases, []);
  const followUps = useFollowUps();
  const focus = Number(useRoute().query.get("focus"));
  useEffect(() => {
    if (focus && cases.data && !followUps.loading)
      document.getElementById("comparison-" + focus)?.scrollIntoView({ block: "center" });
  }, [focus, cases.data, followUps.loading]);
  const { refresh, message } = useWorkbench();
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [form] = Form.useForm();
  const [filter, setFilter] = useState("");
  const confirmed = Form.useWatch("confirmed", form);
  function begin(c?: Comparison) {
    form.resetFields();
    if (c) form.setFieldsValue({ ...c, confirmed: false });
    setOpen(true);
  }
  async function save(values: Partial<Comparison>) {
    setSaving(true);
    try {
      await request("/comparisons/", {
        method: "POST",
        body: JSON.stringify({ ...values, adjustment: values.adjustment || "0.00" }),
      });
      setOpen(false);
      message.success("已保留本次比较");
      refresh();
    } catch (error) {
      message.error(failure(error));
    } finally {
      setSaving(false);
    }
  }
  const rows = cases.data?.filter((c) =>
    [c.name, c.period, c.base, c.source, c.scope].some((x) => x.includes(filter.trim())),
  );
  return (
    <>
      <div className="journal-title">
        <div>
          <h1>经营管理</h1>
          <p>按月核对成本与收入。原始金额和调整依据分别保留。</p>
        </div>
        <Button type="primary" icon={<Plus size={16} />} onClick={() => begin()}>
          新建比较
        </Button>
      </div>
      <div className="filter-bar">
        <Input
          placeholder="搜索专题、月份或依据"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
          allowClear
          style={{ maxWidth: 330 }}
        />
      </div>
      {cases.error ? (
        <Alert type="error" title={cases.error} action={<Button onClick={refresh}>重试</Button>} />
      ) : !rows ? (
        <Skeleton active />
      ) : !rows.length ? (
        <section className="folio">
          <Empty description={filter ? "没有匹配的比较" : "从两期原表开始，先核对统计范围。"} />
        </section>
      ) : (
        <div className="journal-list">
          {rows.map((c) => (
            <article
              key={c.id}
              id={"comparison-" + c.id}
              className={"folio" + (focus === c.id ? " focused" : "")}
            >
              <div className="folio-head">
                <h2>{c.name}</h2>
                <span>
                  {c.metric === "cost" ? "成本" : "收入"} · #{c.id}
                </span>
              </div>
              <div className="ledger">
                <div>
                  <small>{c.base} 基期（元）</small>
                  <strong>{amount(c.previous)}</strong>
                </div>
                <div>
                  <small>{c.period} 本期（元）</small>
                  <strong>{amount(c.current)}</strong>
                </div>
              </div>
              <div className="ledger-note">
                {summary(c)}
                {c.confirmed && <p>本期可比金额 {amount(c.adjusted)} 元</p>}
              </div>
              <span className="label">原始依据</span>
              <p>{c.source}</p>
              {c.scope && (
                <>
                  <span className="label">口径与调整说明</span>
                  <p>{c.scope}</p>
                </>
              )}
              {followUps.error && (
                <Alert
                  type="warning"
                  title="未能读取相关跟进"
                  action={<Button onClick={refresh}>重试</Button>}
                />
              )}
              {followUps.related(c.id).map((it) => (
                <a
                  key={it.id}
                  className="case-action"
                  href={"#/attention?focus=" + it.id + (it.resolved ? "&view=history" : "")}
                >
                  {it.title} ↗<small>{followUpText(it)}</small>
                </a>
              ))}
              <footer>
                <Button type="primary" onClick={() => navigate("/causes", { focus: c.id })}>
                  核查原因
                </Button>
                <Button onClick={() => begin(c)}>另存核对结果</Button>
                <Button onClick={() => navigate("/review", { comparison: c.id })}>带入复盘</Button>
                <a href={"#/attention?comparison=" + c.id}>登记跟进</a>
                <Button type="link" size="small" onClick={() => setPast(c)}>
                  回看往期方法
                </Button>
              </footer>
            </article>
          ))}
        </div>
      )}
      {past && <PriorMethods item={past} close={() => setPast(null)} />}
      <Modal
        open={open}
        title="月度经营比较"
        okText="保存比较"
        cancelText="取消"
        onCancel={() => setOpen(false)}
        onOk={() => form.submit()}
        confirmLoading={saving}
        forceRender
        width={600}
      >
        <Form
          form={form}
          layout="vertical"
          initialValues={{ metric: "cost", adjustment: "0", confirmed: false }}
          onFinish={save}
          onValuesChange={(changed) => {
            if (
              Object.keys(changed).some((k) =>
                ["metric", "period", "base", "current", "previous", "source", "adjustment", "scope"].includes(
                  k,
                ),
              )
            )
              form.setFieldValue("confirmed", false);
          }}
        >
          <div className="import-entry">
            <AmountImport
              onUse={(values) =>
                form.setFieldsValue({ ...values, confirmed: false, adjustment: "0", scope: "" })
              }
            />
            <span>从 XLSX 或 CSV 选择两期金额，带入后请重新核对口径。</span>
          </div>
          <Form.Item name="name" label="专题名称" rules={required}>
            <Input maxLength={160} placeholder="例如月度费用差异" />
          </Form.Item>
          <Form.Item name="metric" label="比较指标">
            <Select
              options={[
                { value: "cost", label: "成本" },
                { value: "income", label: "收入" },
              ]}
            />
          </Form.Item>
          <div className="form-pair">
            <Form.Item name="base" label="基期" rules={required}>
              <Input type="month" />
            </Form.Item>
            <Form.Item name="period" label="本期" rules={required}>
              <Input type="month" />
            </Form.Item>
            <Form.Item name="previous" label="基期原值（元）" rules={required}>
              <Input type="number" step="0.01" />
            </Form.Item>
            <Form.Item name="current" label="本期原值（元）" rules={required}>
              <Input type="number" step="0.01" />
            </Form.Item>
          </div>
          <Form.Item name="source" label="两期来源与版本" rules={required}>
            <Input.TextArea placeholder="报表名称、组织范围、工作表及单元格" />
          </Form.Item>
          <Form.Item
            name="adjustment"
            label="本期调整额（元）"
            extra="本期可比值 = 本期原值 + 调整额。扣除费用请填负数。"
          >
            <Input type="number" step="0.01" />
          </Form.Item>
          <Form.Item name="scope" label="共同范围及调整依据" rules={confirmed ? required : []}>
            <Input.TextArea placeholder="说明单位、期间、纳入范围及所做调整" />
          </Form.Item>
          <Form.Item name="confirmed" valuePropName="checked">
            <Checkbox>已核实调整后两期口径一致，可以计算相对变化</Checkbox>
          </Form.Item>
        </Form>
      </Modal>
    </>
  );
}
