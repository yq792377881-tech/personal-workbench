import { Alert, Button, Checkbox, Input, InputNumber, Select, Skeleton, Space } from "antd";
import { useState } from "react";
import { useApi } from "../api";
import { useWorkbench } from "../context";
import { navigate, useRoute } from "../router";
import { todayString } from "../format";
import { validityLabels, type Review, type Validity } from "../knowledge/methods";
import "./planning.css";

type Step = { title: string; ahead: number; condition: string; depends: number };
type Template = {
  id: number;
  title: string;
  method: string;
  review: number | null;
  revision: number | null;
  currentRevision: number | null;
  reviewValidity: Validity | null;
  reviewTitle: string;
  steps: Step[];
};
type Batch = { steps: (Step & { due: string })[]; tasks: number[]; existing: boolean };
const emptyStep = (): Step => ({ title: "", condition: "", ahead: 0, depends: 0 });
const base = "/api/planning/templates/";

async function request<T>(url: string, body?: object): Promise<T> {
  const response = await fetch(
    url,
    body
      ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }
      : undefined,
  );
  const data = await response.json().catch(() => null);
  if (!response.ok || !data) throw Error(data?.detail ?? "无法处理模板，请检查步骤、条件和交付日期。");
  return data;
}

export function TemplatesPage() {
  const reviewId = Number(useRoute().query.get("review"));
  const { refresh, message } = useWorkbench();
  const state = useApi(
    () => Promise.all([request<Template[]>(base), request<Review[]>("/api/reviews/")]),
    [],
  );
  const [selected, select] = useState<number | null>(null);
  const [name, setName] = useState("");
  const [method, setMethod] = useState("");
  const [verified, verify] = useState(false);
  const [steps, setSteps] = useState([emptyStep()]);
  const [due, setDue] = useState("");
  const [batch, setBatch] = useState<Batch>();
  const [working, busy] = useState(false);
  if (state.error)
    return <Alert type="error" title={state.error} action={<Button onClick={refresh}>重试</Button>} />;
  if (!state.data) return <Skeleton active />;
  const [templates, reviews] = state.data;
  const review = reviews.find((r) => r.id === reviewId);
  const template = templates.find((t) => t.id === selected);
  const retired = template?.reviewValidity === "retired";
  const methodText = review ? review.method : method;
  const valid =
    name.trim() &&
    methodText.trim() &&
    verified &&
    (!reviewId || (review && review.validity !== "retired")) &&
    steps.every(
      (s, i) =>
        s.title.trim() &&
        s.condition.trim() &&
        s.depends <= i &&
        (!s.depends || steps[s.depends - 1].ahead >= s.ahead),
    );

  function update(i: number, fields: Partial<Step>) {
    setSteps((list) => list.map((s, n) => (i === n ? { ...s, ...fields } : s)));
  }
  function pick(id: number | null) {
    select(id);
    setBatch(undefined);
    setDue("");
  }
  async function execute(action: "save" | "preview" | "confirm") {
    busy(true);
    try {
      if (action === "save") {
        const saved = await request<Template>(base, {
          title: name,
          method: methodText,
          steps,
          verified,
          review: review?.id ?? null,
          revision: review?.revision ?? null,
        });
        pick(saved.id);
        refresh();
        verify(false);
        setName("");
        setSteps([emptyStep()]);
        message.success("模板已保存，可预览本期安排。");
      } else if (template) {
        const result = await request<Batch>(base + template.id + "/generate/", {
          due,
          confirm: action === "confirm",
          preview: batch?.steps,
        });
        setBatch(result);
        if (result.tasks.length) refresh();
      }
    } catch (error) {
      message.error(error instanceof Error ? error.message : "请求失败");
    } finally {
      busy(false);
    }
  }
  return (
    <div className="wp">
      <div className="wp-head">
        <h1>工作模板</h1>
        <Button disabled={working} onClick={() => pick(null)}>
          新建模板
        </Button>
      </div>
      <div className="wp-grid">
        <section className="wp-pane wp-form">
          {!template ? (
            <>
              <h2>把已验证的方法拆成步骤</h2>
              {!!reviewId && !review && <Alert title="来源复盘不存在，请重新选择。" type="warning" />}
              {review ? (
                <div className="wp-blank">
                  <strong>
                    <a href={"#/review?focus=" + review.id}>{review.title}</a> · v{review.revision} ·{" "}
                    {validityLabels[review.validity]}
                  </strong>
                  <p>{review.method || "请先在复盘填写方法。"}</p>
                  {review.applicability && <p>适用条件　{review.applicability}</p>}
                  {review.validation && (
                    <p>
                      {review.validity === "retired" ? "停用原因" : "验证依据"}　{review.validation}
                    </p>
                  )}
                  {review.validity === "retired" && (
                    <Alert title="该方法已停用，无法保存为模板。" type="warning" />
                  )}
                  {review.validity === "pending" && (
                    <p>请先核对本次适用性。保存模板不会修改复盘里的验证状态。</p>
                  )}
                </div>
              ) : (
                <Input.TextArea
                  aria-label="已验证的方法"
                  placeholder="写下已验证的方法"
                  value={method}
                  onChange={(e) => {
                    setMethod(e.target.value);
                    verify(false);
                  }}
                />
              )}
              <Input
                aria-label="模板名称"
                placeholder="模板名称，例如「每周例会准备」"
                value={name}
                onChange={(e) => setName(e.target.value)}
                maxLength={100}
              />
              <p>只把每次都适用的操作写进步骤。旧数字、上一期结论和私人复盘正文不会自动写入待办。</p>
              {steps.map((s, i) => (
                <div className="wp-info" key={i} style={{ gap: 8 }}>
                  <div className="wp-bar">
                    <strong>步骤 {i + 1}</strong>
                    {i > 0 && i === steps.length - 1 && (
                      <Button size="small" onClick={() => setSteps(steps.slice(0, -1))}>
                        移除末步
                      </Button>
                    )}
                  </div>
                  <Input
                    value={s.title}
                    maxLength={160}
                    aria-label={"步骤名称 " + (i + 1)}
                    placeholder="待办名称"
                    onChange={(e) => update(i, { title: e.target.value })}
                  />
                  <Input
                    value={s.condition}
                    maxLength={400}
                    aria-label={"完成条件 " + (i + 1)}
                    placeholder="完成条件"
                    onChange={(e) => update(i, { condition: e.target.value })}
                  />
                  <div className="wp-range">
                    <label>
                      提前{" "}
                      <InputNumber
                        aria-label={"提前天数 " + (i + 1)}
                        min={0}
                        max={365}
                        precision={0}
                        value={s.ahead}
                        onChange={(v) => update(i, { ahead: v ?? 0 })}
                      />{" "}
                      天
                    </label>
                    {i > 0 && (
                      <Select
                        aria-label={"前置步骤 " + (i + 1)}
                        value={s.depends}
                        style={{ minWidth: 130 }}
                        options={Array.from({ length: i + 1 }, (_, n) => ({
                          value: n,
                          label: n ? "依赖步骤 " + n : "无前置步骤",
                        }))}
                        onChange={(depends) => update(i, { depends })}
                      />
                    )}
                  </div>
                  {!!s.depends && steps[s.depends - 1].ahead < s.ahead && (
                    <p className="wp-alert">前置步骤不能更晚到期。</p>
                  )}
                </div>
              ))}
              <Button disabled={steps.length >= 30} onClick={() => setSteps([...steps, emptyStep()])}>
                添加步骤
              </Button>
              <Checkbox
                checked={verified}
                disabled={review?.validity === "retired"}
                onChange={(e) => verify(e.target.checked)}
              >
                我已验证该方法适用，并核对了步骤
              </Checkbox>
              <Button type="primary" loading={working} disabled={!valid} onClick={() => void execute("save")}>
                保存模板
              </Button>
            </>
          ) : (
            <>
              <h2>{template.title}</h2>
              <small>
                {template.review ? (
                  <a href={"#/review?focus=" + template.review}>
                    来自复盘 #{template.review} · {template.reviewTitle} · v{template.revision}
                    {template.reviewValidity && " · " + validityLabels[template.reviewValidity]}
                  </a>
                ) : (
                  "本人整理"
                )}
              </small>
              <p>{template.method}</p>
              {retired ? (
                <Alert type="warning" title="来源方法已停用，只能预览或查看已生成的待办。" />
              ) : (
                template.revision !== template.currentRevision && (
                  <Alert type="warning" title="复盘版本已更新，请核对后另存新模板。" />
                )
              )}
              <label>
                本期交付日　
                <input
                  type="date"
                  value={due}
                  disabled={working}
                  onChange={(e) => {
                    setDue(e.target.value);
                    setBatch(undefined);
                  }}
                />
              </label>
              <Button disabled={!due} loading={working} onClick={() => void execute("preview")}>
                按自然日倒排预览
              </Button>
              {template.steps.some((s) => s.depends > 0) && (
                <p>新批次会关联前置待办。前置完成后，后续步骤才可排程和完成。已生成的批次保持原样。</p>
              )}
              {template.steps.map((s, i) => {
                const date = batch?.steps[i]?.due;
                return (
                  <div key={i} className="wp-info">
                    <strong>
                      {i + 1}. {s.title}
                    </strong>
                    <small>{s.condition}</small>
                    <small className={date && date < todayString() ? "wp-alert" : "wp-hint"}>
                      {date ?? "提前 " + s.ahead + " 天"}
                      {date && date < todayString() ? " · 已过期" : ""}
                      {s.depends ? " · 依赖步骤 " + s.depends : ""}
                    </small>
                  </div>
                );
              })}
              {batch &&
                (batch.tasks.length ? (
                  <>
                    <Alert
                      type="success"
                      title={batch.existing ? "本期已生成，不重复创建" : "本期待办已生成"}
                      description={
                        <Space wrap>
                          {batch.tasks.map((id) => (
                            <a key={id} href={"#/tasks?links=1&focus=" + id}>
                              {"#" + id}
                            </a>
                          ))}
                        </Space>
                      }
                    />
                    <Button onClick={() => navigate("/tasks", { filter: "all", highlight: batch.tasks[0] })}>
                      查看待办
                    </Button>
                  </>
                ) : (
                  <Button
                    type="primary"
                    disabled={retired || template.revision !== template.currentRevision}
                    loading={working}
                    onClick={() => void execute("confirm")}
                  >
                    确认生成本期待办
                  </Button>
                ))}
            </>
          )}
        </section>
        <section className="wp-pane">
          <h2>已保存模板</h2>
          {!templates.length && <div className="wp-blank">保存后即可按不同交付日复用。</div>}
          {templates.map((t) => (
            <div className="wp-item" key={t.id}>
              <div className="wp-info">
                <strong>{t.title}</strong>
                <small>
                  {t.steps.length} 步{t.reviewValidity === "retired" && " · 来源方法已停用"}
                </small>
              </div>
              <Button disabled={working} onClick={() => pick(t.id)}>
                {t.reviewValidity === "retired" ? "查看模板" : "使用模板"}
              </Button>
            </div>
          ))}
          <Button type="link" onClick={() => navigate("/review")}>
            返回私人复盘
          </Button>
        </section>
      </div>
    </div>
  );
}
