import { Alert, Button, Input, Modal, Skeleton } from "antd";
import { ArchiveRestore, HardDrive, RefreshCw, Search } from "lucide-react";
import { useState } from "react";
import { request, useApi } from "../api";
import { useWorkbench } from "../context";
import "./safety.css";

const kinds = { task: "待办", matter: "领域", log: "日志" };
type Kind = keyof typeof kinds;
type RecordRef = { kind: Kind; number: number };
type Removed = RecordRef & { id: number; title: string; deletedAt: string; details: string[] };
type Restored = RecordRef & { warnings: string[] };
const backupKinds = { auto: "自动", manual: "手动", upgrade: "升级前" };
type Backup = { name: string; kind: keyof typeof backupKinds; createdAt: string; size: number };
type Backups = { demo: boolean; automatic: boolean; error: string | null; results: Backup[] };

const clock = new Intl.DateTimeFormat("zh-CN", {
  timeZone: "Asia/Shanghai",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});
function timestamp(value: string) {
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? clock.format(ms) : "时间未知";
}
function size(bytes: number) {
  if (bytes < 1024) return bytes + " B";
  if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + " KB";
  return (bytes / 1024 / 1024).toFixed(1) + " MB";
}
function label(item: RecordRef) {
  return kinds[item.kind] + " #" + item.number;
}
function link(item: RecordRef) {
  const path = { task: "#/tasks?filter=all&focus=", matter: "#/matters/", log: "#/logs?highlight=" };
  return path[item.kind] + item.number;
}
const problem = (error: unknown) => (error instanceof Error ? error.message : String(error));
function post<T>(path: string, body = {}) {
  return request<T>(path, { method: "POST", body: JSON.stringify(body) });
}

function ReadFailure({ title, error }: { title: string; error: string }) {
  const { refresh } = useWorkbench();
  return (
    <Alert type="error" title={title} description={error} action={<Button onClick={refresh}>重试</Button>} />
  );
}

function RestoreDialog({
  item,
  cancel,
  complete,
}: {
  item: Removed;
  cancel: () => void;
  complete: (result: Restored) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function restore() {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      complete(await post<Restored>("/recycle/" + item.id + "/restore/"));
    } catch (err) {
      setError(problem(err));
      setBusy(false);
    }
  }
  return (
    <Modal
      open
      centered
      title={"恢复" + label(item)}
      className="safety-dialog"
      mask={{ closable: false }}
      keyboard={!busy}
      closable={!busy}
      onCancel={() => !busy && cancel()}
      cancelText="取消"
      cancelButtonProps={{ disabled: busy }}
      onOk={restore}
      okText="确认恢复"
      confirmLoading={busy}
    >
      <strong>{item.title}</strong>
      <p>{timestamp(item.deletedAt)} 删除</p>
      {!!item.details.length && (
        <ul>
          {item.details.map((line, i) => (
            <li key={i}>{line}</li>
          ))}
        </ul>
      )}
      <p>现有记录不会被覆盖。恢复后请核对关联信息。</p>
      {error && <Alert role="alert" type="error" title={error} />}
    </Modal>
  );
}

function RecycleBin() {
  const { refresh } = useWorkbench();
  const { data, error } = useApi(() => request<{ results: Removed[] }>("/recycle/"));
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<Kind | "all">("all");
  const [selected, setSelected] = useState<Removed | null>(null);
  const [restored, setRestored] = useState<Restored | null>(null);
  const [limit, setLimit] = useState(10);
  const query = search.trim().toLowerCase();
  const items = data?.results ?? [];
  const visible = items.filter(
    (item) =>
      (filter === "all" || item.kind === filter) &&
      (item.title.toLowerCase().includes(query) || label(item).includes(query)),
  );
  return (
    <section className="folio" aria-label="回收站">
      <div className="folio-head">
        <h2>
          <ArchiveRestore size={18} />
          回收站{data && <em>{items.length}</em>}
        </h2>
      </div>
      {restored && (
        <Alert
          className="safety-notice"
          role="status"
          type={restored.warnings.length ? "warning" : "success"}
          title={
            <>
              已恢复{label(restored)}　<a href={link(restored)}>查看{kinds[restored.kind]}</a>
            </>
          }
          description={restored.warnings.map((line, i) => (
            <div key={i}>{line}</div>
          ))}
        />
      )}
      <p>人员、协作单元和群组可在<a href="#/projects?view=directory&tab=deleted">名录的「已删除」</a>中恢复。</p>
      {error ? (
        <ReadFailure title="回收站读取失败" error={error} />
      ) : !data ? (
        <Skeleton active />
      ) : !items.length ? (
        <p className="safety-empty">回收站为空。删除的待办、领域和日志会显示在这里。</p>
      ) : (
        <>
          <Input
            aria-label="搜索回收站"
            allowClear
            prefix={<Search size={15} />}
            placeholder="搜索标题或编号"
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setLimit(10);
            }}
          />
          <div role="group" aria-label="按类型筛选" className="safety-filter">
            {(["all", "task", "matter", "log"] as const).map((kind) => (
              <button
                key={kind}
                aria-pressed={filter === kind}
                onClick={() => {
                  setFilter(kind);
                  setLimit(10);
                }}
              >
                {kind === "all" ? "全部" : kinds[kind]}
              </button>
            ))}
          </div>
          {!visible.length && <p className="safety-empty">找不到匹配的记录。请更换筛选条件或关键词。</p>}
          {visible.slice(0, limit).map((item) => (
            <article className="safety-row" key={item.id}>
              <div>
                <small>
                  {label(item)} · {timestamp(item.deletedAt)} 删除
                </small>
                <strong className="safety-title">{item.title}</strong>
                {!!item.details.length && (
                  <small className="safety-summary">{item.details.join(" · ")}</small>
                )}
              </div>
              <Button aria-label={"恢复" + label(item)} onClick={() => setSelected(item)}>
                恢复
              </Button>
            </article>
          ))}
          {visible.length > limit && (
            <Button block onClick={() => setLimit(limit + 10)}>
              查看更多（剩余 {visible.length - limit} 条）
            </Button>
          )}
        </>
      )}
      {selected && (
        <RestoreDialog
          item={selected}
          cancel={() => setSelected(null)}
          complete={(result) => {
            setSelected(null);
            setRestored(result);
            refresh();
          }}
        />
      )}
    </section>
  );
}

function LocalBackups() {
  const { refresh, message } = useWorkbench();
  const { data, error } = useApi(() => request<Backups>("/backups/"));
  const [busy, setBusy] = useState<string | null>(null);
  const [failure, setFailure] = useState("");
  const [checked, setChecked] = useState<string | null>(null);
  const [limit, setLimit] = useState(5);
  async function run(name?: string) {
    if (busy !== null || !data || data.demo) return;
    setBusy(name ?? "");
    setFailure("");
    setChecked(null);
    try {
      if (name) {
        const result = await post<{ ok: boolean }>("/backups/verify/", { name });
        if (!result.ok) throw new Error("完整性检查未通过");
        setChecked(name);
        message.success("备份校验通过");
      } else {
        const result = await post<{ name: string }>("/backups/");
        setChecked(result.name);
        message.success("已创建并校验本机备份");
        refresh();
      }
    } catch (err) {
      setFailure((name ? "校验失败 · " + name : "备份失败") + " · " + problem(err));
    } finally {
      setBusy(null);
    }
  }
  return (
    <section className="folio" aria-label="本机备份">
      <div className="folio-head">
        <h2>
          <HardDrive size={18} />
          本机备份
        </h2>
        <Button
          type="primary"
          disabled={!data || data.demo || busy !== null}
          loading={busy === ""}
          onClick={() => run()}
        >
          立即备份
        </Button>
      </div>
      {error ? (
        <ReadFailure title="备份读取失败" error={error} />
      ) : !data ? (
        <Skeleton active />
      ) : data.demo ? (
        <p className="safety-empty">演示模式已停用自动和手动备份。</p>
      ) : (
        <>
          <div className="safety-policy">
            <strong>{data.automatic ? "已启用每日自动备份" : "当前未启用自动备份"}</strong>
            <p>
              常驻服务启动时检查一次，之后每 15 分钟检查一次。按上海时间，每天首次检测到有记录时自动备份。
            </p>
            <p>自动备份保留最近 14 份。手动和升级前的备份不会自动清理。</p>
            <p>
              副本未加密，保存在本机数据目录的 <code>backups/</code> 下，不上传云端。校验不会覆盖当前数据库。
            </p>
          </div>
          {data.error && <Alert className="safety-notice" type="warning" title={data.error} />}
          {failure && <Alert role="alert" className="safety-notice" type="error" title={failure} />}
          {!data.error && !data.results.length && <p className="safety-empty">还没有本机备份。</p>}
          {data.results.slice(0, limit).map((item) => (
            <article className="safety-row" key={item.name}>
              <div>
                <strong>{timestamp(item.createdAt)}</strong> · {backupKinds[item.kind]} · {size(item.size)}
                <small className="safety-file">{item.name}</small>
                {checked === item.name && (
                  <small role="status" className="safety-ok">
                    校验通过
                  </small>
                )}
              </div>
              <Button
                aria-label={"校验 " + item.name}
                disabled={busy !== null}
                loading={busy === item.name}
                onClick={() => run(item.name)}
              >
                校验
              </Button>
            </article>
          ))}
          {data.results.length > limit && (
            <Button block onClick={() => setLimit(limit + 10)}>
              查看更早备份（剩余 {data.results.length - limit} 份）
            </Button>
          )}
        </>
      )}
    </section>
  );
}

export function SafetyPage() {
  const { refresh } = useWorkbench();
  return (
    <div className="safety">
      <header>
        <h1>数据保护</h1>
        <Button icon={<RefreshCw size={15} />} onClick={refresh}>
          刷新
        </Button>
      </header>
      <div className="safety-columns">
        <RecycleBin />
        <LocalBackups />
      </div>
    </div>
  );
}
