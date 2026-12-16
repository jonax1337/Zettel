import Foundation
import Security
import SwiftRs
import Tauri
import UIKit
import WebKit

#if canImport(ActivityKit)
  import ActivityKit
#endif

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

struct TabItemArgs: Decodable {
  let label: String
  /// An SF Symbol; the selected tab shows its ".fill" variant.
  let symbol: String
}

enum TabBarTheme: String, Decodable {
  case light
  case dark
}

/// What the tab bar shows, sent whole on every change (tab_bar.rs).
struct TabBarStateArgs: Decodable {
  let selected: Int?
  let badges: [String?]
  let theme: TabBarTheme
  /// "#rrggbb"
  let tint: String
  let hidden: Bool
}

struct ShowTabBarArgs: Decodable {
  let items: [TabItemArgs]
  let state: TabBarStateArgs
}

struct TabBarShown: Encodable {
  let height: Double
}

/// A phone timer as timer_activity.rs sends it.
struct TimerActivityArgs: Decodable {
  let timerId: String
  let projectName: String
  let description: String
  /// Unix seconds.
  let startedAt: Double
}

struct SyncTimerActivityArgs: Decodable {
  /// nil while no timer runs on the phone.
  let timer: TimerActivityArgs?
}

/// The window event the page listens for, with the index of the tapped tab as its detail.
private let tabTappedEvent = "zettel-tab"

/// Secrets in the iOS Keychain, readable only on this device and only after its first unlock, links
/// handed to the phone's own apps, the system's tab bar under the page and the phone timer's Live
/// Activity. Called by the app's Rust code, not by the webview.
class DevicePlugin: Plugin, UITabBarDelegate {
  private let service = "digital.laux.zettel.mobile"
  /// Set in UserDefaults, which an uninstall removes; the Keychain survives it.
  private let installedKey = "zettel.installed"
  /// Both only touched on the main thread.
  private weak var webview: WKWebView?
  private var tabBar: UITabBar?

  /// The page lays itself out under the system bars with env(safe-area-inset-*); a scroll view that
  /// insets its content as well leaves an empty band below the tab bar.
  override func load(webview: WKWebView) {
    self.webview = webview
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

  /// Puts the tab bar on the webview (again after a reload of the page, then with the same bar) and
  /// answers with its height, which includes the home indicator's area.
  @objc public func showTabBar(_ invoke: Invoke) throws {
    let args = try invoke.parseArgs(ShowTabBarArgs.self)
    DispatchQueue.main.async {
      guard let webview = self.webview else {
        invoke.reject("Die Seite der App ist noch nicht da.")
        return
      }
      let bar = self.tabBar ?? self.mountTabBar(on: webview)
      let items = args.items.enumerated().map { index, tab -> UITabBarItem in
        let item = UITabBarItem(title: tab.label, image: UIImage(systemName: tab.symbol), tag: index)
        item.selectedImage = UIImage(systemName: "\(tab.symbol).fill")
        return item
      }
      bar.setItems(items, animated: false)
      self.apply(args.state, to: bar)
      webview.layoutIfNeeded()
      let height = bar.frame.height
      guard height > 0 else {
        bar.removeFromSuperview()
        self.tabBar = nil
        invoke.reject("Die Tab-Leiste ließ sich nicht einrichten.")
        return
      }
      invoke.resolve(TabBarShown(height: Double(height)))
    }
  }

  /// Answers with the height as well: turning the phone changes the home indicator's area.
  @objc public func updateTabBar(_ invoke: Invoke) throws {
    let state = try invoke.parseArgs(TabBarStateArgs.self)
    DispatchQueue.main.async {
      guard let bar = self.tabBar else {
        invoke.reject("Die Tab-Leiste ist nicht eingerichtet.")
        return
      }
      self.apply(state, to: bar)
      bar.superview?.layoutIfNeeded()
      invoke.resolve(TabBarShown(height: Double(bar.frame.height)))
    }
  }

  /// Brings the Live Activity in line with the phone timer and answers once it is, so calls in a row
  /// keep their order. Without Live Activities (turned off, iOS before 16.2) nothing shows; a start
  /// ActivityKit refuses goes to the log. Either way the call succeeds: only the display is lost.
  @objc public func syncTimerActivity(_ invoke: Invoke) throws {
    let args = try invoke.parseArgs(SyncTimerActivityArgs.self)
    #if canImport(ActivityKit)
      if #available(iOS 16.2, *) {
        Task {
          await TimerLiveActivity.sync(with: args.timer)
          invoke.resolve()
        }
        return
      }
    #endif
    invoke.resolve()
  }

  /// A subview of the webview itself, so it needs no place in the view controllers of Tauri's
  /// window. Pinned to the bottom edge, not the safe area: UIKit then extends it under the home
  /// indicator.
  private func mountTabBar(on webview: WKWebView) -> UITabBar {
    let bar = UITabBar()
    bar.delegate = self
    bar.translatesAutoresizingMaskIntoConstraints = false
    webview.addSubview(bar)
    NSLayoutConstraint.activate([
      bar.leadingAnchor.constraint(equalTo: webview.leadingAnchor),
      bar.trailingAnchor.constraint(equalTo: webview.trailingAnchor),
      bar.bottomAnchor.constraint(equalTo: webview.bottomAnchor),
    ])
    tabBar = bar
    return bar
  }

  private func apply(_ state: TabBarStateArgs, to bar: UITabBar) {
    let items = bar.items ?? []
    for (item, badge) in zip(items, state.badges) {
      item.badgeValue = badge
    }
    bar.selectedItem = state.selected.flatMap { items.indices.contains($0) ? items[$0] : nil }
    bar.overrideUserInterfaceStyle = state.theme == .dark ? .dark : .light
    bar.tintColor = color(hex: state.tint)
    bar.isHidden = state.hidden
  }

  /// nil, and so the system's tint, for anything but "#rrggbb".
  private func color(hex: String) -> UIColor? {
    guard hex.count == 7, hex.hasPrefix("#"), let rgb = UInt32(hex.dropFirst(), radix: 16) else {
      return nil
    }
    return UIColor(
      red: CGFloat((rgb >> 16) & 0xFF) / 255,
      green: CGFloat((rgb >> 8) & 0xFF) / 255,
      blue: CGFloat(rgb & 0xFF) / 255,
      alpha: 1)
  }

  /// Also for the tab already selected: from one of its sub-pages the page goes back to the tab's own.
  func tabBar(_ tabBar: UITabBar, didSelect item: UITabBarItem) {
    webview?.evaluateJavaScript(
      "window.dispatchEvent(new CustomEvent('\(tabTappedEvent)', { detail: \(item.tag) }))",
      completionHandler: nil)
  }
}

#if canImport(ActivityKit)
  /// The Live Activities of TimerActivityAttributes; the widget extension draws them.
  @available(iOS 16.2, *)
  enum TimerLiveActivity {
    /// Keeps one active activity for `timer` and ends every other at once; starts one when the
    /// timer has none.
    static func sync(with timer: TimerActivityArgs?) async {
      var shown = false
      for activity in Activity<TimerActivityAttributes>.activities {
        // One the system ended (after eight hours) makes way for a new one.
        if !shown, activity.activityState == .active, activity.attributes.timerId == timer?.timerId {
          shown = true
        } else {
          await activity.end(nil, dismissalPolicy: .immediate)
        }
      }
      guard let timer = timer, !shown, ActivityAuthorizationInfo().areActivitiesEnabled else {
        return
      }
      let attributes = TimerActivityAttributes(
        timerId: timer.timerId,
        projectName: timer.projectName,
        description: timer.description,
        startedAt: Date(timeIntervalSince1970: timer.startedAt))
      do {
        _ = try Activity<TimerActivityAttributes>.request(
          attributes: attributes,
          content: ActivityContent(state: TimerActivityAttributes.ContentState(), staleDate: nil))
      } catch {
        NSLog("Zettel: the timer's Live Activity did not start: \(error)")
      }
    }
  }
#endif

@_cdecl("init_plugin_zettel_device")
public func initPlugin() -> Plugin {
  return DevicePlugin()
}
