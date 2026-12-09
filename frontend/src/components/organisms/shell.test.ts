import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";

/**
 * Static guard for the app shell.
 *
 * Rendering Layout needs the auth store, the router, the tenant API and the
 * customisation store, so a render test would mostly assert its mocks. These
 * checks instead guard the three things that silently break keyboard users: a
 * skip link with no target, a navy sidebar that drifted back to white, and a
 * sticky bar with no scroll offset.
 */
const layout = readFileSync("src/components/organisms/Layout.tsx", "utf8");
const topBar = readFileSync("src/components/organisms/TopBar.tsx", "utf8");
const css = readFileSync("src/styles/index.css", "utf8");
const banner = readFileSync("src/components/organisms/ImpersonationBanner.tsx", "utf8");

describe("app shell", () => {
  it("offers a skip link that points at a real main landmark", () => {
    expect(layout).toContain('href="#main-content"');
    expect(layout).toContain('id="main-content"');
    // A focusable main is what lets the skip target take focus.
    expect(layout).toMatch(/id="main-content"[^>]*tabIndex=\{-1\}/);
  });

  it("keeps the sidebar on the brand colour with a brass active marker", () => {
    expect(layout).toContain("bg-brand-800");
    expect(layout).toContain("nav-item");
    expect(css).toContain('.nav-item[aria-current="page"]::before');
    expect(css).toContain("--accent-400");
  });

  it("offset anchor jumps below the sticky chrome", () => {
    expect(css).toContain("scroll-padding-top: 104px");
  });

  it("keeps the top bar frosted with a solid fallback", () => {
    expect(topBar).toContain("backdrop-blur-md");
    expect(topBar).toContain("bg-white/85");
  });

  it("marks a support session in brass and offers to end it", () => {
    expect(banner).toContain("bg-accent-500");
    expect(banner).toContain("End session");
  });
});
