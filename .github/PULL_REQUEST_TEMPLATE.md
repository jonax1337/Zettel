## Was ändert sich?

<!-- 1–3 Sätze: was tut dieser PR? -->

## Warum?

<!-- Motivation, verlinkte Issues -->

## Checks

- [ ] `pnpm check` und `pnpm test` sind grün
- [ ] Falls Rust betroffen: `cargo fmt --all`, `cargo clippy --workspace --all-targets -- -D warnings`, `cargo test --workspace --lib --bins` (in `src-tauri/`)
- [ ] Falls Sidecar/CLI betroffen: `pytest` in `sidecar/`
- [ ] Manuell getestet (mind. Happy-Path)
- [ ] Falls Sidecar/ZUGFeRD betroffen: Beispiel-Rechnung gegen einen Validator geprüft
- [ ] Falls UI-Änderung: keine Regression bei Light/Dark-Theme
- [ ] Falls sich Verhalten für Anwender ändert: Handbuch unter `website/` nachgezogen
- [ ] Falls Konventionen geändert wurden: `CLAUDE.md` bzw. Bereichs-`CLAUDE.md` und `docs/` nachgezogen
- [ ] CHANGELOG.md (Unreleased-Block) ergänzt
