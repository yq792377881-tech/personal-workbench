import type { FileEntry } from "@zip.js/zip.js/lib/zip-core-native.js";

const MB = 1024 * 1024;
const MAX_CELLS = 100_000;
const TOO_LARGE = "报表过大。请只保留所需工作表，或另存为 UTF-8 CSV。";
const BAD_XLSX = "无法识别工作表结构。请重新导出为未加密的 XLSX。";
const BAD_CSV = "请使用 UTF-8 编码、逗号分隔且引号成对的 CSV。";

type Cell = { amount: string; error?: never } | { amount?: never; error: string };
type Sheet = Map<string, Cell>;
type Sheets = Map<string, Sheet>;
export type Report = { name: string; hash: string; sheets: Sheets };
export type Selection = { report: Report; sheet: string; address: string };

class ReportError extends Error {}

function asAmount(value: string): Cell {
  const raw = value.trim();
  if (!raw) return { error: "单元格为空，请核对位置。" };
  if (!/^-?\d+(?:\.\d{1,2})?$/.test(raw)) return { error: "只接受以元为单位的数值，最多两位小数。" };
  const amount = raw.replace(/^(-?)0+(?=\d)/, "$1");
  if (amount.split(".")[0].replace("-", "").length > 12) return { error: "金额整数部分不能超过 12 位。" };
  return { amount };
}

function validAddress(address: string): boolean {
  const match = /^([A-Z]{1,3})([1-9]\d{0,6})$/.exec(address);
  return !!match && (match[1].length < 3 || match[1] <= "XFD") && Number(match[2]) <= 1048576;
}

export function preview({ report, sheet, address }: Selection): Cell {
  const ref = address.trim().toUpperCase();
  if (!validAddress(ref)) return { error: "请输入单元格坐标，例如 F18。" };
  return report.sheets.get(sheet)?.get(ref) ?? { error: "单元格为空或不存在，请核对位置。" };
}

export function compareCells(base: Selection, now: Selection) {
  const previous = preview(base).amount;
  const current = preview(now).amount;
  if (previous === undefined || current === undefined) return;
  const ref = ({ sheet, address }: Selection) => "「" + sheet + "」!" + address.trim().toUpperCase();
  const file = ({ report }: Selection) => report.name + " · SHA-256 " + report.hash;
  if (base.report.hash === now.report.hash && ref(base) === ref(now)) return;
  const source = base.report === now.report
    ? file(base) + "\n基期 " + ref(base) + " · 本期 " + ref(now)
    : "基期 " + ref(base) + " · " + file(base) + "\n本期 " + ref(now) + " · " + file(now);
  return { previous, current, source };
}

function columnName(value: number): string {
  let name = "";
  while (value) {
    value--;
    name = String.fromCharCode(65 + value % 26) + name;
    value = Math.floor(value / 26);
  }
  return name;
}

function readCsv(data: ArrayBuffer): Sheets {
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(data);
  } catch {
    throw new ReportError(BAD_CSV);
  }
  if (!text.trim() || text.includes("\0")) throw new ReportError(BAD_CSV);
  const sheet: Sheet = new Map();
  // Keep empty fields and logical rows. Quoted newlines belong to a single field.
  const field = /(?:"((?:[^"]|"")*)"|([^",\r\n]*))(,|\r\n?|\n|$)/y;
  let row = 1, col = 1, count = 0;
  while (field.lastIndex < text.length) {
    const m = field.exec(text);
    if (!m) throw new ReportError(BAD_CSV);
    if (++count > MAX_CELLS || col > 16384) throw new ReportError(TOO_LARGE);
    const value = m[1] === undefined ? m[2] : m[1].replace(/""/g, '"');
    if (value.trim()) sheet.set(columnName(col) + row, asAmount(value));
    if (m[3] === ",") col++;
    else { row++; col = 1; }
  }
  return new Map([["CSV", sheet]]);
}

const tags = (parent: Document | Element, name: string) => parent.getElementsByTagNameNS("*", name);

function numericStyles(styles?: Document): boolean[] {
  if (!styles) return [true];
  const custom = new Map<string, string>();
  for (const fmt of tags(styles, "numFmt")) {
    custom.set(fmt.getAttribute("numFmtId") ?? "", fmt.getAttribute("formatCode") ?? "");
  }
  const formats = tags(styles, "cellXfs")[0];
  if (!formats) return [true];
  return Array.from(tags(formats, "xf"), (xf) => {
    const id = xf.getAttribute("numFmtId") ?? "0";
    const code = custom.get(id);
    if (code === undefined) return /^(?:[0-4]|3[7-9]|40|41|43)$/.test(id);
    // Keep only ordinary decimal masks. Dates, percentages, scaled and unknown units are unsafe.
    const mask = code.replace(/\[(Red|Black|Blue|Green)\]/gi, "");
    return /[0#]/.test(mask) && /^[0#.,;?()_* +\-@"¥￥元]+$/.test(mask) && !/,(?![0#])/.test(mask);
  });
}

async function readXlsx(data: ArrayBuffer): Promise<Sheets> {
  const { ZipReader, Uint8ArrayReader } = await import("@zip.js/zip.js/lib/zip-core-native.js");
  const zip = new ZipReader(new Uint8ArrayReader(new Uint8Array(data)), {
    useWebWorkers: false, checkSignature: true, checkOverlappingEntry: true,
  });
  const entries = new Map<string, FileEntry>();
  let total = 0, actual = 0, cells = 0, count = 0;
  async function xml(name: string): Promise<Document> {
    const entry = entries.get(name);
    if (!entry) throw new ReportError(BAD_XLSX);
    if (entry.uncompressedSize > 6 * MB) throw new ReportError(TOO_LARGE);
    const decoder = new TextDecoder("utf-8", { fatal: true });
    let text = "", size = 0;
    await entry.getData(new WritableStream<Uint8Array>({
      write(chunk) {
        actual += chunk.byteLength;
        size += chunk.byteLength;
        if (actual > 24 * MB || size > 6 * MB || size > entry!.uncompressedSize) throw new ReportError(TOO_LARGE);
        text += decoder.decode(chunk, { stream: true });
      },
    }));
    text += decoder.decode();
    if (size !== entry.uncompressedSize || /<!DOCTYPE|<!ENTITY/i.test(text)) throw new ReportError(BAD_XLSX);
    const doc = new DOMParser().parseFromString(text, "application/xml");
    if (tags(doc, "parsererror").length) throw new ReportError(BAD_XLSX);
    return doc;
  }
  try {
    for await (const entry of zip.getEntriesGenerator()) {
      total += entry.uncompressedSize;
      if (++count > 512 || total > 24 * MB) throw new ReportError(TOO_LARGE);
      if (entry.directory) continue;
      if (entry.encrypted || /vbaProject\.bin$/i.test(entry.filename) || entries.has(entry.filename)) {
        throw new ReportError("请使用不含宏、未加密且无重复条目的 XLSX。");
      }
      entries.set(entry.filename, entry);
    }
    const workbook = await xml("xl/workbook.xml");
    const rels = await xml("xl/_rels/workbook.xml.rels");
    const styles = numericStyles(entries.has("xl/styles.xml") ? await xml("xl/styles.xml") : undefined);
    const paths = new Map<string, string>();
    for (const rel of tags(rels, "Relationship")) {
      const target = rel.getAttribute("Target") ?? "";
      const id = rel.getAttribute("Id") ?? "";
      if (rel.getAttribute("TargetMode") === "External" || !/^(?:\/xl\/)?worksheets\/[\w.-]+\.xml$/.test(target)) continue;
      if (!id || paths.has(id)) throw new ReportError(BAD_XLSX);
      paths.set(id, target.startsWith("/") ? target.slice(1) : "xl/" + target);
    }
    const sheets: Sheets = new Map();
    for (const tab of tags(workbook, "sheet")) {
      const name = tab.getAttribute("name");
      const id = Array.from(tab.attributes).find((a) => a.localName === "id")?.value;
      const path = paths.get(id ?? "");
      if (!path) continue;
      if (!name || sheets.has(name)) throw new ReportError(BAD_XLSX);
      const sheet: Sheet = new Map();
      const contents = tags(await xml(path), "sheetData")[0];
      if (!contents) throw new ReportError(BAD_XLSX);
      for (const c of tags(contents, "c")) {
        if (++cells > MAX_CELLS) throw new ReportError(TOO_LARGE);
        const address = c.getAttribute("r") ?? "";
        if (!validAddress(address) || sheet.has(address)) throw new ReportError(BAD_XLSX);
        if (tags(c, "f").length) {
          sheet.set(address, { error: "公式缓存可能过期。请核实结果并在副本中粘贴为值。" });
        } else if ((c.getAttribute("t") ?? "n") !== "n" || !styles[Number(c.getAttribute("s"))]) {
          sheet.set(address, { error: "请选择普通数值，排除文本、日期、百分比和未知格式。" });
        } else {
          sheet.set(address, asAmount(tags(c, "v")[0]?.textContent ?? ""));
        }
      }
      sheets.set(name, sheet);
    }
    if (!sheets.size) throw new ReportError(BAD_XLSX);
    return sheets;
  } catch (error) {
    if (error instanceof ReportError) throw error;
    throw new ReportError(BAD_XLSX);
  } finally {
    await zip.close();
  }
}

export async function readReport(file: File): Promise<Report> {
  if (!/\.(xlsx|csv)$/i.test(file.name)) throw new ReportError("请选择 XLSX 或 UTF-8 CSV 文件。");
  if (file.size > 8 * MB) throw new ReportError(TOO_LARGE);
  if (!file.size) throw new ReportError("文件为空，请重新选择。");
  if (!crypto.subtle) throw new ReportError("无法计算文件指纹，请在本机地址打开工作台。");
  const bytes = await file.arrayBuffer();
  const hash = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)))
    .map((n) => n.toString(16).padStart(2, "0")).join("");
  const sheets = /\.csv$/i.test(file.name) ? readCsv(bytes) : await readXlsx(bytes);
  return { name: file.name.replace(/[\r\n\t]/g, " "), hash, sheets };
}
