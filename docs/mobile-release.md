# Releasing the phone app

One-time setup and release steps for the phone app (`mobile/`, plan `docs/server-und-mobile.md`, step 4.7). The pipeline is wired in `.github/workflows/build.yml`. What still has to be done by hand is creating the keys and the store accounts, which never end up in this repo.

## TL;DR

1. Create the Android release key and add it as three GitHub secrets.
2. Register the bundle ID, create the app in App Store Connect and an App Store Connect API key, then add four GitHub secrets.
3. Tag a release as usual (`docs/auto-update-setup.md`). The draft release gets `Zettel_<version>_android.apk`, and the iOS build goes to TestFlight.

Without the secrets a tag still builds the desktop release. The `prepare` job then warns that the APK and the TestFlight upload are missing.

## What a tag builds

| Job | Runner | Result |
|---|---|---|
| `android` | ubuntu-22.04 | On a tag: one universal APK (64- and 32-bit ARM), signed with the release key and checked with `apksigner`, attached to the draft release. Elsewhere, or without the key, the job still runs as a check that the minified release build compiles, and it uploads nothing; the release key signs nothing but tags. A failed `android` job does not hold back the desktop release, so the checklist below looks for the APK. |
| `ios` | macos-26 | Only on tags with the Apple secrets. Builds with `mobile/scripts/ios-app-store.sh` (`tauri ios build --export-method app-store-connect`) and uploads with `xcrun altool --upload-app` to App Store Connect, where the build appears in TestFlight. |

On pushes and pull requests to `main`, `android` runs too. Debug builds for every pull request that touches the app come from `mobile.yml`. Started by hand, `mobile.yml` also runs `ios-app-store`, which builds and signs the App Store IPA with the same script as `ios` and checks its signatures, but uploads nothing (see [Live Activity extension](#live-activity-extension)).

## Android

### Release key

```bash
keytool -genkeypair -v -keystore zettel-release.jks -storetype PKCS12 \
  -keyalg RSA -keysize 4096 -validity 10000 -alias zettel
```

Keep the keystore and its password in your password manager and in a second safe place. Android installs an update only if it is signed with the same key. A lost key means every user has to uninstall the app, which deletes its pairing and outbox, and install it again.

PKCS12 keystores have a single password, which is used both as the store password and the key password. Avoid `\` in it: `keystore.properties` is a Java properties file, where a backslash starts an escape.

### GitHub secrets

| Secret | Value |
|---|---|
| `ANDROID_KEY_BASE64` | The keystore as Base64: `base64 -w0 zettel-release.jks`, or in PowerShell `[Convert]::ToBase64String([IO.File]::ReadAllBytes("zettel-release.jks"))` |
| `ANDROID_KEY_ALIAS` | `zettel`, or the alias given to `keytool` |
| `ANDROID_KEY_PASSWORD` | The keystore password |

The job writes `mobile/src-tauri/gen/android/keystore.properties` from these values. `app/build.gradle.kts` signs release builds with what that file names and leaves them unsigned without it. The file is gitignored.

### Local release build

```properties
# mobile/src-tauri/gen/android/keystore.properties (gitignored)
keyAlias=zettel
password=<keystore password>
storeFile=C:/path/to/zettel-release.jks
```

Then run `pnpm tauri android build --apk` in `mobile/`. On Windows without Developer Mode, the symlink step fails. In that case copy `target/<triple>/release/libzettel_mobile_lib.so` into `gen/android/app/src/main/jniLibs/<abi>/` and run `gradlew assemble<Arch>Release -x rustBuild<Arch>Release`.

Release builds are minified with R8. A library that finds its classes by reflection breaks only there; ML Kit, which the QR scanner uses, crashed on the first camera frame until `app/proguard-rules.pro` kept it. Before relying on a new plugin, install a release build and try what it does.

### Verifying and updating

Publish the certificate fingerprint once (README or release notes), so users can check an APK they downloaded:

```bash
apksigner verify --print-certs Zettel_<version>_android.apk
```

The app has no updater. A new APK installs over the old one and keeps the pairing. Tauri derives the version code from the version (`major * 1000000 + minor * 1000 + patch`), so a release candidate and its stable release share a code. Android accepts an install with the same code and refuses only a lower one.

## iOS

### Accounts

1. Join the Apple Developer Program.
2. Under Certificates, Identifiers & Profiles → Identifiers, register an App ID (type App, explicit) with the bundle ID `digital.laux.zettel.mobile`. No capabilities are needed. App Store Connect offers only registered bundle IDs when you create an app. The Live Activity extension's ID, `digital.laux.zettel.mobile.TimerActivity`, needs no step here: the build registers it through the API (see [Live Activity extension](#live-activity-extension)).
3. In App Store Connect, create the app (Apps → +) with that bundle ID. The record has to exist before the first upload. App Store Connect refuses new apps until the account holder has accepted the current Paid Applications agreement and, for the EU, entered the DAC7 information (both under Business). The name "Zettel" is taken in the App Store, so the record is called "Zettel – Rechnungen".
4. Under Users and Access → Integrations → App Store Connect API, create a team key with the Admin role, which automatic signing needs for certificates and profiles. Download the `.p8` file; it can be downloaded only once.

### GitHub secrets

| Secret | Value |
|---|---|
| `APPLE_API_KEY` | The key ID (column "Key ID") |
| `APPLE_API_ISSUER` | The issuer ID shown above the key table |
| `APPLE_API_KEY_P8` | The content of `AuthKey_<key id>.p8`, including the BEGIN and END lines |
| `APPLE_DEVELOPMENT_TEAM` | The team ID (Membership details) |

The job writes the key to the runner's temporary folder only and passes it as `APPLE_API_KEY_PATH`.

The Xcode project is generated in CI by `mobile/scripts/ios-project.sh`, which every iOS job runs (`tauri ios init` with Zettel's template, see below). Its asset catalog starts with the template icon, so the script copies `mobile/src-tauri/icons/ios/` over it. These icons have no alpha channel, because App Store Connect rejects a transparent app icon; after regenerating them, check that again.

Apple asks apps for a privacy manifest (`PrivacyInfo.xcprivacy`) when they or their libraries use certain APIs (file timestamps, `UserDefaults`, disk space). Whether the generated project needs one shows only on the first upload: App Store Connect then names the missing reasons by e-mail. Add the file to the Xcode project in that case.

### Versions

The App Store accepts at most three numbers as a version. `mobile/scripts/ios-app-store.sh` sets `CFBundleShortVersionString` to the tag without its pre-release part, so `v0.30.0-rc.2` goes up as 0.30.0. It sets `CFBundleVersion` to the workflow run number, so every upload has a higher build number. The Live Activity extension gets the same two values, as App Store Connect requires of an embedded extension. Once 0.30.0 has been released in the App Store, App Store Connect takes no more builds of 0.30.0; the next upload needs a later version.

App Store Connect accepts only builds made with a current iOS SDK (the iOS 26 SDK now, the iOS 27 SDK from April 2027). All three iOS jobs (`ios` in `build.yml`, `ios` and `ios-app-store` in `mobile.yml`) therefore run on `macos-26`, whose default Xcode provides it; when Apple raises the minimum, move them to the image whose default Xcode has the new SDK.

### Live Activity extension

While a timer started on the phone runs, iOS shows it as a Live Activity on the Lock Screen and in the Dynamic Island (from iOS 16.2). That takes a widget extension, `TimerActivity` with the bundle ID `digital.laux.zettel.mobile.TimerActivity`, embedded in the app under `PlugIns/`:

- `mobile/src-tauri/ios/project.yml` is the XcodeGen template that `ios-project.sh` passes to `tauri ios init` (`bundle > iOS > template`): Tauri CLI's own template plus the blocks marked `Zettel:`, which add the extension target and link ActivityKit weakly. Its header names the CLI version it was copied from (`# tauri-cli: <version>`), and `ios-project.sh` stops when the installed CLI is another one. After a Tauri CLI update, take over the new CLI's template, keep these blocks and update that line.
- The extension's code is in `mobile/src-tauri/ios/TimerActivity/`. Its attributes type, `TimerActivityAttributes.swift`, lives in the device plugin (`mobile/src-tauri/plugins/device/ios/Sources/`) and is compiled into both.
- The template gives the extension the app's version, build number and development team. Signing is automatic for both. With the API key, `tauri ios build` archives unsigned and signs only while exporting the IPA, where `xcodebuild -allowProvisioningUpdates` creates the profiles. It cannot register a bundle ID there ("Automatic signing cannot register bundle identifier"), so `ios-app-store.sh` first runs `mobile/scripts/ios-register-bundle-ids.mjs`: for every `PRODUCT_BUNDLE_IDENTIFIER` in the template it asks the App Store Connect API (`GET /v1/bundleIds`, compared exactly, since the filter also matches longer IDs) and registers a missing one as an iOS bundle ID (`POST /v1/bundleIds`, named "Zettel <target>"). The Admin key may do that. A new extension therefore needs no step in the developer portal.
- `Info.ios.plist` sets `NSSupportsLiveActivities`.

The simulator job in `mobile.yml` fails when the app has no extension, when the extension's version or build number differs from the app's, or when the app links ActivityKit strongly (it would then not start before iOS 16.1). Whether signing works shows only with the real keys: before the first tag with a change to the extension or its signing, run the Mobile workflow by hand on the branch (Actions → Mobile → Run workflow, or `gh workflow run mobile.yml --ref <branch>`). Its `ios-app-store` job runs `ios-app-store.sh` like the TestFlight job, then verifies the signatures of the app and the extension in the IPA, without an upload.

### Export compliance

Zettel encrypts only the TLS connection to the user's own Zettel Server (rustls). That TLS is exempt encryption, so `Info.ios.plist` sets `ITSAppUsesNonExemptEncryption` to `false`, and App Store Connect no longer asks about encryption for each build. If the app ever encrypts anything beyond that connection, revisit this answer before the next upload.

## App Store information

- **App Privacy:** "Data Not Collected". The app sends data only to the Zettel Server the user pairs it with and runs themselves. The developer receives nothing, and there is no analytics, crash reporting, advertising or tracking (https://jonax1337.github.io/Zettel/recht/datenschutz/).
- **Tracking:** none, so the App Tracking Transparency prompt is not needed.
- **Camera:** the purpose string in `mobile/src-tauri/Info.ios.plist` names both uses, the pairing QR code and receipt photos.
- **Sign-in:** not required. The review needs no account or server.
- **Notes for App Review** (English, pasted into the "App Review Information" notes):

  > Zettel is the companion app for Zettel Server, a server that freelancers run themselves for their invoicing data. There is no account and no central service. To review the app without a server, tap "Ohne Server ausprobieren" ("try without a server") on the first screen. The app then shows sample customers, invoices and time entries stored on the device. Timers, manual entries and receipt photos work against this sample data, and nothing leaves the device. "Beenden" in the banner ends the demo.

## Release checklist (in addition to `docs/auto-update-setup.md`)

1. The draft release contains `Zettel_<version>_android.apk`, and the log of the `android` job shows the expected certificate fingerprint.
2. The build appears in App Store Connect under TestFlight once processing has finished (usually within half an hour), with the version and build number from the `ios` job.
3. Install the APK on an Android phone and the TestFlight build on an iPhone. Try pairing by QR code, a timer, and a receipt photo.
