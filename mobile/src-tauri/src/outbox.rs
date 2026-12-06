//! The phone's outbox: what was recorded on the phone and waits for the server, sent in the order it
//! was recorded. Each operation carries an id made here; the server applies an id once and answers a
//! repetition with what it applied (`client_ops`), so sending again after a lost answer creates
//! nothing twice. A refused operation stays "rejected" until the user changes or discards it.

use std::fs;
use std::path::{Path, PathBuf};
use std::time::SystemTime;

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tauri::async_runtime::Mutex;
use tauri::{AppHandle, Runtime, State};

use crate::connection;
use crate::day::Day;
use crate::error::{AppError, ErrorCode};
use crate::files::{self, storage_error, write_atomically};
use crate::receipts::{self, Receipt};
use crate::server::{OpFailure, Server};
use crate::timer::{self, TimerLock};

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

    fn request(&self, op_id: &str) -> Value {
        json!({ "opId": op_id, "kind": "time.create", "payload": self.payload() })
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
    #[serde(rename = "receipt.upload")]
    ReceiptUpload { receipt: Receipt },
}

impl Operation {
    fn check(&self) -> Result<(), AppError> {
        match self {
            Self::TimeCreate { entry } => entry.check(),
            Self::ReceiptUpload { receipt } => receipt.check(),
        }
    }

    fn is_receipt(&self) -> bool {
        matches!(self, Self::ReceiptUpload { .. })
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
    pub attempted: bool,
}

impl Op {
    pub(crate) fn new(op_id: String, operation: Operation, now: u64) -> Result<Self, AppError> {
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

    /// Dropping never creates anything twice: an operation that did arrive shows under Heute and
    /// can be deleted there. Only one being sent right now waits for its answer.
    pub(crate) fn discardable(&self) -> bool {
        matches!(self.state, OpState::Waiting | OpState::Rejected)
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
    pub(crate) async fn change<R: Runtime, T>(
        &self,
        app: &AppHandle<R>,
        change: impl FnOnce(&mut Vec<Op>) -> Result<T, AppError>,
    ) -> Result<T, AppError> {
        self.change_within(app, None, change).await
    }

    /// As `change`, but only while the outbox was not emptied since `generation`.
    pub(crate) async fn change_within<R: Runtime, T>(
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
        let before = load(&path)?;
        let mut ops = before.clone();
        let changed = change(&mut ops)?;
        let now = files::now();
        ops.retain(|op| !sent_long_ago(op, now));
        // Reading writes nothing, so a failed write never follows a step that changed nothing.
        if ops != before {
            write_atomically(
                &path,
                &serde_json::to_vec(&ops).expect("operations serialise"),
            )
            .map_err(storage_error)?;
        }
        Ok(changed)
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

    pub(crate) async fn generation(&self) -> u64 {
        *self.file.lock().await
    }

    /// Empties the outbox; on pairing and unpairing, since its operations belong to one pairing.
    pub async fn clear<R: Runtime>(&self, app: &AppHandle<R>) -> Result<(), AppError> {
        let mut generation = self.file.lock().await;
        *generation += 1;
        files::remove_family(&files::data_dir(app)?, STEM).map_err(storage_error)?;
        receipts::remove_all(app)
    }
}

fn path<R: Runtime>(app: &AppHandle<R>) -> Result<PathBuf, AppError> {
    Ok(files::data_dir(app)?.join(format!("{STEM}.json")))
}

/// An unreadable outbox is set aside, and the app goes on with an empty one instead of failing every
/// step; the set-aside file keeps the notice (`files::damaged_files`) until the user has read it.
fn load(path: &Path) -> Result<Vec<Op>, AppError> {
    let bytes = match fs::read(path) {
        Ok(bytes) => bytes,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(Vec::new()),
        Err(error) => return Err(storage_error(error)),
    };
    match serde_json::from_slice(&bytes) {
        Ok(ops) => Ok(ops),
        Err(_) => {
            files::set_aside(path).map_err(storage_error)?;
            Ok(Vec::new())
        }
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

/// The form names the id once per entry, so saving again after an error that came after the save
/// adds nothing twice; it takes the newer content while the operation never went out.
#[tauri::command]
pub async fn queue_entry<R: Runtime>(
    app: AppHandle<R>,
    outbox: State<'_, Outbox>,
    op_id: String,
    entry: NewEntry,
) -> Result<Op, AppError> {
    check_op_id(&op_id)?;
    let op = Op::new(op_id, Operation::TimeCreate { entry }, files::now())?;
    let generation = Some(outbox.generation().await);
    connection::require(&app).await?;
    outbox
        .change_within(&app, generation, |ops| put(ops, op))
        .await
}

/// Adds the operation, or for an id the outbox holds already takes the newer content while the
/// server surely has not recorded it; a refused one then waits again.
fn put(ops: &mut Vec<Op>, op: Op) -> Result<Op, AppError> {
    let Some(present) = ops.iter_mut().find(|present| present.op_id == op.op_id) else {
        ops.push(op.clone());
        return Ok(op);
    };
    if present.operation != op.operation {
        if present.operation.is_receipt() != op.operation.is_receipt() {
            return Err(invalid(NOT_AN_ENTRY));
        }
        if !present.changeable() {
            return Err(invalid(NOT_CHANGEABLE));
        }
        present.operation = op.operation;
        present.state = OpState::Waiting;
        present.error = None;
    }
    Ok(present.clone())
}

/// Replaces a waiting or refused entry; it keeps its place in the order and gets a new id, since the
/// server may have seen the old one. A phone timer still holding the old id goes with it (see
/// `timer::drop_if_entry`).
#[tauri::command]
pub async fn requeue_entry<R: Runtime>(
    app: AppHandle<R>,
    outbox: State<'_, Outbox>,
    timer_lock: State<'_, TimerLock>,
    op_id: String,
    entry: NewEntry,
) -> Result<Op, AppError> {
    let operation = Operation::TimeCreate { entry };
    operation.check()?;
    let _timer = timer_lock.0.lock().await;
    outbox
        .change(&app, |ops| {
            let op = find(ops, &op_id)?;
            if op.operation.is_receipt() {
                return Err(invalid(NOT_AN_ENTRY));
            }
            if !op.changeable() {
                return Err(invalid(NOT_CHANGEABLE));
            }
            // First, while the outbox still holds the entry under its old id.
            timer::drop_if_entry(&app, &op_id)?;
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
    timer_lock: State<'_, TimerLock>,
    op_id: String,
) -> Result<(), AppError> {
    let _timer = timer_lock.0.lock().await;
    let dropped = outbox
        .change(&app, |ops| discard(&app, ops, &op_id))
        .await?;
    if let Operation::ReceiptUpload { receipt } = &dropped.operation {
        // Should removing fail, the next run's sweep takes the file.
        let _ = receipts::remove(&receipts::dir(&app)?, &op_id, receipt);
    }
    Ok(())
}

/// Drops the operation, and first a phone timer still holding its id. The caller holds the
/// `TimerLock`.
pub(crate) fn discard<R: Runtime>(
    app: &AppHandle<R>,
    ops: &mut Vec<Op>,
    op_id: &str,
) -> Result<Op, AppError> {
    if !find(ops, op_id)?.discardable() {
        return Err(invalid("Dieser Vorgang wird gerade gesendet."));
    }
    timer::drop_if_entry(app, op_id)?;
    let index = ops
        .iter()
        .position(|op| op.op_id == op_id)
        .expect("found above");
    Ok(ops.remove(index))
}

/// Time entries before receipts: a large photo on a weak connection does not hold them up.
fn next_to_send(ops: &[Op]) -> Option<usize> {
    ops.iter()
        .position(|op| goes_out(op) && !op.operation.is_receipt())
        .or_else(|| ops.iter().position(goes_out))
}

fn goes_out(op: &Op) -> bool {
    matches!(op.state, OpState::Waiting | OpState::Sending)
}

/// The server's form of an id: at most 64 letters, digits, `-` and `_`.
pub(crate) fn check_op_id(op_id: &str) -> Result<(), AppError> {
    let valid = (1..=64).contains(&op_id.len())
        && op_id
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_');
    if valid {
        Ok(())
    } else {
        Err(invalid("Die Kennung des Vorgangs ist ungültig."))
    }
}

const NOT_CHANGEABLE: &str = "Dieser Eintrag ging schon an den Server und wird erst zu Ende gesendet. Danach lässt er sich unter Heute ändern.";
const NOT_AN_ENTRY: &str = "Dieser Vorgang ist kein Zeiteintrag.";

fn find<'a>(ops: &'a mut [Op], op_id: &str) -> Result<&'a mut Op, AppError> {
    ops.iter_mut()
        .find(|op| op.op_id == op_id)
        .ok_or_else(|| AppError::new(ErrorCode::NotFound, "Diesen Vorgang gibt es nicht mehr."))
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
    let receipts_dir = receipts::dir(&app)?;
    outbox
        .change_within(&app, generation, |ops| {
            // Tidying only: should it fail, the next run tries again, and nothing waits for it.
            let _ = receipts::sweep(&receipts_dir, ops, SystemTime::now());
            Ok(())
        })
        .await?;
    let mut report = SendReport::default();
    loop {
        // An operation left "sending" by a run that ended with the app goes out again; the server
        // knows its id if it arrived.
        let next = outbox
            .change_within(&app, generation, |ops| {
                // Marked attempted before it goes: should the app end during the send, it may have
                // arrived. A send that surely did not arrive gives the mark back.
                let index = next_to_send(ops);
                Ok(index.map(|index| {
                    let op = &mut ops[index];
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
        let sent = match &op.operation {
            Operation::TimeCreate { entry } => {
                server
                    .post_op(&entry.request(&op.op_id), &connection.token)
                    .await
            }
            Operation::ReceiptUpload { receipt } => {
                match receipts::read(&receipts_dir, &op.op_id, receipt) {
                    Ok(bytes) => {
                        server
                            .post_receipt(&op.op_id, receipt.captured_at, bytes, &connection.token)
                            .await
                    }
                    Err(error) => Err(OpFailure {
                        error,
                        may_have_arrived: false,
                    }),
                }
            }
        };
        outbox
            .change_within(&app, generation, |ops| {
                if let Some(stored) = ops.iter_mut().find(|stored| stored.op_id == op.op_id) {
                    record_outcome(stored, &sent, attempted_before, files::now());
                }
                Ok(())
            })
            .await?;
        if let (Ok(_), Operation::ReceiptUpload { receipt }) = (&sent, &op.operation) {
            // Should removing fail, the next run's sweep takes the file.
            let _ = receipts::remove(&receipts_dir, &op.op_id, receipt);
        }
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
    fn a_receipt_does_not_turn_into_an_entry() {
        let receipt = Op::new(
            "same".into(),
            Operation::ReceiptUpload {
                receipt: Receipt {
                    ext: "jpg".into(),
                    size: 1,
                    captured_at: 1,
                },
            },
            1,
        )
        .unwrap();
        let mut ops = vec![receipt.clone()];

        let entry = Op::new("same".into(), Operation::TimeCreate { entry: entry() }, 1).unwrap();

        assert!(put(&mut ops, entry).is_err());
        assert_eq!(ops, vec![receipt]);
    }

    #[test]
    fn time_entries_go_out_before_receipts() {
        let receipt = |op_id: &str| {
            Op::new(
                op_id.into(),
                Operation::ReceiptUpload {
                    receipt: Receipt {
                        ext: "jpg".into(),
                        size: 1,
                        captured_at: 1,
                    },
                },
                1,
            )
            .unwrap()
        };
        let entry = |op_id: &str| {
            Op::new(op_id.into(), Operation::TimeCreate { entry: entry() }, 1).unwrap()
        };
        let mut ops = vec![receipt("photo"), entry("sent"), entry("waiting")];
        ops[1].state = OpState::Sent;

        assert_eq!(next_to_send(&ops), Some(2));
        ops[2].state = OpState::Rejected;
        assert_eq!(next_to_send(&ops), Some(0));
        ops[0].state = OpState::Sent;
        assert_eq!(next_to_send(&ops), None);
    }

    #[test]
    fn an_entry_goes_out_without_its_project_name() {
        assert_eq!(
            entry().request("op-1"),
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
        let payload = timed.request("op-2")["payload"].clone();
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
        assert!(op.discardable(), "dropping it creates nothing twice");
        op.state = OpState::Sending;
        assert!(!op.discardable(), "it waits for its answer");
        record_outcome(&mut op, &failure(ErrorCode::Rejected, false), true, 5);
        assert!(op.changeable(), "a refusal records nothing");
    }

    #[test]
    fn an_unreadable_outbox_is_set_aside_and_the_next_starts_empty() {
        let dir = std::env::temp_dir().join(format!("zettel-outbox-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("outbox.json");
        std::fs::write(&path, b"[{").unwrap();
        assert_eq!(load(&path).unwrap(), Vec::new());
        assert!(!path.exists());
        let aside: Vec<_> = std::fs::read_dir(&dir)
            .unwrap()
            .map(|entry| entry.unwrap().file_name().to_string_lossy().into_owned())
            .collect();
        assert!(aside[0].starts_with("outbox.corrupt-"), "{aside:?}");
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn saving_a_form_again_adds_once_and_takes_the_newer_content_while_allowed() {
        let mut ops = Vec::new();
        let first = Op::new("form".into(), Operation::TimeCreate { entry: entry() }, 1).unwrap();
        put(&mut ops, first.clone()).unwrap();
        put(&mut ops, first.clone()).unwrap();
        assert_eq!(ops.len(), 1);

        let edited = Op::new(
            "form".into(),
            Operation::TimeCreate {
                entry: NewEntry {
                    description: "korrigiert".into(),
                    ..entry()
                },
            },
            2,
        )
        .unwrap();
        ops[0].state = OpState::Rejected;
        ops[0].error = Some("nein".into());
        put(&mut ops, edited.clone()).unwrap();
        assert_eq!(ops[0].operation, edited.operation);
        assert_eq!(
            (ops[0].state, ops[0].error.as_deref()),
            (OpState::Waiting, None)
        );

        ops[0].attempted = true;
        assert!(put(&mut ops, first).is_err(), "it may be on the server");
        assert_eq!(ops[0].operation, edited.operation);
    }

    #[test]
    fn an_op_id_from_the_form_has_the_servers_form() {
        assert!(check_op_id("8c0e4b9a-1f2d-4c3b-9a8e-7d6c5b4a3f21").is_ok());
        for bad in ["", "a b", "ä", &"x".repeat(65)] {
            assert!(check_op_id(bad).is_err(), "{bad}");
        }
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
