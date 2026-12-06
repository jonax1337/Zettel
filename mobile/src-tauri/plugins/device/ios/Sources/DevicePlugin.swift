import Foundation
import Security
import SwiftRs
import Tauri
import UIKit
import WebKit

struct KeyArgs: Decodable {
  let key: String
}

struct KeyValueArgs: Decodable {
  let key: String
  let value: String
}

struct UriArgs: Decodable {
  let uri: String
}

/// Secrets in the iOS Keychain, readable only on this device and only after its first unlock, and
/// links handed to the phone's own apps. Called by the app's Rust code, not by the webview.
class DevicePlugin: Plugin {
  private let service = "digital.laux.zettel.mobile"
  /// Set in UserDefaults, which an uninstall removes; the Keychain survives it.
  private let installedKey = "zettel.installed"

  /// The page lays itself out under the system bars with env(safe-area-inset-*); a scroll view that
  /// insets its content as well leaves an empty band below the tab bar.
  override func load(webview: WKWebView) {
    webview.scrollView.contentInsetAdjustmentBehavior = .never
    forgetSecretsOfEarlierInstall()
    excludeAppDataFromBackup()
  }

  /// The app's data folder (Tauri's app_data_dir: Application Support/<bundle id>) holds the outbox and
  /// a phone timer of one pairing; like on Android it stays out of iCloud and computer backups.
  private func excludeAppDataFromBackup() {
    guard let support = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first,
      let bundleId = Bundle.main.bundleIdentifier
    else { return }
    var folder = support.appendingPathComponent(bundleId, isDirectory: true)
    do {
      try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
      var values = URLResourceValues()
      values.isExcludedFromBackup = true
      try folder.setResourceValues(values)
    } catch {
      NSLog("Zettel: data folder stays in backups: \(error)")
    }
  }

  /// A reinstalled app starts unpaired, as on Android, instead of finding the old token.
  private func forgetSecretsOfEarlierInstall() {
    let defaults = UserDefaults.standard
    if defaults.bool(forKey: installedKey) { return }
    let all: [String: Any] = [
      kSecClass as String: kSecClassGenericPassword,
      kSecAttrService as String: service,
    ]
    SecItemDelete(all as CFDictionary)
    defaults.set(true, forKey: installedKey)
  }

  private func item(_ key: String) -> [String: Any] {
    [
      kSecClass as String: kSecClassGenericPassword,
      kSecAttrService as String: service,
      kSecAttrAccount as String: key,
    ]
  }

  @objc public func setSecret(_ invoke: Invoke) throws {
    let args = try invoke.parseArgs(KeyValueArgs.self)
    SecItemDelete(item(args.key) as CFDictionary)
    var entry = item(args.key)
    entry[kSecValueData as String] = Data(args.value.utf8)
    entry[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
    let status = SecItemAdd(entry as CFDictionary, nil)
    if status == errSecSuccess {
      invoke.resolve()
    } else {
      invoke.reject("Der Schlüsselbund hat das Speichern abgelehnt (\(status)).")
    }
  }

  @objc public func getSecret(_ invoke: Invoke) throws {
    let args = try invoke.parseArgs(KeyArgs.self)
    var query = item(args.key)
    query[kSecReturnData as String] = true
    query[kSecMatchLimit as String] = kSecMatchLimitOne
    var found: AnyObject?
    let status = SecItemCopyMatching(query as CFDictionary, &found)
    if status == errSecItemNotFound {
      invoke.resolve(["value": nil])
    } else if status == errSecSuccess, let data = found as? Data, let value = String(data: data, encoding: .utf8) {
      invoke.resolve(["value": value])
    } else {
      invoke.reject("Der Schlüsselbund ist nicht lesbar (\(status)).")
    }
  }

  @objc public func openUri(_ invoke: Invoke) throws {
    let args = try invoke.parseArgs(UriArgs.self)
    guard let url = URL(string: args.uri) else {
      invoke.reject("Der Link ist ungültig.")
      return
    }
    DispatchQueue.main.async {
      UIApplication.shared.open(url) { opened in
        if opened {
          invoke.resolve()
        } else {
          invoke.reject("Auf diesem Telefon ist keine App dafür eingerichtet.")
        }
      }
    }
  }

  /// The webview's camera on iOS leaves no copy in the app's folders.
  @objc public func discardCameraPhotos(_ invoke: Invoke) throws {
    invoke.resolve()
  }

  @objc public func deleteSecret(_ invoke: Invoke) throws {
    let args = try invoke.parseArgs(KeyArgs.self)
    let status = SecItemDelete(item(args.key) as CFDictionary)
    if status == errSecSuccess || status == errSecItemNotFound {
      invoke.resolve()
    } else {
      invoke.reject("Der Schlüsselbund hat das Löschen abgelehnt (\(status)).")
    }
  }
}

@_cdecl("init_plugin_zettel_device")
public func initPlugin() -> Plugin {
  return DevicePlugin()
}
