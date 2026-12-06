//! What the app reads from the server, and the last copy of each reading on the phone: offline the
//! app shows that copy with its age. The webview names a resource; the paths stay here.

use std::fs;
use std::io;
use std::path::PathBuf;
use std::time::{SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};
use serde_json::Value;
use tauri::async_runtime::Mutex;
use tauri::{AppHandle, Manager, Runtime, State};

use crate::connection;
use crate::error::{AppError, ErrorCode};
use crate::server::Server;

/// In the app's cache folder: left out of backups on Android and iOS; the system may empty it when
/// space runs out, which costs only the offline view.
const CACHE_DIR: &str = "readings";

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase", tag = "kind")]
pub enum Resource {
    Overview,
    Customers,
    Customer { id: u32 },
    Invoices { filter: InvoiceFilter },
    Projects,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum InvoiceFilter {
    Open,
    Overdue,
}

impl InvoiceFilter {
    fn as_str(self) -> &'static str {
        match self {
            Self::Open => "open",
            Self::Overdue => "overdue",
        }
    }
}

impl Resource {
    fn path(self) -> String {
        match self {
            Self::Overview => "api/v1/overview".to_owned(),
            Self::Customers => "api/v1/customers".to_owned(),
            Self::Customer { id } => format!("api/v1/customers/{id}"),
            Self::Invoices { filter } => format!("api/v1/invoices?filter={}", filter.as_str()),
            Self::Projects => "api/v1/projects".to_owned(),
        }
    }

    fn file_name(self) -> String {
        match self {
            Self::Overview => "overview.json".to_owned(),
            Self::Customers => "customers.json".to_owned(),
            Self::Customer { id } => format!("customer-{id}.json"),
            Self::Invoices { filter } => format!("invoices-{}.json", filter.as_str()),
            Self::Projects => "projects.json".to_owned(),
        }
    }
}

/// A reply of the server as it came, and when (Unix seconds).
#[derive(Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Snapshot {
    data: Value,
    fetched_at: u64,
}

/// The newest reading there is: fresh, or the last copy together with why it could not be renewed.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Reading {
    #[serde(flatten)]
    snapshot: Snapshot,
    error: Option<AppError>,
}

/// The last copy of each resource, one file each.
struct Cache {
    dir: PathBuf,
}

impl Cache {
    /// None when there is no copy or it cannot be read, as after an update that changed its shape.
    fn load(&self, resource: Resource) -> Option<Snapshot> {
        let bytes = fs::read(self.dir.join(resource.file_name())).ok()?;
        serde_json::from_slice(&bytes).ok()
    }

    /// Replaces the copy as a whole, so a crash leaves the old one or the new one.
    fn store(&self, resource: Resource, snapshot: &Snapshot) -> io::Result<()> {
        fs::create_dir_all(&self.dir)?;
        let path = self.dir.join(resource.file_name());
        let partial = path.with_extension("partial");
        fs::write(&partial, serde_json::to_vec(snapshot)?)?;
        fs::rename(partial, path)
    }

    fn remove(&self, resource: Resource) -> io::Result<()> {
        ignore_missing(fs::remove_file(self.dir.join(resource.file_name())))
    }

    fn clear(&self) -> io::Result<()> {
        ignore_missing(fs::remove_dir_all(&self.dir))
    }
}

fn ignore_missing(result: io::Result<()>) -> io::Result<()> {
    match result {
        Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(()),
        other => other,
    }
}

/// Counts how often the copies were dropped. A reading that began before a drop writes nothing, so
/// an answer of the server paired before cannot outlive unpairing.
#[derive(Default)]
pub struct Readings {
    generation: Mutex<u64>,
}

impl Readings {
    async fn generation(&self) -> u64 {
        *self.generation.lock().await
    }

    /// Runs `write` only if nothing was dropped since `generation`; a drop waits until it is done.
    async fn if_current<T>(
        &self,
        generation: u64,
        write: impl FnOnce() -> Result<T, AppError>,
    ) -> Result<T, AppError> {
        let current = self.generation.lock().await;
        if *current != generation {
            return Err(AppError::new(
                ErrorCode::NotPaired,
                "Die Kopplung hat sich geändert.",
            ));
        }
        write()
    }

    async fn drop_all(&self, cache: &Cache) -> Result<(), AppError> {
        let mut generation = self.generation.lock().await;
        *generation += 1;
        cache.clear().map_err(storage_error)
    }
}

/// The last copy, at once and without the network, for the app to show while it asks the server.
#[tauri::command]
pub fn cached_reading<R: Runtime>(
    app: AppHandle<R>,
    resource: Resource,
) -> Result<Option<Snapshot>, AppError> {
    Ok(cache(&app)?.load(resource))
}

/// Asks the server and keeps the answer. When the server cannot answer, the last copy comes with the
/// reason. A record the server no longer has is forgotten; a phone the server locked or no longer
/// knows forgets everything it read.
#[tauri::command]
pub async fn read<R: Runtime>(
    app: AppHandle<R>,
    readings: State<'_, Readings>,
    resource: Resource,
) -> Result<Reading, AppError> {
    let generation = readings.generation().await;
    let connection = connection::require(&app).await?;
    let cache = cache(&app)?;
    let fetched = Server::new(&connection.server, connection.fingerprint.as_deref())?
        .get(&resource.path(), &connection.token)
        .await;
    match fetched {
        Ok(data) => {
            let snapshot = Snapshot {
                data,
                fetched_at: now(),
            };
            readings
                .if_current(generation, || {
                    cache.store(resource, &snapshot).map_err(storage_error)
                })
                .await?;
            Ok(Reading {
                snapshot,
                error: None,
            })
        }
        Err(error) if error.code == ErrorCode::NotFound => {
            readings
                .if_current(generation, || cache.remove(resource).map_err(storage_error))
                .await?;
            Err(error)
        }
        Err(error)
            if matches!(
                error.code,
                ErrorCode::DeviceLocked | ErrorCode::Unauthorized
            ) =>
        {
            readings.drop_all(&cache).await?;
            Err(error)
        }
        Err(error) => match cache.load(resource) {
            Some(snapshot) => Ok(Reading {
                snapshot,
                error: Some(error),
            }),
            None => Err(error),
        },
    }
}

/// Drops every copy; on pairing and unpairing, so no reading of one server outlives its pairing.
pub async fn forget<R: Runtime>(app: &AppHandle<R>) -> Result<(), AppError> {
    app.state::<Readings>().drop_all(&cache(app)?).await
}

fn cache<R: Runtime>(app: &AppHandle<R>) -> Result<Cache, AppError> {
    let dir = app.path().app_cache_dir().map_err(|e| {
        AppError::new(
            ErrorCode::Storage,
            format!("Den Cache-Ordner der App gibt es nicht: {e}"),
        )
    })?;
    Ok(Cache {
        dir: dir.join(CACHE_DIR),
    })
}

fn storage_error(error: io::Error) -> AppError {
    AppError::new(
        ErrorCode::Storage,
        format!("Der letzte Stand ließ sich nicht speichern: {error}"),
    )
}

fn now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |elapsed| elapsed.as_secs())
}

#[cfg(test)]
mod tests {
    use std::sync::atomic::{AtomicU32, Ordering};

    use serde_json::json;

    use super::*;

    fn temp_cache() -> Cache {
        static NEXT: AtomicU32 = AtomicU32::new(0);
        let dir = std::env::temp_dir().join(format!(
            "zettel-readings-{}-{}",
            std::process::id(),
            NEXT.fetch_add(1, Ordering::Relaxed)
        ));
        Cache { dir }
    }

    fn resource(json: Value) -> Resource {
        serde_json::from_value(json).unwrap()
    }

    #[test]
    fn the_webview_names_resources_not_paths() {
        assert_eq!(
            resource(json!({ "kind": "invoices", "filter": "overdue" })).path(),
            "api/v1/invoices?filter=overdue"
        );
        assert_eq!(
            resource(json!({ "kind": "customer", "id": 7 })).path(),
            "api/v1/customers/7"
        );
        for unknown in [
            json!({ "kind": "customer", "id": "7/../../meta" }),
            json!({ "kind": "customer", "id": -1 }),
            json!({ "kind": "invoices", "filter": "all" }),
            json!({ "kind": "devices" }),
        ] {
            assert!(
                serde_json::from_value::<Resource>(unknown.clone()).is_err(),
                "{unknown}"
            );
        }
    }

    #[test]
    fn each_resource_has_its_own_copy() {
        let names: std::collections::HashSet<_> = [
            Resource::Overview,
            Resource::Customers,
            Resource::Customer { id: 1 },
            Resource::Customer { id: 2 },
            Resource::Invoices {
                filter: InvoiceFilter::Open,
            },
            Resource::Invoices {
                filter: InvoiceFilter::Overdue,
            },
            Resource::Projects,
        ]
        .map(Resource::file_name)
        .into();
        assert_eq!(names.len(), 7);
    }

    #[test]
    fn a_copy_survives_until_removed_or_cleared() {
        let cache = temp_cache();
        let overview = Snapshot {
            data: json!({ "receipts": { "toRecord": 2 } }),
            fetched_at: 1_765_000_000,
        };
        assert_eq!(cache.load(Resource::Overview), None);
        cache.store(Resource::Overview, &overview).unwrap();
        cache
            .store(
                Resource::Projects,
                &Snapshot {
                    data: json!({ "projects": [] }),
                    fetched_at: 1,
                },
            )
            .unwrap();
        assert_eq!(cache.load(Resource::Overview), Some(overview));

        cache.remove(Resource::Overview).unwrap();
        cache.remove(Resource::Overview).unwrap();
        assert_eq!(cache.load(Resource::Overview), None);
        assert!(cache.load(Resource::Projects).is_some());

        cache.clear().unwrap();
        cache.clear().unwrap();
        assert_eq!(cache.load(Resource::Projects), None);
    }

    #[tokio::test]
    async fn a_reading_begun_before_a_drop_writes_nothing() {
        let readings = Readings::default();
        let cache = temp_cache();
        let begun = readings.generation().await;
        readings.drop_all(&cache).await.unwrap();
        let late = readings
            .if_current(begun, || {
                cache
                    .store(
                        Resource::Overview,
                        &Snapshot {
                            data: json!({}),
                            fetched_at: 1,
                        },
                    )
                    .map_err(storage_error)
            })
            .await;
        assert_eq!(late.unwrap_err().code, ErrorCode::NotPaired);
        assert_eq!(cache.load(Resource::Overview), None);

        let now = readings.generation().await;
        assert!(readings.if_current(now, || Ok(())).await.is_ok());
    }

    #[test]
    fn an_unreadable_copy_counts_as_none() {
        let cache = temp_cache();
        fs::create_dir_all(&cache.dir).unwrap();
        fs::write(
            cache.dir.join(Resource::Overview.file_name()),
            b"{\"data\":",
        )
        .unwrap();
        assert_eq!(cache.load(Resource::Overview), None);
        cache.clear().unwrap();
    }
}
