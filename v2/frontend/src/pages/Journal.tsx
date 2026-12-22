import { useEffect, useState } from "react";
import { Alert, Button, Empty, Form, Input, Modal, Radio, Select, Skeleton } from "antd";
import { Download, Plus } from "lucide-react";
import { api, request, useApi } from "../api";
import { MatterPicker } from "../components/MatterPicker";
import { useWorkbench } from "../context";
import { navigate, useRoute } from "../router";
import { VerifyMethod } from "../knowledge/VerifyMethod";
import { getAgentMethod } from "../agent/assistant";
import { ReviewAdvisor } from "../advisor/Advisor";
import { getNoteDraft, clearNoteDraft } from "../knowledge/KnowledgePanel";
import {
  matchesReview,
  reviewMarkdown,
  reviewPayload,
  validityLabels,
  type Review,
  type ReviewInput,
  type Validity,
} from "../knowledge/methods";
import "../knowledge/methods.css";

const statusOptions = Object.entries(validityLabels).map(([value, label]) => ({ value, label }));
const required = [{ required: true, whitespace: true, message: "请填写这一项" }];
const failure = (e: unknown) => (e instanceof Error ? e.message : "未能保存");
function downloadReview(item: Review, matter: string) {
  const md = reviewMarkdown(item, matter);
  const url = URL.createObjectURL(new Blob([md], { type: "text/markdown;charset=utf-8" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = "复盘-" + item.date + "-" + item.id + ".md";
  a.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 3000);
}

export function ReviewPage() {
  const route = useRoute();
  const { refresh, message } = useWorkbench();
  const reviews = useApi(() => request<Review[]>("/reviews/"), []);
  const matters = useApi(() => api.matters.list("all"), []);
  const matterOptions = (matters.data?.results ?? []).map(({ id, number, title }) => ({
    value: id,
    label: `#${number} ${title}`,
  }));
  const labels = new Map(matterOptions.map(({ value, label }) => [value, label]));
  function matterName(item: Review) {
    return item.matter ? (labels.get(item.matter) ?? "领域 ID " + item.matter) : "";
  }
  const focus = Number(route.query.get("focus"));
  useEffect(() => {
    if (focus && reviews.data)
      document.getElementById("review-" + focus)?.scrollIntoView({ block: "center" });
  }, [focus, reviews.data]);
  const agentRun = route.query.get("agentRun");
  const fromAgent = agentRun ? getAgentMethod(agentRun) : undefined;
  const fromNote = route.query.has("fromNote") ? getNoteDraft() : null;
  const [editing, setEditing] = useState<Review | null>(null);
  const [open, setOpen] = useState(Boolean((route.query.has("new") && (!agentRun || fromAgent)) || fromNote));
  useEffect(() => {
    if (agentRun && fromAgent) setOpen(true);
  }, [agentRun]);
  const [saving, setSaving] = useState(false);
  const [filter, setFilter] = useState("");
  const [status, setStatus] = useState<Validity | "all">("all");
  const [form] = Form.useForm<ReviewInput>();
  const validity = Form.useWatch("validity", form) ?? "pending";
  const [reset, setReset] = useState(false);
  function methodChanged(fromAdvisor = false) {
    if (form.getFieldValue("validity") === "pending") return;
    if (!fromAdvisor && !form.getFieldValue("validation")) return;
    form.setFieldsValue({ validity: "pending", validation: "" });
    setReset(true);
  }
  function close() {
    clearNoteDraft();
    setOpen(false);
    setEditing(null);
    setReset(false);
    if (route.query.size) navigate("/review");
  }
  async function save(v: ReviewInput) {
    setSaving(true);
    try {
      await request(editing ? "/reviews/" + editing.id + "/" : "/reviews/", {
        method: editing ? "PATCH" : "POST",
        body: JSON.stringify(reviewPayload(v, editing, form.isFieldTouched("validity"))),
      });
      message.success("复盘已保存");
      close();
      refresh();
    } catch (error) {
      message.error(failure(error));
    } finally {
      setSaving(false);
    }
  }
  const rows = reviews.data?.filter((r) => matchesReview(r, filter, status, matterName(r)));
  return (
    <>
      <header className="journal-title">
        <div>
          <h1>私人复盘</h1>
          <p>已验证的方法会在相关待办中供你回看。私人记录不进入周报。</p>
        </div>
        <Button type="primary" onClick={() => setOpen(true)} icon={<Plus size={16} />}>
          新建复盘
        </Button>
      </header>
      {agentRun && !fromAgent && <Alert type="info" title="这条提炼结果已清空，请重新发起请求。" />}
      {route.query.has("fromNote") && !fromNote && (
        <Alert type="info" title="摘录已清空。请返回笔记引用，重新选择要带入的段落。" />
      )}
      <div className="filter-bar">
        <Input
          style={{ maxWidth: 390 }}
          placeholder="查找案例、领域、方法或引用"
          value={filter}
          allowClear
          onChange={(e) => setFilter(e.target.value)}
        />
        <Select
          aria-label="筛选方法状态"
          value={status}
          style={{ minWidth: 136 }}
          options={[{ value: "all", label: "全部复盘" }, ...statusOptions]}
          onChange={setStatus}
        />
      </div>
      {reviews.error ? (
        <Alert type="error" title={reviews.error} action={<Button onClick={refresh}>重试</Button>} />
      ) : !rows ? (
        <Skeleton active />
      ) : !rows.length ? (
        <section className="folio">
          <Empty
            description={
              filter || status !== "all" ? "没有匹配的复盘" : "记录一次判断，下次遇到同类问题时可以回看。"
            }
          />
        </section>
      ) : (
        <div className="journal-list">
          {rows.map((r) => (
            <article
              key={r.id}
              id={"review-" + r.id}
              className={"folio" + (r.id === focus ? " focused" : "")}
            >
              <div className="folio-head">
                <h2>{r.title}</h2>
                <small>{r.date}</small>
              </div>
              {r.matter && <small className="method-context">关联领域　{matterName(r)}</small>}
              <p>{r.fact}</p>
              {r.decision && (
                <>
                  <span className="label">判断与依据</span>
                  <p>{r.decision}</p>
                </>
              )}
              {r.method && (
                <div className="ledger-note">
                  <div className="method-summary">
                    <b>{r.validity === "retired" ? "历史方法" : "下次可以怎么做"}</b>
                    <small className={r.validity}>
                      {validityLabels[r.validity]}
                      {r.validatedOn && " · " + r.validatedOn}
                    </small>
                  </div>
                  <p>{r.method}</p>
                  {r.applicability && (
                    <p>
                      <b>适用条件</b>　{r.applicability}
                    </p>
                  )}
                  {r.validation && (
                    <p>
                      <b>{r.validity === "retired" ? "停用原因" : "验证依据"}</b>　{r.validation}
                    </p>
                  )}
                </div>
              )}
              {r.reference && <p>{r.reference}</p>}
              <footer>
                {r.method.trim() && r.validity === "pending" && <VerifyMethod item={r} />}
                <Button
                  onClick={() => {
                    setEditing(r);
                    setOpen(true);
                  }}
                >
                  编辑
                </Button>
                <Button icon={<Download size={15} />} onClick={() => downloadReview(r, matterName(r))}>
                  导出 Markdown
                </Button>
                {r.method && r.validity !== "retired" && (
                  <a href={"#/templates?review=" + r.id}>转为工作模板</a>
                )}
              </footer>
            </article>
          ))}
        </div>
      )}
      <Modal
        open={open}
        title={editing ? "编辑复盘" : "这次判断，给下次留下什么？"}
        okText="保存复盘"
        cancelText="取消"
        centered
        mask={{ closable: false }}
        onCancel={() => !saving && close()}
        onOk={() => form.submit()}
        confirmLoading={saving}
        width={640}
        styles={{ body: { maxHeight: "65dvh", overflowY: "auto", padding: "4px 8px 0 4px" } }}
        destroyOnHidden
      >
        <Form
          form={form}
          clearOnDestroy
          layout="vertical"
          onFinish={save}
          className="review-form"
          scrollToFirstError
          onValuesChange={(changed) => {
            if ("method" in changed || "applicability" in changed) methodChanged();
            if ("validity" in changed) {
              form.setFieldValue("validation", "");
              setReset(false);
            }
          }}
          initialValues={editing ?? { validity: "pending", ...fromNote, ...fromAgent }}
        >
          <Form.Item name="title" label="复盘主题" rules={required}>
            <Input maxLength={160} />
          </Form.Item>
          <Form.Item
            name="matter"
            label="关联领域"
            extra={matters.error ? "领域暂时无法加载，保存会保留原关联。" : undefined}
          >
            <MatterPicker
              aria-label="关联领域"
              matters={matters.data?.results ?? []}
              disabled={!matters.data || saving}
              placeholder="可选，帮助匹配相关待办"
            />
          </Form.Item>
          <Form.Item name="fact" label="事实与结果" rules={required}>
            <Input.TextArea rows={3} placeholder="计划是什么，结果有哪些差异？" />
          </Form.Item>
          <Form.Item name="decision" label="当时的判断与依据">
            <Input.TextArea rows={3} placeholder="为什么这样取舍，哪些还没验证？" />
          </Form.Item>
          <Form.Item name="method" label="可复用方法与例外" rules={validity !== "pending" ? required : []}>
            <Input.TextArea rows={3} placeholder="下一次先做什么，什么情况下不适用？" />
          </Form.Item>
          <div className="review-advisor">
            <ReviewAdvisor
              readFact={() => form.getFieldValue("fact") ?? ""}
              onUse={(value) => {
                if (form.getFieldValue("method")?.includes(value)) {
                  message.info("该方法已带入草稿");
                  return;
                }
                methodChanged(true);
                form.setFieldValue(
                  "method",
                  [form.getFieldValue("method"), value].filter(Boolean).join("\n\n"),
                );
              }}
            />
          </div>
          <Form.Item name="applicability" label="适用条件" rules={validity !== "pending" ? required : []}>
            <Input.TextArea
              rows={2}
              maxLength={1000}
              placeholder="哪些情形下可以复用？例如，准备每周例会时"
            />
          </Form.Item>
          {reset && (
            <Alert type="info" title="方法或适用条件已变更。保存后将回到待验证，也可以现在重新验证。" />
          )}
          <Form.Item
            name="validity"
            label="方法状态"
            extra={
              validity === "retired"
                ? "停用后不再推荐，也不能通过相关模板生成新待办。已有待办保留。"
                : "只在相关待办中推荐已验证的方法。"
            }
          >
            <Radio.Group options={statusOptions} />
          </Form.Item>
          {validity !== "pending" && (
            <Form.Item
              name="validation"
              label={validity === "retired" ? "停用原因" : "验证依据"}
              rules={required}
            >
              <Input.TextArea
                rows={2}
                maxLength={1000}
                placeholder={validity === "retired" ? "发生了什么变化？" : "在哪次实践中验证过？结果如何？"}
              />
            </Form.Item>
          )}
          <Form.Item name="reference" label="出处或已有笔记引用">
            <Input.TextArea rows={2} placeholder="材料版本、日志编号或 [[笔记名]]" />
          </Form.Item>
        </Form>
      </Modal>
    </>
  );
}
