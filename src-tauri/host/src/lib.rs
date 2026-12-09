//! `zettel-host`: the host commands of `zettel-core` for the Zettel server.
//!
//! The server starts it once and keeps it running. Each request is one line of
//! JSON on stdin, each response one line on stdout, in the order of the
//! requests. The envelope is the Python sidecar's (`sidecar/main.py`) plus an
//! id the response echoes:
//!
//! ```text
//! → {"id": 1, "command": "list_inbox", "payload": {}, "caller": "server"}
//! ← {"id": 1, "success": true, "result": [...]}
//! ← {"id": 1, "success": false, "error": {"code": "FAILED", "message": "..."}}
//! ```
//!
//! `command` is the name of the desktop app's Tauri command and `payload` the
//! object of its arguments as `invoke` takes them (camelCase), so `host.call`
//! sends the same thing to Tauri and to `zettel-host`. `caller` is `"device"` (the default) for a
//! connected device's call and `"server"` for the server's own; every path in `payload` must lie in
//! the folders that caller may name (`path_rules.rs`), whatever the server checked before.

mod commands;
mod path_rules;

use std::io::{self, BufRead, Write};

use serde::Deserialize;
use serde_json::{json, Map, Value};
use zettel_core::{files, Context};

pub use commands::{CommandSpec, COMMANDS, PENDING};
pub use path_rules::{Caller, Folders};

/// Error codes of the envelope.
pub mod code {
    /// The line is not a JSON request.
    pub const INVALID_JSON: &str = "INVALID_JSON";
    /// No host command of that name.
    pub const UNKNOWN_COMMAND: &str = "UNKNOWN_COMMAND";
    /// A host command `zettel-host` does not offer yet (`PENDING`).
    pub const NOT_AVAILABLE: &str = "NOT_AVAILABLE";
    /// The payload does not match the command's arguments.
    pub const INVALID_ARGS: &str = "INVALID_ARGS";
    /// The command ran and failed; `message` is its (German) error text.
    pub const FAILED: &str = "FAILED";
    /// A path in the payload lies outside the folders the caller may name; the command did not run.
    pub const PATH_REFUSED: &str = "PATH_REFUSED";
}

#[derive(Deserialize)]
struct Request {
    #[serde(default)]
    id: Value,
    command: String,
    #[serde(default)]
    payload: Value,
    #[serde(default)]
    caller: Caller,
}

/// Failure of one request: an envelope code and a message.
#[derive(Debug, PartialEq, Eq)]
pub struct Failure {
    pub code: &'static str,
    pub message: String,
}

impl Failure {
    pub fn new(code: &'static str, message: impl Into<String>) -> Self {
        Self {
            code,
            message: message.into(),
        }
    }
}

/// Runs one command by its Tauri name, without the path check of `respond`: the paths are trusted, as
/// in the desktop app.
pub fn dispatch(ctx: &Context, command: &str, payload: Value) -> Result<Value, Failure> {
    let payload = match payload {
        Value::Null => Value::Object(Map::new()),
        other => other,
    };
    if let Some(spec) = COMMANDS.iter().find(|c| c.name == command) {
        return (spec.run)(ctx, payload);
    }
    Err(pending_failure(PENDING, command).unwrap_or_else(|| {
        Failure::new(
            code::UNKNOWN_COMMAND,
            format!("Unbekannter Host-Befehl: {command}"),
        )
    }))
}

/// The failure for a command that `pending` lists, or `None` for any other.
pub(crate) fn pending_failure(pending: &[(&str, &str)], command: &str) -> Option<Failure> {
    let (_, follows) = pending.iter().find(|(name, _)| *name == command)?;
    Some(Failure::new(
        code::NOT_AVAILABLE,
        format!("{command} ist im Server noch nicht verfügbar (folgt in {follows})."),
    ))
}

/// The response line to one request line.
pub fn respond(ctx: &Context, line: &str) -> Value {
    let request = match serde_json::from_str::<Request>(line) {
        Ok(request) => request,
        Err(e) => {
            // Echo the id if the line was JSON with one, so the caller can match the answer.
            let id = serde_json::from_str::<Value>(line)
                .ok()
                .and_then(|v| v.get("id").cloned())
                .unwrap_or(Value::Null);
            return failure(id, Failure::new(code::INVALID_JSON, e.to_string()));
        }
    };
    let answer =
        path_rules::checked_payload(ctx, request.caller, &request.command, request.payload)
            .and_then(|payload| dispatch(ctx, &request.command, payload));
    match answer {
        Ok(result) => json!({ "id": request.id, "success": true, "result": result }),
        Err(f) => failure(request.id, f),
    }
}

fn failure(id: Value, f: Failure) -> Value {
    json!({ "id": id, "success": false, "error": { "code": f.code, "message": f.message } })
}

/// Answers every line of `input` on `output` until `input` ends. Blank lines are skipped.
///
/// The PDF previews, drafts of customer documents in the cache folder, are removed when this starts
/// and when it ends, as the desktop app does: nothing of them stays on the server. The same goes
/// for the exports a connected app has not fetched.
pub fn serve(ctx: &Context, input: impl BufRead, output: impl Write) -> io::Result<()> {
    // A layout whose folders overlap would refuse every path; it is refused once, before anything runs.
    Folders::of(ctx).map_err(io::Error::other)?;
    clear_cache_files(ctx);
    let served = answer_lines(ctx, input, output);
    clear_cache_files(ctx);
    served
}

fn clear_cache_files(ctx: &Context) {
    files::clear_pdf_previews(ctx);
    files::clear_exports(ctx);
}

fn answer_lines(ctx: &Context, input: impl BufRead, mut output: impl Write) -> io::Result<()> {
    for line in input.lines() {
        let line = line?;
        if line.trim().is_empty() {
            continue;
        }
        writeln!(output, "{}", respond(ctx, &line))?;
        output.flush()?;
    }
    Ok(())
}

#[cfg(test)]
mod sidecar_tests;
#[cfg(test)]
mod tests;
#[cfg(test)]
mod validator_tests;
