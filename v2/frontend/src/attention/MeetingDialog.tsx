import { App, Button, Checkbox, Input, Modal, Select } from "antd";
import { useState } from "react";
import type { Task } from "../types";
import type { AttentionItem } from "./api";
import { combine, priorMeeting, suggestions, type Meeting, type Links } from "./meetingPrep";
import "./meetingDialog.css";

const blank: Links = { tasks: [], items: [] };
const fields = {
  minutes: "纪要原文",
  decisions: "本次决议",
  progress: "进展与验证结果",
  nextAgenda: "下次待议",
};
const keys = Object.keys(fields) as (keyof typeof fields)[];
const kinds = ["tasks", "items"] as const;

export function MeetingDialog({
  initial,
  data,
  busy,
  save,
  close,
  edit,
}: {
  initial: Meeting;
  data: { meetings: Meeting[]; tasks: Task[]; items: AttentionItem[] };
  busy: boolean;
  save: (draft: Meeting) => void;
  close: () => void;
  edit: (existing: Meeting) => void;
}) {
  const { modal } = App.useApp();
  const [draft, change] = useState(initial);
  const [preview, view] = useState(false);
  const { meetings, tasks, items } = data;
  const series = Array.from(new Set(meetings.map((m) => m.series)));
  const conflict = !draft.id
    ? meetings.find((m) => m.series === draft.series.trim() && m.day === draft.day)
    : undefined;
  const previous = priorMeeting(meetings, draft);
  const options = suggestions(previous, tasks, items);
  // 补充记录时，已由本场纪要关联的待办无需再建立一条手动关联。
  const automatic = new Set(draft.linked);
  options.tasks = options.tasks.filter((row) => !automatic.has(row.id));
  const [transfer, carry] = useState<{ source: number; links: Links }>();
  const added = transfer?.source === previous?.id ? (transfer?.links ?? blank) : blank;
  const selected = combine(draft, added, options);
  const count = options.tasks.length + options.items.length;
  const chosen = kinds.reduce((n, k) => n + options[k].filter((o) => selected[k].includes(o.id)).length, 0);
  const dirty =
    draft.series !== initial.series ||
    draft.day !== initial.day ||
    keys.some((k) => draft[k] !== initial[k]) ||
    kinds.some((k) => selected[k].join(",") !== initial[k].join(","));
  function leave(action: () => void) {
    if (busy) return;
    if (!dirty) {
      action();
      return;
    }
    modal.confirm({
      centered: true,
      title: "放弃未保存的会议内容？",
      content: "文字和本场调整过的关联都将丢失。",
      okText: "放弃更改",
      cancelText: "继续编辑",
      okButtonProps: { danger: true },
      onOk: action,
    });
  }

  // 本场手工选择与上次带入分开保存。切换系列或日期只撤回带入的关联。
  function identify(update: Partial<Meeting>) {
    change({ ...draft, ...update });
    carry(undefined);
    view(false);
  }
  function toggle(key: keyof Links, id: number, checked: boolean) {
    if (!previous) return;
    const ids = checked ? [...added[key], id] : added[key].filter((n) => n !== id);
    carry({ source: previous.id, links: { ...added, [key]: ids } });
  }
  function pick(key: keyof Links, ids: number[]) {
    change({ ...draft, [key]: ids.filter((id) => !added[key].includes(id)) });
    if (previous)
      carry({ source: previous.id, links: { ...added, [key]: added[key].filter((id) => ids.includes(id)) } });
  }
  function addAll(m: Meeting) {
    const remaining = (key: keyof Links) =>
      options[key].map((o) => o.id).filter((id) => !draft[key].includes(id));
    carry({ source: m.id, links: { tasks: remaining("tasks"), items: remaining("items") } });
  }
  return (
    <>
      <Modal
        className="meeting-dialog"
        title={draft.id ? "补充会议记录" : "登记会议"}
        open
        centered
        onCancel={() => leave(close)}
        okText="保存会议"
        cancelText="取消"
        onOk={() => {
          if (!busy && !conflict && draft.day && draft.series.trim()) save({ ...draft, ...selected });
        }}
        confirmLoading={busy}
        okButtonProps={{ disabled: !!conflict || !draft.day || !draft.series.trim() }}
        cancelButtonProps={{ disabled: busy }}
        keyboard={!busy}
        closable={!busy}
        mask={{ closable: false }}
        width={680}
      >
        <div className="att-form">
          <div className="att-cols">
            <label>
              会议系列
              <Input
                aria-label="会议系列"
                list="series-list"
                maxLength={120}
                disabled={busy || !!draft.id}
                placeholder="如每周工作例会"
                value={draft.series}
                onChange={(e) => identify({ series: e.target.value })}
              />
              <datalist id="series-list">
                {series.map((s) => (
                  <option value={s} key={s} />
                ))}
              </datalist>
            </label>
            <label>
              会议日期
              <Input
                aria-label="会议日期"
                type="date"
                disabled={busy || !!draft.id}
                value={draft.day}
                onChange={(e) => identify({ day: e.target.value })}
              />
            </label>
          </div>
          {conflict ? (
            <section role="alert" className="meeting-prep conflict">
              <strong>同系列当天已有会议</strong>
              <Button onClick={() => view(true)}>查看已有会议</Button>
            </section>
          ) : (
            previous && (
              <section className="meeting-prep">
                <div className="att-line">
                  <strong>会前准备 · {previous.day}</strong>
                  {!!count && (
                    <span role="status">
                      已关联 {chosen} / {count}
                    </span>
                  )}
                </div>
                <p>上次待议 · {previous.nextAgenda || "未记录"}</p>
                {count ? (
                  <>
                    <div className="att-line">
                      <small>点选未结工作，只关联原记录。保存会议后生效。</small>
                      {chosen < count ? (
                        <Button size="small" disabled={busy} onClick={() => addAll(previous)}>
                          全部带入
                        </Button>
                      ) : (
                        added.tasks.length + added.items.length > 0 && (
                          <Button size="small" disabled={busy} onClick={() => carry(undefined)}>
                            撤回带入
                          </Button>
                        )
                      )}
                    </div>
                    <div className="meeting-candidates">
                      {kinds.map((key) =>
                        options[key].map((o) => (
                          <Checkbox
                            key={key + o.id}
                            checked={selected[key].includes(o.id)}
                            disabled={busy || draft[key].includes(o.id)}
                            onChange={(e) => toggle(key, o.id, e.target.checked)}
                          >
                            <span>{o.title}</span>
                            <small>
                              {o.source} #{o.id}
                              {draft[key].includes(o.id) ? " · 本场已选" : ""}
                            </small>
                          </Checkbox>
                        )),
                      )}
                    </div>
                    {!draft.id && added.tasks.length + added.items.length > 0 && (
                      <small>更改系列或日期会撤回带入的关联，本场手选内容保留。</small>
                    )}
                  </>
                ) : (
                  <small>上次没有未完成的关联待办或未结跟进。</small>
                )}
              </section>
            )
          )}
          {keys.map((k) => (
            <label key={k}>
              {fields[k]}
              <Input.TextArea
                aria-label={fields[k]}
                disabled={busy}
                rows={k === "minutes" ? 3 : 2}
                value={draft[k]}
                onChange={(e) => change({ ...draft, [k]: e.target.value })}
              />
            </label>
          ))}
          <Select
            aria-label="关联已有待办"
            disabled={busy}
            mode="multiple"
            placeholder="关联已有待办"
            value={selected.tasks}
            onChange={(ids) => pick("tasks", ids)}
            showSearch={{ optionFilterProp: "label" }}
            options={tasks.map((t) => ({ value: t.id, label: "#" + t.id + " " + t.title }))}
          />
          <Select
            aria-label="关联决策与跟进"
            disabled={busy}
            mode="multiple"
            placeholder="关联决策与跟进"
            value={selected.items}
            onChange={(ids) => pick("items", ids)}
            showSearch={{ optionFilterProp: "label" }}
            options={items
              .filter((i) => i.comparison == null || initial.items.includes(i.id))
              .map((i) => ({ value: i.id, label: i.title }))}
          />
          <small>同系列每天保留一份记录。仅本人可用，不发会议邀请。</small>
        </div>
      </Modal>
      {conflict && preview && (
        <Modal
          centered
          className="meeting-preview"
          open
          title="已有会议记录"
          cancelText="返回草稿"
          okText="补充已有会议"
          onCancel={() => view(false)}
          onOk={() => leave(() => edit(conflict))}
        >
          <strong>
            {conflict.series} · {conflict.day}
          </strong>
          {keys.map((k) => (
            <div key={k}>
              <b>{fields[k]}</b>
              <p>{conflict[k] || "未记录"}</p>
            </div>
          ))}
        </Modal>
      )}
    </>
  );
}
