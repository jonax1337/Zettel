use serde::{de::DeserializeOwned, Deserialize, Serialize};
use tauri::{
    plugin::{PluginApi, PluginHandle},
    AppHandle, Runtime,
};

use crate::{TabBarState, TabItem, TimerActivity};

#[cfg(target_os = "ios")]
tauri::ios_plugin_binding!(init_plugin_zettel_device);

pub fn init<R: Runtime, C: DeserializeOwned>(
    _app: &AppHandle<R>,
    api: PluginApi<R, C>,
) -> crate::Result<Device<R>> {
    #[cfg(target_os = "android")]
    let handle = api.register_android_plugin("digital.laux.zettel.device", "DevicePlugin")?;
    #[cfg(target_os = "ios")]
    let handle = api.register_ios_plugin(init_plugin_zettel_device)?;
    Ok(Device(handle))
}

pub struct Device<R: Runtime>(PluginHandle<R>);

#[derive(Serialize)]
struct Key<'a> {
    key: &'a str,
}

#[derive(Serialize)]
struct KeyValue<'a> {
    key: &'a str,
    value: &'a str,
}

#[derive(Serialize)]
struct Uri<'a> {
    uri: &'a str,
}

#[derive(Deserialize)]
struct Secret {
    value: Option<String>,
}

#[derive(Serialize)]
struct ShowTabBar<'a> {
    items: &'a [TabItem],
    state: &'a TabBarState,
}

#[derive(Deserialize)]
struct TabBarShown {
    height: f64,
}

#[derive(Serialize)]
struct SyncTimerActivity<'a> {
    timer: Option<&'a TimerActivity>,
}

impl<R: Runtime> Device<R> {
    /// Keeps `value` under `key` in the system's key store, replacing what was there.
    pub fn set_secret(&self, key: &str, value: &str) -> crate::Result<()> {
        self.0
            .run_mobile_plugin::<serde_json::Value>("setSecret", KeyValue { key, value })?;
        Ok(())
    }

    /// The secret under `key`, or `None` when there is none or the system can no longer decrypt it.
    pub fn secret(&self, key: &str) -> crate::Result<Option<String>> {
        Ok(self
            .0
            .run_mobile_plugin::<Secret>("getSecret", Key { key })?
            .value)
    }

    pub fn delete_secret(&self, key: &str) -> crate::Result<()> {
        self.0
            .run_mobile_plugin::<serde_json::Value>("deleteSecret", Key { key })?;
        Ok(())
    }

    /// Hands a `tel:`, `mailto:` or map link to the app the system has for it.
    pub fn open_uri(&self, uri: &str) -> crate::Result<()> {
        self.0
            .run_mobile_plugin::<serde_json::Value>("openUri", Uri { uri })?;
        Ok(())
    }

    /// Removes the copies the camera left for the webview's file chooser (Android); the app keeps
    /// receipts in its own folder.
    pub fn discard_camera_photos(&self) -> crate::Result<()> {
        self.0
            .run_mobile_plugin::<serde_json::Value>("discardCameraPhotos", ())?;
        Ok(())
    }

    /// Puts the system's tab bar under the page (iOS; Android has no such command) and answers
    /// with its height in points, the home indicator's area included.
    pub fn show_tab_bar(&self, items: &[TabItem], state: &TabBarState) -> crate::Result<f64> {
        Ok(self
            .0
            .run_mobile_plugin::<TabBarShown>("showTabBar", ShowTabBar { items, state })?
            .height)
    }

    /// Answers with the height again, which turning the phone changes.
    pub fn update_tab_bar(&self, state: &TabBarState) -> crate::Result<f64> {
        Ok(self
            .0
            .run_mobile_plugin::<TabBarShown>("updateTabBar", state)?
            .height)
    }

    /// Shows the running phone timer as a Live Activity, or none for `None` (iOS; Android has no
    /// such command, so nothing happens there).
    pub fn sync_timer_activity(&self, timer: Option<&TimerActivity>) -> crate::Result<()> {
        if cfg!(target_os = "android") {
            return Ok(());
        }
        self.0.run_mobile_plugin::<serde_json::Value>(
            "syncTimerActivity",
            SyncTimerActivity { timer },
        )?;
        Ok(())
    }
}
