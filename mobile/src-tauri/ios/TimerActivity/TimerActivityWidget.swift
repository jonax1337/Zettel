import ActivityKit
import SwiftUI
import UIKit
import WidgetKit

/// The app's primary colour (--primary in src/app.css): deep coral on light backgrounds, coral on
/// dark ones and in the Dynamic Island.
private let accent = Color(
  UIColor { traits in
    traits.userInterfaceStyle == .dark
      ? UIColor(red: 240 / 255, green: 107 / 255, blue: 83 / 255, alpha: 1)
      : UIColor(red: 184 / 255, green: 67 / 255, blue: 50 / 255, alpha: 1)
  })

/// A timer text claims the width of the longest time it could show; a fixed width keeps the compact
/// island narrow. It fits H:MM:SS, and the system ends the activity after eight hours.
private let compactTimeWidth: CGFloat = 64

@main
struct TimerActivityBundle: WidgetBundle {
  var body: some Widget {
    TimerActivityWidget()
  }
}

/// The phone timer, started and ended by the app (DevicePlugin.swift). A tap opens the app.
struct TimerActivityWidget: Widget {
  var body: some WidgetConfiguration {
    ActivityConfiguration(for: TimerActivityAttributes.self) { context in
      LockScreenView(timer: context.attributes)
    } dynamicIsland: { context in
      DynamicIsland {
        DynamicIslandExpandedRegion(.leading) {
          TimerSymbol()
        }
        DynamicIslandExpandedRegion(.trailing) {
          Elapsed(since: context.attributes.startedAt)
            .font(.title3.weight(.semibold))
        }
        DynamicIslandExpandedRegion(.bottom) {
          TimerLabels(timer: context.attributes)
        }
      } compactLeading: {
        TimerSymbol()
      } compactTrailing: {
        Elapsed(since: context.attributes.startedAt)
          .frame(width: compactTimeWidth, alignment: .trailing)
      } minimal: {
        TimerSymbol()
      }
      .keylineTint(accent)
    }
  }
}

private struct LockScreenView: View {
  let timer: TimerActivityAttributes

  var body: some View {
    HStack(spacing: 12) {
      TimerLabels(timer: timer)
      Elapsed(since: timer.startedAt)
        .font(.title2.weight(.semibold))
        .foregroundStyle(accent)
    }
    .padding(16)
  }
}

/// The project in bold, the description below it, muted.
private struct TimerLabels: View {
  let timer: TimerActivityAttributes

  var body: some View {
    VStack(alignment: .leading, spacing: 2) {
      Text(timer.projectName)
        .font(.headline)
        .bold()
        .lineLimit(1)
      if !timer.description.isEmpty {
        Text(timer.description)
          .font(.subheadline)
          .foregroundStyle(.secondary)
          .lineLimit(1)
      }
    }
    .frame(maxWidth: .infinity, alignment: .leading)
  }
}

/// Counts up from the start; the system updates it while the app sleeps.
private struct Elapsed: View {
  let since: Date

  var body: some View {
    Text(timerInterval: since...Date.distantFuture, countsDown: false)
      .monospacedDigit()
      .multilineTextAlignment(.trailing)
  }
}

private struct TimerSymbol: View {
  var body: some View {
    Image(systemName: "timer")
      .foregroundStyle(accent)
      .accessibilityLabel("Timer läuft")
  }
}
