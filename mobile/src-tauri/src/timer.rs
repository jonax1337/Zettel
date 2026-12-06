//! A timer started on the phone lives on the phone; stopping it puts a finished entry into the
//! outbox. One at a time.

use std::fs;
use std::path::PathBuf;

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Runtime, State};

use crate::day::Day;
use crate::error::{AppError, ErrorCode};
use crate::files::{self, ignore_missing, storage_error, write_atomically};
use crate::outbox::{NewEntry, Op, Operation, Outbox};

const FILE: &str = "phone-timer.json";
const SECONDS_PER_MINUTE: u64 = 60;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PhoneTimer {
    project_id: u32,
    project_name: String,
    description: String,
    started_at: u64,
}

impl PhoneTimer {
    /// The finished entry: the clock range when start and end lie on one day, else the duration on
    /// the day it started (the server takes a range only within its day).
    fn entry(self, ended_at: u64, started_on: Day, ended_on: Day) -> NewEntry {
        let (minutes, started_at, ended_at) =
            if started_on == ended_on && ended_at > self.started_at {
                (None, Some(self.started_at), Some(ended_at))
            } else {
                (Some(elapsed_minutes(self.started_at, ended_at)), None, None)
            };
        NewEntry {
            project_id: self.project_id,
            project_name: self.project_name,
            date: started_on,
            minutes,
            started_at,
            ended_at,
            description: self.description,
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
    Ok(files::data_dir(app)?.join(FILE))
}

fn load<R: Runtime>(app: &AppHandle<R>) -> Result<Option<PhoneTimer>, AppError> {
    match fs::read(path(app)?) {
        Ok(bytes) => Ok(serde_json::from_slice(&bytes).ok()),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(error) => Err(storage_error(error)),
    }
}

#[tauri::command]
pub fn phone_timer<R: Runtime>(app: AppHandle<R>) -> Result<Option<PhoneTimer>, AppError> {
    load(&app)
}

#[tauri::command]
pub fn start_timer<R: Runtime>(
    app: AppHandle<R>,
    project_id: u32,
    project_name: String,
    description: String,
) -> Result<PhoneTimer, AppError> {
    if load(&app)?.is_some() {
        return Err(AppError::new(
            ErrorCode::InvalidInput,
            "Auf dem Telefon läuft schon ein Timer.",
        ));
    }
    if project_id == 0 {
        return Err(AppError::new(
            ErrorCode::InvalidInput,
            "Bitte ein Projekt wählen.",
        ));
    }
    let timer = PhoneTimer {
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
    Ok(timer)
}

/// Puts the finished entry into the outbox, then forgets the timer. The webview names the local
/// days of start and end, which the phone's time zone decides.
#[tauri::command]
pub async fn stop_timer<R: Runtime>(
    app: AppHandle<R>,
    outbox: State<'_, Outbox>,
    started_on: Day,
    ended_on: Day,
) -> Result<Op, AppError> {
    let timer = load(&app)?.ok_or_else(|| {
        AppError::new(ErrorCode::InvalidInput, "Auf dem Telefon läuft kein Timer.")
    })?;
    let entry = timer.entry(files::now(), started_on, ended_on);
    let op = outbox.add(&app, Operation::TimeCreate { entry }).await?;
    forget(&app)?;
    Ok(op)
}

#[tauri::command]
pub fn discard_timer<R: Runtime>(app: AppHandle<R>) -> Result<(), AppError> {
    forget(&app)
}

pub fn forget<R: Runtime>(app: &AppHandle<R>) -> Result<(), AppError> {
    ignore_missing(fs::remove_file(path(app)?)).map_err(storage_error)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn timer() -> PhoneTimer {
        PhoneTimer {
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

    #[test]
    fn minutes_round_and_never_drop_below_one() {
        assert_eq!(elapsed_minutes(0, 10), 1);
        assert_eq!(elapsed_minutes(0, 89), 1);
        assert_eq!(elapsed_minutes(0, 90), 2);
        assert_eq!(elapsed_minutes(50, 0), 1);
    }
}
