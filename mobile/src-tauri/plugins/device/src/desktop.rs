use std::marker::PhantomData;

use serde::de::DeserializeOwned;
use tauri::{plugin::PluginApi, AppHandle, Runtime};

use crate::{TabBarState, TabItem, TimerActivity};

pub fn init<R: Runtime, C: DeserializeOwned>(
    _app: &AppHandle<R>,
    _api: PluginApi<R, C>,
) -> Device<R> {
    Device(PhantomData)
}

/// The desktop build only checks and tests the phone app's Rust code; it has no key store and no
/// phone apps to hand links to.
pub struct Device<R: Runtime>(PhantomData<fn() -> R>);

impl<R: Runtime> Device<R> {
    pub fn set_secret(&self, _key: &str, _value: &str) -> crate::Result<()> {
        Err(crate::Error::Unsupported)
    }

    pub fn secret(&self, _key: &str) -> crate::Result<Option<String>> {
        Err(crate::Error::Unsupported)
    }

    pub fn delete_secret(&self, _key: &str) -> crate::Result<()> {
        Err(crate::Error::Unsupported)
    }

    pub fn open_uri(&self, _uri: &str) -> crate::Result<()> {
        Err(crate::Error::Unsupported)
    }

    /// No camera, so nothing to remove.
    pub fn discard_camera_photos(&self) -> crate::Result<()> {
        Ok(())
    }

    pub fn show_tab_bar(&self, _items: &[TabItem], _state: &TabBarState) -> crate::Result<f64> {
        Err(crate::Error::Unsupported)
    }

    pub fn update_tab_bar(&self, _state: &TabBarState) -> crate::Result<f64> {
        Err(crate::Error::Unsupported)
    }

    /// No Live Activities, so nothing to show.
    pub fn sync_timer_activity(&self, _timer: Option<&TimerActivity>) -> crate::Result<()> {
        Ok(())
    }
}
