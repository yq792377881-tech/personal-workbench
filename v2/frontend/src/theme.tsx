import { App, ConfigProvider, type ThemeConfig } from "antd";
import zhCN from "antd/locale/zh_CN";
import { Palette } from "lucide-react";
import { createContext, useContext, useState, type ReactNode } from "react";

const classic = {
  token: {
    colorPrimary: "#116759",
    colorInfo: "#116759",
    colorLink: "#116759",
    colorError: "#c2402a",
    colorWarning: "#b4761d",
    colorBgLayout: "#f5f7f6",
    colorBgContainer: "#ffffff",
    colorBgElevated: "#ffffff",
    colorBorder: "#d7e1de",
    colorBorderSecondary: "#e1e9e7",
    colorText: "#20332f",
    colorTextSecondary: "#556b65",
    colorTextTertiary: "#71827c",
    borderRadius: 8,
    fontFamily: '"PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif',
    fontSize: 14,
  },
  components: {
    Menu: {
      itemBg: "transparent",
      subMenuItemBg: "transparent",
      itemSelectedBg: "#e2ebe6",
      itemSelectedColor: "#116759",
      itemHoverBg: "#efe9dc",
      itemBorderRadius: 8,
      itemMarginInline: 4,
      iconSize: 16,
    },
    Table: {
      headerBg: "transparent",
      headerColor: "#556b65",
      rowHoverBg: "#f3f8f6",
      borderColor: "#e9eeec",
      cellPaddingBlockSM: 10,
    },
    Modal: {
      colorBgElevated: "#ffffff",
    },
    Card: {
      colorBgContainer: "#ffffff",
    },
  },
} satisfies ThemeConfig;

const aurora = {
  token: {
    ...classic.token,
    colorPrimary: "#5646dc",
    colorPrimaryHover: "#6454df",
    colorPrimaryActive: "#4435bc",
    colorPrimaryBg: "#eeedff",
    colorInfo: "#4c42ca",
    colorLink: "#4c42ca",
    colorLinkHover: "#4032b9",
    colorError: "#b4233c",
    colorErrorHover: "#c32d46",
    colorWarning: "#92530b",
    colorBgLayout: "#f5f6fc",
    colorBorder: "#d5d9e9",
    colorBorderSecondary: "#e5e8f2",
    colorText: "#171e3b",
    colorTextSecondary: "#515a76",
    colorTextTertiary: "#606984",
    colorTextDisabled: "#616a84",
    colorBgContainerDisabled: "#f1f3f9",
    controlItemBgActive: "#eeedff",
  },
  components: {
    ...classic.components,
    Menu: {
      ...classic.components.Menu,
      itemSelectedBg: "#eeedff",
      itemSelectedColor: "#4c42ca",
      itemHoverBg: "#f4f4fc",
    },
    Table: {
      ...classic.components.Table,
      headerColor: "#515a76",
      rowHoverBg: "#f7f7ff",
      borderColor: "#e5e8f2",
    },
  },
} satisfies ThemeConfig;

const themes = { aurora, classic };
type Appearance = keyof typeof themes;
const key = "lab-workbench.theme.v1";
const AppearanceContext = createContext<{
  name: Appearance;
  setName: (next: Appearance) => void;
} | null>(null);

export function initializeTheme() {
  let name: Appearance = "aurora";
  try {
    if (localStorage.getItem(key) === "classic") name = "classic";
  } catch {
    // 浏览器限制本地存储时仍可在当前页面切换。
  }
  document.documentElement.dataset.theme = name;
  return name;
}

export function ThemeProvider({ initial, children }: { initial: Appearance; children: ReactNode }) {
  const [name, setName] = useState(initial);
  return (
    <AppearanceContext.Provider value={{ name, setName }}>
      <ConfigProvider
        locale={zhCN}
        button={{ autoInsertSpace: false }}
        modal={{ centered: true }}
        theme={themes[name]}
      >
        {children}
      </ConfigProvider>
    </AppearanceContext.Provider>
  );
}

export function AppearanceSwitch() {
  const appearance = useContext(AppearanceContext);
  const { message } = App.useApp();
  if (!appearance) return null;
  const next = appearance.name === "aurora" ? "classic" : "aurora";
  const label = next === "classic" ? "切换到松绿主题" : "切换到极光主题";
  const toggle = () => {
    document.documentElement.dataset.theme = next;
    appearance.setName(next);
    try {
      localStorage.setItem(key, next);
    } catch {
      message.warning({ key: "theme", content: "已切换主题，浏览器未能保存偏好。" });
    }
  };
  return (
    <button
      type="button"
      className="appearance-switch"
      title={label}
      aria-label={label}
      onMouseDown={(event) => event.preventDefault()}
      onClick={(event) => {
        if (
          document.startViewTransition &&
          document.documentElement.dataset.motion !== "reduced" &&
          window.matchMedia?.("(prefers-reduced-motion: no-preference)").matches
        ) {
          const box = event.currentTarget.getBoundingClientRect();
          const root = document.documentElement;
          root.style.setProperty("--iris-x", box.x + box.width / 2 + "px");
          root.style.setProperty("--iris-y", box.y + box.height / 2 + "px");
          document.startViewTransition(toggle);
        } else toggle();
      }}
    >
      <Palette size={18} aria-hidden="true" />
    </button>
  );
}
