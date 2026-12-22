import { Alert, Button, Input, Modal, Select, type InputRef } from "antd";
import { Plus } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { api, useApi } from "../api";
import { useWorkbench } from "../context";
import { MATTER_STATUS_LABELS } from "../labels";
import type { Matter } from "../types";
import "./matterPicker.css";

interface Common {
  id?: string;
  disabled?: boolean;
  placeholder?: string;
  "aria-label"?: string;
  "aria-describedby"?: string;
  compact?: boolean;
  onCreated?: (matter: Matter) => void;
}

interface Single extends Common {
  matters?: Matter[];
  value?: number | null;
  onChange?: (value: number | undefined) => void;
}

interface Multiple extends Common {
  matters: Matter[];
  value?: number[];
  onChange?: (value: number[]) => void;
}

export function MatterPicker(props: Single) {
  return <Picker {...props} multiple={false} />;
}

export function MatterMultiPicker(props: Multiple) {
  return <Picker {...props} multiple />;
}

function nameKey(name: string) {
  return name.trim().normalize("NFKC").toLowerCase();
}

function matterLabel(m: Matter) {
  const suffix = m.status === "done" || m.status === "parked" ? " · " + MATTER_STATUS_LABELS[m.status] : "";
  return "#" + m.number + " " + m.title + suffix;
}

function Picker(props: (Single & { multiple: false }) | (Multiple & { multiple: true })) {
  const { matters, compact, disabled, multiple } = props;
  const { message, refresh } = useWorkbench();
  const list = useApi(() => (matters ? Promise.resolve(null) : api.matters.list("all")), [!!matters]);
  const [added, setAdded] = useState<Matter[]>([]);
  const [search, setSearch] = useState("");
  const [title, setTitle] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const submitting = useRef(false);
  const input = useRef<InputRef>(null);
  const rows = matters ?? list.data?.results;
  // 在刷新完成前先显示刚创建的领域，不让下拉框短暂回退为裸编号。
  useEffect(() => {
    if (rows && added.some((item) => rows.some((m) => m.id === item.id)))
      setAdded(added.filter((item) => !rows.some((m) => m.id === item.id)));
  }, [rows, added]);
  const options = [...added.filter((item) => !rows?.some((m) => m.id === item.id)), ...(rows ?? [])];
  const full = multiple && (props.value?.length ?? 0) >= 100;
  const query = search.trim();
  const name = title?.trim() ?? "";
  const duplicates = name ? options.filter((m) => nameKey(m.title) === nameKey(name)) : [];
  const canCreate = !disabled && !full && !!rows;
  const tooLong = name.length > 200;

  function start() {
    setTitle(query);
    setSearch("");
    setError("");
  }
  function choose(matter: Matter) {
    if (props.multiple) props.onChange?.([...new Set([...(props.value ?? []), matter.id])]);
    else props.onChange?.(matter.id);
    setTitle(null);
  }
  async function save() {
    if (!canCreate || !name || tooLong || submitting.current || duplicates.length) return;
    submitting.current = true;
    setSaving(true);
    setError("");
    try {
      const result = await api.matters.create({ title: name, status: "active" });
      setAdded((old) => [result, ...old]);
      props.onCreated?.(result);
      choose(result);
      message.success("已创建并选中领域 #" + result.number);
      refresh();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "无法创建领域，请检查后重试。");
    } finally {
      submitting.current = false;
      setSaving(false);
    }
  }

  return (
    <div className={"matter-picker" + (compact ? " matter-compact" : "")}>
      <Select<number | string | (number | string)[]>
        id={props.id}
        aria-label={props["aria-label"] ?? (multiple ? "关联领域" : "所属领域")}
        aria-describedby={props["aria-describedby"]}
        mode={multiple ? "multiple" : undefined}
        maxCount={multiple ? 100 : undefined}
        value={props.value ?? (multiple ? [] : undefined)}
        placeholder={props.placeholder ?? (multiple ? "可关联多个领域" : "搜索或选择领域")}
        disabled={disabled || !rows}
        loading={!rows && !list.error}
        showSearch={{ searchValue: search, onSearch: setSearch, optionFilterProp: "label" }}
        onOpenChange={(open) => {
          if (!open) setSearch("");
        }}
        allowClear
        options={[
          ...options.map((m) => ({ value: m.id, label: matterLabel(m) })),
          ...(canCreate && query ? [{ value: "create", label: "＋ 新建「" + query + "」" }] : []),
        ]}
        notFoundContent={rows?.length ? "未找到领域" : "还没有领域，可点右侧新建"}
        onChange={(next) => {
          if (next === "create" || (Array.isArray(next) && next.includes("create"))) {
            start();
            return;
          }
          setSearch("");
          if (props.multiple)
            props.onChange?.(Array.isArray(next) ? next.filter((v) => typeof v === "number") : []);
          else props.onChange?.(typeof next === "number" ? next : undefined);
        }}
      />
      {!rows && list.error ? (
        <Button onClick={refresh} title={list.error}>
          重试
        </Button>
      ) : (
        <Button
          aria-label="新建工作领域"
          title={full ? "最多可关联 100 个领域" : "新建工作领域"}
          icon={<Plus size={15} />}
          disabled={!canCreate}
          onMouseDown={(e) => e.preventDefault()}
          onClick={start}
        >
          {compact ? null : "新建"}
        </Button>
      )}
      <Modal
        open={title !== null}
        title="新建工作领域"
        centered
        width={420}
        afterOpenChange={(open) => {
          if (open) input.current?.focus({ cursor: "end" });
        }}
        destroyOnHidden
        onCancel={() => {
          if (!saving) setTitle(null);
        }}
        mask={{ closable: false }}
        keyboard={!saving}
        closable={!saving}
        cancelText="取消"
        cancelButtonProps={{ disabled: saving }}
        okText="创建并选中"
        okButtonProps={{ disabled: !canCreate || !name || tooLong || !!duplicates.length }}
        confirmLoading={saving}
        onOk={() => void save()}
      >
        <div className="matter-create-fields">
          <Input
            aria-label="领域名称"
            ref={input}
            placeholder="领域名称，例如培训管理"
            value={title ?? ""}
            disabled={saving}
            onChange={(e) => {
              setTitle(e.target.value);
              setError("");
            }}
            onPressEnter={(e) => {
              e.stopPropagation();
              if (e.nativeEvent.isComposing || e.keyCode === 229) return;
              e.preventDefault();
              void save();
            }}
          />
          <small>创建后会直接选中。即使取消当前记录，新领域也会保留。</small>
          {tooLong && <small role="alert">请把名称缩短到 200 个字符以内。</small>}
          {!!duplicates.length && (
            <div className="matter-matches">
              <small>已有同名领域。请按编号选择，或修改名称。</small>
              {duplicates.map((m) => (
                <button key={m.id} type="button" disabled={saving} onClick={() => choose(m)}>
                  选用 {matterLabel(m)}
                </button>
              ))}
            </div>
          )}
          {error && <Alert type="error" title={error} description="请核对名称后重试。" />}
        </div>
      </Modal>
    </div>
  );
}
