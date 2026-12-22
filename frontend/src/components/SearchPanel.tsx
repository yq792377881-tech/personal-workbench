import { Input } from "antd";
import { Search } from "lucide-react";
import { useEffect, useState } from "react";
import { api } from "../api";
import { describeDay } from "../format";
import { navigate } from "../router";
import type { SearchResults } from "../types";

/** 搜索结果里的日志摘要：去掉 Markdown 符号，压成一行。 */
function plainSnippet(content: string): string {
  return content
    .replace(/[`*_>#~]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 44);
}

function flatten(results: SearchResults): number {
  return results.matters.length + results.tasks.length + results.logs.length;
}

export function SearchPanel({ onClose }: { onClose: () => void }) {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<SearchResults | null>(null);
  const [searching, setSearching] = useState(false);

  useEffect(() => {
    const text = query.trim();
    if (!text) {
      setResults(null);
      return;
    }
    setSearching(true);
    const timer = setTimeout(() => {
      api.search(text).then(
        (data) => {
          setResults(data);
          setSearching(false);
        },
        () => setSearching(false),
      );
    }, 300);
    return () => clearTimeout(timer);
  }, [query]);

  function go(action: () => void) {
    action();
    onClose();
  }

  const empty = results !== null && flatten(results) === 0;

  return (
    <>
      <div className="search-overlay" onClick={onClose} />
      <div className="search-panel" role="dialog" aria-label="搜索">
        <Input
          autoFocus
          prefix={<Search size={14} />}
          placeholder="搜事项、待办、日志…"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          allowClear
          onKeyDown={(event) => {
            if (event.key === "Escape") {
              onClose();
            }
          }}
        />
        {searching && results === null && <div className="search-group-title">搜索中…</div>}
        {empty && <div className="search-group-title">没有找到</div>}
        {results && results.matters.length > 0 && (
          <div>
            <div className="search-group-title">事项</div>
            {results.matters.map((matter) => (
              <button key={matter.id} className="search-item" onClick={() => go(() => navigate(`/matters/${matter.id}`))}>
                <span className="num">#{matter.number}</span> {matter.title}
                {matter.nextStep && <span className="search-snippet">{matter.nextStep}</span>}
              </button>
            ))}
          </div>
        )}
        {results && results.tasks.length > 0 && (
          <div>
            <div className="search-group-title">待办</div>
            {results.tasks.map((task) => (
              <button
                key={task.id}
                className="search-item"
                onClick={() => go(() => navigate("/tasks", { filter: "all", highlight: task.id }))}
              >
                <span className="num">#{task.number}</span> {task.title}
                {task.dueDate && (
                  <span className="search-snippet">
                    截止 {task.dueDate}
                    {task.matter ? ` · #${task.matter.number} ${task.matter.title}` : ""}
                  </span>
                )}
              </button>
            ))}
          </div>
        )}
        {results && results.logs.length > 0 && (
          <div>
            <div className="search-group-title">日志</div>
            {results.logs.map((log) => (
              <button key={log.id} className="search-item" onClick={() => go(() => navigate("/logs", { highlight: log.id }))}>
                <span className="search-snippet">{plainSnippet(log.content)}</span>
                <span className="search-snippet">
                  <span className="num">#{log.number}</span> {describeDay(log.date)}
                </span>
              </button>
            ))}
          </div>
        )}
      </div>
    </>
  );
}
