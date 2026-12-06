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
use crate::files::{self, ignore_missing, storage_error, write_atomically};
use crate::server::Server;

const FILE: &str = "outbox.json";
/// Sent operations stay visible this long, so the user sees what went through.
const KEEP_SENT_SECONDS: u64 = 7 * 24 * 60 * 60;
/// As the server allows (`MAX_DESCRIPTION_LENGTH` in `server/src/mobile-write.ts`).
const MAX_DESCRIPTION_CHARS: usize = 2000;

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
        if self.project_id == 0 {
            return Err(invalid("Bitte ein Projekt wählen."));
        }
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

fn check_description(description: &str) -> Result<(), AppError> {
    if description.chars().count() > MAX_DESCRIPTION_CHARS {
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
}

impl Op {
    fn new(operation: Operation, now: u64) -> Result<Self, AppError> {
        operation.check()?;
        Ok(Self {
            op_id: new_op_id(),
            operation,
            created_at: now,
            state: OpState::Waiting,
            error: None,
            sent_at: None,
        })
    }

    fn changeable(&self) -> bool {
        matches!(self.state, OpState::Waiting | OpState::Rejected)
    }
}

pub fn new_op_id() -> String {
    uuid::Uuid::new_v4().to_string()
}

/// The outbox file is read and written under one lock; sending runs one at a time.
#[derive(Default)]
pub struct Outbox {
    file: Mutex<()>,
    sending: Mutex<()>,
}

impl Outbox {
    async fn change<R: Runtime, T>(
        &self,
        app: &AppHandle<R>,
        change: impl FnOnce(&mut Vec<Op>) -> Result<T, AppError>,
    ) -> Result<T, AppError> {
        let _file = self.file.lock().await;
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
        let op = Op::new(operation, files::now())?;
        self.change(app, |ops| {
            ops.push(op.clone());
            Ok(op)
        })
        .await
    }

    /// Empties the outbox; on unpairing, since its operations belong to the server paired before.
    pub async fn clear<R: Runtime>(&self, app: &AppHandle<R>) -> Result<(), AppError> {
        let _file = self.file.lock().await;
        ignore_missing(fs::remove_file(path(app)?)).map_err(storage_error)
    }
}

fn path<R: Runtime>(app: &AppHandle<R>) -> Result<PathBuf, AppError> {
    Ok(files::data_dir(app)?.join(FILE))
}

fn load(path: &Path) -> Result<Vec<Op>, AppError> {
    match fs::read(path) {
        Ok(bytes) => serde_json::from_slice(&bytes).map_err(|e| {
            AppError::new(
                ErrorCode::Storage,
                format!("Der Ausgangskorb ist nicht lesbar: {e}"),
            )
        }),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(Vec::new()),
        Err(error) => Err(storage_error(error)),
    }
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
            "Dieser Vorgang wird gerade gesendet oder ist schon gesendet.",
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
    let connection = connection::require(&app).await?;
    let server = Server::new(&connection.server, connection.fingerprint.as_deref())?;
    let mut report = SendReport::default();
    loop {
        // An operation left "sending" by a run that ended with the app goes out again; the server
        // knows its id if it arrived.
        let next = outbox
            .change(&app, |ops| {
                Ok(ops
                    .iter_mut()
                    .find(|op| matches!(op.state, OpState::Waiting | OpState::Sending))
                    .map(|op| {
                        op.state = OpState::Sending;
                        op.clone()
                    }))
            })
            .await?;
        let Some(op) = next else { break };
        let sent = server
            .post_op(&op.operation.request(&op.op_id), &connection.token)
            .await;
        outbox
            .change(&app, |ops| {
                if let Some(stored) = ops.iter_mut().find(|stored| stored.op_id == op.op_id) {
                    record_outcome(stored, &sent, files::now());
                }
                Ok(())
            })
            .await?;
        match sent {
            Ok(_) => report.sent += 1,
            Err(error) if error.code == ErrorCode::Rejected => report.rejected += 1,
            Err(error) => {
                report.error = Some(error);
                break;
            }
        }
    }
    Ok(report)
}

fn record_outcome(op: &mut Op, sent: &Result<Value, AppError>, now: u64) {
    match sent {
        Ok(_) => {
            op.state = OpState::Sent;
            op.sent_at = Some(now);
            op.error = None;
        }
        Err(error) if error.code == ErrorCode::Rejected => {
            op.state = OpState::Rejected;
            op.error = Some(error.message.clone());
        }
        Err(_) => op.state = OpState::Waiting,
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
                description: "x".repeat(MAX_DESCRIPTION_CHARS + 1),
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

    #[test]
    fn the_outcome_of_a_send_decides_the_state() {
        let mut op = Op::new(Operation::TimeCreate { entry: entry() }, 1).unwrap();
        op.state = OpState::Sending;
        record_outcome(
            &mut op,
            &Err(AppError::new(ErrorCode::Unreachable, "weg")),
            2,
        );
        assert_eq!(op.state, OpState::Waiting);
        record_outcome(
            &mut op,
            &Err(AppError::new(ErrorCode::Rejected, "Projekt archiviert")),
            3,
        );
        assert_eq!(op.state, OpState::Rejected);
        assert_eq!(op.error.as_deref(), Some("Projekt archiviert"));
        record_outcome(&mut op, &Ok(json!({})), 4);
        assert_eq!(
            (op.state, op.sent_at, op.error),
            (OpState::Sent, Some(4), None)
        );
    }

    #[test]
    fn sent_operations_are_kept_a_week() {
        let mut op = Op::new(Operation::TimeCreate { entry: entry() }, 0).unwrap();
        assert!(!sent_long_ago(&op, u64::MAX));
        op.sent_at = Some(1_000);
        assert!(!sent_long_ago(&op, 1_000 + KEEP_SENT_SECONDS));
        assert!(sent_long_ago(&op, 1_001 + KEEP_SENT_SECONDS));
    }

    #[test]
    fn the_stored_outbox_reads_back() {
        let op = Op::new(Operation::TimeCreate { entry: entry() }, 5).unwrap();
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
