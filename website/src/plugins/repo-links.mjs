import path from "node:path";
import { fileURLToPath } from "node:url";

const REPO_BLOB_URL = "https://github.com/jonax1337/zettel/blob/main/";

const isRelativeFileLink = (href) => !/^([a-z][a-z0-9+.-]*:|\/|#)/i.test(href);

/**
 * Sätteri plugin for Markdown files outside website/ that pages import (docs/verfahrensdokumentation.md,
 * CHANGELOG.md). Their relative links work on GitHub but lead nowhere on the site, so each one is pointed
 * at the file on GitHub. Their own first level-1 heading is dropped, because the importing page already
 * carries the title. Files inside website/ are left alone: they link with absolute paths.
 */
export function repoLinks({ repoRoot, siteRoot }) {
  return (factoryContext) => {
    if (!factoryContext.fileURL) return null;
    const file = fileURLToPath(factoryContext.fileURL);
    if (!path.relative(siteRoot, file).startsWith("..")) return null;

    const sourceDir = path.dirname(path.relative(repoRoot, file));
    let titleRemoved = false;
    return {
      name: "repo-links",
      element: {
        filter: ["a", "h1"],
        visit(link, ctx) {
          if (link.tagName === "h1") {
            if (!titleRemoved) ctx.removeNode(link);
            titleRemoved = true;
            return;
          }
          const href = link.properties?.href;
          if (typeof href !== "string" || !isRelativeFileLink(href)) return;
          const [target, ...anchor] = href.split("#");
          const repoPath = path.posix.normalize(path.join(sourceDir, target).replaceAll("\\", "/"));
          ctx.setProperty(link, "href", REPO_BLOB_URL + repoPath + (anchor.length ? "#" + anchor.join("#") : ""));
        },
      },
    };
  };
}
