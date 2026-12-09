import { fileURLToPath } from "node:url";
import { defineConfig } from "astro/config";
import starlight from "@astrojs/starlight";
import { satteri } from "@astrojs/markdown-satteri";
import starlightLinksValidator from "starlight-links-validator";
import { repoLinks } from "./src/plugins/repo-links.mjs";

const repoRoot = fileURLToPath(new URL("..", import.meta.url));
const siteRoot = fileURLToPath(new URL(".", import.meta.url));

export default defineConfig({
  site: "https://jonax1337.github.io",
  base: "/Zettel",
  markdown: { processor: satteri({ hastPlugins: [repoLinks({ repoRoot, siteRoot })] }) },
  integrations: [
    starlight({
      title: "Zettel",
      description:
        "Handbuch für Zettel: Rechnungen, Ausgaben und Steuer-Vorbereitung für Selbstständige. Lokal, ohne Cloud, ohne Abo.",
      locales: { root: { label: "Deutsch", lang: "de" } },
      logo: {
        light: "./src/assets/logo-light.svg",
        dark: "./src/assets/logo-dark.svg",
        alt: "Zettel",
        // The logo files contain the wordmark.
        replacesTitle: true,
      },
      favicon: "/favicon.svg",
      social: [
        { icon: "github", label: "GitHub", href: "https://github.com/jonax1337/zettel" },
      ],
      editLink: { baseUrl: "https://github.com/jonax1337/zettel/edit/main/website/" },
      lastUpdated: true,
      customCss: [
        "@fontsource/nunito/latin-800.css",
        "@fontsource/nunito-sans/latin-400.css",
        "@fontsource/nunito-sans/latin-400-italic.css",
        "@fontsource/nunito-sans/latin-600.css",
        "@fontsource/nunito-sans/latin-700.css",
        "./src/styles/custom.css",
      ],
      plugins: [starlightLinksValidator()],
      sidebar: [
        { label: "Erste Schritte", items: [{ autogenerate: { directory: "start" } }] },
        { label: "Verkauf", items: [{ autogenerate: { directory: "verkauf" } }] },
        { label: "Einkauf", items: [{ autogenerate: { directory: "einkauf" } }] },
        { label: "Kontakte", items: [{ autogenerate: { directory: "kontakte" } }] },
        { label: "Finanzen", items: [{ autogenerate: { directory: "finanzen" } }] },
        { label: "Steuer", items: [{ autogenerate: { directory: "steuer" } }] },
        { label: "Export und Prüfung", items: [{ autogenerate: { directory: "export" } }] },
        { label: "Daten und Einstellungen", items: [{ autogenerate: { directory: "daten" } }] },
        { label: "Zettel Server und Handy", items: [{ autogenerate: { directory: "server" } }] },
        { label: "Recht und Sicherheit", items: [{ autogenerate: { directory: "recht" } }] },
        { label: "Hilfe", items: [{ autogenerate: { directory: "hilfe" } }] },
        {
          label: "Mitmachen",
          items: [
            {
              label: "Beitragen (CONTRIBUTING.md)",
              link: "https://github.com/jonax1337/zettel/blob/main/CONTRIBUTING.md",
            },
            { label: "GitHub Discussions", link: "https://github.com/jonax1337/zettel/discussions" },
            { label: "Releases", link: "https://github.com/jonax1337/zettel/releases" },
          ],
        },
      ],
    }),
  ],
});
