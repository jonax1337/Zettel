//! A timer started on the phone lives on the phone; stopping it puts a finished entry into the
//! outbox. One at a time; starting, stopping and discarding take turns. On iOS a Live Activity shows
//! it on the Lock Screen and in the Dynamic Island while it runs.

use std::fs;
use std::path::PathBuf;

use serde::{Deserialize, Serialize};
use tauri::async_runtime::Mutex;
use tauri::{AppHandle, Runtime, State};
use tauri_plugin_zettel_device::{DeviceExt, TimerActivity};

use crate::connection;
use crate::day::Day;
use crate::error::{AppError, ErrorCode};
use crate::files::{self, storage_error, write_atomically};
use crate::outbox::{self, NewEntry, Op, Operation, Outbox};
use crate::phone::ask_phone;

/// `phone-timer.json`, with its half-written and set-aside copies.
const STEM: &str = "phone-timer";
const SECONDS_PER_MINUTE: u64 = 60;

/// Held while the timer file is read and changed. Whoever also changes the outbox takes this one
/// first, as `stop_timer` does.
#[derive(Default)]
pub struct TimerLock(pub(crate) Mutex<()>);

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PhoneTimer {
    /// The id its entry gets in the outbox, so stopping twice (after a crash in between) adds it once.
    op_id: String,
    project_id: u32,
    project_name: String,
    description: String,
    started_at: u64,
}

impl PhoneTimer {
    /// The finished entry: the clock range when start and end lie on one day, else the duration on
    /// the day it started (the server takes a range only within its day).
    fn entry(&self, ended_at: u64, started_on: Day, ended_on: Day) -> NewEntry {
        let (minutes, started_at, ended_at) =
            if started_on == ended_on && ended_at > self.started_at {
                (None, Some(self.started_at), Some(ended_at))
            } else {
                (Some(elapsed_minutes(self.started_at, ended_at)), None, None)
            };
        NewEntry {
            project_id: self.project_id,
            project_name: self.project_name.clone(),
            date: started_on,
            minutes,
            started_at,
            ended_at,
            description: self.description.clone(),
        }
    }

    fn activity(&self) -> TimerActivity {
        TimerActivity {
            timer_id: self.op_id.clone(),
            project_name: self.project_name.clone(),
            description: self.description.clone(),
            started_at: self.started_at,
        }
    }
}

/// Whole minutes, at least one, as the core counts a stopped timer.
fn elapsed_minutes(started_at: u64, ended_at: u64) -> u32 {
    let seconds = ended_at.saturating_sub(started_at);
    let minutes = (seconds + SECONDS_PER_MINUTE / 2) / SECONDS_PER_MINUTE;
    u32::try_from(minutes.max(1)).unwrap_or(u32::MAX)
}

fn path<R: Runtime>(app: &AppHandle<R>) -> Result<PathBuf, AppError> {
    Ok(files::data_dir(app)?.join(format!("{STEM}.json")))
}

/// An unreadable timer file is set aside and the app goes on without a timer; the set-aside file
/// keeps the notice (`files::damaged_files`) until the user has read it.
fn load<R: Runtime>(app: &AppHandle<R>) -> Result<Option<PhoneTimer>, AppError> {
    let path = path(app)?;
    let bytes = match fs::read(&path) {
        Ok(bytes) => bytes,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(error) => return Err(storage_error(error)),
    };
    match serde_json::from_slice(&bytes) {
        Ok(timer) => Ok(Some(timer)),
        Err(_) => {
            files::set_aside(&path).map_err(storage_error)?;
            Ok(None)
        }
    }
}

#[tauri::command]
pub async fn phone_timer<R: Runtime>(
    app: AppHandle<R>,
    lock: State<'_, TimerLock>,
) -> Result<Option<PhoneTimer>, AppError> {
    let _turn = lock.0.lock().await;
    let timer = load(&app)?;
    // The page loads the timer at start-up, so the activity matches it again after the app was closed.
    show_activity(&app, timer.as_ref()).await;
    Ok(timer)
}

#[tauri::command]
pub async fn start_timer<R: Runtime>(
    app: AppHandle<R>,
    lock: State<'_, TimerLock>,
    project_id: u32,
    project_name: String,
    description: String,
) -> Result<PhoneTimer, AppError> {
    outbox::check_project(project_id, &project_name)?;
    outbox::check_description(&description)?;
    let _turn = lock.0.lock().await;
    // Like an entry, a timer belongs to the pairing: unpairing removes it. Checked under the lock,
    // which forgetting the pairing data takes too.
    connection::require(&app).await?;
    if load(&app)?.is_some() {
        return Err(AppError::new(
            ErrorCode::InvalidInput,
            "Auf dem Telefon läuft schon ein Timer.",
        ));
    }
    let timer = PhoneTimer {
        op_id: outbox::new_op_id(),
        project_id,
        project_name,
        description,
        started_at: files::now(),
    };
    write_atomically(
        &path(&app)?,
        &serde_json::to_vec(&timer).expect("a timer serialises"),
    )
    .map_err(storage_error)?;
    show_activity(&app, Some(&timer)).await;
    Ok(timer)
}

/// Puts the finished entry into the outbox under the timer's id, then forgets the timer. The
/// webview names the local days of start and end, which the phone's time zone decides.
#[tauri::command]
pub async fn stop_timer<R: Runtime>(
    app: AppHandle<R>,
    lock: State<'_, TimerLock>,
    outbox: State<'_, Outbox>,
    started_on: Day,
    ended_on: Day,
) -> Result<Op, AppError> {
    let _turn = lock.0.lock().await;
    let timer = load(&app)?.ok_or_else(|| {
        AppError::new(ErrorCode::InvalidInput, "Auf dem Telefon läuft kein Timer.")
    })?;
    let entry = timer.entry(files::now(), started_on, ended_on);
    let op = outbox
        .add_once(&app, timer.op_id, Operation::TimeCreate { entry })
        .await?;
    remove(&app)?;
    show_activity(&app, None).await;
    Ok(op)
}

/// A timer that was stopped but not removed after has its entry in the outbox already; it goes too,
/// as discarding promises that the time is not kept.
#[tauri::command]
pub async fn discard_timer<R: Runtime>(
    app: AppHandle<R>,
    lock: State<'_, TimerLock>,
    outbox: State<'_, Outbox>,
) -> Result<(), AppError> {
    let _turn = lock.0.lock().await;
    if let Some(timer) = load(&app)? {
        // One already on its way stays: it may be on the server, and dropping it changes nothing there.
        outbox
            .change(&app, |ops| {
                if ops
                    .iter()
                    .any(|op| op.op_id == timer.op_id && op.discardable())
                {
                    outbox::discard(&app, ops, &timer.op_id)?;
                }
                Ok(())
            })
            .await?;
    }
    remove(&app)?;
    show_activity(&app, None).await;
    Ok(())
}

/// Shows `timer` as the iOS Live Activity, or none. The caller holds the `TimerLock`, so the activity
/// follows the timer file in its order. A refusal costs only the display, never the timer command, so
/// it goes to the log.
pub(crate) async fn show_activity<R: Runtime>(app: &AppHandle<R>, timer: Option<&PhoneTimer>) {
    let activity = timer.map(PhoneTimer::activity);
    let app = app.clone();
    if let Err(error) = ask_phone(move || app.device().sync_timer_activity(activity.as_ref())).await
    {
        log_activity_error(&error);
    }
}

/// The Live Activity after a change that may have dropped the timer (`drop_if_entry`). The caller
/// holds the `TimerLock`.
pub(crate) async fn show_stored_activity<R: Runtime>(app: &AppHandle<R>) {
    match load(app) {
        Ok(timer) => show_activity(app, timer.as_ref()).await,
        Err(error) => log_activity_error(&error),
    }
}

fn log_activity_error(error: &AppError) {
    eprintln!("Zettel: the timer's Live Activity was not updated: {error}");
}

/// Drops the timer; a set-aside copy stays for its notice. The caller holds the `TimerLock`.
pub(crate) fn remove<R: Runtime>(app: &AppHandle<R>) -> Result<(), AppError> {
    files::remove_durably(&path(app)?).map_err(storage_error)
}

/// Drops the timer with its set-aside copies, on pairing and unpairing. The caller holds the
/// `TimerLock`.
pub(crate) fn remove_with_copies<R: Runtime>(app: &AppHandle<R>) -> Result<(), AppError> {
    files::remove_family(&files::data_dir(app)?, STEM).map_err(storage_error)
}

/// Drops a timer whose entry is already in the outbox under `op_id` (stopped, but not removed after)
/// when that entry is changed or discarded, so stopping it again cannot bring the old entry back. The
/// caller holds the `TimerLock`.
pub(crate) fn drop_if_entry<R: Runtime>(app: &AppHandle<R>, op_id: &str) -> Result<(), AppError> {
    match load(app)? {
        Some(timer) if timer.op_id == op_id => remove(app),
        _ => Ok(()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn timer() -> PhoneTimer {
        PhoneTimer {
            op_id: "op".into(),
            project_id: 2,
            project_name: "Shop".into(),
            description: "Kasse".into(),
            started_at: 1_000,
        }
    }

    fn day(text: &str) -> Day {
        Day::parse(text).unwrap()
    }

    #[test]
    fn a_timer_within_its_day_becomes_a_clock_range() {
        let entry = timer().entry(1_000 + 5_400, day("2026-12-06"), day("2026-12-06"));
        assert_eq!(
            (entry.started_at, entry.ended_at, entry.minutes),
            (Some(1_000), Some(6_400), None)
        );
        assert_eq!(entry.date, day("2026-12-06"));
        assert_eq!(entry.project_name, "Shop");
    }

    #[test]
    fn a_timer_past_midnight_becomes_a_duration_on_its_first_day() {
        let entry = timer().entry(1_000 + 7_200, day("2026-12-06"), day("2026-12-07"));
        assert_eq!(
            (entry.started_at, entry.ended_at, entry.minutes),
            (None, None, Some(120))
        );
        assert_eq!(entry.date, day("2026-12-06"));
    }

    /// The keys are the names `TimerActivityArgs` in DevicePlugin.swift decodes.
    #[test]
    fn the_live_activity_gets_the_timer_under_its_id() {
        assert_eq!(
            serde_json::to_value(timer().activity()).unwrap(),
            serde_json::json!({
                "timerId": "op",
                "projectName": "Shop",
                "description": "Kasse",
                "startedAt": 1_000,
            })
        );
    }

    #[test]
    fn minutes_round_and_never_drop_below_one() {
        assert_eq!(elapsed_minutes(0, 10), 1);
        assert_eq!(elapsed_minutes(0, 89), 1);
        assert_eq!(elapsed_minutes(0, 90), 2);
        assert_eq!(elapsed_minutes(50, 0), 1);
    }
}
