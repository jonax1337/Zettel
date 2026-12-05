//! Spike S3. `zettel-host migrate <db>` or `zettel-host serve --documents <dir>`.
//!
//! serve: one JSON request per line on stdin, one response per line on stdout, in order.
//! Envelope as in sidecar/main.py: `{id, command, payload}` → `{id, success, result}` or
//! `{id, success: false, error: {code, message}}`. Command names are the Tauri commands'.
use std::io::{BufRead, Write};
use std::path::PathBuf;

use serde::Deserialize;
use serde_json::{json, Value};
use zettel_core::{inbox, migrations, Context};

#[derive(Deserialize)]
struct Request {
    id: Value,
    command: String,
    #[serde(default)]
    #[allow(dead_code)]
    payload: Value,
}

fn dispatch(ctx: &Context, req: &Request) -> Result<Value, (&'static str, String)> {
    match req.command.as_str() {
        "list_inbox" => inbox::list_inbox(ctx)
            .map(|files| json!(files))
            .map_err(|e| ("FAILED", e)),
        other => Err(("UNKNOWN_COMMAND", format!("Unknown command: {other:?}"))),
    }
}

fn serve(ctx: Context) {
    let stdin = std::io::stdin();
    let mut out = std::io::stdout().lock();
    for line in stdin.lock().lines() {
        let Ok(line) = line else { break };
        if line.trim().is_empty() {
            continue;
        }
        let response = match serde_json::from_str::<Request>(&line) {
            Err(e) => {
                json!({"id": null, "success": false, "error": {"code": "INVALID_JSON", "message": e.to_string()}})
            }
            Ok(req) => match dispatch(&ctx, &req) {
                Ok(result) => json!({"id": req.id, "success": true, "result": result}),
                Err((code, message)) => {
                    json!({"id": req.id, "success": false, "error": {"code": code, "message": message}})
                }
            },
        };
        writeln!(out, "{response}")
            .and_then(|_| out.flush())
            .expect("stdout");
    }
}

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    match args.first().map(String::as_str) {
        Some("migrate") if args.len() == 2 => match migrations::migrate(&PathBuf::from(&args[1])) {
            Ok(applied) => println!(
                "{}",
                json!({"success": true, "applied": applied.len(), "latest": migrations::build_migrations().last().map(|m| m.version)})
            ),
            Err(e) => {
                eprintln!("{e}");
                std::process::exit(1);
            }
        },
        Some("serve") if args.len() == 3 && args[1] == "--documents" => serve(Context {
            documents_root: PathBuf::from(&args[2]),
        }),
        _ => {
            eprintln!("usage: zettel-host migrate <db> | zettel-host serve --documents <dir>");
            std::process::exit(2);
        }
    }
}
