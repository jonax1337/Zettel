use serde::{Deserialize, Serialize};

/// One tab of the iOS tab bar: its label and the SF Symbol above it.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TabItem {
    pub label: String,
    pub symbol: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Theme {
    Light,
    Dark,
}

/// What the tab bar shows; the page sends it whole on every change.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TabBarState {
    /// The tab of the current page; none on a page outside the tabs.
    pub selected: Option<usize>,
    /// The badge of each tab, in their order.
    pub badges: Vec<Option<String>>,
    /// The app's own theme, which can differ from the phone's.
    pub theme: Theme,
    /// The app's primary colour as `#rrggbb`, for the selected tab.
    pub tint: String,
    /// While the QR scanner's camera shows through the page.
    pub hidden: bool,
}
