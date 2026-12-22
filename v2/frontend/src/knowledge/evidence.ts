import { excerpt, type Passage } from "./notes";

export type Evidence = { row: Passage; start: number; end: number; score: number };
export type Pair = { left: Passage; right: Passage; equal: boolean; score: number };

function normalize(text: string) {
  return text.normalize("NFKC").toLowerCase();
}

// 中文问题拆成相邻字对，保留数字和英文词。仅用于检索，展示和引用始终从原文切片。
function terms(question: string) {
  const parts = normalize(question).replace(
    /请问|怎样|如何|怎么|为什么|什么时候|什么|哪些|能否|是否|应该|需要|可以|有没有/g,
    " ",
  );
  const keys = new Set<string>();
  for (const word of parts.match(/[\p{Script=Han}]+|[a-z]+|\d+(?:\.\d+)?/gu) ?? []) {
    if (/^[a-z\d]/.test(word)) {
      if (word.length > 1 || /^\d/.test(word)) keys.add(word);
    } else {
      const chars = Array.from(word);
      for (let i = 1; i < chars.length; i++) keys.add(chars[i - 1] + chars[i]);
    }
  }
  return [...keys];
}

export function evidenceFor(rows: Passage[], question: string) {
  const keys = terms(question);
  if (!keys.length) return [];
  const han = keys.filter((k) => !/^[a-z\d]/.test(k));
  const other = keys.filter((k) => /^[a-z\d]/.test(k));
  function score(text: string) {
    const body = normalize(text);
    let matches = 0;
    if (other.length) {
      const words = new Set(body.match(/[a-z]+|\d+(?:\.\d+)?/g) ?? []);
      for (const key of other) {
        if (words.has(key)) matches++;
        else if (/^\d/.test(key)) return 0;
      }
    }
    for (const key of han) if (body.includes(key)) matches++;
    if (matches < Math.min(keys.length, 2) || matches / keys.length < 0.5) return 0;
    return matches;
  }
  const hits: Evidence[] = [];
  for (const row of rows) {
    // 只在正文找依据，文件名和标题命中不能代替原句。
    const coverage = score(row.text);
    if (!coverage) continue;
    let best: Evidence | undefined;
    for (const match of row.text.matchAll(/[^。！？!?\n]+[。！？!?]*[”’」』]?/gu)) {
      const value = score(match[0]);
      if (value && (!best || value > best.score))
        best = { row, start: match.index, end: match.index + match[0].length, score: value };
      if (value === coverage) break;
    }
    // 多行方法步骤若仅在整段中同时出现，保留完整上下文。
    if (!best || best.score < coverage) best = { row, start: 0, end: row.text.length, score: coverage };
    hits.push(best);
  }
  return hits
    .sort((a, b) => b.score - a.score)
    .slice(0, 8)
    .map((hit) => ({
      ...hit,
      quote: excerpt(hit.row, hit.start, hit.end)!,
    }));
}

function plain(value: string) {
  return normalize(value).replace(/[\p{P}\p{Z}\s]+/gu, "");
}

// 相邻字对的多重集合重合度只衡量措辞相近程度，数字与否定词仍需人工对照。
function overlap(a: string, b: string) {
  if (Math.min(a.length, b.length) < 6 || Math.min(a.length, b.length) < Math.max(a.length, b.length) * 0.6)
    return 0;
  const counts = new Map<string, number>();
  for (let i = 1; i < a.length; i++) {
    const key = a.slice(i - 1, i + 1);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  let shared = 0;
  for (let i = 1; i < b.length; i++) {
    const key = b.slice(i - 1, i + 1);
    const remaining = counts.get(key) ?? 0;
    if (remaining) {
      counts.set(key, remaining - 1);
      shared++;
    }
  }
  return (2 * shared) / (a.length + b.length - 2);
}

export function comparePassages(rows: Passage[], focus?: Passage) {
  const result: Pair[] = [];
  const exact = new Map<string, Passage>();
  const anchors = new Map<string, { row: Passage; content: string }>();
  const selected = focus ? plain(focus.text) : "";
  const selectedText = focus?.text.trim();
  for (const row of rows) {
    if (row === focus) continue;
    const raw = row.text.trim();
    const same = focus ? (selectedText === raw ? focus : null) : exact.get(raw);
    if (same) {
      result.push({ left: same, right: row, equal: true, score: 1 });
      continue;
    }
    if (!focus) exact.set(raw, row);
    const content = plain(raw);
    if (content.length < 6) continue;
    let match: Pair | undefined;
    function consider(left: Passage, previous: string) {
      const score = overlap(previous, content);
      if (score >= 0.68 && score > (match?.score ?? 0)) match = { left, right: row, equal: false, score };
    }
    if (focus) consider(focus, selected);
    else {
      // 全库先按段首和段尾筛出候选，避免对五万段两两比较。指定段落时逐一比较。
      const candidates = new Set<Passage>();
      for (const key of ["a" + content.slice(0, 4), "b" + content.slice(-4)]) {
        const previous = anchors.get(key);
        if (previous && !candidates.has(previous.row)) {
          candidates.add(previous.row);
          consider(previous.row, previous.content);
        }
        anchors.set(key, { row, content });
      }
    }
    if (match) result.push(match);
  }
  return result.sort((a, b) => Number(b.equal) - Number(a.equal) || b.score - a.score);
}
