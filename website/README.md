# Zettel-Doku

Handbuch für Anwender:innen von Zettel, als Website gebaut mit [Astro Starlight](https://starlight.astro.build/). Veröffentlicht wird sie über GitHub Pages unter <https://jonax1337.github.io/Zettel/>.

## Lokal starten

Voraussetzungen: Node.js ab 22.23.4 und [pnpm](https://pnpm.io/). Die Website ist ein eigenes pnpm-Projekt und nicht Teil des Workspaces im Repository-Root; alle Befehle laufen in `website/`.

```bash
pnpm install
pnpm dev      # Entwicklungsserver auf http://localhost:4321/Zettel/
pnpm build    # Seiten bauen und interne Links prüfen (Ausgabe in dist/)
pnpm preview  # gebaute Seite ansehen
```

Der Build bricht bei einem kaputten internen Link ab. Der Workflow [`.github/workflows/docs.yml`](../.github/workflows/docs.yml) baut bei jedem Pull Request und veröffentlicht beim Push auf `main`.

## Wo die Seiten liegen

- Seiten: `src/content/docs/<bereich>/<seite>.md` (`.mdx`, wenn Komponenten gebraucht werden). Die Startseite ist `src/content/docs/index.mdx`.
- Seitenleiste: Jeder Bereich ist ein Ordner und eine Gruppe in `astro.config.mjs`; die Reihenfolge der Seiten steht im Frontmatter (`sidebar.order`).
- Screenshots: `src/assets/screenshots/`, Beispieldateien zum Herunterladen: `public/beispiele/`.
- Farben und Schriften: `src/styles/custom.css` (nach den Gestaltungsregeln in `branding/buerofreund/`).
- Zwei Seiten binden Dateien außerhalb von `website/` ein: die Verfahrensdokumentation (`docs/verfahrensdokumentation.md`) und die Versionshinweise (`CHANGELOG.md`). Relative Links in diesen Dateien (z. B. `./docs/roadmap-1.0.md`) setzt `src/plugins/repo-links.mjs` beim Bauen auf den Link zur Datei auf GitHub um.

## Seiten schreiben

Die Schreibregeln stehen in [`docs/README.md`](../docs/README.md#dokumentation-schreiben).
