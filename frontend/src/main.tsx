import { App as AntdApp, ConfigProvider } from "antd";
import zhCN from "antd/locale/zh_CN";
import React from "react";
import ReactDOM from "react-dom/client";
import "@fontsource/ibm-plex-mono/400.css";
import "@fontsource/ibm-plex-mono/500.css";
import "./styles.css";
import App from "./App";

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <ConfigProvider
      locale={zhCN}
      theme={{
        token: {
          colorPrimary: "#186f66",
          colorInfo: "#186f66",
          colorLink: "#186f66",
          colorError: "#c2402a",
          colorWarning: "#b4761d",
          colorBgLayout: "#f4f1ea",
          colorBgContainer: "#fffdf8",
          colorBgElevated: "#fffdf8",
          colorBorder: "#d9d1c0",
          colorBorderSecondary: "#e9e3d6",
          colorText: "#1f1d1a",
          colorTextSecondary: "#6b655c",
          colorTextTertiary: "#968f83",
          borderRadius: 8,
          fontFamily: '"PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif',
          fontSize: 14,
        },
        components: {
          Menu: {
            itemBg: "transparent",
            subMenuItemBg: "transparent",
            itemSelectedBg: "#e2ebe6",
            itemSelectedColor: "#186f66",
            itemHoverBg: "#efe9dc",
            itemBorderRadius: 8,
            itemMarginInline: 4,
            iconSize: 16,
          },
          Table: {
            headerBg: "transparent",
            headerColor: "#6b655c",
            rowHoverBg: "#faf6ec",
            borderColor: "#ece5d8",
            cellPaddingBlockSM: 10,
          },
          Drawer: {
            colorBgElevated: "#fffdf8",
          },
          Card: {
            colorBgContainer: "#fffdf8",
          },
        },
      }}
    >
      <AntdApp>
        <App />
      </AntdApp>
    </ConfigProvider>
  </React.StrictMode>,
);
