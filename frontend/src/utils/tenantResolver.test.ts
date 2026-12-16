import { describe, expect, it } from "vitest";
import { getActiveTenantSubdomain } from "./tenantResolver";

// A school opens its own subdomain; the sign-in screen should already know the
// school code. Anything that is not a school host must return nothing, so the
// user sees the ordinary sign-in form.
describe("getActiveTenantSubdomain", () => {
  it("takes the school label from a school subdomain", () => {
    expect(getActiveTenantSubdomain("kitui-central.skulapp.co.ke", "")).toBe("kitui-central");
  });

  it("is case-insensitive", () => {
    expect(getActiveTenantSubdomain("Mwingi-Academy.Skulapp.co.ke", "")).toBe("mwingi-academy");
  });

  it("does not treat the platform apex as a school", () => {
    expect(getActiveTenantSubdomain("skulapp.co.ke", "")).toBe("");
  });

  it("ignores reserved platform hosts", () => {
    expect(getActiveTenantSubdomain("www.skulapp.co.ke", "")).toBe("");
    expect(getActiveTenantSubdomain("api.skulapp.co.ke", "")).toBe("");
  });

  it("ignores deeper hosts and other domains", () => {
    expect(getActiveTenantSubdomain("a.kitui-central.skulapp.co.ke", "")).toBe("");
    expect(getActiveTenantSubdomain("kitui-central.other.example", "")).toBe("");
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
