#if canImport(ActivityKit)
  import ActivityKit
  import Foundation

  /// The phone timer as a Live Activity. Compiled into the device plugin, which starts and ends the
  /// activity, and into the widget extension, which draws it (mobile/src-tauri/ios/project.yml):
  /// ActivityKit pairs the two by this type's name and Codable form, so both build this one file.
  @available(iOS 16.2, *)
  struct TimerActivityAttributes: ActivityAttributes {
    /// Nothing changes while the timer runs; the system counts the time up from `startedAt`.
    struct ContentState: Codable, Hashable {}

    /// The timer's op id, which tells one timer from the next.
    let timerId: String
    let projectName: String
    /// Empty when the timer has none.
    let description: String
    let startedAt: Date
  }
#endif
