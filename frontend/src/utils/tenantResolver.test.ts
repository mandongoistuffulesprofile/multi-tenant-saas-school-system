import { describe, expect, it } from "vitest";
import { getActiveTenantSubdomain, getSchoolHostLabel } from "./tenantResolver";

// A school opens its own subdomain; the sign-in screen should already know the
// school code. Anything that is not a school host must return nothing, so the
// user sees the ordinary sign-in form.
describe("getActiveTenantSubdomain", () => {
  it("takes the school label from a school subdomain", () => {
    expect(getActiveTenantSubdomain("mandongoi.termly.co.ke", "")).toBe("mandongoi");
  });

  it("is case-insensitive", () => {
    expect(getActiveTenantSubdomain("Mwingi-Academy.Termly.co.ke", "")).toBe("mwingi-academy");
  });

  it("does not treat the platform apex as a school", () => {
    expect(getActiveTenantSubdomain("termly.co.ke", "")).toBe("");
  });

  it("ignores reserved platform hosts", () => {
    expect(getActiveTenantSubdomain("www.termly.co.ke", "")).toBe("");
    expect(getActiveTenantSubdomain("api.termly.co.ke", "")).toBe("");
  });

  it("ignores deeper hosts and other domains", () => {
    expect(getActiveTenantSubdomain("a.mandongoi.termly.co.ke", "")).toBe("");
    expect(getActiveTenantSubdomain("mandongoi.other.example", "")).toBe("");
  });

  it("getSchoolHostLabel ignores localhost even with ?tenant=", () => {
    expect(getSchoolHostLabel("localhost")).toBe("");
    expect(getSchoolHostLabel("mandongoi.termly.co.ke")).toBe("mandongoi");
    expect(getSchoolHostLabel("termly.co.ke")).toBe("");
  });

  it("uses ?tenant= on localhost", () => {
    expect(getActiveTenantSubdomain("localhost", "?tenant=demo-school")).toBe("demo-school");
    expect(getActiveTenantSubdomain("localhost", "")).toBe("");
  });

  it("returns nothing for a preview or IP host", () => {
    expect(getActiveTenantSubdomain("kk1mnhtz46-3000.agent37.app", "")).toBe("");
    expect(getActiveTenantSubdomain("", "")).toBe("");
  });
});
