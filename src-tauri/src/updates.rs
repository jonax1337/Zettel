//! Update check with a selectable release channel.
//!
//! The JS `check()` of the updater plugin can only use the endpoints from
//! `tauri.conf.json`, so the beta channel needs its own command. The returned
//! metadata mirrors the plugin's own `check` response: the frontend wraps it in
//! the plugin's `Update` class and installs through the regular plugin commands,
//! which look the update up by `rid` in the webview's resource table.

use semver::Version;
use serde::{Deserialize, Serialize};
use tauri::{Manager, ResourceId, Url, Webview};
use tauri_plugin_updater::UpdaterExt;

/// Rolling feed CI rewrites on every published release (stable or pre-release)
/// whose version is newer than the feed's (`.github/workflows/update-feed.yml`).
const BETA_FEED_URL: &str =
    "https://github.com/jonax1337/zettel/releases/download/beta-feed/latest.json";

/// The `latest.json` that `build.yml` attaches to every release; `{}` is the version of its tag.
const RELEASE_FEED_URL: &str =
    "https://github.com/jonax1337/zettel/releases/download/v{}/latest.json";

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum UpdateChannel {
    /// Endpoints from `tauri.conf.json` (`releases/latest`, never a pre-release).
    Stable,
    Beta,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateMetadata {
    rid: ResourceId,
    current_version: String,
    version: String,
    body: Option<String>,
    raw_json: serde_json::Value,
}

/// The feed of one release and its version. The version comes from the Zettel Server a connected app
/// is paired with, so it is untrusted: only a plain release tag (`major.minor.patch` with an optional
/// pre-release part) becomes part of the URL.
fn pinned_feed(version: &str) -> Result<(Version, Url), String> {
    let pinned = Version::parse(version)
        .ok()
        .filter(|parsed| parsed.build.is_empty())
        .ok_or_else(|| format!("\"{version}\" ist keine Zettel-Version."))?;
    let feed = Url::parse(&RELEASE_FEED_URL.replace("{}", &pinned.to_string()))
        .map_err(|e| e.to_string())?;
    Ok((pinned, feed))
}

/// Whether the feed's `remote` release is the update to install while pinned to one version: exactly
/// that version, and newer than the installed one (a pin never downgrades).
fn accepts(current: &Version, remote: &Version, pinned: &Version) -> bool {
    remote == pinned && remote > current
}

/// `version` pins the check to that release (a connected app follows its server's version, see
/// `src/lib/device/update-gate.ts`); `channel` then plays no part.
#[tauri::command]
pub async fn check_for_update(
    webview: Webview,
    channel: UpdateChannel,
    version: Option<String>,
) -> Result<Option<UpdateMetadata>, String> {
    let mut builder = webview.updater_builder();
    if let Some(version) = version {
        let (pinned, feed) = pinned_feed(&version)?;
        builder = builder
            .endpoints(vec![feed])
            .map_err(|e| e.to_string())?
            .version_comparator(move |current, remote| accepts(&current, &remote.version, &pinned));
    } else {
        match channel {
            UpdateChannel::Beta => {
                let feed = Url::parse(BETA_FEED_URL).map_err(|e| e.to_string())?;
                builder = builder.endpoints(vec![feed]).map_err(|e| e.to_string())?;
            }
            // Guard against an RC draft published without the pre-release flag:
            // it would become releases/latest and reach every stable install.
            UpdateChannel::Stable => {
                builder = builder.version_comparator(|current, remote| {
                    remote.version.pre.is_empty() && remote.version > current
                });
            }
        }
    }
    let updater = builder.build().map_err(|e| e.to_string())?;
    let Some(update) = updater.check().await.map_err(|e| e.to_string())? else {
        return Ok(None);
    };
    Ok(Some(UpdateMetadata {
        current_version: update.current_version.clone(),
        version: update.version.clone(),
        body: update.body.clone(),
        raw_json: update.raw_json.clone(),
        rid: webview.resources_table().add(update),
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn v(version: &str) -> Version {
        Version::parse(version).unwrap()
    }

    #[test]
    fn a_pinned_version_has_its_own_release_feed() {
        let (pinned, feed) = pinned_feed("0.32.0-rc.1").unwrap();

        assert_eq!(pinned, v("0.32.0-rc.1"));
        assert_eq!(
            feed.as_str(),
            "https://github.com/jonax1337/zettel/releases/download/v0.32.0-rc.1/latest.json"
        );
    }

    #[test]
    fn what_is_no_plain_release_version_gets_no_feed() {
        for version in [
            "",
            "latest",
            "0.32",
            "v0.32.0",
            "0.32.0+build.5",
            "0.32.0/../../evil",
            "0.32.0?x=1",
            "../0.32.0",
            "01.2.3",
        ] {
            assert!(pinned_feed(version).is_err(), "{version:?}");
        }
    }

    #[test]
    fn only_the_pinned_version_is_accepted_and_only_if_newer() {
        let pinned = v("0.32.0");

        assert!(accepts(&v("0.31.0"), &v("0.32.0"), &pinned));
        assert!(
            !accepts(&v("0.32.0"), &v("0.32.0"), &pinned),
            "same version"
        );
        assert!(!accepts(&v("0.33.0"), &v("0.32.0"), &pinned), "downgrade");
        assert!(
            !accepts(&v("0.31.0"), &v("0.33.0"), &pinned),
            "a feed that names another version than the server runs"
        );
    }

    #[test]
    fn a_pre_release_pin_is_older_than_its_release() {
        let pinned = v("0.32.0-rc.2");

        assert!(accepts(&v("0.32.0-rc.1"), &v("0.32.0-rc.2"), &pinned));
        assert!(!accepts(&v("0.32.0"), &v("0.32.0-rc.2"), &pinned));
    }
}
