//! The system's tab bar on iOS, drawn by `DevicePlugin.swift` under the page. The page sends its tabs
//! and state here and keeps its own bar until `show_tab_bar` answers; a tap comes back to it as the
//! window event `zettel-tab`. Android and the browser keep the page's bar.

use tauri::{AppHandle, Runtime};
use tauri_plugin_zettel_device::{DeviceExt, TabBarState, TabItem};

use crate::{error::AppError, phone::ask_phone};

/// Puts the bar under the page; both commands answer with its height in CSS pixels.
#[tauri::command]
pub async fn show_tab_bar<R: Runtime>(
    app: AppHandle<R>,
    items: Vec<TabItem>,
    state: TabBarState,
) -> Result<f64, AppError> {
    ask_phone(move || app.device().show_tab_bar(&items, &state)).await
}

#[tauri::command]
pub async fn update_tab_bar<R: Runtime>(
    app: AppHandle<R>,
    state: TabBarState,
) -> Result<f64, AppError> {
    ask_phone(move || app.device().update_tab_bar(&state)).await
}

#[cfg(test)]
mod tests {
    use tauri_plugin_zettel_device::Theme;

    use super::*;

    #[test]
    fn takes_the_state_as_the_page_sends_it() {
        let state: TabBarState = serde_json::from_str(
            r##"{"selected":null,"badges":[null,null,null,"3"],"theme":"dark","tint":"#f06b53","hidden":true}"##,
        )
        .unwrap();
        assert_eq!(state.selected, None);
        assert_eq!(state.badges[3].as_deref(), Some("3"));
        assert_eq!(state.theme, Theme::Dark);
        assert!(state.hidden);
    }
}
