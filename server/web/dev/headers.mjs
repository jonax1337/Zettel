// The headers the server sends with the pages and their assets (plan 3.8), kept here for the dev server. The
// server's own copy is `server/src/web-headers.ts`; the CSP spike (plan 5, WP5 step 1) uses these exact values.

export const CSP = [
  "default-src 'none'",
  "script-src 'self'",
  "style-src 'self'",
  "font-src 'self'",
  "img-src 'self' data:",
  "connect-src 'self'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'",
].join("; ");

export const PAGE_HEADERS = {
  "content-security-policy": process.env.ZETTEL_WEB_CSP ?? CSP,
  "x-frame-options": "DENY",
  "referrer-policy": "no-referrer",
  "x-content-type-options": "nosniff",
  "cross-origin-opener-policy": "same-origin",
  "cross-origin-resource-policy": "same-origin",
  "cache-control": "no-store",
};

export const ASSET_HEADERS = {
  "x-content-type-options": "nosniff",
  "cross-origin-resource-policy": "same-origin",
  "cache-control": "public, max-age=31536000, immutable",
};

export const API_HEADERS = { "cache-control": "no-store", "x-frame-options": "DENY", "cross-origin-resource-policy": "same-origin" };
