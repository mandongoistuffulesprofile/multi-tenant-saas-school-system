import React, { act } from "react";
import { createRoot, Root } from "react-dom/client";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";

// The shell is rendered for real here. The earlier version of this file only
// grepped the source, so a skip link that pointed nowhere, or a sidebar link
// that no longer took the user to the page, still passed. Behaviour comes from
// the DOM below; only declarations jsdom cannot compute (the stylesheet rules)
// are read from disk, and each of those sits next to a rendered check.
const apiMock = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }));
const authState = vi.hoisted(() => ({
  roles: ["SCHOOL_ADMIN"],
  tenantId: "t-1",
  clearAuth: vi.fn(),
  setAuth: vi.fn(),
}));
const customizations = vi.hoisted(() => ({
  data: { role_permissions: {} },
  load: vi.fn(),
}));

vi.mock("../../lib/api", () => ({ api: apiMock }));
vi.mock("../../lib/authStore", () => ({
  useAuthStore: (selector?: (s: typeof authState) => unknown) =>
    selector ? selector(authState) : authState,
}));
vi.mock("../../lib/customizations", async () => {
  const actual = await vi.importActual<Record<string, unknown>>("../../lib/customizations");
  return {
    ...actual,
    useCustomizationsStore: (selector?: (s: typeof customizations) => unknown) =>
      selector ? selector(customizations) : customizations,
  };
});
vi.mock("../molecules/TenantSwitcher", () => ({
  __esModule: true,
  default: () => <span>Tenant switcher</span>,
  formatTermDates: () => "",
}));
vi.mock("./Breadcrumb", () => ({
  __esModule: true,
  default: () => <nav aria-label="Breadcrumb" />,
  useBreadcrumbs: () => [],
}));
vi.mock("./OnboardingTour", () => ({ __esModule: true, default: () => null }));
vi.mock("./TabBar", () => ({ __esModule: true, default: () => <nav aria-label="Sections" /> }));

import "../../i18n";
import { ThemeProvider } from "../../lib/theme";
import Layout from "./Layout";
import TeacherLayout from "./TeacherLayout";
import ParentLayout from "./ParentLayout";
import SaaSLayout from "./SaaSLayout";

const css = readFileSync("src/styles/index.css", "utf8");

// The shell parts are shared on purpose. If a layout copies the skip link or the
// frosted header again, one shell will drift from the others, and no rendered
// test can see that until a user hits the layout that missed the change.
const LAYOUT_FILES = [
  "src/components/organisms/Layout.tsx",
  "src/components/organisms/TeacherLayout.tsx",
  "src/components/organisms/ParentLayout.tsx",
  "src/components/organisms/SaaSLayout.tsx",
];

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  window.matchMedia = vi.fn().mockImplementation((query: string) => ({
    matches: true,
    media: query,
    onchange: null,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    addListener: vi.fn(),
    removeListener: vi.fn(),
    dispatchEvent: vi.fn(),
  })) as unknown as typeof window.matchMedia;
  window.scrollTo = vi.fn();
  apiMock.get.mockResolvedValue({ data: null });
  apiMock.post.mockResolvedValue({ data: {} });
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => {
    root.unmount();
  });
  container.remove();
});

async function renderAt(path: string) {
  await act(async () => {
    root.render(
      <MemoryRouter initialEntries={[path]}>
        <ThemeProvider>
          <Routes>
            <Route element={<Layout />}>
              <Route path="/dashboard" element={<p>Dashboard page</p>} />
              <Route path="/learners" element={<p>Learner directory</p>} />
            </Route>
          </Routes>
        </ThemeProvider>
      </MemoryRouter>,
    );
  });
  // Let the badge reads and the recovery-hint request settle.
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
}

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

describe("shared shell parts", () => {
  it.each(LAYOUT_FILES)("%s reuses SkipLink and TopBar", (file) => {
    const source = readFileSync(file, "utf8");

    expect(source).toContain("<SkipLink />");
    expect(source).toContain("<TopBar");

    // The markup and the frosted classes live in those two components only.
    expect(source).not.toContain('href="#main-content"');
    expect(source).not.toContain("backdrop-blur-md");
    expect(source).not.toContain("bg-white dark:bg-slate-800/85");
  });
});

describe("app shell", () => {
  it("puts a working skip link first, and it targets the real main landmark", async () => {
    await renderAt("/dashboard");

    const skip = container.querySelector('a[href="#main-content"]') as HTMLAnchorElement | null;
    expect(skip).not.toBeNull();
    expect(skip!.textContent).toContain("Skip to main content");

    // A skip link is only useful if it is the first thing Tab reaches.
    const first = container.querySelector(FOCUSABLE);
    expect(first).toBe(skip);

    const main = container.querySelector("#main-content") as HTMLElement | null;
    expect(main).not.toBeNull();
    expect(main!.tagName).toBe("MAIN");
    expect(main!.getAttribute("tabindex")).toBe("-1");

    // Focus must actually land on the target, not be dropped by the browser.
    main!.focus();
    expect(document.activeElement).toBe(main);

    // The stylesheet has to scroll the target clear of the sticky chrome.
    expect(css).toContain("scroll-padding-top: 104px");
  });

  it("renders the sidebar as a navy landmark that marks the page in view", async () => {
    await renderAt("/learners");

    const aside = container.querySelector("aside#primary-navigation") as HTMLElement | null;
    expect(aside).not.toBeNull();
    expect(aside!.className).toContain("bg-brand-800");

    const nav = aside!.querySelector('nav[aria-label="Primary navigation"]');
    expect(nav).not.toBeNull();

    const current = nav!.querySelectorAll('[aria-current="page"]');
    expect(current).toHaveLength(1);
    expect(current[0].getAttribute("href")).toBe("/learners");

    // The brass marker rule that hangs off that attribute.
    expect(css).toContain('.nav-item[aria-current="page"]::before');
    expect(css).toContain("--accent-400");
  });

  it("navigates from the sidebar and moves the current marker with it", async () => {
    await renderAt("/dashboard");
    expect(container.querySelector("#main-content")!.textContent).toContain("Dashboard page");

    const learners = Array.from(
      container.querySelectorAll<HTMLAnchorElement>("aside#primary-navigation a"),
    ).find((a) => a.getAttribute("href") === "/learners");
    expect(learners).toBeDefined();

    await act(async () => {
      learners!.click();
    });

    expect(container.querySelector("#main-content")!.textContent).toContain("Learner directory");
    const current = container.querySelector(
      'aside#primary-navigation [aria-current="page"]',
    ) as HTMLAnchorElement;
    expect(current.getAttribute("href")).toBe("/learners");
  });

  it("wires the sidebar toggle to the navigation it controls", async () => {
    await renderAt("/dashboard");

    const toggle = Array.from(container.querySelectorAll("button")).find(
      (b) => b.getAttribute("aria-controls") === "primary-navigation",
    ) as HTMLButtonElement;
    expect(toggle).toBeDefined();
    expect(toggle.getAttribute("aria-expanded")).toBe("true");

    await act(async () => {
      toggle.click();
    });

    const aside = container.querySelector("aside#primary-navigation")!;
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(aside.className).toContain("-translate-x-full");
  });

  it("keeps the frosted top bar above the page and sends keyboard users round it", async () => {
    await renderAt("/dashboard");

    const header = container.querySelector("header") as HTMLElement;
    expect(header).not.toBeNull();
    expect(header.className).toContain("sticky");
    expect(header.className).toContain("top-0");
    expect(header.className).toContain("backdrop-blur-md");
    expect(header.className).toContain("bg-white dark:bg-slate-800/85");
    // The support strip belongs inside the sticky bar, not below it.
    expect(header.contains(container.querySelector("#main-content"))).toBe(false);
  });

  it("shows a support session in brass inside the top bar", async () => {
    sessionStorage.setItem("imp_school", "Kitui Central Primary");
    sessionStorage.setItem("imp_session_id", "imp-session-1");
    sessionStorage.setItem("imp_expires_at", "2026-11-15T11:00:00Z");

    await renderAt("/dashboard");

    const header = container.querySelector("header") as HTMLElement;
    const strip = Array.from(header.querySelectorAll("div")).find((d) =>
      (d.textContent || "").includes("AUDIT SESSION"),
    ) as HTMLElement | undefined;
    expect(strip).toBeDefined();
    expect(strip!.className).toContain("bg-accent-500");
    expect(strip!.textContent).toContain("Kitui Central Primary");

    const end = Array.from(strip!.querySelectorAll("button")).find((b) =>
      (b.textContent || "").includes("End session"),
    );
    expect(end).toBeDefined();

    sessionStorage.clear();
  });
});

// Every role gets the same shell. The teacher and parent shells are drawers, so
// their sidebar is opened before it is checked; the platform console keeps its
// sidebar on screen.
const roleShells = [
  {
    name: "teacher",
    Component: TeacherLayout,
    path: "/teacher/classes",
    drawer: "teacher-drawer",
    toggle: "teacher-drawer",
  },
  {
    name: "parent",
    Component: ParentLayout,
    path: "/parent",
    drawer: "parent-drawer",
    toggle: "parent-drawer",
  },
  {
    name: "platform",
    Component: SaaSLayout,
    path: "/platform/desk",
    drawer: "platform-nav",
    toggle: null,
  },
] as const;

describe.each(roleShells)("$name shell", ({ Component, path, drawer, toggle }) => {
  async function renderShell() {
    await act(async () => {
      root.render(
        <MemoryRouter initialEntries={[path]}>
          <Component>
            <p>Role page</p>
          </Component>
        </MemoryRouter>,
      );
    });
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
  }

  async function openDrawer() {
    const button = container.querySelector(
      `button[aria-controls="${toggle}"]`,
    ) as HTMLButtonElement | null;
    expect(button).not.toBeNull();
    if (button!.getAttribute("aria-expanded") === "false") {
      await act(async () => {
        button!.click();
      });
    }
  }

  it("offers the skip link first and a main landmark that takes focus", async () => {
    await renderShell();

    const skip = container.querySelector('a[href="#main-content"]') as HTMLAnchorElement;
    expect(skip).not.toBeNull();
    expect(container.querySelector(FOCUSABLE)).toBe(skip);

    const main = container.querySelector("main#main-content") as HTMLElement;
    expect(main).not.toBeNull();
    expect(main.getAttribute("tabindex")).toBe("-1");
    expect(main.textContent).toContain("Role page");
    main.focus();
    expect(document.activeElement).toBe(main);
  });

  it("keeps the top bar frosted above the page", async () => {
    await renderShell();

    const header = container.querySelector("header") as HTMLElement;
    expect(header).not.toBeNull();
    expect(header.className).toContain("sticky");
    expect(header.className).toContain("top-0");
    expect(header.className).toContain("backdrop-blur-md");
    expect(header.className).toContain("bg-white dark:bg-slate-800/85");
    expect(header.contains(container.querySelector("main#main-content"))).toBe(false);
  });

  it("shows a navy navigation that marks the page in view", async () => {
    await renderShell();
    if (toggle) await openDrawer();

    const nav = container.querySelector(`#${drawer}`) as HTMLElement;
    expect(nav).not.toBeNull();
    expect(nav.className).toContain("bg-brand-800");

    const items = nav.querySelectorAll("a.nav-item");
    expect(items.length).toBeGreaterThan(0);

    const current = nav.querySelectorAll('[aria-current="page"]');
    expect(current).toHaveLength(1);
  });

  it("navigates from the navy list", async () => {
    await renderShell();
    if (toggle) await openDrawer();

    const nav = container.querySelector(`#${drawer}`) as HTMLElement;
    const target = Array.from(nav.querySelectorAll<HTMLAnchorElement>("a.nav-item")).find(
      (a) => a.getAttribute("aria-current") !== "page",
    );
    expect(target).toBeDefined();

    await act(async () => {
      target!.click();
    });

    const current = nav.querySelectorAll('[aria-current="page"]');
    expect(current).toHaveLength(1);
    expect(current[0].getAttribute("href")).toBe(target!.getAttribute("href"));
  });
});

// The mobile drawers have to behave like the app's dialogs: focus moves inside,
// Tab stays inside, Escape closes, and the menu button gets focus back.
describe.each([
  { name: "teacher", Component: TeacherLayout, path: "/teacher/classes", drawer: "teacher-drawer" },
  { name: "parent", Component: ParentLayout, path: "/parent", drawer: "parent-drawer" },
])("$name drawer keyboard", ({ Component, path, drawer }) => {
  const menuButton = () =>
    container.querySelector(`button[aria-controls="${drawer}"]`) as HTMLButtonElement;
  const panel = () => container.querySelector(`#${drawer}`) as HTMLElement | null;
  const items = () =>
    Array.from(panel()!.querySelectorAll<HTMLElement>(FOCUSABLE));

  async function renderShell() {
    await act(async () => {
      root.render(
        <MemoryRouter initialEntries={[path]}>
          <Component>
            <p>Role page</p>
          </Component>
        </MemoryRouter>,
      );
    });
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
  }

  async function openDrawer() {
    await act(async () => {
      menuButton().click();
    });
    // The drawer takes focus on the next tick, as the dialogs do.
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
  }

  it("is a dialog and moves focus to its first control when it opens", async () => {
    await renderShell();
    expect(panel()).toBeNull();

    await openDrawer();

    expect(panel()).not.toBeNull();
    expect(panel()!.getAttribute("role")).toBe("dialog");
    expect(panel()!.getAttribute("aria-modal")).toBe("true");
    // Not just "somewhere inside": the first control takes focus, as Dialog does.
    expect(document.activeElement).toBe(items()[0]);
    expect(items()[0].tagName).toBe("BUTTON");
  });

  it("makes the page behind it inert while it is open", async () => {
    await renderShell();
    const main = container.querySelector("main#main-content") as HTMLElement;
    const background = main.parentElement as HTMLElement;
    expect(background.getAttribute("inert")).toBeNull();

    await openDrawer();

    // The page cannot be tabbed to or read while the drawer is modal.
    expect(background.hasAttribute("inert")).toBe(true);
    expect(background.getAttribute("aria-hidden")).toBe("true");
    // The menu button stays live, so the drawer can be closed from the keyboard.
    expect(menuButton().closest("[inert]")).toBeNull();

    await act(async () => {
      menuButton().click();
    });
    expect(background.hasAttribute("inert")).toBe(false);
  });

  it("pulls focus back inside when it has escaped", async () => {
    await renderShell();
    await openDrawer();

    const list = items();
    const outside = container.querySelector("header button") as HTMLButtonElement;

    // A click, a browser shortcut or an extension can move focus out. Tab must
    // bring it back instead of walking the page behind the drawer.
    outside.focus();
    expect(panel()!.contains(document.activeElement)).toBe(false);

    await act(async () => {
      outside.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", bubbles: true }));
    });
    expect(document.activeElement).toBe(list[0]);

    outside.focus();
    await act(async () => {
      outside.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Tab", shiftKey: true, bubbles: true }),
      );
    });
    expect(document.activeElement).toBe(list[list.length - 1]);
  });

  it("keeps Tab and Shift+Tab inside the drawer", async () => {
    await renderShell();
    await openDrawer();

    const list = items();
    expect(list.length).toBeGreaterThan(1);
    const first = list[0];
    const last = list[list.length - 1];

    // Tab from the last control wraps to the first, not out to the page.
    last.focus();
    await act(async () => {
      last.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", bubbles: true }));
    });
    expect(document.activeElement).toBe(first);

    // Shift+Tab from the first control wraps to the last.
    await act(async () => {
      first.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Tab", shiftKey: true, bubbles: true }),
      );
    });
    expect(document.activeElement).toBe(last);
  });

  it("closes on Escape and gives focus back to the menu button", async () => {
    await renderShell();
    await openDrawer();

    await act(async () => {
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });

    expect(panel()).toBeNull();
    expect(document.activeElement).toBe(menuButton());
  });

  it("returns focus to the menu button when the close control is used", async () => {
    await renderShell();
    await openDrawer();

    const close = items()[0];
    expect(close.getAttribute("aria-label")).toMatch(/close/i);
    await act(async () => {
      close.click();
    });

    expect(panel()).toBeNull();
    expect(document.activeElement).toBe(menuButton());
  });

  it("returns focus to the menu button after a link is chosen", async () => {
    await renderShell();
    await openDrawer();

    const link = Array.from(panel()!.querySelectorAll<HTMLAnchorElement>("a.nav-item")).find(
      (a) => a.getAttribute("aria-current") !== "page",
    )!;
    await act(async () => {
      link.click();
    });

    expect(panel()).toBeNull();
    expect(document.activeElement).toBe(menuButton());
  });
});
