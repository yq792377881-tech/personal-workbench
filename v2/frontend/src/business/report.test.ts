import { createHash, webcrypto } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { TextReader, Uint8ArrayWriter, ZipWriter } from "@zip.js/zip.js/lib/zip-core-native.js";
import { compareCells, preview, readReport, type Report } from "./report";

beforeAll(() => vi.stubGlobal("crypto", webcrypto));
afterAll(() => vi.unstubAllGlobals());

function csv(text: string, name = "月报.csv") {
  return readReport(new File([text], name));
}

async function workbook(entries: Record<string, string> = {}) {
  const zip = new ZipWriter(new Uint8ArrayWriter(), { useWebWorkers: false });
  const sheets = {
    "xl/workbook.xml": '<workbook xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>' +
      '<sheet name="十月" r:id="a"/><sheet name="十一月" r:id="b"/></sheets></workbook>',
    "xl/_rels/workbook.xml.rels": '<Relationships><Relationship Id="b" Target="/xl/worksheets/sheet4.xml"/>' +
      '<Relationship Id="a" Target="worksheets/sheet2.xml"/></Relationships>',
    "xl/styles.xml": '<styleSheet><cellXfs><xf numFmtId="0"/><xf numFmtId="14"/><xf numFmtId="9"/></cellXfs></styleSheet>',
    "xl/worksheets/sheet2.xml": '<worksheet><sheetData><row><c r="F18"><v>0</v></c></row></sheetData></worksheet>',
    "xl/worksheets/sheet4.xml": '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>' +
      '<row r="18"><c r="A18"><f>SUM(A1:A3)</f><v>42</v></c><c r="B18"><f>1+1</f></c>' +
      '<c r="C18" t="s"><v>0</v></c><c r="D18" s="1"><v>44000</v></c><c r="E18" s="2"><v>0.2</v></c>' +
      '<c r="F18" t="n"><v>-100.25</v></c><c r="G18" t="e"><v>#DIV/0!</v></c></row></sheetData></worksheet>',
    ...entries,
  };
  for (const [name, value] of Object.entries(sheets)) await zip.add(name, new TextReader(value));
  const buffer = new Uint8Array(await zip.close());
  return new File([buffer], "月度报表.xlsx");
}

const cell = (report: Report, address: string, sheet = "CSV") => ({ report, address, sheet });

describe("本地报表取数", () => {
  it("保留 UTF-8 BOM、引号转义、空行和多行字段对应的原坐标", async () => {
    const text = '\uFEFF"一,二","三""四"\r\n\r\n"文\n本",0,-250.28';
    const report = await csv(text);
    const result = compareCells(cell(report, "b3"), cell(report, "C3"));
    expect(result).toMatchObject({ previous: "0", current: "-250.28" });
    expect(result?.source).toContain(createHash("sha256").update(text).digest("hex"));
    expect(result?.source).toContain("基期 「CSV」!B3");
    expect(preview(cell(report, "A2")).error).toContain("空");
  });

  it("不同文件同一坐标可比较，同一文件同一位置禁止重复引用", async () => {
    const base = cell(await csv("0", "旧.csv"), "A1");
    const now = cell(await csv("999999999999.99", "新.csv"), "A1");
    const result = compareCells(base, now);
    expect(result?.current).toBe("999999999999.99");
    expect(result?.source).toContain("旧.csv");
    expect(result?.source).toContain("新.csv");
    expect(compareCells(base, cell(await csv("0", "副本.csv"), "a1"))).toBeUndefined();
  });

  it("不把空白、过高精度、过大金额、公式、百分比和科学记数法转成合法金额", async () => {
    const report = await csv("0, ,0.001,1000000000000,=3+2,25%,1e3,,-");
    for (const key of ["B1", "C1", "D1", "E1", "F1", "G1", "H1", "I1", "A0", "XFE1", "F1048577"]) {
      expect(preview(cell(report, key)).error).toBeTruthy();
      expect(compareCells(cell(report, "A1"), cell(report, key))).toBeUndefined();
    }
  });

  it("拒绝非法 CSV、非 UTF-8、损坏文件与错误类型", async () => {
    await expect(csv('1,"2')).rejects.toThrow("CSV");
    await expect(readReport(new File([new Uint8Array([255])], "bad.csv"))).rejects.toThrow("UTF-8");
    await expect(csv("1", "bad.xlsx")).rejects.toThrow("XLSX");
    await expect(csv("1", "bad.xlsm")).rejects.toThrow("XLSX");
    await expect(csv("")).rejects.toThrow("为空");
  });

  it("按工作表关联和坐标取值，跳过公式缓存、日期、文本、错误和百分比", async () => {
    const file = await workbook();
    const report = await readReport(file);
    const result = compareCells(cell(report, "F18", "十月"), cell(report, "F18", "十一月"));
    expect(result).toMatchObject({ previous: "0", current: "-100.25" });
    expect(result?.source).toContain("月度报表.xlsx");
    expect(result?.source).toContain("本期 「十一月」!F18");
    expect(result?.source).toContain(createHash("sha256").update(new Uint8Array(await file.arrayBuffer())).digest("hex"));
    for (const key of ["A18", "B18", "C18", "D18", "E18", "G18", "H18"]) {
      expect(preview(cell(report, key, "十一月")).error).toBeTruthy();
    }
  });

  it("拒绝含宏或 DTD 的文档", async () => {
    await expect(readReport(await workbook({ "xl/vbaProject.bin": "macro" }))).rejects.toThrow("宏");
    await expect(readReport(await workbook({ "xl/workbook.xml": "<!DOCTYPE workbook><workbook/>" }))).rejects.toThrow("XLSX");
  });

  it("限制文件、解压文档大小与单元格数量", async () => {
    await expect(csv("0".repeat(8 * 1024 * 1024 + 1))).rejects.toThrow("过大");
    await expect(csv("0\n".repeat(100001))).rejects.toThrow("过大");
    const large = await workbook({ "xl/worksheets/sheet4.xml": "0".repeat(6 * 1024 * 1024 + 1) });
    await expect(readReport(large)).rejects.toThrow("过大");
  });
});
