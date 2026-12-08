import { describe, expect, it } from "vitest";
import { ADMIN_API_HEADERS, ASSET_HEADERS, CONTENT_SECURITY_POLICY, PAGE_HEADERS } from "./web-headers";

const directives = Object.fromEntries(CONTENT_SECURITY_POLICY.split("; ").map((directive) => [directive.split(" ")[0], directive.split(" ").slice(1).join(" ")]));
const all = { ...PAGE_HEADERS, ...ASSET_HEADERS, ...ADMIN_API_HEADERS };

describe("the content security policy", () => {
  it("is the one of plan section 0, directive by directive", () => {
    expect(directives).toEqual({
      "default-src": "'none'",
      "script-src": "'self'",
      "style-src": "'self'",
      "font-src": "'self'",
      "img-src": "'self' data:",
      "connect-src": "'self'",
      "base-uri": "'none'",
      "form-action": "'none'",
      "frame-ancestors": "'none'",
    });
  });

  it("allows no inline script or style, no eval and no foreign host", () => {
    expect(CONTENT_SECURITY_POLICY).not.toMatch(/unsafe-|https?:|\*/);
    expect(CONTENT_SECURITY_POLICY).not.toContain("style-src-attr");
  });
});

describe("header sets", () => {
  it("gives a page the headers of plan 3.8", () => {
    expect(PAGE_HEADERS).toEqual({
      "content-security-policy": CONTENT_SECURITY_POLICY,
      "x-frame-options": "DENY",
      "referrer-policy": "no-referrer",
      "x-content-type-options": "nosniff",
      "cross-origin-opener-policy": "same-origin",
      "cross-origin-resource-policy": "same-origin",
      "cache-control": "no-store",
    });
  });

  it("gives a hashed asset a year of caching and no other freedom", () => {
    expect(ASSET_HEADERS).toEqual({
      "x-content-type-options": "nosniff",
      "cross-origin-resource-policy": "same-origin",
      "cache-control": "public, max-age=31536000, immutable",
    });
  });

  it("keeps admin answers out of every cache and out of every frame", () => {
    expect(ADMIN_API_HEADERS).toEqual({ "cache-control": "no-store", "x-frame-options": "DENY", "cross-origin-resource-policy": "same-origin" });
  });

  it("sets no HSTS: a self-signed certificate would make its warning unbypassable", () => {
    expect(Object.keys(all).map((name) => name.toLowerCase())).not.toContain("strict-transport-security");
  });

  it("names every header in lower case, as Node sends them", () => {
    for (const name of Object.keys(all)) expect(name).toBe(name.toLowerCase());
  });
});
