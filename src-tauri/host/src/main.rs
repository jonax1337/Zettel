//! `zettel-host serve --data <dir> [--documents <dir>] [--resources <dir>]`
//!
//! Answers host commands as JSON lines on stdin/stdout until stdin closes
//! (protocol in `lib.rs`). `--data` is the server's data directory; documents
//! default to `<data>/documents`, the cache to `<data>/cache`. `--documents`
//! points elsewhere, for instance at a desktop app's documents folder.

use std::path::PathBuf;
use std::process::ExitCode;

use zettel_core::{Context, Documents};

const USAGE: &str =
    "usage: zettel-host serve --data <dir> [--documents <dir>] [--resources <dir>] | --version";

fn context(args: &[String]) -> Result<Context, String> {
    let mut data = None;
    let mut documents = None;
    let mut resources = None;
    let mut rest = args.iter();
    while let Some(flag) = rest.next() {
        let slot = match flag.as_str() {
            "--data" => &mut data,
            "--documents" => &mut documents,
            "--resources" => &mut resources,
            other => return Err(format!("unknown option {other:?}")),
        };
        let value = rest.next().ok_or_else(|| format!("{flag} needs a value"))?;
        *slot = Some(PathBuf::from(value));
    }
    let data: PathBuf = data.ok_or("--data is required")?;
    Ok(Context {
        config_dir: data.clone(),
        cache_dir: data.join("cache"),
        documents: Documents::Fixed(documents.unwrap_or_else(|| data.join("documents"))),
        resource_dir: resources,
        data_dir: data,
    })
}

fn main() -> ExitCode {
    let args: Vec<String> = std::env::args().skip(1).collect();
    match args.first().map(String::as_str) {
        Some("--version") => {
            println!("zettel-host {}", env!("CARGO_PKG_VERSION"));
            ExitCode::SUCCESS
        }
        Some("serve") => match context(&args[1..]) {
            Ok(ctx) => {
                let stdin = std::io::stdin().lock();
                let stdout = std::io::stdout().lock();
                match zettel_host::serve(&ctx, stdin, stdout) {
                    Ok(()) => ExitCode::SUCCESS,
                    Err(e) => {
                        eprintln!("zettel-host: {e}");
                        ExitCode::FAILURE
                    }
                }
            }
            Err(e) => {
                eprintln!("zettel-host: {e}\n{USAGE}");
                ExitCode::from(2)
            }
        },
        _ => {
            eprintln!("{USAGE}");
            ExitCode::from(2)
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn args(list: &[&str]) -> Vec<String> {
        list.iter().map(|s| s.to_string()).collect()
    }

    #[test]
    fn the_data_directory_holds_documents_and_cache_unless_documents_point_elsewhere() {
        let ctx = context(&args(&["--data", "/srv/zettel"])).unwrap();
        assert_eq!(
            ctx.documents_root().unwrap(),
            PathBuf::from("/srv/zettel/documents")
        );
        assert_eq!(ctx.cache_dir, PathBuf::from("/srv/zettel/cache"));
        assert_eq!(ctx.resource_dir, None);

        let ctx = context(&args(&[
            "--documents",
            "/home/a/Zettel",
            "--data",
            "/srv/z",
        ]))
        .unwrap();
        assert_eq!(
            ctx.documents_root().unwrap(),
            PathBuf::from("/home/a/Zettel")
        );
    }

    #[test]
    fn missing_or_unknown_options_are_refused() {
        assert!(context(&args(&[])).is_err());
        assert!(context(&args(&["--data"])).is_err());
        assert!(context(&args(&["--data", "/x", "--db", "/y"])).is_err());
    }
}
