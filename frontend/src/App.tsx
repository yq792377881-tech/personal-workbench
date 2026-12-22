import { App as AntdApp, Badge, Button, Menu } from "antd";
import { Search } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api, bump, useApi } from "./api";
import { QuickCapture, type CaptureHandle } from "./components/QuickCapture";
import { SearchPanel } from "./components/SearchPanel";
import { WorkbenchContext } from "./context";
import { LogsPage } from "./pages/LogsPage";
import { MatterDetailPage } from "./pages/MatterDetailPage";
import { MattersPage } from "./pages/MattersPage";
import { ReportPage } from "./pages/ReportPage";
import { TasksPage } from "./pages/TasksPage";
import { TodayPage } from "./pages/TodayPage";
import { navigate, useRoute } from "./router";

function NavLabel({ text, count }: { text: string; count?: number }) {
  return (
    <span style={{ display: "flex", width: "100%", justifyContent: "space-between", alignItems: "center" }}>
      <span>{text}</span>
      {count ? <Badge count={count} size="small" overflowCount={99} /> : null}
    </span>
  );
}

export default function App() {
  const { message } = AntdApp.useApp();
  const route = useRoute();
  const [searchOpen, setSearchOpen] = useState(false);
  const captureRef = useRef<CaptureHandle>(null);
  const todayState = useApi(() => api.today(), []);
  const today = todayState.data;
  const badge = today ? today.stats.overdue + today.stats.today : 0;

  const refresh = useCallback(() => bump(), []);
  const openSearch = useCallback(() => setSearchOpen(true), []);
  const focusCapture = useCallback(() => captureRef.current?.focus(), []);

  const workbench = useMemo(
    () => ({ today, refresh, openSearch, focusCapture, message }),
    [today, refresh, openSearch, focusCapture, message],
  );

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setSearchOpen(false);
        return;
      }
      if (event.metaKey || event.ctrlKey || event.altKey) {
        return;
      }
      const target = event.target as HTMLElement | null;
      const typing =
        target !== null &&
        (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable);
      if (typing) {
        return;
      }
      if (event.key === "n") {
        event.preventDefault();
        captureRef.current?.focus();
      } else if (event.key === "/") {
        event.preventDefault();
        setSearchOpen(true);
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  useEffect(() => {
    document.title = badge > 0 ? `(${badge}) 实验室管理工作台` : "实验室管理工作台";
  }, [badge]);

  const selectedKey = route.path.startsWith("/matters")
    ? "matters"
    : route.path.split("/")[1] || "today";

  const menuItems = [
    { key: "today", label: <NavLabel text="今日" count={badge} /> },
    { key: "logs", label: <NavLabel text="日志" /> },
    { key: "tasks", label: <NavLabel text="待办" count={badge} /> },
    { key: "matters", label: <NavLabel text="事项" /> },
    { key: "report", label: <NavLabel text="周报" /> },
  ];

  function renderPage() {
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
    if (route.path === "/report") {
      return <ReportPage />;
    }
    return <TodayPage />;
  }

  return (
    <WorkbenchContext.Provider value={workbench}>
      <div className="shell">
        <aside className="nav">
          <div className="brand">
            <span className="brand-seal">工</span>
            <span className="brand-name">
              实验室
              <br />
              管理工作台
            </span>
          </div>
          <Menu
            mode="inline"
            selectedKeys={[selectedKey]}
            items={menuItems}
            onClick={({ key }) => navigate(`/${key}`)}
            style={{ border: "none" }}
          />
          <div className="nav-foot">
            <div>
              <kbd>n</kbd> 记一笔　<kbd>/</kbd> 搜索
            </div>
            <div>
              <kbd>Esc</kbd> 退出
            </div>
          </div>
        </aside>
        <div className="main">
          <header className="quickbar">
            <QuickCapture ref={captureRef} />
            <Button
              type="text"
              icon={<Search size={17} />}
              onClick={() => setSearchOpen(true)}
              aria-label="搜索"
            />
          </header>
          <main className="content">{renderPage()}</main>
        </div>
        {searchOpen && <SearchPanel onClose={() => setSearchOpen(false)} />}
      </div>
    </WorkbenchContext.Provider>
  );
}
