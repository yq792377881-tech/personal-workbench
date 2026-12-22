export interface Passage {
  path: string;
  heading: string;
  firstLine: number;
  text: string;
}

export function passages(path: string, body: string, limit = Infinity): Passage[] {
  const rows = body.replace(/^\uFEFF/, "").split(/\r\n?|\n/);
  const result: Passage[] = [];
  let heading = "";
  let first = 0;
  let fence = "";
  function end(index: number) {
    if (index > first) {
      result.push({ path, heading, firstLine: first + 1, text: rows.slice(first, index).join("\n") });
    }
    first = index;
  }
  for (const [i, line] of rows.entries()) {
    // A small file with many blank lines can still produce a very large index.
    // Return one extra row so the caller can reject the whole note.
    if (result.length > limit) return result;
    const marker = line.match(/^ {0,3}([~]{3,}|[\x60]{3,})/)?.[1];
    if (fence) {
      if (marker?.startsWith(fence)) fence = "";
    } else if (marker) {
      fence = marker;
    } else {
      const title = line.match(/^ {0,3}#{1,6}\s+(.+)$/);
      if (title) {
        end(i);
        heading = title[1].replace(/\s+#+$/, "").trim();
        first = i + 1;
      } else if (!line.trim()) {
        end(i);
        first = i + 1;
      }
    }
  }
  end(rows.length);
  return result;
}

export function findPassages(rows: Passage[], query: string) {
  const terms = query.trim().toLowerCase().split(/\s+/);
  if (!terms[0]) return rows;
  return rows.filter((p) => {
    const index = [p.path, p.heading, p.text].join("\n").toLowerCase();
    return terms.every((word) => index.includes(word));
  });
}

export interface NoteDraft {
  reference: string;
  fact: string;
}

export function excerpt(p: Passage, start = 0, end = p.text.length): NoteDraft | null {
  const raw = p.text.slice(start, end);
  const fact = raw.trim();
  if (!fact) return null;
  const before = p.text.slice(0, start + raw.indexOf(fact));
  const first = p.firstLine + before.split("\n").length - 1;
  const last = first + fact.split("\n").length - 1;
  const lines = first === last ? String(first) : first + "–" + last;
  // Wikilinks are relative to the root chosen by the user. Special characters
  // in headings and filenames can make wikilinks ambiguous, so keep a plain locator.
  const unsafe = /[\[\]|#^<>\r\n]/;
  const file = p.path.replace(/\.md$/i, "");
  const ref = unsafe.test(file + p.heading)
    ? [p.path, p.heading]
        .filter(Boolean)
        .join(" · ")
        .replace(/[\r\n]/g, " ")
        .replace(/[\[\]<>]/g, "\\$&")
    : "[[" + file + (p.heading ? "#" + p.heading : "") + "]]";
  return { fact, reference: ref + " · 第 " + lines + " 行" };
}

export function markdown(note: NoteDraft) {
  const escaped = note.fact.replace(/([\\\[\]<>!*_\x60])/g, "\\$1");
  return (
    escaped
      .split("\n")
      .map((line) => "> " + line)
      .join("\n") +
    "\n\n" +
    note.reference
  );
}

export interface Library {
  rows: Passage[];
  read: number;
  skipped: number;
  failures: string[];
}

export async function readNotes(files: File[], signal: AbortSignal): Promise<Library> {
  const library: Library = { rows: [], read: 0, skipped: 0, failures: [] };
  let used = 0;
  let attempted = 0;
  for (const file of files) {
    if (signal.aborted) break;
    const name = file.webkitRelativePath || file.name;
    const folders = name.split("/");
    if (!/\.(?:md|markdown)$/i.test(name) || folders.some((part) => part.startsWith("."))) {
      library.skipped++;
      continue;
    }
    const path = folders.length > 1 ? folders.slice(1).join("/") : name;
    if (file.size > 2 * 1024 * 1024 || used + file.size > 24 * 1024 * 1024 || attempted >= 2000) {
      library.failures.push(path + " · 超出本次读取限额");
      continue;
    }
    attempted++;
    used += file.size;
    try {
      const text = new TextDecoder("utf-8", { fatal: true }).decode(await file.arrayBuffer());
      if (signal.aborted) break;
      if (text.includes("\0")) throw new Error("Binary");
      const parts = passages(path, text, 50000 - library.rows.length);
      if (!parts.length) {
        library.failures.push(path + " · 没有可引用正文");
        continue;
      }
      if (library.rows.length + parts.length > 50000) {
        library.failures.push(path + " · 段落总数超过 5 万");
        continue;
      }
      for (const part of parts) library.rows.push(part);
      library.read++;
    } catch {
      library.failures.push(path + " · 无法读取，请检查文件权限和 UTF-8 编码");
    }
  }
  return library;
}
