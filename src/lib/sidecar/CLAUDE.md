# PDF-Vorschau (`src/lib/sidecar/`) — Claude Code Context

Gilt für `src/lib/sidecar/`. Das Beleg-Blatt (`render_document_html`) und die PDF-Vorlagen beschreibt `sidecar/CLAUDE.md`; projektweite Regeln stehen in der Root-`CLAUDE.md`.

## PDF-Vorschau
- **PDF-Vorschau** (`generate_preview` im Sidecar, `src/lib/sidecar/pdf-preview.ts`) gibt es für Rechnungs-, Stornorechnungs- und Angebotsentwürfe. Sie fixiert nichts: keine Nummer (der DRAFT-Platzhalter bleibt), kein Siegel, kein Audit-Eintrag, keine Archivierung oder Versionierung, kein XML, kein PDF/A, kein Zahlungs-QR, „ENTWURF“ auf jeder Seite, Einstellungen werden gelesen, nicht angelegt.
- Die **No-Write-Garantie** sichert `src/lib/sidecar/pdf-preview.test.ts` gegen eine echte DB (nichts ändert sich, zur Kontrolle ändert das echte Ausstellen sie). Wer die Vorschau erweitert, hält den Test grün und fügt keinen Schreibzugriff hinzu.
- Verbunden mit einem Zettel Server liegt die Vorschau auf dem Server; `openPreviewPdf` (`src/lib/device/download.ts`) lädt sie zuerst in den Vorschau-Ordner der App (`download_server_preview`), `open_pdf_preview` öffnet nur diese Kopie. Die No-Write-Garantie prüft `pdf-preview.test.ts` lokal und im Projekt „transport“, `server/src/connected.test.ts` gegen den Server-Prozess.
- Die Datei liegt im **Cache-Ordner der App** (`src-tauri/core/src/files.rs`: `<app_cache_dir>/pdf-preview/Vorschau-<Art>-<id>.pdf`), nie im Dokumente-Root (sonst landet ein Nicht-Beleg in PDF-Ordnern, Versionen und Backups; `preview_dir` lehnt das ab). Pro Dokument eine Datei, beim App-Start und -Ende gelöscht (`clear_pdf_previews`); `open_pdf_preview` öffnet nur Vorschaudateien. „Daten löschen“ räumt die Vorschauen ebenfalls (Command `discard_pdf_previews`).
- Ein verworfener Entwurf bietet die Vorschau statt PDF-Erzeugung und Mail an. Blatt und Vorschau zeigen die Kundendaten, die das Ausstellen als Snapshot nähme (`shown-document.ts`).
