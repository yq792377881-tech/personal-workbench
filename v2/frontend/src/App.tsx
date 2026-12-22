import { App as AntdApp, Button, Alert, Modal } from "antd";
import {
  Bot,
  Database,
  CalendarRange,
  ChevronRight,
  FileChartColumn,
  FolderKanban,
  Inbox,
  Menu,
  Target,
  ArchiveRestore,
  ClipboardCheck,
  LibraryBig,
  ListChecks,
  Route as RouteIcon,
  Sun,
  type LucideIcon,
} from "lucide-react";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { api, bump, request, useApi } from "./api";
import { MatterRail } from "./components/MatterRail";
import { QuickCapture, type CaptureHandle } from "./components/QuickCapture";
import { useCaptureLink } from "./capture/useCaptureLink";
import { AssistantDialog } from "./agent/AssistantDialog";
import { askAgent } from "./agent/assistant";
import { Island, Brand } from "./island/Island";
import { useMaterialMotion } from "./island/motion";
import { SelectionMenu } from "./island/SelectionMenu";
import { openFocus } from "./focus/launch";
import { SearchPanel } from "./components/SearchPanel";
import { ActivityDialog, type Activity } from "./activity/ActivityDialog";
import { ReminderBell } from "./activity/ReminderBell";
import type { Task } from "./types";
import { WorkbenchContext } from "./context";
import { LogsPage } from "./pages/LogsPage";
import { MatterDetailPage } from "./pages/MatterDetailPage";
import { MattersPage } from "./pages/MattersPage";
import { AgentPage } from "./agent/AgentPage";
import { DigestPage } from "./digest/DigestPage";
import { ReportPage } from "./pages/ReportPage";
import { SafetyPage } from "./safety/SafetyPage";
import { BoardPage } from "./board/BoardPage";
import { ProjectsPage } from "./projects/ProjectsPage";
import { TasksPage } from "./pages/TasksPage";
import { WorklinesPage } from "./worklines/WorklinesPage";
import type { MatterChoice } from "./components/actionGroups";
import { TodayPage } from "./pages/TodayPage";
import { useRoute } from "./router";

import { getAttentionSummary } from "./attention/api";
import { InboxPage } from "./attention/InboxPage";
import { AttentionPage } from "./attention/AttentionPage";
import { PlanningPage } from "./planning/PlanningPage";
import { GoalsPage } from "./goals/GoalsPage";
import { TemplatesPage } from "./planning/TemplatesPage";
import { MeetingsPage } from "./attention/MeetingsPage";
import { ReviewPage } from "./pages/Journal";
import { ReflectPage } from "./pages/ReflectPage";
import { EffortPage } from "./effort/EffortPage";
import { KnowledgePanel, clearNoteDraft } from "./knowledge/KnowledgePanel";

type Entry = { path: string; title: string; icon: LucideIcon; sections?: [string, string][] };
const entries: Entry[] = [
  { path: "/today", title: "今日", icon: Sun },
  { path: "/inbox", title: "收集箱", icon: Inbox },
  { path: "/agent", title: "Agent 中心", icon: Bot },
  {
    path: "/plan",
    title: "规划",
    icon: CalendarRange,
    sections: [
      ["/plan", "每周排程"],
      ["/goals", "周期目标"],
    ],
  },
  {
    path: "/tasks",
    title: "任务管理",
    icon: ListChecks,
    sections: [
      ["/tasks", "全部待办"],
      ["/board", "看板与月历"],
      ["/worklines", "工作线"],
      ["/matters", "工作领域"],
      ["/attention", "决策与跟进"],
      ["/meetings", "会议"],
      ["/templates", "工作模板"],
      ["/safety", "回收站与备份"],
    ],
  },
  { path: "/projects", title: "项目管理", icon: FolderKanban },
  {
    path: "/review",
    title: "复盘与知识",
    icon: LibraryBig,
    sections: [
      ["/review", "私人复盘"],
      ["/reflect", "收工回顾"],
      ["/effort", "时间投入"],
      ["/knowledge", "笔记引用"],
      ["/logs", "工作日志"],
    ],
  },
  {
    path: "/report",
    title: "汇报与成果",
    icon: FileChartColumn,
    sections: [
      ["/report", "工作周报"],
      ["/digest", "阶段汇报"],
    ],
  },
];

export default function App() {
  const { message } = AntdApp.useApp();
  const route = useRoute();
  const [homeMatter, filterHome] = useState<MatterChoice>("all");
  const [recent, showRecent] = useState<number[]>();
  const [navigation, openNavigation] = useState(false);
  const [initialSearch, seedSearch] = useState("");
  const [searchOpen, setSearchOpen] = useState(false);
  const captureRef = useRef<CaptureHandle>(null);
  useCaptureLink(route.path, captureRef, message);
  useMaterialMotion();
  useEffect(() => {
    if (location.hash !== "#/today?ask=1") return;
    history.replaceState(history.state, "", "#/today");
    if (!document.querySelector(".ant-modal-wrap:not([style*='display: none']),dialog[open]")) askAgent();
  }, [route]);
  const todayState = useApi(() => api.today(), []);
  const today = todayState.data;
  const attention = useApi(getAttentionSummary, []);
  const [agentTick, checkAgent] = useState(0);
  const pendingAgent = useApi(() => request<{ pending: number }>("/agent/proposals/?summary=1"), [agentTick]);
  useEffect(() => {
    const update = () => {
      if (!document.hidden) checkAgent((v) => v + 1);
    };
    const timer = window.setInterval(update, 30000);
    window.addEventListener("focus", update);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", update);
    };
  }, []);
  const health = useApi(() => request<{ demo: boolean }>("/health/"), []);
  const contentRef = useRef<HTMLElement>(null);
  useEffect(() => {
    showRecent(undefined);
    filterHome("all");
    if (route.path !== "/review") clearNoteDraft();
    contentRef.current?.scrollTo(0, 0);
    contentRef.current?.closest(".shell")?.scrollTo(0, 0);
  }, [route.path]);
  useEffect(() => {
    if (!["/today", "/plan", "/worklines", "/projects"].includes(route.path)) return;
    function updateTime() {
      if (
        !document.hidden &&
        !document.querySelector(
          ".ant-drawer-open, .ant-modal-wrap:not([style*='display: none']):not(:has(.orbit-week))",
        )
      )
        bump();
    }
    // 日程时钟是只读弹窗，整分重算剩余空档。其他表单打开时继续暂停刷新。
    let timer: number;
    function schedule() {
      timer = window.setTimeout(
        () => {
          updateTime();
          schedule();
        },
        60000 - (Date.now() % 60000) + 25,
      );
    }
    schedule();
    window.addEventListener("focus", updateTime);
    document.addEventListener("visibilitychange", updateTime);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", updateTime);
      window.removeEventListener("focus", updateTime);
    };
  }, [route.path]);
  const badge = today ? today.stats.overdue + today.stats.today : 0;

  const refresh = useCallback(() => bump(), []);
  const openSearch = useCallback(() => setSearchOpen(true), []);
  const focusCapture = useCallback(() => captureRef.current?.focus(), []);

  const [activity, setActivity] = useState<Activity>();
  const remind = useCallback((t: Task) => setActivity({ id: t.id, mode: "reminder" }), []);
  const outcome = useCallback((t: Task) => setActivity({ id: t.id, mode: "outcome" }), []);
  const workbench = useMemo(
    () => ({ today, refresh, openSearch, focusCapture, message, demo: health.data?.demo, remind, outcome }),
    [today, refresh, openSearch, focusCapture, message, health.data?.demo, remind, outcome],
  );

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.isComposing || event.defaultPrevented) return;
      if (
        document.querySelector(
          'dialog.zen-sky[open], .ant-drawer-open, .ant-modal-wrap:not([style*="display: none"])',
        )
      )
        return;
      if (
        (event.metaKey || event.ctrlKey) &&
        !event.altKey &&
        !event.shiftKey &&
        event.key.toLowerCase() === "k"
      ) {
        event.preventDefault();
        setSearchOpen(true);
        return;
      }
      if (event.metaKey || event.ctrlKey || event.altKey) {
        return;
      }
      const target = event.target as HTMLElement | null;
      const typing =
        target !== null &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable);
      if (typing) {
        return;
      }
      if (event.key === "f" && !event.repeat) {
        event.preventDefault();
        openFocus();
      } else if (event.key === "n") {
        event.preventDefault();
        captureRef.current?.focus();
      } else if (event.key === "b") {
        event.preventDefault();
        captureRef.current?.batch();
      } else if (event.key === "t") {
        event.preventDefault();
        captureRef.current?.task();
      } else if (event.key === "/") {
        event.preventDefault();
        setSearchOpen(true);
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  useEffect(() => {
    document.title = badge > 0 ? `(${badge}) 个人工作台` : "个人工作台";
  }, [badge]);

  const active =
    entries.find(
      (e) =>
        e.path === route.path ||
        e.sections?.some(([key]) => key === route.path || route.path.startsWith(key + "/")),
    ) ?? entries[0];

  const detail = /^\/matters\/(\d+)$/.exec(route.path);
  const scope = detail
    ? Number(detail[1])
    : ["/tasks", "/attention", "/logs"].includes(route.path)
      ? Number(route.query.get("matter"))
      : 0;
  const currentMatter = Number.isSafeInteger(scope) && scope > 0 ? scope : null;
  const captureMatter =
    route.path === "/today" && typeof homeMatter === "number" ? homeMatter : currentMatter;
  function showCreated(ids: number[], matterId: number | null) {
    showRecent(ids);
    if (homeMatter !== (matterId ?? "none")) filterHome("all");
  }
  function renderPage() {
    if (route.path === "/agent")
      return <AgentPage pendingCount={pendingAgent.data?.pending} demo={health.data?.demo} />;
    if (route.path === "/projects") return <ProjectsPage />;
    if (route.path === "/board") return <BoardPage />;
    if (route.path === "/safety") return <SafetyPage />;
    if (route.path === "/worklines") return <WorklinesPage />;
    if (route.path === "/plan") return <PlanningPage />;
    if (route.path === "/goals") return <GoalsPage />;
    if (route.path === "/templates") return <TemplatesPage />;
    if (route.path === "/meetings") return <MeetingsPage />;
    if (route.path === "/inbox") return <InboxPage />;
    if (route.path === "/attention") return <AttentionPage />;
    if (route.path === "/knowledge") return <KnowledgePanel />;
    if (route.path === "/review") return <ReviewPage />;
    if (route.path === "/reflect") return <ReflectPage />;
    if (route.path === "/effort") return <EffortPage />;
    if (route.path === "/logs") {
      return <LogsPage route={route} />;
    }
    if (route.path === "/tasks") {
      return <TasksPage route={route} />;
    }
    if (route.path === "/matters") {
      return <MattersPage route={route} />;
    }
    if (route.path.startsWith("/matters/")) {
      return <MatterDetailPage id={Number(route.path.split("/")[2])} />;
    }
    if (route.path === "/digest") return <DigestPage />;
    if (route.path === "/report") {
      return <ReportPage key={route.query.get("week")} initialWeek={route.query.get("week")} />;
    }
    return todayState.error ? (
      <Alert type="error" title={todayState.error} action={<Button onClick={refresh}>重试</Button>} />
    ) : (
      <TodayPage
        onTask={() => captureRef.current?.task()}
        onBatch={() => captureRef.current?.batch()}
        onMatter={() => captureRef.current?.matter()}
        filter={homeMatter}
        setFilter={filterHome}
        clearRecent={() => showRecent(undefined)}
        recent={recent}
        attention={attention.data}
        attentionError={attention.error}
      />
    );
  }

  const destinations = entries.flatMap((entry) =>
    entry.path === "/tasks" ? [entry, { path: "/worklines", title: "工作线", icon: RouteIcon }] : [entry],
  );
  const selectedPath = route.path === "/worklines" ? route.path : active.path;
  const rail = useRef<HTMLElement>(null);
  const previousLink = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const current = rail.current?.querySelector<HTMLElement>(".rail-link[aria-current]");
    const previous = previousLink.current;
    if (current) {
      const shift = previous ? previous.offsetTop - current.offsetTop : 0;
      current.style.setProperty("--rail-from", shift + "px");
      previousLink.current = current;
    }
  }, [selectedPath]);
  const navEntries = destinations.map(({ path, title, icon: Icon }) => {
    const count =
      path === "/today"
        ? badge
        : path === "/inbox"
          ? attention.data?.pending
          : path === "/agent"
            ? pendingAgent.data?.pending
            : null;
    return (
      <a
        key={path}
        href={"#" + path}
        aria-current={path === selectedPath ? "page" : undefined}
        onClick={() => openNavigation(false)}
        className={"rail-link" + (path === "/review" ? " rail-next" : "")}
      >
        <Icon size={18} strokeWidth={1.8} />
        <span>{title}</span>
        {!!count && <b key={count}>{count}</b>}
      </a>
    );
  });
  return (
    <WorkbenchContext.Provider value={workbench}>
      <div className="shell">
        <aside className="nav">
          <div className="brand">
            <Brand />
            <div className="brand-name">个人工作台</div>
          </div>
          <nav aria-label="工作台导航" ref={rail}>
            {health.data?.demo && <span className="mobile-demo">临时演示</span>}
            {navEntries}
            <button
              className="desk-mobile-menu"
              aria-label="打开工作台导航"
              aria-expanded={navigation}
              onClick={() => openNavigation(true)}
            >
              <Menu size={17} /> 更多
            </button>
          </nav>
          <MatterRail current={currentMatter} create={() => captureRef.current?.matter()} />
          <div className="nav-foot">
            <a href="#/goals">
              <Target size={16} />
              周期目标
            </a>
            <a href="#/reflect">
              <ClipboardCheck size={16} />
              收工回顾
            </a>
            <a href="#/safety">
              <ArchiveRestore size={16} />
              回收站与备份
            </a>
            <div className="rail-mode">
              <Database size={14} aria-hidden="true" />
              {health.error
                ? "服务异常"
                : !health.data
                  ? "连接中"
                  : health.data.demo
                    ? "演示库 · 临时数据"
                    : "本机存储"}
            </div>
          </div>
        </aside>
        <Modal
          open={navigation}
          destroyOnHidden
          centered
          title="工作台导航"
          footer={null}
          onCancel={() => openNavigation(false)}
          width={460}
          styles={{ body: { maxHeight: "calc(100dvh - 150px)", overflowY: "auto" } }}
        >
          <nav aria-label="全部页面" className="desk-route-grid">
            {navEntries}
            <a href="#/goals" onClick={() => openNavigation(false)}>
              <Target size={17} />
              周期目标
            </a>
            <a href="#/reflect" onClick={() => openNavigation(false)}>
              <ClipboardCheck size={17} />
              收工回顾
            </a>
            <a href="#/safety" onClick={() => openNavigation(false)}>
              <ArchiveRestore size={17} />
              回收站与备份
            </a>
          </nav>
        </Modal>
        <div className="main">
          <header className="quickbar">
            <QuickCapture
              island={<Island pending={pendingAgent.data?.pending} />}
              reminder={<ReminderBell edit={(id) => setActivity({ id, mode: "reminder" })} />}
              onCreated={showCreated}
              ref={captureRef}
              matterId={captureMatter}
            />
          </header>
          <main className="content" ref={contentRef}>
            <div className="workspace">
              {active.sections && (
                <nav className="sub-nav" aria-label={active.title}>
                  <span>
                    {active.title} <ChevronRight size={14} />
                  </span>
                  {active.sections.map(([path, label]) => (
                    <a
                      key={path}
                      href={"#" + path}
                      aria-current={
                        route.path === path || route.path.startsWith(path + "/") ? "page" : undefined
                      }
                    >
                      {label}
                    </a>
                  ))}
                </nav>
              )}
              {renderPage()}
            </div>
          </main>
        </div>
        <AssistantDialog />
        <SelectionMenu
          create={(text) => captureRef.current?.task(text)}
          search={(text) => {
            seedSearch(text);
            setSearchOpen(true);
          }}
        />
        {activity && (
          <ActivityDialog
            key={activity.mode + activity.id}
            activity={activity}
            close={() => setActivity(undefined)}
          />
        )}
        {searchOpen && (
          <SearchPanel
            initial={initialSearch}
            onCapture={(action) => captureRef.current?.[action]()}
            onClose={() => {
              setSearchOpen(false);
              seedSearch("");
            }}
          />
        )}
      </div>
    </WorkbenchContext.Provider>
  );
}
