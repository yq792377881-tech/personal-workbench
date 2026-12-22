import { Button, DatePicker, Empty, Input, Popconfirm, Select, Skeleton } from "antd";
import dayjs from "dayjs";
import { Search } from "lucide-react";
import { useEffect, useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { api, useApi } from "../api";
import { useWorkbench } from "../context";
import { describeDay, describeTime } from "../format";
import { MatterTag, NumberMark } from "../labels";
import type { Route } from "../router";
import type { LogEntry } from "../types";

export function LogsPage({ route }: { route: Route }) {
  const { refresh, message } = useWorkbench();
  const highlight = Number(route.query.get("highlight") || 0) || null;

  const [range, setRange] = useState<[dayjs.Dayjs, dayjs.Dayjs]>(() => [
    dayjs().subtract(29, "day").startOf("day"),
    dayjs().startOf("day"),
  ]);
  const [matter, setMatter] = useState("");
  const [query, setQuery] = useState("");
  const [debounced, setDebounced] = useState("");
  const [useAll, setUseAll] = useState(highlight !== null);
  const [editing, setEditing] = useState<{ id: number; text: string } | null>(null);
  const [savingEdit, setSavingEdit] = useState(false);

  useEffect(() => {
    const timer = setTimeout(() => setDebounced(query.trim()), 300);
    return () => clearTimeout(timer);
  }, [query]);

  useEffect(() => {
    setUseAll(highlight !== null);
  }, [highlight]);

  const mattersState = useApi(() => api.matters.list("all"), []);
  const logsState = useApi(
    () =>
      useAll
        ? api.logs.list({})
        : api.logs.list({
            start: range[0].format("YYYY-MM-DD"),
            end: range[1].format("YYYY-MM-DD"),
            matter: matter === "" ? undefined : matter === "unassigned" ? "unassigned" : Number(matter),
            q: debounced || undefined,
          }),
    [useAll, range, matter, debounced],
  );

  const logs = logsState.data?.results ?? [];

  const groups: Array<[string, LogEntry[]]> = [];
  for (const log of logs) {
    const last = groups[groups.length - 1];
    if (last && last[0] === log.date) {
      last[1].push(log);
    } else {
      groups.push([log.date, [log]]);
    }
  }

  useEffect(() => {
    if (!highlight) {
      return;
    }
    const element = document.getElementById(`log-${highlight}`);
    element?.scrollIntoView({ block: "center", behavior: "smooth" });
  }, [highlight, logs.length]);

  const matterOptions = [
    { value: "", label: "全部领域" },
    { value: "unassigned", label: "未归类" },
    ...(mattersState.data?.results ?? []).map((item) => ({
      value: String(item.id),
      label: `#${item.number} ${item.title}`,
    })),
  ];

  async function saveEdit(log: LogEntry) {
    const text = (editing?.text ?? "").trim();
    if (!text || !editing) {
      return;
    }
    setSavingEdit(true);
    try {
      await api.logs.update(log.id, { content: text });
      setEditing(null);
      refresh();
    } catch (error) {
      message.error(error instanceof Error ? error.message : "保存失败");
    } finally {
      setSavingEdit(false);
    }
  }

  async function remove(log: LogEntry) {
    try {
      await api.logs.remove(log.id);
      refresh();
      message.success(
        <span>
          日志已移入回收站　<a href="#/safety">查看回收站</a>
        </span>,
        5,
      );
    } catch (error) {
      message.error(error instanceof Error ? error.message : "删除失败");
    }
  }

  return (
    <div>
      <div className="page-head">
        <h1 className="page-title">日志</h1>
        <span className="page-note">{logs.length} 条记录</span>
      </div>

      <div className="filter-bar">
        <DatePicker.RangePicker
          value={range}
          allowClear={false}
          format="M月D日"
          onChange={(values) => {
            if (values?.[0] && values[1]) {
              setRange([values[0].startOf("day"), values[1].startOf("day")]);
              setUseAll(false);
            }
          }}
        />
        <Select
          value={matter}
          options={matterOptions}
          style={{ width: 190 }}
          onChange={(value: string) => {
            setMatter(value);
            setUseAll(false);
          }}
          showSearch
          optionFilterProp="label"
        />
        <Input
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
            setUseAll(false);
          }}
          allowClear
          prefix={<Search size={14} />}
          placeholder="在日志里搜"
          style={{ width: 220 }}
        />
      </div>

      {logsState.data === null ? (
        <Skeleton active paragraph={{ rows: 5 }} />
      ) : logs.length === 0 ? (
        <Empty description="这段时间没有记录" image={Empty.PRESENTED_IMAGE_SIMPLE} />
      ) : (
        groups.map(([date, entries]) => (
          <section key={date}>
            <h2 className="day-heading">{describeDay(date)}</h2>
            {entries.map((log) => (
              <article
                key={log.id}
                id={`log-${log.number}`}
                className={`log-card${log.id === highlight ? " log-flash" : ""}`}
              >
                {editing?.id === log.id ? (
                  <>
                    <Input.TextArea
                      value={editing.text}
                      autoSize={{ minRows: 4 }}
                      onChange={(event) => setEditing({ id: log.id, text: event.target.value })}
                    />
                    <div className="log-foot">
                      <span className="spacer" />
                      <Button
                        size="small"
                        type="primary"
                        loading={savingEdit}
                        onClick={() => void saveEdit(log)}
                      >
                        保存
                      </Button>
                      <Button size="small" onClick={() => setEditing(null)}>
                        取消
                      </Button>
                    </div>
                  </>
                ) : (
                  <>
                    <div className="log-content">
                      <ReactMarkdown
                        remarkPlugins={[remarkGfm]}
                        components={{ img: ({ alt }) => <span>〔图片 · {alt || "未加载"}〕</span> }}
                      >
                        {log.content}
                      </ReactMarkdown>
                    </div>
                    <div className="log-foot">
                      <NumberMark id={log.number} before />
                      <MatterTag matter={log.matter} />
                      <span className="spacer" />
                      <span>{describeTime(log.createdAt)}</span>
                      <span className="log-actions">
                        <Button
                          size="small"
                          type="link"
                          onClick={() => setEditing({ id: log.id, text: log.content })}
                        >
                          编辑
                        </Button>
                        <Popconfirm
                          title="将日志移入回收站？"
                          description="可在回收站按日期和字数查找并恢复。"
                          onConfirm={() => void remove(log)}
                          okText="移入回收站"
                          cancelText="取消"
                          okButtonProps={{ danger: true }}
                        >
                          <Button size="small" type="link" danger>
                            删除
                          </Button>
                        </Popconfirm>
                      </span>
                    </div>
                  </>
                )}
              </article>
            ))}
          </section>
        ))
      )}
    </div>
  );
}
