import { describe, expect, it } from "vitest";
import { adminHost, isAdminHost } from "./platformDomain";
import { getActiveTenantSubdomain, getSchoolHostLabel, isReservedNonAdminHost } from "../utils/tenantResolver";
import { buildSchoolManifest } from "./schoolBranding";

describe("school host identity", () => {
  it("takes the tenant only from the hostname, never a query parameter", () => {
    expect(getSchoolHostLabel("school-a.termly.co.ke")).toBe("school-a");
    expect(getActiveTenantSubdomain("termly.co.ke", "?tenant=school-b")).toBe("");
  });

  it("uses a separate admin host", () => {
    expect(adminHost).toBe("admin.termly.co.ke");
    expect(isAdminHost("admin.termly.co.ke")).toBe(true);
    expect(isAdminHost("school-a.termly.co.ke")).toBe(false);
    expect(isAdminHost("termly.co.ke")).toBe(false);
  });

  it("flags reserved subdomains so they show not found", () => {
    expect(isReservedNonAdminHost("www.termly.co.ke")).toBe(true);
    expect(isReservedNonAdminHost("app.termly.co.ke")).toBe(true);
    expect(isReservedNonAdminHost("api.termly.co.ke")).toBe(true);
    expect(isReservedNonAdminHost("admin.termly.co.ke")).toBe(false);
    expect(isReservedNonAdminHost("school-a.termly.co.ke")).toBe(false);
    expect(isReservedNonAdminHost("localhost")).toBe(false);
  });
});

describe("school manifest", () => {
  it("carries the school name, theme colour and school logo first", () => {
    const manifest = buildSchoolManifest({
      school_name: "Mwangaza Academy",
      subdomain: "mwangaza",
      status: "ACTIVE",
      primary_color: "#1D3550",
      logo_url: "data:image/png;base64,AAAA",
    });
    expect(manifest.name).toBe("Mwangaza Academy");
    expect(manifest.short_name).toBe("Mwangaza Academy");
    expect(manifest.theme_color).toBe("#1D3550");
    const icons = manifest.icons as Array<{ src: string; sizes: string; purpose?: string }>;
    expect(icons[0].src).toBe("data:image/png;base64,AAAA");
    expect(icons.some((icon) => icon.sizes === "192x192" && icon.purpose === "any")).toBe(true);
    expect(icons.some((icon) => icon.sizes === "512x512" && icon.purpose === "maskable")).toBe(true);
  });

  it("falls back to the Termly primary when a colour is malformed", () => {
    const manifest = buildSchoolManifest({
      school_name: "School",
      subdomain: "school",
      status: "ACTIVE",
      primary_color: "pale",
    });
    expect(manifest.theme_color).toBe("#16283A");
  });
});
