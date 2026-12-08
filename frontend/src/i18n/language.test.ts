import { describe, it, expect, afterEach } from "vitest";
import i18n from "./index";

/**
 * The page language must follow the active language.
 *
 * `index.html` ships `lang="en"`. Without syncing it, a Kiswahili user sees
 * translated text but the page is still declared English to screen readers and
 * translation tools. This guards the declaration against the content.
 */
describe("page language follows the active locale", () => {
  afterEach(async () => {
    await i18n.changeLanguage("en");
  });

  it("declares the stored language before the first render", () => {
    expect(document.documentElement.lang).toBe("en");
  });

  it("follows the switch to Kiswahili", async () => {
    await i18n.changeLanguage("sw");
    expect(i18n.language).toBe("sw");
    expect(document.documentElement.lang).toBe("sw");
  });

  it("follows the switch back to English", async () => {
    await i18n.changeLanguage("sw");
    await i18n.changeLanguage("en");
    expect(document.documentElement.lang).toBe("en");
  });

  it("falls back to English for any unknown language", async () => {
    await i18n.changeLanguage("fr");
    expect(document.documentElement.lang).toBe("en");
  });
});