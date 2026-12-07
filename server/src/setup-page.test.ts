import { describe, expect, it } from "vitest";
import { SETUP_SESSION_HEADER, SETUP_TOKEN_HEADER } from "./setup-link";
import { SETUP_CSS, SETUP_JS, SETUP_PAGE } from "./setup-page";

describe("the setup page", () => {
  it("runs under the strict policy of the admin page: no inline script or style, no handler in the markup", () => {
    expect(SETUP_PAGE).not.toMatch(/<script(?![^>]*\bsrc=)/);
    expect(SETUP_PAGE).not.toMatch(/<style|\sstyle=|\son[a-z]+=/);
    expect(SETUP_PAGE).toContain('<script src="/setup.js" defer></script>');
    expect(SETUP_PAGE).toContain('<link rel="stylesheet" href="/setup.css">');
  });

  it("puts what the server says into the page as text, never as markup", () => {
    for (const markup of ["innerHTML", "outerHTML", "insertAdjacentHTML", "document.write", "eval(", "new Function"]) {
      expect(SETUP_JS, markup).not.toContain(markup);
    }
  });

  it("sends the token and the session key in the headers the server reads", () => {
    expect(SETUP_JS).toContain(`"${SETUP_TOKEN_HEADER}"`);
    expect(SETUP_JS).toContain(`"${SETUP_SESSION_HEADER}"`);
  });

  it("removes the fragment with the token from the address before its first request", () => {
    expect(SETUP_JS.indexOf("history.replaceState")).toBeGreaterThan(-1);
    expect(SETUP_JS.indexOf("history.replaceState")).toBeLessThan(SETUP_JS.indexOf("fetch("));
  });

  it("tells to compare the certificate with the log before confirming, not with the page", () => {
    expect(SETUP_JS).toContain("Vergleiche vor dem Bestätigen den Fingerabdruck im Zertifikat der Warnung mit dem im Protokoll des Servers");
    expect(SETUP_JS).toContain("Der Fingerabdruck hier ist nur eine spätere Kontrolle");
  });

  it("is styled with the admin page's sheet", () => {
    expect(SETUP_CSS).toContain("font: 15px/1.5 system-ui");
  });
});
