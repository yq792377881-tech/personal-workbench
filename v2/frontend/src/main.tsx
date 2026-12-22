import { App as AntdApp } from "antd";
import React from "react";
import ReactDOM from "react-dom/client";
import "@fontsource/ibm-plex-mono/400.css";
import "@fontsource/ibm-plex-mono/500.css";
import App from "./App";
import { initializeTheme, ThemeProvider } from "./theme";
import "./styles.css";
import "./workspace.css";
import "./desk.css";
import "./today.css";
import "./motion.css";
import "./aurora.css";
import "./brief/orbit.css";
import "./island/island.css";
import "./island/material.css";
import { initializeMotion } from "./island/motion";

initializeMotion();

const initialTheme = initializeTheme();

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <ThemeProvider initial={initialTheme}>
      <AntdApp>
        <App />
      </AntdApp>
    </ThemeProvider>
  </React.StrictMode>,
);
