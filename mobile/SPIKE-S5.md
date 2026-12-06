# Spike S5: Tauri Mobile (Android-Emulator)

Stand 2026-12-06, Branch `spike/s5-tauri-mobile`, wird nicht gemergt. Geprüft auf einem Android-15-Emulator (x86_64, google_apis), gebaut unter Windows mit tauri-cli 2.12.6, tauri 2.12.7, AGP 9.3.1, Gradle 9.6.1, NDK 30, JDK 17. Kein iPhone, kein echtes Android-Gerät.

| Probe | Ergebnis |
|---|---|
| Foto aufnehmen, an Server mit selbst signiertem Zertifikat senden | bestanden: `ACTION_IMAGE_CAPTURE` in den Cache der App (Kotlin, `CapturePlugin`), Upload aus Rust; Datei landet als `Handy … .jpg` in `Eingang/`. Ebenso Bild aus der Systemauswahl. |
| Nur mit passendem Fingerabdruck | bestanden: rustls mit eigenem `ServerCertVerifier` (SHA-256 über das DER des Zertifikats); falscher Fingerabdruck bricht im Handshake ab. |
| Daten überleben einen Neustart | bestanden: Datei im Datenordner und Token nach `force-stop` und nach Kaltstart des Emulators. |
| Token im Schlüsselspeicher | bestanden mit Einschränkung: AES-256-GCM-Schlüssel im Android Keystore, in `shared_prefs` nur IV und Chiffrat. Der Emulator meldet Sicherheitsstufe 0 (Software); TEE bzw. StrongBox zeigt erst ein echtes Gerät. |

Befunde für Phase 4:
- `<input type="file">` öffnet unter Android nur die Fotoauswahl (`capture` wird ignoriert), und `File.arrayBuffer()` scheitert danach mit `NotReadableError`. Fotos also nativ aufnehmen und auswählen, als Datei in den Cache der App legen und aus Rust hochladen; das passt zum Ausgangskorb (Fotos als Dateien).
- Der Inhalt liegt unter der Statusleiste (Edge-to-Edge ab Android 15): Die Oberfläche braucht `env(safe-area-inset-*)`.
- `tauri android build` legt die `.so` per Symlink in `jniLibs`; unter Windows ohne Entwicklermodus scheitert das. Ausweg ohne Systemänderung: `.so` kopieren und `gradlew assembleX86_64Debug -x rustBuildX86_64Debug`. In der CI (Linux, macOS) tritt das nicht auf.
- `rustls::crypto::ring::default_provider` ist veraltet (kein Post-Quanten-Austausch); `aws-lc-rs` für Android ist ungeprüft.
- Die generierte App setzt `compileSdk = 37`; AGP lädt die Plattform selbst nach.
- Debug-APK x86_64: 174 MB (unoptimiert, mit Symbolen); die Release-Größe misst 4.1.
