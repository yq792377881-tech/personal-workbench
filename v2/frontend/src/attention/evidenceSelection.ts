type Row = { clue: { topic: string } };

// 只有标题完全一致时才预选整组。相近措辞有可能是不同工作。
export function similarTopics(rows: Row[]) {
  return rows.some((row) => row.clue.topic !== rows[0].clue.topic);
}

export function defaultEvidence<T extends Row>(rows: T[]) {
  return similarTopics(rows) ? rows.slice(0, 1) : rows;
}

export function reviseTitle(current: string, edited: boolean, rows: Row[]) {
  return edited ? current : (rows[0]?.clue.topic ?? "");
}
