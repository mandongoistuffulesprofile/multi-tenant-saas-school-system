import React from "react";

/**
 * The first focusable control on every page.
 *
 * It lives in one place because each shell used to copy the markup, and a shell
 * whose copy drifted lost the link without any test noticing. The target
 * `#main-content` must exist on the page and take focus (`tabIndex={-1}`).
 */
export default function SkipLink({ label = "Skip to main content" }: { label?: string }) {
  return (
    <a
      href="#main-content"
      className="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-4 focus:z-[60] focus:rounded-lg focus:bg-brand-800 focus:px-4 focus:py-2.5 focus:text-sm focus:font-medium focus:text-white focus:shadow-lg focus:outline-none focus:ring-2 focus:ring-accent-400"
    >
      {label}
    </a>
  );
}
