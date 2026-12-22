import {AgentAction} from "../island/AgentAction";
import { Button, Input, Pagination, Alert } from "antd";
import { BookOpen, Copy, Files, FolderOpen, NotebookPen, Search } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { navigate } from "../router";
import { useWorkbench } from "../context";
import { EvidenceTools } from "./EvidenceTools";
import { SelectionTools } from "./SelectionTools";
import {
  excerpt,
  findPassages,
  markdown,
  readNotes,
  type Library,
  type Passage,
  type NoteDraft,
} from "./notes";
import "./knowledge.css";

let draft: NoteDraft | null = null;
export function getNoteDraft() {
  return draft;
}
export function clearNoteDraft() {
  draft = null;
}

const pageSize = 12;
export function KnowledgePanel() {
  const { message } = useWorkbench();
  const files = useRef<HTMLInputElement>(null);
  const folder = useRef<HTMLInputElement>(null);
  const controller = useRef<AbortController | null>(null);
  const preview = useRef<HTMLDivElement>(null);
  const [library, setLibrary] = useState<Library | null>(null);
  const [busy, setBusy] = useState(false);
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(1);
  const [active, setActive] = useState<Passage | null>(null);
  const [clip, setClip] = useState<NoteDraft | null>(null);
  const [selected, setSelected] = useState<NoteDraft[]>([]);
  const [manual, setManual] = useState(false);
  const matches = useMemo(() => findPassages(library?.rows ?? [], query), [query, library]);
  const visible = matches.slice((page - 1) * pageSize, page * pageSize);
  const current = active || visible[0];

  useEffect(() => {
    folder.current?.setAttribute("webkitdirectory", "");
    clearNoteDraft();
    return () => controller.current?.abort();
  }, []);

  function choose(row: Passage | null) {
    setActive(row);
    setClip(null);
    setManual(false);
  }

  function cite(row: Passage, quote: NoteDraft) {
    if (!library) return;
    setQuery("");
    setPage(Math.floor(library.rows.indexOf(row) / pageSize) + 1);
    setActive(row);
    setManual(false);
    setClip(quote);
    requestAnimationFrame(() => preview.current?.scrollIntoView?.({ block: "center" }));
  }

  function clear() {
    controller.current?.abort();
    setLibrary(null);
    setQuery("");
    setPage(1);
    setBusy(false);
    choose(null);
    setSelected([]);
    clearNoteDraft();
  }

  function review(note: NoteDraft) {
    draft = note;
    navigate("/review", { fromNote: 1 });
  }

  async function pick(input: HTMLInputElement) {
    const picked = Array.from(input.files ?? []);
    input.value = "";
    if (!picked.length) return;
    clear();
    const job = new AbortController();
    controller.current = job;
    setBusy(true);
    try {
      const result = await readNotes(picked, job.signal);
      if (!job.signal.aborted) setLibrary(result);
    } catch {
      if (!job.signal.aborted) message.error("读取失败，请重新选择笔记");
    } finally {
      if (!job.signal.aborted) setBusy(false);
    }
  }

  async function copy() {
    if (!clip) return;
    try {
      await navigator.clipboard.writeText(markdown(clip));
      message.success("已复制摘录及出处");
    } catch {
      setManual(true);
    }
  }

  return (
    <div className="kn-panel">
      <div className="journal-title">
        <div>
          <h1>笔记引用</h1>
          <p>从笔记中查找依据。可以引用一段，也可以跨笔记选材，一起提炼方法。</p>
        </div>
        <div className="kn-actions">
          <input
            hidden
            type="file"
            multiple
            accept=".md,.markdown"
            ref={files}
            onChange={(e) => void pick(e.target)}
          />
          <input hidden type="file" multiple ref={folder} onChange={(e) => void pick(e.target)} />
          <Button disabled={busy} icon={<Files size={15} />} onClick={() => files.current?.click()}>
            选择笔记
          </Button>
          <Button
            type="primary"
            disabled={busy}
            icon={<FolderOpen size={15} />}
            onClick={() => folder.current?.click()}
          >
            选择文件夹
          </Button>
        </div>
      </div>
      <div className="kn-info">
        <span role="status">
          {busy
            ? "正在本地读取…"
            : library
              ? "本次读取 " +
                library.read +
                " 份笔记 · " +
                library.rows.length +
                " 段正文 · 跳过 " +
                library.skipped +
                " 个隐藏或非 Markdown 文件"
              : "仅在当前页面读取，离开后清空索引。原库不上传、不改写。"}
        </span>
        {(busy || library) && (
          <Button type="link" onClick={clear}>
            {busy ? "取消读取" : "清空本次笔记"}
          </Button>
        )}
      </div>
      {!library && !busy && (
        <div className="kn-start">
          <BookOpen size={38} strokeWidth={1.5} />
          <h2>先选择要查阅的笔记</h2>
          <p>可以多选 Markdown 文件，或选择 Obsidian 库的根目录，保留笔记的相对路径。</p>
          <small>
            支持 UTF-8 编码的 .md 和 .markdown。单份不超过 2 MB，一次最多 2,000 份、24 MB、5
            万段。新选择会替换当前内容。
          </small>
        </div>
      )}
      {!!library?.failures.length && (
        <details className="kn-errors">
          <summary>{library.failures.length} 份文件未读取，查看原因</summary>
          {library.failures.map((reason, i) => (
            <p key={i}>{reason}</p>
          ))}
        </details>
      )}
      {!!library && library.rows.length === 0 && (
        <Alert type="warning" title="没有可引用的正文，请重新选择 Markdown 笔记。" />
      )}
      {!!library?.rows.length && <EvidenceTools rows={library.rows} current={current} cite={cite} />}
      {!!library?.rows.length && (
        <section className="kn-grid">
          <aside>
            <Input
              prefix={<Search size={16} />}
              aria-label="检索笔记"
              placeholder="搜索路径、标题或正文"
              value={query}
              allowClear
              onChange={(e) => {
                setQuery(e.target.value);
                setPage(1);
                choose(null);
              }}
            />
            <small>{matches.length} 个段落　多个关键词用空格分隔</small>
            <div className="kn-list" key={query + "-" + page}>
              {visible.map((row, i) => (
                <button key={i} type="button" aria-pressed={current === row} onClick={() => choose(row)}>
                  <strong>{row.path}</strong>
                  <small>
                    {row.heading || "正文"} · 第 {row.firstLine} 行
                  </small>
                  <span>{row.text.slice(0, 90)}</span>
                </button>
              ))}
            </div>
            {matches.length > pageSize && (
              <Pagination
                simple={{ readOnly: true }}
                size="small"
                current={page}
                total={matches.length}
                pageSize={pageSize}
                showSizeChanger={false}
                onChange={(value) => {
                  setPage(value);
                  choose(null);
                }}
              />
            )}
          </aside>
          <article>
            {current ? (
              <>
                <small>{current.path}</small>
                <h2>{current.heading || "笔记正文"}</h2>
                <p>从第 {current.firstLine} 行开始。直接划选原文，或选取整段。</p>
                <textarea
                  aria-label="笔记原文"
                  key={page + "-" + query + "-" + visible.indexOf(current)}
                  readOnly
                  spellCheck={false}
                  value={current.text}
                  onSelect={(e) => {
                    const { selectionStart, selectionEnd } = e.currentTarget;
                    setManual(false);
                    setClip(excerpt(current, selectionStart, selectionEnd));
                  }}
                />
                <div className="kn-actions">
                  <Button
                    onClick={() => {
                      setManual(false);
                      setClip(excerpt(current));
                    }}
                  >
                    选取整段
                  </Button>
                  <AgentAction label="Agent 提炼方法" disabled={!clip} request={()=>({kind:"review",title:"从摘录提炼方法",text:clip?markdown(clip):""})}/>
                  <Button disabled={!clip} onClick={copy} icon={<Copy size={15} />}>
                    复制 Markdown
                  </Button>
                  <Button
                    disabled={!clip}
                    type="primary"
                    onClick={() => clip && review(clip)}
                    icon={<NotebookPen size={15} />}
                  >
                    {selected.length ? "仅带入当前摘录" : "带入复盘"}
                  </Button>
                </div>
                {clip && (
                  <div className="kn-quote" ref={preview}>
                    <strong>{clip.reference}</strong>
                    <p>{clip.fact}</p>
                    <small>带入后仍是草稿。仅当你保存私人复盘时，以上摘录与出处才会随复盘保存。</small>
                  </div>
                )}
                {manual && clip && (
                  <label>
                    剪贴板不可用，请手动复制
                    <textarea readOnly onFocus={(e) => e.currentTarget.select()} value={markdown(clip)} />
                  </label>
                )}
              </>
            ) : (
              <p>没有符合条件的段落。可减少关键词，或选择其他笔记。</p>
            )}
            <SelectionTools
              current={current}
              clip={clip}
              selected={selected}
              change={setSelected}
              review={review}
            />
          </article>
        </section>
      )}
    </div>
  );
}
