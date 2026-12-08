import type { IncomingHttpHeaders } from "node:http";
import { describe, expect, it } from "vitest";
import {
  type BodyKind,
  checkAdminRequest,
  checkContentType,
  checkCsrfHeader,
  checkFetchSite,
  checkOrigin,
  CSRF_HEADER,
  isUnsafeMethod,
  LOGIN_CSRF_VALUE,
  type OriginPolicy,
} from "./csrf";

const HOST = "192.168.1.5:8420";
const TLS: OriginPolicy = { kind: "tls" };
const PROXY: OriginPolicy = { kind: "proxy", publicOrigin: "https://zettel.example.org" };
const TOKEN = "session-csrf-token";

/** A request as a browser sends it from the server's own page. */
const own = (headers: IncomingHttpHeaders = {}): IncomingHttpHeaders => ({
  host: HOST,
  origin: `https://${HOST}`,
  "sec-fetch-site": "same-origin",
  "content-type": "application/json",
  [CSRF_HEADER]: TOKEN,
  ...headers,
});

const check = (headers: IncomingHttpHeaders, options: { method?: string; origin?: OriginPolicy; body?: BodyKind; login?: boolean } = {}) =>
  checkAdminRequest(
    { method: options.method ?? "POST", headers },
    { origin: options.origin ?? TLS, csrf: options.login ? { kind: "login" } : { kind: "session", token: TOKEN }, body: options.body ?? "json" },
  );

describe("isUnsafeMethod", () => {
  it.each(["POST", "PUT", "PATCH", "DELETE", "post"])("counts %s as unsafe", (method) => expect(isUnsafeMethod(method)).toBe(true));
  it.each(["GET", "HEAD", "OPTIONS", "get"])("counts %s as safe", (method) => expect(isUnsafeMethod(method)).toBe(false));
});

describe("checkCsrfHeader", () => {
  it("takes the fixed value for login and nothing else", () => {
    expect(LOGIN_CSRF_VALUE).toBe("1");
    expect(checkCsrfHeader({ [CSRF_HEADER]: "1" }, { kind: "login" })).toBeNull();
    expect(checkCsrfHeader({ [CSRF_HEADER]: "2" }, { kind: "login" })).toBe("csrf-wrong");
    expect(checkCsrfHeader({ [CSRF_HEADER]: TOKEN }, { kind: "login" })).toBe("csrf-wrong");
  });

  it("takes the session's token once there is a session, and not the fixed login value", () => {
    expect(checkCsrfHeader({ [CSRF_HEADER]: TOKEN }, { kind: "session", token: TOKEN })).toBeNull();
    expect(checkCsrfHeader({ [CSRF_HEADER]: "1" }, { kind: "session", token: TOKEN })).toBe("csrf-wrong");
    expect(checkCsrfHeader({ [CSRF_HEADER]: `${TOKEN}x` }, { kind: "session", token: TOKEN })).toBe("csrf-wrong");
    expect(checkCsrfHeader({ [CSRF_HEADER]: TOKEN.slice(1) }, { kind: "session", token: TOKEN })).toBe("csrf-wrong");
    expect(checkCsrfHeader({ [CSRF_HEADER]: TOKEN.toUpperCase() }, { kind: "session", token: TOKEN })).toBe("csrf-wrong");
  });

  it("refuses a missing or empty header", () => {
    expect(checkCsrfHeader({}, { kind: "login" })).toBe("csrf-missing");
    expect(checkCsrfHeader({ [CSRF_HEADER]: "" }, { kind: "login" })).toBe("csrf-missing");
  });

  it("refuses a header sent twice, which Node delivers as one value joined with a comma", () => {
    expect(checkCsrfHeader({ [CSRF_HEADER]: "1, 1" }, { kind: "login" })).toBe("csrf-wrong");
    expect(checkCsrfHeader({ [CSRF_HEADER]: "1,1" }, { kind: "login" })).toBe("csrf-wrong");
    expect(checkCsrfHeader({ [CSRF_HEADER]: `${TOKEN}, ${TOKEN}` }, { kind: "session", token: TOKEN })).toBe("csrf-wrong");
    expect(checkCsrfHeader({ [CSRF_HEADER]: `1, ${TOKEN}` }, { kind: "session", token: TOKEN })).toBe("csrf-wrong");
  });
});

describe("checkOrigin", () => {
  it("lets a request without Origin pass", () => {
    expect(checkOrigin({ host: HOST }, TLS)).toBeNull();
    expect(checkOrigin({}, PROXY)).toBeNull();
  });

  it("wants https://<Host> when the server terminates TLS", () => {
    expect(checkOrigin({ host: HOST, origin: `https://${HOST}` }, TLS)).toBeNull();
    expect(checkOrigin({ host: HOST, origin: `http://${HOST}` }, TLS)).toBe("origin");
    expect(checkOrigin({ host: HOST, origin: "https://192.168.1.5:9999" }, TLS)).toBe("origin");
    expect(checkOrigin({ host: HOST, origin: "https://evil.example" }, TLS)).toBe("origin");
    expect(checkOrigin({ host: HOST, origin: `https://${HOST}/` }, TLS)).toBe("origin");
  });

  it("refuses the origin 'null' and an Origin without Host", () => {
    expect(checkOrigin({ host: HOST, origin: "null" }, TLS)).toBe("origin");
    expect(checkOrigin({ origin: `https://${HOST}` }, TLS)).toBe("origin");
  });

  it("wants the origin of the public URL behind a proxy and never compares with Host", () => {
    expect(checkOrigin({ host: "127.0.0.1:8420", origin: "https://zettel.example.org" }, PROXY)).toBeNull();
    expect(checkOrigin({ host: "zettel.example.org", origin: "https://zettel.example.org" }, PROXY)).toBeNull();
    expect(checkOrigin({ host: "evil.example", origin: "https://evil.example" }, PROXY)).toBe("origin");
    expect(checkOrigin({ host: "127.0.0.1:8420", origin: "https://127.0.0.1:8420" }, PROXY)).toBe("origin");
    expect(checkOrigin({ origin: "https://zettel.example.org" }, PROXY)).toBeNull();
  });
});

describe("checkFetchSite", () => {
  it.each(["same-origin", "none"])("accepts %s", (site) => expect(checkFetchSite({ "sec-fetch-site": site })).toBeNull());
  it.each(["cross-site", "same-site", "", "Same-Origin", "same-origin, cross-site", "same-origin, same-origin"])("refuses '%s'", (site) =>
    expect(checkFetchSite({ "sec-fetch-site": site })).toBe("fetch-site"),
  );
  it("accepts a request without the header, as an older browser or a command line sends it", () => expect(checkFetchSite({})).toBeNull());
});

describe("checkContentType", () => {
  it("wants application/json, with or without parameters, in any case", () => {
    for (const type of ["application/json", "application/json; charset=utf-8", "Application/JSON", " application/json "]) {
      expect(checkContentType({ "content-type": type }, "json")).toBeNull();
    }
  });

  it.each(["text/plain", "application/x-www-form-urlencoded", "multipart/form-data", "application/jsonx", "application/json-patch+json", "application/zip", ""])(
    "refuses '%s' where JSON is wanted",
    (type) => expect(checkContentType({ "content-type": type }, "json")).toBe("content-type"),
  );

  it("refuses a missing content type where a body is wanted", () => {
    expect(checkContentType({}, "json")).toBe("content-type");
    expect(checkContentType({}, "zip")).toBe("content-type");
  });

  it("wants application/zip for the upload and not JSON", () => {
    expect(checkContentType({ "content-type": "application/zip" }, "zip")).toBeNull();
    expect(checkContentType({ "content-type": "application/json" }, "zip")).toBe("content-type");
    expect(checkContentType({ "content-type": "application/x-zip-compressed" }, "zip")).toBe("content-type");
  });

  it("asks nothing of a request without a body", () => {
    expect(checkContentType({}, "none")).toBeNull();
    expect(checkContentType({ "content-type": "text/plain" }, "none")).toBeNull();
  });
});

describe("checkAdminRequest", () => {
  it("lets the page's own request through", () => {
    expect(check(own())).toBeNull();
    expect(check(own({ [CSRF_HEADER]: "1" }), { login: true })).toBeNull();
    expect(check(own({ origin: PROXY.kind === "proxy" ? PROXY.publicOrigin : "" }), { origin: PROXY })).toBeNull();
    expect(check(own({ "content-type": "application/zip" }), { body: "zip" })).toBeNull();
    expect(check(own({ "content-type": undefined }), { body: "none" })).toBeNull();
  });

  it.each(["POST", "PUT", "PATCH", "DELETE"])("checks a %s", (method) => {
    expect(check(own(), { method })).toBeNull();
    expect(check(own({ [CSRF_HEADER]: undefined }), { method })).toBe("csrf-missing");
  });

  it.each(["GET", "HEAD", "OPTIONS"])("asks nothing but the fetch site of a %s", (method) => {
    expect(check({}, { method })).toBeNull();
    expect(check({ "sec-fetch-site": "same-origin", origin: "https://evil.example" }, { method })).toBeNull();
    expect(check({ "sec-fetch-site": "none" }, { method })).toBeNull();
  });

  it.each(["GET", "HEAD", "OPTIONS", "POST"])("refuses a %s from another site, same-site included", (method) => {
    expect(check(own({ "sec-fetch-site": "cross-site" }), { method })).toBe("fetch-site");
    expect(check(own({ "sec-fetch-site": "same-site" }), { method })).toBe("fetch-site");
    expect(check(own({ "sec-fetch-site": "cross-site, same-origin" }), { method })).toBe("fetch-site");
  });

  it("refuses a header sent twice on a request", () => {
    expect(check(own({ [CSRF_HEADER]: `${TOKEN}, ${TOKEN}` }))).toBe("csrf-wrong");
    expect(check(own({ origin: `https://${HOST}, https://${HOST}` }))).toBe("origin");
  });

  it("refuses a missing CSRF header", () => expect(check(own({ [CSRF_HEADER]: undefined }))).toBe("csrf-missing"));
  it("refuses a wrong token", () => expect(check(own({ [CSRF_HEADER]: "forged" }))).toBe("csrf-wrong"));
  it("refuses the login value after login", () => expect(check(own({ [CSRF_HEADER]: "1" }))).toBe("csrf-wrong"));
  it("refuses a cross-site request even with a right token", () => expect(check(own({ "sec-fetch-site": "cross-site" }))).toBe("fetch-site"));
  it("refuses a same-site request from a sibling host", () => expect(check(own({ "sec-fetch-site": "same-site" }))).toBe("fetch-site"));
  it("refuses a foreign origin even with a right token", () => expect(check(own({ origin: "https://evil.example" }))).toBe("origin"));
  it("refuses Host as the origin behind a proxy", () => expect(check(own({ origin: `https://${HOST}` }), { origin: PROXY })).toBe("origin"));
  it("refuses a form post", () => expect(check(own({ "content-type": "application/x-www-form-urlencoded" }))).toBe("content-type"));
  it("refuses a text/plain post, the content type a cross-site form can send", () => expect(check(own({ "content-type": "text/plain" }))).toBe("content-type"));
  it("refuses an upload that says it is JSON", () => expect(check(own(), { body: "zip" })).toBe("content-type"));
});
