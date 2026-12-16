//! The device part of Zettel's phone app: secrets in the system's key store (Android Keystore,
//! iOS Keychain), which the webview cannot reach, and links handed to the phone's own apps (phone,
//! mail, maps); only the app's Rust code calls it. On iOS it also lets the page draw under the
//! system bars, puts the system's tab bar under it and shows the phone timer as a Live Activity.

use tauri::{
    plugin::{Builder, TauriPlugin},
    Manager, Runtime,
};

#[cfg(desktop)]
mod desktop;
mod error;
#[cfg(mobile)]
mod mobile;
mod tab_bar;
mod timer_activity;

#[cfg(desktop)]
pub use desktop::Device;
pub use error::{Error, Result};
#[cfg(mobile)]
pub use mobile::Device;
pub use tab_bar::{TabBarState, TabItem, Theme};
pub use timer_activity::TimerActivity;

/// Access to the device part from the app, its windows and handles.
pub trait DeviceExt<R: Runtime> {
    fn device(&self) -> &Device<R>;
}

impl<R: Runtime, T: Manager<R>> DeviceExt<R> for T {
    fn device(&self) -> &Device<R> {
        self.state::<Device<R>>().inner()
    }
}

pub fn init<R: Runtime>() -> TauriPlugin<R> {
    Builder::new("zettel-device")
        .setup(|app, api| {
            #[cfg(mobile)]
            let device = mobile::init(app, api)?;
            #[cfg(desktop)]
            let device = desktop::init(app, api);
            app.manage(device);
            Ok(())
        })
        .build()
}
