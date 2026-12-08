/**
 * What the policy allows (plan section 0): scripts, styles, fonts and images from the server's own address and
 * `data:` images (the QR code), calls only to itself, nothing framed, no base or form targets. No `style-src-attr`
 * and no HSTS: nothing loosens this without a measured reason (a self-signed certificate would make HSTS lock users out).
 */
export const CONTENT_SECURITY_POLICY =
  "default-src 'none'; script-src 'self'; style-src 'self'; font-src 'self'; img-src 'self' data:; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

/** The pages themselves (setup and administration). */
export const PAGE_HEADERS = {
  "content-security-policy": CONTENT_SECURITY_POLICY,
  "x-frame-options": "DENY",
  "referrer-policy": "no-referrer",
  "x-content-type-options": "nosniff",
  "cross-origin-opener-policy": "same-origin",
  "cross-origin-resource-policy": "same-origin",
  "cache-control": "no-store",
};

/** Built scripts, styles and fonts: their names carry a hash, so they never change. */
export const ASSET_HEADERS = {
  "x-content-type-options": "nosniff",
  "cross-origin-resource-policy": "same-origin",
  "cache-control": "public, max-age=31536000, immutable",
};

/** Answers of `/api/admin/*`, on top of what `send()` adds. */
export const ADMIN_API_HEADERS = {
  "cache-control": "no-store",
  "x-frame-options": "DENY",
  "cross-origin-resource-policy": "same-origin",
};
