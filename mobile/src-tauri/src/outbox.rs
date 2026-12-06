//! The phone's outbox: what was recorded on the phone and waits for the server, sent in the order it
//! was recorded. Each operation carries an id made here; the server applies an id once and answers a
//! repetition with what it applied (`client_ops`), so sending again after a lost answer creates
//! nothing twice. A refused operation stays "rejected" until the user changes or discards it.

use std::fs;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tauri::async_runtime::Mutex;
use tauri::{AppHandle, Runtime, State};

use crate::connection;
use crate::day::Day;
use crate::error::{AppError, ErrorCode};
use crate::files::{self, storage_error, write_atomically};
use crate::server::{OpFailure, Server};

/// `outbox.json`, with `outbox.partial` while it is written and `outbox.corrupt-*.json` set aside.
const STEM: &str = "outbox";
/// Sent operations stay visible this long, so the user sees what went through.
const KEEP_SENT_SECONDS: u64 = 7 * 24 * 60 * 60;
/// As the server allows (`MAX_DESCRIPTION_LENGTH` in `server/src/mobile-write.ts`).
/// Counted in UTF-16 units like the server's `String.length`.
const MAX_DESCRIPTION_LENGTH: usize = 2000;
/// Only shown on the phone; the server takes the project's id.
pub const MAX_PROJECT_NAME_CHARS: usize = 200;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum OpState {
    Waiting,
    Sending,
    Sent,
    Rejected,
}

/// A time entry recorded on the phone: a duration, or the clock range of a phone timer.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NewEntry {
    pub project_id: u32,
    /// For the outbox to show while the entry waits; the server takes the id.
    pub project_name: String,
    pub date: Day,
    pub minutes: Option<u32>,
    pub started_at: Option<u64>,
    pub ended_at: Option<u64>,
    pub description: String,
}

impl NewEntry {
    fn check(&self) -> Result<(), AppError> {
        check_project(self.project_id, &self.project_name)?;
        let timing_ok = match (self.minutes, self.started_at, self.ended_at) {
            (Some(minutes), None, None) => minutes > 0,
            (None, Some(started), Some(ended)) => ended > started,
            _ => false,
        };
        if !timing_ok {
            return Err(invalid(
                "Bitte eine Dauer von mindestens einer Minute angeben.",
            ));
        }
        check_description(&self.description)
    }

    fn payload(&self) -> Value {
        let mut payload = json!({
            "projectId": self.project_id,
            "date": self.date,
            "description": self.description,
        });
        match (self.minutes, self.started_at, self.ended_at) {
            (Some(minutes), _, _) => payload["minutes"] = json!(minutes),
            (None, Some(started), Some(ended)) => {
                payload["startedAt"] = json!(started);
                payload["endedAt"] = json!(ended);
            }
            _ => {}
        }
        payload
    }
}

pub fn check_project(project_id: u32, project_name: &str) -> Result<(), AppError> {
    if project_id == 0 {
        return Err(invalid("Bitte ein Projekt wählen."));
    }
    if project_name.chars().count() > MAX_PROJECT_NAME_CHARS {
        return Err(invalid("Der Projektname ist zu lang."));
    }
    Ok(())
}

pub fn check_description(description: &str) -> Result<(), AppError> {
    if description.encode_utf16().count() > MAX_DESCRIPTION_LENGTH {
        return Err(invalid("Die Beschreibung hat höchstens 2000 Zeichen."));
    }
    Ok(())
}

fn invalid(message: &str) -> AppError {
    AppError::new(ErrorCode::InvalidInput, message)
}

/// What can wait in the outbox. Changing and deleting entries happens only online (`apply_now`).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "kind")]
pub enum Operation {
    #[serde(rename = "time.create")]
    TimeCreate { entry: NewEntry },
}

impl Operation {
    fn check(&self) -> Result<(), AppError> {
        match self {
            Self::TimeCreate { entry } => entry.check(),
        }
    }

    fn request(&self, op_id: &str) -> Value {
        match self {
            Self::TimeCreate { entry } => {
                json!({ "opId": op_id, "kind": "time.create", "payload": entry.payload() })
            }
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Op {
    pub op_id: String,
    #[serde(flatten)]
    pub operation: Operation,
    pub created_at: u64,
    pub state: OpState,
    /// Why the server refused it, in its words.
    pub error: Option<String>,
    pub sent_at: Option<u64>,
    /// It went to the server at least once without a clear answer: it may be applied there, so it
    /// goes out again under the same id until the server answers, and is not changed meanwhile.
    #[serde(default)]
    pub attempted: bool,
}

impl Op {
    fn new(op_id: String, operation: Operation, now: u64) -> Result<Self, AppError> {
        operation.check()?;
        Ok(Self {
            op_id,
            operation,
            created_at: now,
            state: OpState::Waiting,
            error: None,
            sent_at: None,
            attempted: false,
        })
    }

    /// A refusal records nothing on the server, so a refused operation may change; a waiting one only
    /// as long as it never went out.
    fn changeable(&self) -> bool {
        match self.state {
            OpState::Rejected => true,
            OpState::Waiting => !self.attempted,
            OpState::Sending | OpState::Sent => false,
        }
    }
}

pub fn new_op_id() -> String {
    uuid::Uuid::new_v4().to_string()
}

/// The outbox file is read and written under one lock, which also guards how often it was emptied:
/// a run of sending that began before an unpairing stops instead of sending what came after it.
/// Sending runs one at a time.
#[derive(Default)]
pub struct Outbox {
    file: Mutex<u64>,
    sending: Mutex<()>,
}

impl Outbox {
    async fn change<R: Runtime, T>(
        &self,
        app: &AppHandle<R>,
        change: impl FnOnce(&mut Vec<Op>) -> Result<T, AppError>,
    ) -> Result<T, AppError> {
        self.change_within(app, None, change).await
    }

    /// As `change`, but only while the outbox was not emptied since `generation`.
    async fn change_within<R: Runtime, T>(
        &self,
        app: &AppHandle<R>,
        generation: Option<u64>,
        change: impl FnOnce(&mut Vec<Op>) -> Result<T, AppError>,
    ) -> Result<T, AppError> {
        let current = self.file.lock().await;
        if generation.is_some_and(|generation| generation != *current) {
            return Err(AppError::new(
                ErrorCode::NotPaired,
                "Die Kopplung hat sich geändert.",
            ));
        }
        let path = path(app)?;
        let mut ops = load(&path)?;
        let changed = change(&mut ops)?;
        let now = files::now();
        ops.retain(|op| !sent_long_ago(op, now));
        write_atomically(
            &path,
            &serde_json::to_vec(&ops).expect("operations serialise"),
        )
        .map_err(storage_error)?;
        Ok(changed)
    }

    pub async fn add<R: Runtime>(
        &self,
        app: &AppHandle<R>,
        operation: Operation,
    ) -> Result<Op, AppError> {
        self.add_once(app, new_op_id(), operation).await
    }

    /// Adds the operation under `op_id` unless the outbox holds it already; a repeated call (a timer
    /// stopped again after a crash) adds nothing.
    pub async fn add_once<R: Runtime>(
        &self,
        app: &AppHandle<R>,
        op_id: String,
        operation: Operation,
    ) -> Result<Op, AppError> {
        let op = Op::new(op_id, operation, files::now())?;
        self.change(app, |ops| {
            if let Some(present) = ops.iter().find(|present| present.op_id == op.op_id) {
                return Ok(present.clone());
            }
            ops.push(op.clone());
            Ok(op)
        })
        .await
    }

    async fn generation(&self) -> u64 {
        *self.file.lock().await
    }

    /// Empties the outbox; on pairing and unpairing, since its operations belong to one pairing.
    pub async fn clear<R: Runtime>(&self, app: &AppHandle<R>) -> Result<(), AppError> {
        let mut generation = self.file.lock().await;
        *generation += 1;
        files::remove_family(&files::data_dir(app)?, STEM).map_err(storage_error)
    }
}

fn path<R: Runtime>(app: &AppHandle<R>) -> Result<PathBuf, AppError> {
    Ok(files::data_dir(app)?.join(format!("{STEM}.json")))
}

/// An unreadable outbox is set aside once, with a message; after that the app goes on with an empty
/// one instead of failing every step.
fn load(path: &Path) -> Result<Vec<Op>, AppError> {
    let bytes = match fs::read(path) {
        Ok(bytes) => bytes,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(Vec::new()),
        Err(error) => return Err(storage_error(error)),
    };
    serde_json::from_slice(&bytes).or_else(|_| {
        let aside = files::set_aside(path).map_err(storage_error)?;
        Err(AppError::new(
            ErrorCode::Storage,
            format!("Der Ausgangskorb war beschädigt und liegt jetzt als {aside} im Datenordner der App. Was darin wartete, bitte neu erfassen; ab jetzt geht es wieder."),
        ))
    })
}

fn sent_long_ago(op: &Op, now: u64) -> bool {
    op.sent_at
        .is_some_and(|sent| now.saturating_sub(sent) > KEEP_SENT_SECONDS)
}

/// How a run of sending ended. `error` says why it stopped early; the operations left wait.
#[derive(Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SendReport {
    sent: u32,
    rejected: u32,
    error: Option<AppError>,
    /// Another run was already sending; it takes new operations along.
    busy: bool,
}

#[tauri::command]
pub async fn outbox<R: Runtime>(
    app: AppHandle<R>,
    outbox: State<'_, Outbox>,
) -> Result<Vec<Op>, AppError> {
    outbox.change(&app, |ops| Ok(ops.clone())).await
}

#[tauri::command]
pub async fn queue_entry<R: Runtime>(
    app: AppHandle<R>,
    outbox: State<'_, Outbox>,
    entry: NewEntry,
) -> Result<Op, AppError> {
    connection::require(&app).await?;
    outbox.add(&app, Operation::TimeCreate { entry }).await
}

/// Replaces a waiting or refused entry; it keeps its place in the order and gets a new id, since the
/// server may have seen the old one.
#[tauri::command]
pub async fn requeue_entry<R: Runtime>(
    app: AppHandle<R>,
    outbox: State<'_, Outbox>,
    op_id: String,
    entry: NewEntry,
) -> Result<Op, AppError> {
    let operation = Operation::TimeCreate { entry };
    operation.check()?;
    outbox
        .change(&app, |ops| {
            let op = changeable(ops, &op_id)?;
            op.op_id = new_op_id();
            op.operation = operation;
            op.state = OpState::Waiting;
            op.error = None;
            op.attempted = false;
            Ok(op.clone())
        })
        .await
}

#[tauri::command]
pub async fn discard_op<R: Runtime>(
    app: AppHandle<R>,
    outbox: State<'_, Outbox>,
    op_id: String,
) -> Result<(), AppError> {
    outbox
        .change(&app, |ops| {
            changeable(ops, &op_id)?;
            ops.retain(|op| op.op_id != op_id);
            Ok(())
        })
        .await
}

fn changeable<'a>(ops: &'a mut [Op], op_id: &str) -> Result<&'a mut Op, AppError> {
    let op = ops
        .iter_mut()
        .find(|op| op.op_id == op_id)
        .ok_or_else(|| AppError::new(ErrorCode::NotFound, "Diesen Vorgang gibt es nicht mehr."))?;
    if !op.changeable() {
        return Err(invalid(
            "Dieser Eintrag ging schon an den Server und wird erst zu Ende gesendet. Danach lässt er sich unter Heute ändern.",
        ));
    }
    Ok(op)
}

/// Sends the waiting operations in their order. A refusal marks that operation and goes on; anything
/// else (no network, server busy, device locked) stops, and the rest waits for the next run.
#[tauri::command]
pub async fn send_outbox<R: Runtime>(
    app: AppHandle<R>,
    outbox: State<'_, Outbox>,
) -> Result<SendReport, AppError> {
    let Ok(_sending) = outbox.sending.try_lock() else {
        return Ok(SendReport {
            busy: true,
            ..SendReport::default()
        });
    };
    // Taken before the pairing: should both change in between, the first step below stops.
    let generation = Some(outbox.generation().await);
    let connection = connection::require(&app).await?;
    let server = Server::new(&connection.server, connection.fingerprint.as_deref())?;
    let mut report = SendReport::default();
    loop {
        // An operation left "sending" by a run that ended with the app goes out again; the server
        // knows its id if it arrived.
        let next = outbox
            .change_within(&app, generation, |ops| {
                // Marked attempted before it goes: should the app end during the send, it may have
                // arrived. A send that surely did not arrive gives the mark back.
                Ok(ops
                    .iter_mut()
                    .find(|op| matches!(op.state, OpState::Waiting | OpState::Sending))
                    .map(|op| {
                        let before = op.attempted;
                        op.state = OpState::Sending;
                        op.attempted = true;
                        (op.clone(), before)
                    }))
            })
            .await?;
        let Some((op, attempted_before)) = next else {
            break;
        };
        let sent = server
            .post_op(&op.operation.request(&op.op_id), &connection.token)
            .await;
        outbox
            .change_within(&app, generation, |ops| {
                if let Some(stored) = ops.iter_mut().find(|stored| stored.op_id == op.op_id) {
                    record_outcome(stored, &sent, attempted_before, files::now());
                }
                Ok(())
            })
            .await?;
        match sent {
            Ok(_) => report.sent += 1,
            Err(failure) if failure.error.code == ErrorCode::Rejected => report.rejected += 1,
            Err(failure) => {
                report.error = Some(failure.error);
                break;
            }
        }
    }
    Ok(report)
}

fn record_outcome(op: &mut Op, sent: &Result<Value, OpFailure>, attempted_before: bool, now: u64) {
    match sent {
        Ok(_) => {
            op.state = OpState::Sent;
            op.sent_at = Some(now);
            op.error = None;
        }
        Err(failure) if failure.error.code == ErrorCode::Rejected => {
            op.state = OpState::Rejected;
            op.error = Some(failure.error.message.clone());
            op.attempted = false;
        }
        Err(failure) => {
            op.state = OpState::Waiting;
            op.attempted = attempted_before || failure.may_have_arrived;
        }
    }
}

/// A change to an entry that is already on the server, sent at once and only online.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EntryChange {
    project_id: u32,
    date: Day,
    /// None keeps the stored timing (a stopped timer keeps its clock range).
    minutes: Option<u32>,
    description: String,
}

#[derive(Debug, Deserialize)]
#[serde(tag = "kind")]
pub enum OnlineOp {
    #[serde(rename = "time.update")]
    TimeUpdate { id: u32, change: EntryChange },
    #[serde(rename = "time.delete")]
    TimeDelete { id: u32 },
    /// The timer running on the server, by the id the phone shows.
    #[serde(rename = "timer.stop")]
    TimerStop { id: u32 },
}

impl OnlineOp {
    fn request(&self, op_id: &str) -> Result<Value, AppError> {
        let (kind, payload) = match self {
            Self::TimeUpdate { id, change } => {
                if change.project_id == 0 {
                    return Err(invalid("Bitte ein Projekt wählen."));
                }
                if change.minutes == Some(0) {
                    return Err(invalid(
                        "Bitte eine Dauer von mindestens einer Minute angeben.",
                    ));
                }
                check_description(&change.description)?;
                let mut payload = json!({
                    "id": id,
                    "projectId": change.project_id,
                    "date": change.date,
                    "description": change.description,
                });
                if let Some(minutes) = change.minutes {
                    payload["minutes"] = json!(minutes);
                }
                ("time.update", payload)
            }
            Self::TimeDelete { id } => ("time.delete", json!({ "id": id })),
            Self::TimerStop { id } => ("timer.stop", json!({ "id": id })),
        };
        Ok(json!({ "opId": op_id, "kind": kind, "payload": payload }))
    }
}

#[tauri::command]
pub async fn apply_now<R: Runtime>(app: AppHandle<R>, op: OnlineOp) -> Result<Value, AppError> {
    let request = op.request(&new_op_id())?;
    let connection = connection::require(&app).await?;
    Server::new(&connection.server, connection.fingerprint.as_deref())?
        .post_op(&request, &connection.token)
        .await
        .map_err(|failure| failure.error)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn entry() -> NewEntry {
        NewEntry {
            project_id: 3,
            project_name: "Website".into(),
            date: Day::parse("2026-12-06").unwrap(),
            minutes: Some(90),
            started_at: None,
            ended_at: None,
            description: "Startseite".into(),
        }
    }

    #[test]
    fn an_entry_goes_out_without_its_project_name() {
        let operation = Operation::TimeCreate { entry: entry() };
        assert_eq!(
            operation.request("op-1"),
            json!({
                "opId": "op-1",
                "kind": "time.create",
                "payload": { "projectId": 3, "date": "2026-12-06", "description": "Startseite", "minutes": 90 }
            })
        );
        let timed = NewEntry {
            minutes: None,
            started_at: Some(100),
            ended_at: Some(4000),
            ..entry()
        };
        let payload = Operation::TimeCreate { entry: timed }.request("op-2")["payload"].clone();
        assert_eq!(payload["startedAt"], 100);
        assert_eq!(payload["endedAt"], 4000);
        assert!(payload.get("minutes").is_none());
    }

    #[test]
    fn an_entry_needs_a_project_and_one_kind_of_timing() {
        assert!(entry().check().is_ok());
        let cases = [
            NewEntry {
                project_id: 0,
                ..entry()
            },
            NewEntry {
                minutes: Some(0),
                ..entry()
            },
            NewEntry {
                minutes: None,
                ..entry()
            },
            NewEntry {
                started_at: Some(10),
                ended_at: Some(20),
                ..entry()
            },
            NewEntry {
                minutes: None,
                started_at: Some(20),
                ended_at: Some(20),
                ..entry()
            },
            NewEntry {
                description: "x".repeat(MAX_DESCRIPTION_LENGTH + 1),
                ..entry()
            },
            // 1001 emoji are 2002 UTF-16 units, as the server counts.
            NewEntry {
                description: "😀".repeat(1001),
                ..entry()
            },
            NewEntry {
                project_name: "x".repeat(MAX_PROJECT_NAME_CHARS + 1),
                ..entry()
            },
        ];
        for case in cases {
            assert_eq!(
                case.check().unwrap_err().code,
                ErrorCode::InvalidInput,
                "{case:?}"
            );
        }
    }

    fn failure(code: ErrorCode, may_have_arrived: bool) -> Result<Value, OpFailure> {
        Err(OpFailure {
            error: AppError::new(code, "Grund"),
            may_have_arrived,
        })
    }

    #[test]
    fn the_outcome_of_a_send_decides_the_state() {
        let mut op = Op::new("op".into(), Operation::TimeCreate { entry: entry() }, 1).unwrap();
        op.state = OpState::Sending;
        record_outcome(&mut op, &failure(ErrorCode::Unreachable, false), false, 2);
        assert_eq!(op.state, OpState::Waiting);
        record_outcome(&mut op, &failure(ErrorCode::Rejected, false), false, 3);
        assert_eq!(op.state, OpState::Rejected);
        assert_eq!(op.error.as_deref(), Some("Grund"));
        record_outcome(&mut op, &Ok(json!({})), false, 4);
        assert_eq!(
            (op.state, op.sent_at, op.error),
            (OpState::Sent, Some(4), None)
        );
    }

    #[test]
    fn an_operation_that_may_have_arrived_changes_only_after_a_clear_answer() {
        let mut op = Op::new("op".into(), Operation::TimeCreate { entry: entry() }, 1).unwrap();
        assert!(op.changeable());
        // No connection: nothing went out, the user may still correct it offline.
        record_outcome(&mut op, &failure(ErrorCode::Unreachable, false), false, 2);
        assert!(op.changeable());
        // No answer after it went out: it may be on the server.
        record_outcome(&mut op, &failure(ErrorCode::Unreachable, true), false, 3);
        assert!(!op.changeable());
        // A later run that fails before connecting keeps the mark.
        record_outcome(&mut op, &failure(ErrorCode::Unreachable, false), true, 4);
        assert!(!op.changeable());
        record_outcome(&mut op, &failure(ErrorCode::Rejected, false), true, 5);
        assert!(op.changeable(), "a refusal records nothing");
        let stored: Value = serde_json::from_str(r#"{"opId":"x","kind":"time.create","entry":{"projectId":1,"projectName":"P","date":"2026-12-06","minutes":5,"startedAt":null,"endedAt":null,"description":""},"createdAt":1,"state":"waiting","error":null,"sentAt":null}"#).unwrap();
        assert!(!serde_json::from_value::<Op>(stored).unwrap().attempted);
    }

    #[test]
    fn an_unreadable_outbox_is_set_aside_once() {
        let dir = std::env::temp_dir().join(format!("zettel-outbox-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("outbox.json");
        std::fs::write(&path, b"[{").unwrap();
        let error = load(&path).unwrap_err();
        assert_eq!(error.code, ErrorCode::Storage);
        assert!(error.message.contains("outbox.corrupt-"));
        assert_eq!(load(&path).unwrap(), Vec::new());
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn sent_operations_are_kept_a_week() {
        let mut op = Op::new("op".into(), Operation::TimeCreate { entry: entry() }, 0).unwrap();
        assert!(!sent_long_ago(&op, u64::MAX));
        op.sent_at = Some(1_000);
        assert!(!sent_long_ago(&op, 1_000 + KEEP_SENT_SECONDS));
        assert!(sent_long_ago(&op, 1_001 + KEEP_SENT_SECONDS));
    }

    #[test]
    fn the_stored_outbox_reads_back() {
        let op = Op::new("op".into(), Operation::TimeCreate { entry: entry() }, 5).unwrap();
        let stored = serde_json::to_value(&op).unwrap();
        assert_eq!(stored["kind"], "time.create");
        assert_eq!(stored["entry"]["projectName"], "Website");
        assert_eq!(stored["state"], "waiting");
        assert_eq!(serde_json::from_value::<Op>(stored).unwrap(), op);
    }

    #[test]
    fn online_changes_name_their_kind() {
        let delete: OnlineOp =
            serde_json::from_value(json!({ "kind": "time.delete", "id": 4 })).unwrap();
        assert_eq!(
            delete.request("x").unwrap(),
            json!({ "opId": "x", "kind": "time.delete", "payload": { "id": 4 } })
        );
        let keep: OnlineOp = serde_json::from_value(json!({
            "kind": "time.update", "id": 4,
            "change": { "projectId": 1, "date": "2026-12-06", "minutes": null, "description": "" }
        }))
        .unwrap();
        assert!(keep.request("y").unwrap()["payload"]
            .get("minutes")
            .is_none());
        assert!(
            serde_json::from_value::<OnlineOp>(json!({ "kind": "time.create", "id": 1 })).is_err()
        );
    }
}
