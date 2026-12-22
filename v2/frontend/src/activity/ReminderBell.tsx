import { Alert, Badge, Button, Modal, Skeleton } from "antd";
import { Bell } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { request, useApi } from "../api";
import { useWorkbench } from "../context";
import { dueKeys, shanghai } from "./clock";
import "./activity.css";

type Reminder = { taskId: number; title: string; at: string; revision: number };
type Feed = { results: Reminder[]; now: string };
const setting = "workbench:notify:v1";

function subscribed() {
  try {
    return (
      "Notification" in window &&
      Notification.permission === "granted" &&
      localStorage.getItem(setting) === "on"
    );
  } catch {
    return false;
  }
}
export function ReminderBell({ edit }: { edit: (id: number) => void }) {
  const { message, demo } = useWorkbench();
  const [open, show] = useState(false);
  const [tick, poll] = useState(0);
  const [enabled, enable] = useState(subscribed);
  const [failure, fail] = useState("");
  const { data, error } = useApi(() => request<Feed>("/reminders/"), [tick, open]);
  const rows = data?.results ?? [];
  const due = data ? dueKeys(rows, data.now) : [];
  const seen = useRef(new Set<string>());
  useEffect(() => {
    const update = () => {
      poll((t) => t + 1);
      enable(subscribed());
    };
    const timer = window.setInterval(update, 30000);
    window.addEventListener("focus", update);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", update);
    };
  }, []);
  useEffect(() => {
    if (!data || demo === undefined) return;
    const pending = dueKeys(data.results, data.now);
    const fresh = pending.filter((key) => !seen.current.has(key));
    seen.current = new Set(pending);
    if (!fresh.length) return;
    const text = pending.length + " 项待办到了提醒时间";
    message.info({
      duration: 8,
      key: "reminder-alert",
      content: (
        <span>
          {text}{" "}
          <Button size="small" type="link" onClick={() => show(true)}>
            查看提醒
          </Button>
        </span>
      ),
    });
    if (demo || !subscribed()) return;
    try {
      const marker = setting + ":sent";
      const last = localStorage.getItem(marker);
      if (last === pending.join(",")) return;
      const alert = new Notification("个人工作台提醒", { body: text, tag: "workbench-due" });
      alert.onclick = () => {
        window.focus();
        show(true);
        alert.close();
      };
      localStorage.setItem(marker, pending.join(","));
    } catch {
      fail("系统通知不可用，仍会显示站内提醒。");
    }
  }, [data, demo, message]);

  async function toggle() {
    try {
      fail("");
      if (
        !enabled &&
        (!("Notification" in window) || (await Notification.requestPermission()) !== "granted")
      ) {
        fail("浏览器未允许通知，可继续使用站内提醒。");
        return;
      }
      localStorage.setItem(setting, enabled ? "off" : "on");
      enable(!enabled);
    } catch {
      fail("无法更新通知设置，请检查浏览器权限。");
    }
  }
  return (
    <>
      <Badge count={due.length} size="small" dot={!!error}>
        <Button
          type="text"
          icon={<Bell size={17} />}
          aria-label="待办提醒"
          title="待办提醒"
          onClick={() => show(true)}
        />
      </Badge>
      <Modal open={open} centered onCancel={() => show(false)} title="待办提醒" footer={null} width={500}>
        <div className="activity-form">
          {error ? (
            <Alert
              type="warning"
              title={error}
              action={<Button onClick={() => poll((v) => v + 1)}>重试</Button>}
            />
          ) : !data ? (
            <Skeleton active />
          ) : rows.length ? (
            rows.map((r, i) => (
              <div className="reminder-row" key={r.taskId}>
                <div>
                  <a href={"#/tasks?focus=" + r.taskId} onClick={() => show(false)}>
                    {r.title}
                  </a>
                  <small>
                    {i < due.length ? "已到时间 · " : ""}
                    {shanghai(Date.parse(r.at)).replace("T", " ")}
                  </small>
                </div>
                <Button
                  onClick={() => {
                    show(false);
                    edit(r.taskId);
                  }}
                >
                  调整提醒
                </Button>
              </div>
            ))
          ) : (
            <p>还没有提醒。从行动清单的更多菜单或待办详情选择「稍后提醒」。</p>
          )}
          <small>
            按上海时间提醒。保持工作台页面打开，浏览器暂停运行时提醒可能延后。系统通知只显示数量。
          </small>
          {demo === false && (
            <div>
              <Button onClick={() => void toggle()}>{enabled ? "关闭系统通知" : "开启系统通知"}</Button>
            </div>
          )}
          {failure && <Alert type="warning" title={failure} />}
        </div>
      </Modal>
    </>
  );
}
