import React from "react";
import ReactDOM from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import { I18nextProvider } from "react-i18next";
import App from "./App";
import i18n from "./i18n";
// Self-hosted variable Inter (weight axis). Bundled with the app, so the
// first paint never waits on a third-party font host.
import "@fontsource-variable/inter/wght.css";
import "./styles/index.css";
import { ErrorBoundary } from "./components/organisms/ErrorBoundary";
import { ToastProvider } from "./components/toast/ToastProvider";
import { ConfirmProvider } from "./components/confirm/ConfirmProvider";
import { installSyncHooks, registerBackgroundSync } from "./lib/sync";
import { registerServiceWorker } from "./serviceWorkerRegistration";
import { bootstrapSession } from "./lib/bootstrapSession";
import { captureClientSource } from "./lib/clientSource";
import { requestDurableStorage } from "./utils/durableStorage";

captureClientSource();

// Ask the browser, once per launch, to exempt the service-worker cache and the
// offline drafts from storage-pressure eviction. Fire-and-forget: the answer
// does not change what the app can do, only whether the OS may reclaim what it
// has already stored. A refusal is logged rather than shown, because there is
// nothing the user could do about it in the app.
void requestDurableStorage()
  .then((granted) => {
    if (!granted) {
      console.info(
        "[storage] Persistent storage not granted; cached pages and unsynced drafts may be evicted when the device is low on space."
      );
    }
  })
  .catch(() => {
    // Some browsers reject instead of resolving false. Treat it as a refusal:
    // startup must never fail because of a storage hint.
  });

installSyncHooks();
registerServiceWorker();
// After the SW is ready, ask the browser to flush the outbox when the
// network comes back — even if the user killed the tab.
registerBackgroundSync();

bootstrapSession().finally(() => {
  ReactDOM.createRoot(document.getElementById("root")!).render(
    <React.StrictMode>
      <I18nextProvider i18n={i18n}>
        <BrowserRouter>
          <ToastProvider>
            <ConfirmProvider>
              <ErrorBoundary>
                <App />
              </ErrorBoundary>
            </ConfirmProvider>
          </ToastProvider>
        </BrowserRouter>
      </I18nextProvider>
    </React.StrictMode>
  );
});
