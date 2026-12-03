const INSTALL_EVENT = "shule:beforeinstallprompt-ready";
const INSTALL_REQUEST_EVENT = "shule:install-requested";

/**
 * `beforeinstallprompt` is not in the TypeScript DOM lib, so the event shape is
 * declared here instead of leaning on `BeforeInstallPromptEventInit`.
 */
export interface BeforeInstallPromptEvent extends Event {
  readonly platforms: string[];
  readonly userChoice: Promise<{ outcome: "accepted" | "dismissed"; platform: string }>;
  prompt: () => Promise<void>;
}

export type InstallPromptState =
  | { ready: true; prompt: BeforeInstallPromptEvent }
  | { ready: false; reason: "no-support" | "already-installed" | "not-yet-available" };

let storedPrompt: BeforeInstallPromptEvent | null = null;

function notify(detail: BeforeInstallPromptEvent | null): void {
  window.dispatchEvent(new CustomEvent(INSTALL_EVENT, { detail }));
}

/**
 * Subscribe to install-prompt readiness.
 *
 * The current prompt (or `null` when there is nothing to prompt with) is
 * replayed synchronously to the listener so a card that mounts *after* the
 * browser fired `beforeinstallprompt` still receives it. Without this replay a
 * late subscriber would wait forever on an event that already happened.
 */
export function onInstallPromptReady(
  listener: (event: BeforeInstallPromptEvent | null) => void,
): () => void {
  const handler = (event: Event) => {
    const detail = (event as CustomEvent<BeforeInstallPromptEvent | null>).detail;
    listener(detail ?? storedPrompt);
  };
  window.addEventListener(INSTALL_EVENT, handler);
  listener(storedPrompt);
  return () => window.removeEventListener(INSTALL_EVENT, handler);
}

function isStandalone(): boolean {
  return (
    window.matchMedia?.("(display-mode: standalone)").matches ||
    (window.navigator as unknown as { standalone?: boolean }).standalone === true
  );
}

export async function watchInstallPrompt(): Promise<void> {
  // `beforeinstallprompt` is an event, not a window property, so the only
  // reliable capability check is service-worker support. The previous
  // `!("beforeinstallprompt" in window)` guard was always true and prevented
  // the real listener from ever being registered.
  if (!("serviceWorker" in navigator)) {
    notify(null);
    return;
  }

  // Already installed (launched from a home-screen icon): nothing to prompt.
  if (isStandalone()) {
    notify(null);
    return;
  }

  window.addEventListener("beforeinstallprompt", (event) => {
    const promptEvent = event as BeforeInstallPromptEvent;
    promptEvent.preventDefault();
    storedPrompt = promptEvent;
    notify(promptEvent);
  });

  window.addEventListener("appinstalled", () => {
    storedPrompt = null;
    notify(null);
  });

  if (storedPrompt) {
    notify(storedPrompt);
  }
}

export async function requestInstall(): Promise<boolean> {
  if (!("serviceWorker" in navigator)) {
    return false;
  }

  window.dispatchEvent(new CustomEvent(INSTALL_REQUEST_EVENT));
  if (!storedPrompt) {
    return false;
  }
  try {
    await storedPrompt.prompt();
    const choice = await storedPrompt.userChoice;
    if (choice.outcome === "accepted") {
      storedPrompt = null;
      notify(null);
      return true;
    }
    return false;
  } catch {
    return false;
  }
}