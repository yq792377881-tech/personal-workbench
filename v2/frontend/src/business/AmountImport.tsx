import { Alert, Button, Checkbox, Input, Modal, Select, Typography } from "antd";
import { FileSpreadsheet } from "lucide-react";
import { useLayoutEffect, useRef, useState } from "react";
import { compareCells, preview, readReport, type Report, type Selection } from "./report";

type Props = { onUse: (values: { current: string; previous: string; source: string }) => void };

function ReportPicker({ label, onChange }: { label: string; onChange: (report?: Report) => void }) {
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");
  const sequence = useRef(0);
  const receive = useRef(onChange);
  // The user may switch between one and two files while a read is pending.
  useLayoutEffect(() => { receive.current = onChange; }, [onChange]);
  useLayoutEffect(() => () => { sequence.current++; }, []);

  async function select(file: File) {
    const request = ++sequence.current;
    onChange();
    setError("");
    setStatus("正在本机读取…");
    try {
      const report = await readReport(file);
      if (request !== sequence.current) return;
      setStatus("SHA-256 " + report.hash.slice(0, 12) + "…");
      receive.current(report);
    } catch (e) {
      if (request !== sequence.current) return;
      setStatus("");
      setError(e instanceof Error && !(e instanceof DOMException) ? e.message : "读取失败，请检查文件。");
    }
  }

  return (
    <div style={{ marginBlock: 12 }}>
      <label>
        <strong>{label}</strong>
        <input
          aria-label={label}
          type="file"
          accept=".csv,.xlsx"
          style={{ display: "block", width: "100%", marginBlock: 6 }}
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) void select(file);
            else {
              sequence.current++;
              setStatus("");
              setError("");
              onChange();
            }
          }}
        />
      </label>
      <div role="status">
        {status && <Typography.Text type="secondary">{status}</Typography.Text>}
        {error && <Typography.Text type="danger">{error}</Typography.Text>}
      </div>
    </div>
  );
}

function CellPicker({ label, value, onChange }: {
  label: string;
  value?: Selection;
  onChange: (selection: Selection) => void;
}) {
  if (!value) return <div />;
  const found = value.address ? preview(value) : undefined;
  return (
    <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr)", gap: 8, marginBlock: 14, alignContent: "start" }}>
      <strong>{label}</strong>
      <Select
        aria-label={label + "工作表"}
        value={value.sheet}
        options={Array.from(value.report.sheets.keys(), (sheet) => ({ value: sheet, label: sheet }))}
        onChange={(sheet) => onChange({ ...value, sheet })}
      />
      <Input
        aria-label={label + "单元格"}
        placeholder="输入坐标，如 F18"
        value={value.address}
        maxLength={10}
        onChange={(e) => onChange({ ...value, address: e.target.value.trim().toUpperCase() })}
        onPressEnter={(e) => e.preventDefault()}
      />
      <div role="status">
        {found?.error && <Typography.Text type="danger">{found.error}</Typography.Text>}
        {found?.amount !== undefined && <strong>{found.amount} 元</strong>}
      </div>
    </div>
  );
}

function firstSheet(report?: Report): Selection | undefined {
  return report && { report, sheet: report.sheets.keys().next().value!, address: "" };
}

function ImportDialog({ onUse, close }: Props & { close: () => void }) {
  const [separate, setSeparate] = useState(false);
  const [base, setBase] = useState<Selection>();
  const [now, setNow] = useState<Selection>();
  const values = base && now && compareCells(base, now);
  const identical = base && now && preview(base).amount !== undefined && preview(now).amount !== undefined && !values;
  return (
    <Modal
      open
      title="从报表取数"
      okText="带入比较"
      cancelText="取消"
      okButtonProps={{ disabled: !values }}
      onCancel={close}
      onOk={() => {
        if (!values) return;
        onUse(values);
        close();
      }}
    >
      <Typography.Paragraph type="secondary">
        在本机读取 XLSX 或 UTF-8 CSV，每份最多 8 MB。原文件不会上传或改写。
      </Typography.Paragraph>
      <Checkbox
        checked={separate}
        onChange={(event) => {
          setSeparate(event.target.checked);
          setNow(event.target.checked ? undefined : firstSheet(base?.report));
        }}
      >
        两期使用不同文件
      </Checkbox>
      <div className={separate ? "form-pair" : undefined}>
        <ReportPicker
          label={separate ? "基期报表" : "选择报表"}
          onChange={(report) => {
            setBase(firstSheet(report));
            if (!separate) setNow(firstSheet(report));
          }}
        />
        {separate && <ReportPicker label="本期报表" onChange={(report) => setNow(firstSheet(report))} />}
      </div>
      <div className="form-pair">
        <CellPicker label="基期" value={base} onChange={setBase} />
        <CellPicker label="本期" value={now} onChange={setNow} />
      </div>
      {identical && <Alert type="warning" title="两期指向同一单元格，请核对报表和位置。" />}
      <Typography.Text type="secondary">
        请核对期间和单位（元）。带入会替换两期原值与来源，保存比较时一并记录文件指纹和位置。
      </Typography.Text>
    </Modal>
  );
}

export function AmountImport({ onUse }: Props) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button icon={<FileSpreadsheet size={16} />} onClick={() => setOpen(true)}>从报表取数</Button>
      {open && <ImportDialog onUse={onUse} close={() => setOpen(false)} />}
    </>
  );
}
