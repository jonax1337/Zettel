//! Sends ELSTER accepted whose filing is not recorded yet. The filing is recorded by core calls,
//! and a connected app makes those on the Zettel Server: the link can be gone right after ELSTER
//! accepted a return. So the moment ERiC returns an accepted send, before the webview hears of it,
//! Rust keeps what the filing records here (the figures the page built, ELSTER's transfer ticket,
//! when it was accepted and ERiC's protocol PDF) in the app's data folder, one folder per send.
//! The webview records it (`elster/eric-pending.ts`) and only then has the folder removed; until
//! then the app tries again at every start and whenever the link to the server comes back.
//!
//! The webview never names a file here: it names a send by its id, and the protocol it is sent
//! to the server with is the one this module kept for that id.

use std::collections::BTreeSet;
use std::fs::{self, File};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::time::{Duration, SystemTime};

use rand::Rng;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use zettel_core::files::sanitize_segment;

/// Below the app's data folder.
pub const PENDING_DIR: &str = "eric-pending";
const FILING_FILE: &str = "filing.json";
const PROTOCOL_EXTENSION: &str = "pdf";
const DEFAULT_PROTOCOL_STEM: &str = "Protokoll";
/// A send is first written to a folder with this prefix and then renamed, so a folder named by an
/// id is always complete. `list` finishes one whose `filing.json` is complete (`adopt`).
const UNFINISHED_PREFIX: &str = ".";
const ID_BYTES: usize = 16;
/// Held in a send's folder while one round records it (`claim`).
const CLAIM_FILE: &str = "claim";
/// A claim older than this was left by a round that ended without releasing it (a crash): a round
/// records a filing and sends one protocol, which takes seconds, not minutes.
const CLAIM_STALE_AFTER: Duration = Duration::from_secs(10 * 60);
const UNKNOWN_ID: &str = "Diese Abgabe ist auf diesem Rechner nicht (mehr) zwischengespeichert.";

/// What the webview hands over with a send, kept as it is for the record.
pub struct Sent {
    /// The data set the return was built from (`dataSetKey`): the filing is recorded there only.
    pub data_set: String,
    /// What the filing records (`EricFilingRecord`); Rust does not read it.
    pub record: Value,
    /// The protocol's file name without extension, as the documents folder will name it.
    pub protocol_stem: String,
}

/// What ELSTER said and printed about an accepted send.
pub struct Receipt<'a> {
    pub transfer_ticket: String,
    /// Unix seconds.
    pub accepted_at: i64,
    pub protocol: Option<&'a [u8]>,
}

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Stored {
    data_set: String,
    record: Value,
    transfer_ticket: String,
    accepted_at: i64,
    /// The protocol's file name in the send's folder.
    protocol: Option<String>,
}

/// An accepted send whose filing is still to be recorded, as the webview gets it.
#[derive(Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct PendingFiling {
    /// `None` when this computer could not keep the send: it then lives only as long as the dialog.
    id: Option<String>,
    data_set: String,
    record: Value,
    transfer_ticket: String,
    accepted_at: i64,
    /// The protocol PDF on this computer; a local app's core copies it into the documents folder.
    protocol_path: Option<String>,
}

impl PendingFiling {
    /// The send as the dialog keeps it when it could not be written down here; without its protocol.
    pub fn unkept(sent: &Sent, receipt: &Receipt) -> Self {
        Self {
            id: None,
            data_set: sent.data_set.clone(),
            record: sent.record.clone(),
            transfer_ticket: receipt.transfer_ticket.clone(),
            accepted_at: receipt.accepted_at,
            protocol_path: None,
        }
    }
}

/// Keeps an accepted send in `dir` (`<app data>/eric-pending`) and returns it with its id.
pub fn keep(dir: &Path, sent: &Sent, receipt: &Receipt) -> Result<PendingFiling, String> {
    let id = new_id();
    let unfinished = dir.join(format!("{UNFINISHED_PREFIX}{id}"));
    fs::create_dir_all(&unfinished).map_err(|e| e.to_string())?;
    let written = write_entry(&unfinished, sent, receipt).and_then(|stored| {
        finish(&unfinished, &dir.join(&id))?;
        Ok(stored)
    });
    let stored = match written {
        Ok(stored) => stored,
        Err(e) => {
            // Nothing half-written stays behind; the error is the one that counts.
            let _ = fs::remove_dir_all(&unfinished);
            return Err(e);
        }
    };
    Ok(pending(dir, id, stored))
}

fn write_entry(folder: &Path, sent: &Sent, receipt: &Receipt) -> Result<Stored, String> {
    let protocol = match receipt.protocol {
        Some(pdf) => {
            let name = protocol_file_name(&sent.protocol_stem);
            write_synced(&folder.join(&name), pdf)?;
            Some(name)
        }
        None => None,
    };
    let stored = Stored {
        data_set: sent.data_set.clone(),
        record: sent.record.clone(),
        transfer_ticket: receipt.transfer_ticket.clone(),
        accepted_at: receipt.accepted_at,
        protocol,
    };
    let json = serde_json::to_vec(&stored).map_err(|e| e.to_string())?;
    write_synced(&folder.join(FILING_FILE), &json)?;
    Ok(stored)
}

/// Written through to the disk: the send is the only trace of a return ELSTER already has.
fn write_synced(path: &Path, content: &[u8]) -> Result<(), String> {
    let mut file = File::create(path).map_err(|e| e.to_string())?;
    file.write_all(content).map_err(|e| e.to_string())?;
    file.sync_all().map_err(|e| e.to_string())
}

/// What `list` found: the sends it could read, and the folders it could not.
#[derive(Serialize, Debug, PartialEq, Default)]
#[serde(rename_all = "camelCase")]
pub struct Kept {
    pub filings: Vec<PendingFiling>,
    pub unreadable: Vec<Unreadable>,
}

/// A send whose `filing.json` cannot be read: named, so the user can check it in Mein ELSTER, while
/// every other send is recorded as usual.
#[derive(Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Unreadable {
    folder: String,
    error: String,
}

/// The sends kept in `dir`, in no particular order. One that cannot be read is named and does not
/// keep the others from being recorded.
pub fn list(dir: &Path) -> Result<Kept, String> {
    let entries = match fs::read_dir(dir) {
        Ok(entries) => entries,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(Kept::default()),
        Err(e) => return Err(e.to_string()),
    };
    let mut kept = Kept::default();
    let mut ids = BTreeSet::new();
    for entry in entries {
        let name = match entry {
            Ok(entry) => entry.file_name(),
            Err(e) => {
                kept.unreadable.push(unreadable(dir, e.to_string()));
                continue;
            }
        };
        let Some(name) = name.to_str() else {
            continue;
        };
        if is_id(name) {
            ids.insert(name.to_owned());
        } else if let Some(id) = name.strip_prefix(UNFINISHED_PREFIX).filter(|id| is_id(id)) {
            if adopt(dir, id) {
                ids.insert(id.to_owned());
            }
        }
    }
    for id in &ids {
        match read_entry(dir, id) {
            Ok(Some(stored)) => kept.filings.push(pending(dir, id.to_owned(), stored)),
            // Forgotten, but its folder could not go (a viewer holds the protocol open): try again.
            Ok(None) => remove_folder(&dir.join(id)),
            Err(e) => kept.unreadable.push(unreadable(&dir.join(id), e)),
        }
    }
    Ok(kept)
}

/// Finishes a send whose folder was written but not renamed (`keep` stopped between the two, a
/// crash): its `filing.json` parses, so everything ELSTER confirmed is in it. A folder whose
/// `filing.json` is missing or does not parse is still being written, or holds no accepted send.
fn adopt(dir: &Path, id: &str) -> bool {
    let unfinished = dir.join(format!("{UNFINISHED_PREFIX}{id}"));
    let complete = fs::read(unfinished.join(FILING_FILE))
        .ok()
        .is_some_and(|json| serde_json::from_slice::<Stored>(&json).is_ok());
    complete && finish(&unfinished, &dir.join(id)).is_ok()
}

/// Gives a written send its id as folder name; one that `list` or `keep` finished first is done.
fn finish(unfinished: &Path, folder: &Path) -> Result<(), String> {
    match fs::rename(unfinished, folder) {
        Ok(()) => Ok(()),
        Err(_) if folder.join(FILING_FILE).is_file() => Ok(()),
        Err(e) => Err(e.to_string()),
    }
}

fn unreadable(folder: &Path, error: String) -> Unreadable {
    Unreadable {
        folder: folder.to_string_lossy().into_owned(),
        error,
    }
}

/// The send in the folder `id`; `None` once it was forgotten.
fn read_entry(dir: &Path, id: &str) -> Result<Option<Stored>, String> {
    let path = dir.join(id).join(FILING_FILE);
    let text = match fs::read(&path) {
        Ok(text) => text,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(e) => return Err(format!("{}: {e}", path.display())),
    };
    let stored: Stored =
        serde_json::from_slice(&text).map_err(|e| format!("{}: {e}", path.display()))?;
    // The name is joined to the send's folder: only one `protocol_file_name` makes is taken.
    if let Some(name) = &stored.protocol {
        if !is_protocol_name(name) {
            return Err(format!(
                "{}: unerwarteter Name des Protokolls „{name}“",
                path.display()
            ));
        }
    }
    Ok(Some(stored))
}

fn pending(dir: &Path, id: String, stored: Stored) -> PendingFiling {
    let protocol_path = stored
        .protocol
        .map(|name| dir.join(&id).join(name).to_string_lossy().into_owned());
    PendingFiling {
        id: Some(id),
        data_set: stored.data_set,
        record: stored.record,
        transfer_ticket: stored.transfer_ticket,
        accepted_at: stored.accepted_at,
        protocol_path,
    }
}

/// The protocol kept for a send, with the data set the send was made from.
pub struct KeptProtocol {
    pub data_set: String,
    /// `None` when ERiC printed none.
    pub path: Option<PathBuf>,
}

/// The protocol kept for the send `id`.
pub fn protocol_of(dir: &Path, id: &str) -> Result<KeptProtocol, String> {
    if !is_id(id) || !dir.join(id).is_dir() {
        return Err(UNKNOWN_ID.to_owned());
    }
    let stored = read_entry(dir, id)?.ok_or(UNKNOWN_ID)?;
    Ok(KeptProtocol {
        data_set: stored.data_set,
        path: stored.protocol.map(|name| dir.join(id).join(name)),
    })
}

/// Whether a round may record the send now.
#[derive(Serialize, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum Claim {
    /// This round records it; it releases or forgets the send afterwards.
    Claimed,
    /// Another round records it right now (another window, another Zettel on this computer).
    Held,
    /// It was forgotten meanwhile: its filing is recorded.
    Gone,
}

/// Claims the send `id` for one round of recording. Two app instances share this folder, and each
/// would record the send and send its protocol; the claim is a file created only if it does not exist,
/// which the file system decides for both. It names the process holding it, so the claim of one that
/// no longer runs (a crash) is taken over at once, and any claim once it is old (`take_over`); should
/// two rounds still meet, the filing's insert records the ticket once.
pub fn claim(dir: &Path, id: &str) -> Result<Claim, String> {
    claim_as(dir, id, SystemTime::now(), &Owner::this_round())
}

fn claim_as(dir: &Path, id: &str, now: SystemTime, me: &Owner) -> Result<Claim, String> {
    if !is_id(id) {
        return Err(UNKNOWN_ID.to_owned());
    }
    let folder = dir.join(id);
    if !folder.join(FILING_FILE).is_file() {
        return Ok(Claim::Gone);
    }
    let file = folder.join(CLAIM_FILE);
    if create_claim(&file, me)? != Claim::Held {
        return Ok(Claim::Claimed);
    }
    let held = match fs::read_to_string(&file) {
        Ok(held) => held,
        // Released meanwhile.
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return create_claim(&file, me),
        Err(e) => return Err(e.to_string()),
    };
    if is_stale(&file, &held, now) {
        take_over(&file, &held, me)
    } else {
        Ok(Claim::Held)
    }
}

/// Who holds a claim: the process, by its id and when it started (an id the system gave to a new
/// process since is no owner), and a number of the round, so that two claims never read the same.
#[derive(Debug, Clone, PartialEq, Eq)]
struct Owner {
    pid: u32,
    /// None where this system tells no start time; the claim's age decides then.
    started: Option<u64>,
    round: u64,
}

impl Owner {
    fn this_round() -> Self {
        let pid = std::process::id();
        Owner {
            pid,
            started: process_start(pid),
            round: rand::rng().next_u64(),
        }
    }

    fn text(&self) -> String {
        let started = self
            .started
            .map_or("-".to_owned(), |started| started.to_string());
        format!("{} {started} {}\n", self.pid, self.round)
    }

    fn parse(text: &str) -> Option<Self> {
        let mut parts = text.split_whitespace();
        let pid = parts.next()?.parse().ok()?;
        let started = match parts.next()? {
            "-" => None,
            started => Some(started.parse().ok()?),
        };
        let round = parts.next()?.parse().ok()?;
        Some(Owner {
            pid,
            started,
            round,
        })
    }

    fn runs(&self) -> bool {
        self.started
            .is_none_or(|started| process_start(self.pid) == Some(started))
    }
}

fn create_claim(file: &Path, me: &Owner) -> Result<Claim, String> {
    let mut claim = match File::create_new(file) {
        Ok(claim) => claim,
        Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => return Ok(Claim::Held),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(Claim::Gone),
        Err(e) => return Err(e.to_string()),
    };
    claim
        .write_all(me.text().as_bytes())
        .map_err(|e| e.to_string())?;
    Ok(Claim::Claimed)
}

/// A claim is stale once its process no longer runs or once it is old. One whose owner cannot be read
/// is young while it is being written; one whose age cannot be read counts as stale: kept forever, it
/// would block the send for good.
fn is_stale(file: &Path, held: &str, now: SystemTime) -> bool {
    let old = fs::metadata(file)
        .and_then(|meta| meta.modified())
        .map_or(true, |made| {
            now.duration_since(made).unwrap_or_default() > CLAIM_STALE_AFTER
        });
    old || Owner::parse(held).is_some_and(|owner| !owner.runs())
}

/// Takes over the stale claim `held`: moves it aside under a name of this round's own, which only one
/// round can do with that file, and claims anew. Moved aside, a claim that is not the one judged stale
/// is another round's that took it over first: it goes back, and this round leaves the send to it.
fn take_over(file: &Path, held: &str, me: &Owner) -> Result<Claim, String> {
    let aside = file.with_file_name(format!("{CLAIM_FILE}.{}", me.round));
    match fs::rename(file, &aside) {
        Ok(()) => {}
        // Another round moved it first.
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return create_claim(file, me),
        Err(e) => return Err(e.to_string()),
    }
    let moved = fs::read_to_string(&aside).unwrap_or_default();
    if moved != held {
        // A link creates the claim only where none is: a round that claimed meanwhile keeps its own.
        if let Err(e) = fs::hard_link(&aside, file) {
            eprintln!("[eric] a claim taken over meanwhile could not be put back: {e}");
        }
        remove_claim(&aside)?;
        return Ok(Claim::Held);
    }
    remove_claim(&aside)?;
    create_claim(file, me)
}

/// When the process `pid` started, if it runs; None if it does not or this system does not tell.
#[cfg(windows)]
fn process_start(pid: u32) -> Option<u64> {
    use windows::Win32::Foundation::{CloseHandle, FILETIME, STILL_ACTIVE};
    use windows::Win32::System::Threading::{
        GetExitCodeProcess, GetProcessTimes, OpenProcess, PROCESS_QUERY_LIMITED_INFORMATION,
    };

    // SAFETY: the handle is opened here, used only with these calls and closed before returning.
    unsafe {
        let process = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid).ok()?;
        let mut exit_code = 0u32;
        let [mut created, mut exited, mut kernel, mut user] = [FILETIME::default(); 4];
        let runs = GetExitCodeProcess(process, &mut exit_code).is_ok()
            && exit_code == STILL_ACTIVE.0 as u32;
        let timed =
            GetProcessTimes(process, &mut created, &mut exited, &mut kernel, &mut user).is_ok();
        let _ = CloseHandle(process);
        (runs && timed)
            .then(|| (u64::from(created.dwHighDateTime) << 32) | u64::from(created.dwLowDateTime))
    }
}

/// The start time in clock ticks since boot (field 22 of `/proc/<pid>/stat`, after the command name,
/// which may itself hold spaces and parentheses).
#[cfg(target_os = "linux")]
fn process_start(pid: u32) -> Option<u64> {
    let stat = fs::read_to_string(format!("/proc/{pid}/stat")).ok()?;
    let after_name = &stat[stat.rfind(')')? + 1..];
    after_name.split_whitespace().nth(19)?.parse().ok()
}

#[cfg(not(any(windows, target_os = "linux")))]
fn process_start(_pid: u32) -> Option<u64> {
    None
}

/// Ends a round that did not record the send, so the next one can.
pub fn release(dir: &Path, id: &str) -> Result<(), String> {
    if !is_id(id) {
        return Err(UNKNOWN_ID.to_owned());
    }
    remove_claim(&dir.join(id).join(CLAIM_FILE))
}

fn remove_claim(file: &Path) -> Result<(), String> {
    match fs::remove_file(file) {
        Ok(()) => Ok(()),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(e) => Err(e.to_string()),
    }
}

/// The data set of a tenant's sends, as `sendDataSetKey` (`elster/eric-pending.ts`) names it.
pub fn tenant_data_set(id: &str) -> String {
    format!("{TENANT_PREFIX}{id}")
}

const TENANT_PREFIX: &str = "tenant:";

/// Hands the sends of the data set `from` to `to`: a data set that got a new name when it moved (the
/// default one, relocated, becomes a tenant of its own). Each `filing.json` is replaced whole.
pub fn move_data_set(dir: &Path, from: &str, to: &str) -> Result<(), String> {
    let Ok(entries) = fs::read_dir(dir) else {
        return Ok(());
    };
    let sends = entries
        .flatten()
        .map(|entry| entry.path())
        .filter(|folder| {
            folder
                .file_name()
                .and_then(|name| name.to_str())
                .is_some_and(is_id)
        });
    for folder in sends {
        let file = folder.join(FILING_FILE);
        let Some(mut stored) = fs::read(&file)
            .ok()
            .and_then(|json| serde_json::from_slice::<Stored>(&json).ok())
        else {
            continue;
        };
        if stored.data_set != from {
            continue;
        }
        stored.data_set = to.to_owned();
        let json = serde_json::to_vec(&stored).map_err(|e| e.to_string())?;
        let partial = folder.join(format!("{FILING_FILE}{PARTIAL_SUFFIX}"));
        write_synced(&partial, &json)?;
        fs::rename(&partial, &file).map_err(|e| e.to_string())?;
    }
    Ok(())
}

const PARTIAL_SUFFIX: &str = ".partial";

/// Removes the send `id` once its filing is recorded; one that is gone already is no error.
pub fn forget(dir: &Path, id: &str) -> Result<(), String> {
    if !is_id(id) {
        return Err(UNKNOWN_ID.to_owned());
    }
    // Removing `filing.json` forgets the send in one step; the rest of the folder may stay behind
    // (a protocol a viewer holds open on Windows), `list` skips such a folder and removes it later.
    match fs::remove_file(dir.join(id).join(FILING_FILE)) {
        Ok(()) => {}
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
        Err(e) => return Err(e.to_string()),
    }
    remove_folder(&dir.join(id));
    Ok(())
}

fn remove_folder(folder: &Path) {
    match fs::remove_dir_all(folder) {
        Ok(()) => {}
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
        Err(e) => eprintln!("[eric] could not remove {}: {e}", folder.display()),
    }
}

fn protocol_file_name(stem: &str) -> String {
    let stem = Some(sanitize_segment(stem))
        .filter(|stem| !stem.is_empty())
        .unwrap_or_else(|| DEFAULT_PROTOCOL_STEM.to_owned());
    format!("{stem}.{PROTOCOL_EXTENSION}")
}

fn is_protocol_name(name: &str) -> bool {
    name.strip_suffix(&format!(".{PROTOCOL_EXTENSION}"))
        .is_some_and(|stem| protocol_file_name(stem) == name)
}

fn new_id() -> String {
    let mut bytes = [0u8; ID_BYTES];
    rand::rng().fill_bytes(&mut bytes);
    bytes.iter().map(|byte| format!("{byte:02x}")).collect()
}

/// Only what `new_id` makes: the id becomes a folder name.
fn is_id(text: &str) -> bool {
    text.len() == ID_BYTES * 2 && text.bytes().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::testutil::TempDir;
    use serde_json::json;

    const TICKET: &str = "et9z8y7x";

    fn sent(stem: &str) -> Sent {
        Sent {
            data_set: "server:https://zettel.local:8420/".to_owned(),
            record: json!({ "table": "vat", "filing": { "payableCent": 154_000 } }),
            protocol_stem: stem.to_owned(),
        }
    }

    fn receipt(protocol: Option<&[u8]>) -> Receipt<'_> {
        Receipt {
            transfer_ticket: TICKET.to_owned(),
            accepted_at: 1_796_000_000,
            protocol,
        }
    }

    #[test]
    fn a_kept_send_is_listed_with_everything_its_filing_records() {
        let dir = TempDir::new("eric-pending-keep");

        let kept = keep(
            dir.path(),
            &sent("UStVA_2026-11_Protokoll"),
            &receipt(Some(b"%PDF-1.7")),
        )
        .unwrap();

        assert_eq!(list(dir.path()).unwrap().filings, vec![kept]);
        let [listed] = &list(dir.path()).unwrap().filings[..] else {
            panic!("one send")
        };
        let id = listed.id.as_deref().unwrap();
        assert!(is_id(id), "{id}");
        assert_eq!(listed.data_set, "server:https://zettel.local:8420/");
        assert_eq!(
            listed.record,
            json!({ "table": "vat", "filing": { "payableCent": 154_000 } })
        );
        assert_eq!(listed.transfer_ticket, TICKET);
        assert_eq!(listed.accepted_at, 1_796_000_000);
        let protocol = dir.path().join(id).join("UStVA_2026-11_Protokoll.pdf");
        assert_eq!(
            listed.protocol_path.as_deref(),
            Some(&*protocol.to_string_lossy())
        );
        assert_eq!(fs::read(&protocol).unwrap(), b"%PDF-1.7");
        assert_eq!(protocol_of(dir.path(), id).unwrap().path, Some(protocol));
    }

    #[test]
    fn a_send_without_a_protocol_keeps_no_file_for_it() {
        let dir = TempDir::new("eric-pending-no-protocol");

        let kept = keep(dir.path(), &sent("x"), &receipt(None)).unwrap();

        assert_eq!(kept.protocol_path, None);
        assert_eq!(
            protocol_of(dir.path(), kept.id.as_deref().unwrap())
                .unwrap()
                .path,
            None
        );
    }

    #[test]
    fn the_protocol_keeps_a_name_of_one_segment() {
        let dir = TempDir::new("eric-pending-stem");

        let outside = keep(
            dir.path(),
            &sent("../../Protokoll"),
            &receipt(Some(b"%PDF")),
        )
        .unwrap();
        let blank = keep(dir.path(), &sent(" .. "), &receipt(Some(b"%PDF"))).unwrap();

        let folder = |kept: &PendingFiling| dir.path().join(kept.id.as_deref().unwrap());
        assert_eq!(
            outside.protocol_path.as_deref(),
            Some(&*folder(&outside).join("_.._Protokoll.pdf").to_string_lossy())
        );
        assert_eq!(
            blank.protocol_path.as_deref(),
            Some(&*folder(&blank).join("Protokoll.pdf").to_string_lossy())
        );
    }

    #[test]
    fn a_forgotten_send_is_gone_and_forgetting_it_again_is_no_error() {
        let dir = TempDir::new("eric-pending-forget");
        let kept = keep(dir.path(), &sent("x"), &receipt(Some(b"%PDF"))).unwrap();
        let id = kept.id.unwrap();

        forget(dir.path(), &id).unwrap();
        forget(dir.path(), &id).unwrap();

        assert_eq!(list(dir.path()).unwrap().filings, vec![]);
        assert_eq!(
            protocol_of(dir.path(), &id).err().as_deref(),
            Some(UNKNOWN_ID)
        );
    }

    #[test]
    fn a_forgotten_send_whose_folder_stayed_behind_is_not_listed_and_goes_later() {
        let dir = TempDir::new("eric-pending-half");
        let kept = keep(dir.path(), &sent("x"), &receipt(Some(b"%PDF"))).unwrap();
        let folder = dir.path().join(kept.id.as_deref().unwrap());
        // What a removal that stopped after `filing.json` leaves.
        fs::remove_file(folder.join(FILING_FILE)).unwrap();

        assert_eq!(list(dir.path()).unwrap().filings, vec![]);
        assert!(!folder.exists());
        forget(dir.path(), kept.id.as_deref().unwrap()).unwrap();
    }

    #[test]
    fn a_name_that_is_no_id_reaches_no_folder() {
        let dir = TempDir::new("eric-pending-ids");
        let inside = dir.path().join("eric-pending");
        let elsewhere = dir.path().join("elsewhere");
        fs::create_dir_all(&elsewhere).unwrap();
        fs::write(elsewhere.join(FILING_FILE), "{}").unwrap();
        let kept = keep(&inside, &sent("x"), &receipt(None)).unwrap();
        let upper = kept.id.as_deref().unwrap().to_uppercase();

        for id in ["../elsewhere", "elsewhere", "", upper.as_str()] {
            assert_eq!(forget(&inside, id).unwrap_err(), UNKNOWN_ID, "{id}");
            assert_eq!(
                protocol_of(&inside, id).err().as_deref(),
                Some(UNKNOWN_ID),
                "{id}"
            );
        }
        assert!(elsewhere.join(FILING_FILE).is_file());
        assert_eq!(list(&inside).unwrap().filings.len(), 1);
    }

    #[test]
    fn an_unfinished_send_and_other_files_are_not_listed() {
        let dir = TempDir::new("eric-pending-unfinished");
        let kept = keep(dir.path(), &sent("x"), &receipt(None)).unwrap();
        let unfinished = dir.path().join(format!("{UNFINISHED_PREFIX}{}", new_id()));
        fs::create_dir_all(&unfinished).unwrap();
        fs::write(dir.path().join("notiz.txt"), "x").unwrap();

        assert_eq!(list(dir.path()).unwrap().filings, vec![kept]);
    }

    #[test]
    fn a_send_is_recorded_by_one_round_at_a_time_until_it_is_released() {
        let dir = TempDir::new("eric-pending-claim");
        let kept = keep(dir.path(), &sent("x"), &receipt(Some(b"%PDF"))).unwrap();
        let id = &kept.id.clone().unwrap();

        assert_eq!(claim(dir.path(), id), Ok(Claim::Claimed));
        assert_eq!(claim(dir.path(), id), Ok(Claim::Held));
        release(dir.path(), id).unwrap();
        assert_eq!(claim(dir.path(), id), Ok(Claim::Claimed));

        // A claimed send is listed as before, and forgetting it removes the claim with it.
        assert_eq!(list(dir.path()).unwrap().filings, vec![kept]);
        forget(dir.path(), id).unwrap();
        assert_eq!(claim(dir.path(), id), Ok(Claim::Gone));
        assert!(!dir.path().join(id).exists());
    }

    #[test]
    fn a_claim_left_by_a_crash_is_taken_over_once_it_is_stale() {
        let dir = TempDir::new("eric-pending-stale");
        let kept = keep(dir.path(), &sent("x"), &receipt(None)).unwrap();
        let id = kept.id.as_deref().unwrap();
        assert_eq!(claim(dir.path(), id), Ok(Claim::Claimed));
        let made = fs::metadata(dir.path().join(id).join(CLAIM_FILE))
            .and_then(|meta| meta.modified())
            .unwrap();

        let soon = made + CLAIM_STALE_AFTER - Duration::from_secs(1);
        let later = made + CLAIM_STALE_AFTER + Duration::from_secs(1);
        let me = Owner::this_round();
        assert_eq!(claim_as(dir.path(), id, soon, &me), Ok(Claim::Held));
        assert_eq!(claim_as(dir.path(), id, later, &me), Ok(Claim::Claimed));
        // The round that took it over holds a fresh claim.
        assert_eq!(claim(dir.path(), id), Ok(Claim::Held));
    }

    #[cfg(any(windows, target_os = "linux"))]
    #[test]
    fn the_claim_of_a_process_that_no_longer_runs_is_taken_over_at_once() {
        let dir = TempDir::new("eric-pending-dead");
        let kept = keep(dir.path(), &sent("x"), &receipt(None)).unwrap();
        let id = kept.id.as_deref().unwrap();
        let file = dir.path().join(id).join(CLAIM_FILE);
        let alive = Owner::this_round();
        assert!(alive.started.is_some() && alive.runs());
        // This process's id with another start: a process that ended, its id given out again.
        let ended = Owner {
            started: alive.started.map(|started| started + 1),
            ..alive.clone()
        };

        fs::write(&file, alive.text()).unwrap();
        assert_eq!(claim(dir.path(), id), Ok(Claim::Held));
        fs::write(&file, ended.text()).unwrap();
        assert_eq!(claim(dir.path(), id), Ok(Claim::Claimed));
        assert_ne!(fs::read_to_string(&file).unwrap(), ended.text());
    }

    #[test]
    fn of_two_rounds_that_find_a_claim_stale_only_one_takes_it_over() {
        let dir = TempDir::new("eric-pending-takeover");
        let kept = keep(dir.path(), &sent("x"), &receipt(None)).unwrap();
        let id = kept.id.as_deref().unwrap();
        let file = dir.path().join(id).join(CLAIM_FILE);
        let stale = "1 - 1\n";
        fs::write(&file, stale).unwrap();
        let first = Owner::this_round();
        let second = Owner::this_round();

        // Both read the same stale claim; the first takes it over before the second moves it.
        assert_eq!(take_over(&file, stale, &first), Ok(Claim::Claimed));
        assert_eq!(take_over(&file, stale, &second), Ok(Claim::Held));
        assert_eq!(fs::read_to_string(&file).unwrap(), first.text());
        assert_eq!(fs::read_dir(dir.path().join(id)).unwrap().count(), 2);
    }

    #[test]
    fn the_sends_of_a_moved_data_set_go_with_it_and_no_others() {
        let dir = TempDir::new("eric-pending-moved");
        let default = tenant_data_set("default");
        let of = |data_set: &str| Sent {
            data_set: data_set.to_owned(),
            ..sent("x")
        };
        let moved = keep(dir.path(), &of(&default), &receipt(None)).unwrap();
        let other = keep(dir.path(), &of("tenant:t-1"), &receipt(None)).unwrap();

        move_data_set(dir.path(), &default, "tenant:t-2").unwrap();

        let filings = list(dir.path()).unwrap().filings;
        let data_set_of = |kept: &PendingFiling| {
            filings
                .iter()
                .find(|f| f.id == kept.id)
                .map(|f| f.data_set.clone())
        };
        assert_eq!(data_set_of(&moved).as_deref(), Some("tenant:t-2"));
        assert_eq!(data_set_of(&other).as_deref(), Some("tenant:t-1"));
    }

    #[test]
    fn a_tenant_is_named_as_the_webview_names_its_sends() {
        let webview = include_str!("../../../src/lib/elster/eric-pending.ts");
        assert!(webview.contains(&format!("TENANT_PREFIX = \"{TENANT_PREFIX}\"")));
        assert!(webview.contains(&format!(
            "DEFAULT_TENANT_ID = \"{}\"",
            zettel_core::tenants::DEFAULT_ID
        )));
    }

    #[test]
    fn a_forgotten_or_unknown_send_cannot_be_claimed() {
        let dir = TempDir::new("eric-pending-claim-gone");

        assert_eq!(claim(dir.path(), &new_id()), Ok(Claim::Gone));
        assert_eq!(claim(dir.path(), "../x"), Err(UNKNOWN_ID.to_owned()));
        assert_eq!(release(dir.path(), "../x"), Err(UNKNOWN_ID.to_owned()));
        release(dir.path(), &new_id()).unwrap();
    }

    #[test]
    fn a_send_that_cannot_be_read_is_named_and_the_others_are_listed() {
        let dir = TempDir::new("eric-pending-corrupt");
        let kept = keep(dir.path(), &sent("x"), &receipt(None)).unwrap();
        let corrupt = dir.path().join(new_id());
        fs::create_dir_all(&corrupt).unwrap();
        fs::write(corrupt.join(FILING_FILE), "{ abgeschnitten").unwrap();

        let listed = list(dir.path()).unwrap();

        assert_eq!(listed.filings, vec![kept]);
        let [unreadable] = &listed.unreadable[..] else {
            panic!("one unreadable send: {listed:?}")
        };
        assert_eq!(unreadable.folder, corrupt.to_string_lossy());
        assert!(
            unreadable.error.contains(FILING_FILE),
            "{}",
            unreadable.error
        );
        assert!(
            corrupt.join(FILING_FILE).is_file(),
            "an unreadable send stays"
        );
    }

    #[test]
    fn a_send_whose_folder_was_written_but_not_renamed_is_listed() {
        let dir = TempDir::new("eric-pending-adopt");
        let id = new_id();
        let unfinished = dir.path().join(format!("{UNFINISHED_PREFIX}{id}"));
        fs::create_dir_all(&unfinished).unwrap();
        // What `keep` leaves when it stops after writing and before renaming.
        write_entry(&unfinished, &sent("x"), &receipt(Some(b"%PDF"))).unwrap();

        let listed = list(dir.path()).unwrap();

        assert_eq!(listed.filings.len(), 1, "{listed:?}");
        assert_eq!(listed.filings[0].id.as_deref(), Some(id.as_str()));
        assert_eq!(listed.filings[0].transfer_ticket, TICKET);
        assert!(!unfinished.exists());
        assert_eq!(
            protocol_of(dir.path(), &id).unwrap().path,
            Some(dir.path().join(&id).join("x.pdf"))
        );
        // `keep` finishing the same folder after `list` adopted it is done, not failed.
        assert_eq!(finish(&unfinished, &dir.path().join(&id)), Ok(()));
    }

    #[test]
    fn a_folder_still_being_written_is_left_alone() {
        let dir = TempDir::new("eric-pending-writing");
        let unfinished = dir.path().join(format!("{UNFINISHED_PREFIX}{}", new_id()));
        fs::create_dir_all(&unfinished).unwrap();
        fs::write(unfinished.join(FILING_FILE), r#"{"dataSet":"server:"#).unwrap();

        assert_eq!(list(dir.path()).unwrap(), Kept::default());
        assert!(unfinished.join(FILING_FILE).is_file());
    }

    #[test]
    fn a_protocol_name_that_leaves_the_folder_is_refused() {
        let dir = TempDir::new("eric-pending-protocol-name");
        let kept = keep(dir.path(), &sent("x"), &receipt(Some(b"%PDF"))).unwrap();
        let id = kept.id.clone().unwrap();
        let filing = dir.path().join(&id).join(FILING_FILE);
        let mut stored: serde_json::Value =
            serde_json::from_slice(&fs::read(&filing).unwrap()).unwrap();

        for name in ["../../geheim.pdf", "C:/Users/x/geheim.pdf", "x.exe", ""] {
            stored["protocol"] = json!(name);
            fs::write(&filing, serde_json::to_vec(&stored).unwrap()).unwrap();

            assert!(protocol_of(dir.path(), &id).is_err(), "{name}");
            let listed = list(dir.path()).unwrap();
            assert_eq!(listed.filings, vec![], "{name}");
            assert_eq!(listed.unreadable.len(), 1, "{name}");
        }
    }

    #[test]
    fn nothing_kept_yet_is_an_empty_list() {
        let dir = TempDir::new("eric-pending-none");

        assert_eq!(
            list(&dir.path().join("eric-pending")).unwrap().filings,
            vec![]
        );
    }

    #[test]
    fn a_send_that_cannot_be_written_leaves_nothing_behind() {
        let dir = TempDir::new("eric-pending-fail");
        let blocked = dir.path().join("eric-pending");
        fs::write(&blocked, "a file where the folder belongs").unwrap();

        assert!(keep(&blocked, &sent("x"), &receipt(Some(b"%PDF"))).is_err());
        assert_eq!(
            fs::read_to_string(&blocked).unwrap(),
            "a file where the folder belongs"
        );
    }

    #[test]
    fn a_send_the_dialog_holds_without_this_computer_has_no_id_and_no_protocol() {
        let unkept = PendingFiling::unkept(&sent("x"), &receipt(Some(b"%PDF")));

        assert_eq!(unkept.id, None);
        assert_eq!(unkept.protocol_path, None);
        assert_eq!(unkept.transfer_ticket, TICKET);
        assert_eq!(unkept.accepted_at, 1_796_000_000);
    }
}
