import { describe, expect, it } from "vitest";
import { passages, findPassages, excerpt, readNotes, markdown } from "./notes";

describe("本地 Markdown 摘录", () => {
  it("按标题及空行划段，多关键字可跨路径、标题和正文", () => {
    const rows = passages(
      "经营/月度.MD",
      "\uFEFF# 复核\r\n\r\n本期 12%\r\n口径待核\r\n\r\n## 范围\r\n核对新增项",
    );
    expect(rows.map((p) => p.firstLine)).toEqual([3, 7]);
    expect(findPassages(rows, "范围 经营 新增")).toEqual([rows[1]]);
    expect(excerpt(rows[0])).toEqual({
      reference: "[[经营/月度#复核]] · 第 3–4 行",
      fact: "本期 12%\n口径待核",
    });
    expect(excerpt(rows[0], 6, rows[0].text.length)).toEqual({
      reference: "[[经营/月度#复核]] · 第 4 行",
      fact: "口径待核",
    });
  });
  it("保留代码块内的标题符号，空选区不给出摘录", () => {
    const [p] = passages("Case.md", "# 父标题\n~~~\n# 注释\n\n~~~");
    expect(p.heading).toBe("父标题");
    expect(excerpt(p, 1, 1)).toBeNull();
    expect(findPassages([p], "case 注释")).toEqual([p]);
  });
  it("复制引用时将富文本转为安全的纯文本引用", () => {
    const [p] = passages("x#y.md", "![图片](a)\n<script>");
    const d = excerpt(p)!;
    expect(d.reference).toEqual("x#y.md · 第 1–2 行");
    expect(markdown(d)).toEqual("> \\!\\[图片\\](a)\n> \\<script\\>\n\nx#y.md · 第 1–2 行");
  });
  it("跳过隐藏目录、其他格式、超限或编码异常的文件", async () => {
    const testFile = (path: string, content: Uint8Array<ArrayBuffer>) =>
      Object.assign(new File([content], path), {
        webkitRelativePath: path,
        arrayBuffer: async () => content.buffer,
      });
    const text = new TextEncoder().encode("正常");
    const files = [
      testFile("库/工作/正常.md", text),
      testFile("库/.obsidian/留空.md", text),
      testFile("空.pdf", text),
      testFile("超限.md", new Uint8Array(3 * 1024 * 1024)),
      testFile("乱码.md", new Uint8Array([255])),
    ];
    const r = await readNotes(files, new AbortController().signal);
    expect(r.read).toBe(1);
    expect(r.rows[0].path).toBe("工作/正常.md");
    expect(r.skipped).toBe(2);
    expect(r.failures).toHaveLength(2);
  });
  it("段落超限时保留其他笔记，取消读取时不再追加", async () => {
    const note = (path: string, text: string) =>
      Object.assign(new File([text], path), {
        arrayBuffer: async () => new TextEncoder().encode(text).buffer,
      });
    const files = [note("A.md", "正文"), note("B.md", "x\n\n".repeat(50000))];
    const job = new AbortController();
    const result = await readNotes(files, job.signal);
    expect(result.rows.map((p) => p.path)).toEqual(["A.md"]);
    expect(result.failures).toEqual(["B.md · 段落总数超过 5 万"]);
    const pending = readNotes(files, job.signal);
    job.abort();
    expect((await pending).rows).toHaveLength(0);
  });
});
