import React from "react";
import ReactDOM from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import { I18nextProvider } from "react-i18next";
import App from "./App";
import i18n from "./i18n";
import "./styles/index.css";
import { ErrorBoundary } from "./components/organisms/ErrorBoundary";
import { ToastProvider } from "./components/toast/ToastProvider";
import { ThemeProvider } from "./lib/theme";
import { installSyncHooks, registerBackgroundSync } from "./lib/sync";
import { registerServiceWorker } from "./serviceWorkerRegistration";
import { maybeStartSessionBootstrap } from "./lib/sessionStartup";
import { captureClientSource } from "./lib/clientSource";
import { initWebVitals } from "./lib/webVitals";

captureClientSource();
initWebVitals();
installSyncHooks();
registerServiceWorker();
// After the SW is ready, ask the browser to flush the outbox when the
// network comes back — even if the user killed the tab.
registerBackgroundSync();

// Render the public app immediately. Session bootstrap runs after first paint
// and only on routes that need it (or when this browser has a sign-in hint),
// so an anonymous landing visit makes no /me or /auth/refresh request.
ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <I18nextProvider i18n={i18n}>
      <BrowserRouter>
        <ThemeProvider>
        <ToastProvider>
          <ErrorBoundary>
            <App />
          </ErrorBoundary>
        </ToastProvider>
        </ThemeProvider>
      </BrowserRouter>
    </I18nextProvider>
  </React.StrictMode>,
);

window.setTimeout(() => {
  maybeStartSessionBootstrap(window.location.pathname);
}, 0);
