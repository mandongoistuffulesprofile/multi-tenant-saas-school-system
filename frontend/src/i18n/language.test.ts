import { describe, it, expect, afterEach, vi } from "vitest";

const setStoredLanguage = (language: string | null) => {
  if (language === null) localStorage.removeItem("app_lang");
  else localStorage.setItem("app_lang", language);
};

/**
 * The page language must follow the active language.
 *
 * `index.html` ships `lang="en"`. Without syncing it, a Kiswahili user sees
 * translated text while the page is still declared English to screen readers and
 * translation tools.
 *
 * The reload case is the one that matters. The entry point reads `app_lang` once
 * when the module loads, so the test reloads it with `vi.resetModules()` and a
 * fresh import to reproduce that.
 */
async function loadFreshEntry(): Promise<typeof import("./index").default> {
  vi.resetModules();
  return (await import("./index")).default;
}

describe("page language follows the active locale", () => {
  afterEach(async () => {
    setStoredLanguage(null);
    document.documentElement.lang = "en";
    const i18n = await loadFreshEntry();
    await i18n.changeLanguage("en");
  });

  it("declares the stored language at load", async () => {
    setStoredLanguage("sw");
    await loadFreshEntry();
    expect(document.documentElement.lang).toBe("sw");
  });

  it("declares English at load when nothing is stored", async () => {
    setStoredLanguage(null);
    await loadFreshEntry();
    expect(document.documentElement.lang).toBe("en");
  });

  it("follows the switch to Kiswahili", async () => {
    const i18n = await loadFreshEntry();
    await i18n.changeLanguage("sw");
    expect(document.documentElement.lang).toBe("sw");
  });

  it("follows the switch back to English", async () => {
    const i18n = await loadFreshEntry();
    await i18n.changeLanguage("sw");
    await i18n.changeLanguage("en");
    expect(document.documentElement.lang).toBe("en");
  });

  it("falls back to English for any unknown language", async () => {
    const i18n = await loadFreshEntry();
    await i18n.changeLanguage("fr");
    expect(document.documentElement.lang).toBe("en");
  });
});