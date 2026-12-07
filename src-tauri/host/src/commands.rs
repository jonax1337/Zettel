//! The dispatch table: every host command `zettel-host` offers, under the name
//! and with the arguments of the desktop app's Tauri command, and the host
//! commands that follow later (`PENDING`). `tests.rs` checks both against
//! `src/lib/host-commands.json`, the list the frontend's `host.ts` keeps.

use serde::Deserialize;
use serde_json::Value;
use zettel_core::backup::{self, PartialRestoreSections};
use zettel_core::files::{self, FilingForm, PreviewKind};
use zettel_core::sidecar::SidecarLaunch;
use zettel_core::year_archive::{self, ArchiveText};
use zettel_core::{exchange, inbox, validator, Context};

use crate::path_rules::not_an_object;
use crate::{code, Failure};

pub struct CommandSpec {
    /// The Tauri command's name.
    pub name: &'static str,
    /// Its arguments as the Rust function names them (snake_case); the payload
    /// carries them in camelCase, as `invoke` does.
    pub args: &'static [&'static str],
    pub run: fn(&Context, Value) -> Result<Value, Failure>,
}

/// Declares each command once: its arguments become a struct read from the
/// payload, and the body returns the `Result<_, String>` of the Tauri command.
macro_rules! host_commands {
    ($( $name:ident ( $($arg:ident : $ty:ty),* $(,)? ) => |$ctx:ident, $a:ident| $body:expr; )*) => {
        pub static COMMANDS: &[CommandSpec] = &[$(
            CommandSpec {
                name: stringify!($name),
                args: &[$(stringify!($arg)),*],
                run: {
                    #[allow(unused_variables)]
                    fn $name($ctx: &Context, payload: Value) -> Result<Value, Failure> {
                        #[derive(Deserialize)]
                        #[serde(rename_all = "camelCase")]
                        struct Args { $($arg: $ty),* }
                        // From an object only: serde would also read a list, by position.
                        let Value::Object(named) = payload else {
                            return Err(Failure::new(code::INVALID_ARGS, not_an_object(stringify!($name))));
                        };
                        let $a: Args = serde_json::from_value(Value::Object(named))
                            .map_err(|e| Failure::new(code::INVALID_ARGS, e.to_string()))?;
                        let result: Result<_, String> = $body;
                        let value = result.map_err(|e| Failure::new(code::FAILED, e))?;
                        serde_json::to_value(value)
                            .map_err(|e| Failure::new(code::FAILED, e.to_string()))
                    }
                    $name
                },
            }
        ),*];
    };
}

/// The sidecar these commands run, looked for when one is asked for: the host starts and answers the
/// other commands without it.
fn sidecar(ctx: &Context) -> Result<SidecarLaunch, String> {
    SidecarLaunch::for_host(ctx)
}

host_commands! {
    generate_invoice(payload: Value) => |ctx, a| sidecar(ctx).and_then(|s| s.generate_invoice(a.payload));
    generate_offer(payload: Value) => |ctx, a| sidecar(ctx).and_then(|s| s.generate_offer(a.payload));
    generate_reminder(payload: Value) => |ctx, a| sidecar(ctx).and_then(|s| s.generate_reminder(a.payload));
    generate_xrechnung(payload: Value) => |ctx, a| sidecar(ctx).and_then(|s| s.generate_xrechnung(a.payload));
    generate_pdf_preview(kind: PreviewKind, id: i64, payload: Value) => |ctx, a| {
        sidecar(ctx).and_then(|s| s.generate_pdf_preview(ctx, a.kind, a.id, a.payload))
    };
    render_document_html(payload: Value) => |ctx, a| sidecar(ctx).and_then(|s| s.render_document_html(a.payload));
    extract_zugferd(pdf_path: String) => |ctx, a| sidecar(ctx).and_then(|s| s.extract_zugferd(&a.pdf_path));
    extract_text_pdf(pdf_path: String) => |ctx, a| sidecar(ctx).and_then(|s| s.extract_text_pdf(&a.pdf_path));
    extract_einvoice_xml(xml_path: String) => |ctx, a| sidecar(ctx).and_then(|s| s.extract_einvoice_xml(&a.xml_path));
    extract_text_fields(text: String) => |ctx, a| sidecar(ctx).and_then(|s| s.extract_text_fields(&a.text));
    parse_bank_statement(path: String, format: String) => |ctx, a| {
        sidecar(ctx).and_then(|s| s.parse_bank_statement(&a.path, &a.format))
    };

    get_documents_root() => |ctx, a| ctx
        .documents_root()
        .map(|root| root.to_string_lossy().into_owned());

    list_inbox() => |ctx, a| inbox::list_inbox(ctx);
    inbox_contains(path: String) => |ctx, a| inbox::inbox_contains(ctx, &a.path);
    add_to_inbox(paths: Vec<String>) => |ctx, a| inbox::add_to_inbox(ctx, &a.paths);
    remove_inbox_file(path: String) => |ctx, a| inbox::remove_inbox_file(ctx, &a.path);
    set_aside_inbox_file(path: String) => |ctx, a| inbox::set_aside_inbox_file(ctx, &a.path);

    import_expense_pdf(src_path: String, vendor_slug: Option<String>) => |ctx, a| {
        files::import_expense_pdf(ctx, &a.src_path, a.vendor_slug.as_deref())
    };
    import_transaction_document(src_path: String, year: i32) => |ctx, a| {
        files::import_transaction_document(ctx, &a.src_path, a.year)
    };
    import_filing_protocol(src_path: String, form: FilingForm, year: i32) => |ctx, a| {
        files::import_filing_protocol(ctx, &a.src_path, a.form, a.year)
    };

    archive_pdf_version(path: String, previous: Option<String>) => |ctx, a| {
        files::archive_pdf_version(&a.path, a.previous.as_deref())
    };
    restore_pdf_version(archived: String, path: String) => |ctx, a| {
        files::restore_pdf_version(&a.archived, &a.path)
    };
    list_pdf_versions(path: String) => |ctx, a| files::list_pdf_versions(&a.path);
    discard_pdf_previews() => |ctx, a| {
        files::discard_pdf_previews(ctx);
        files::clear_exports(ctx);
        Ok(())
    };
    export_target(filename: String) => |ctx, a| files::export_target(ctx, &a.filename)
        .map(|path| path.to_string_lossy().into_owned());

    write_year_archive(target: String, texts: Vec<ArchiveText>, files: Vec<String>) => |ctx, a| {
        year_archive::write_year_archive(ctx, &a.target, &a.texts, &a.files)
    };

    validator_status() => |ctx, a| Ok::<_, String>(validator::validator_status(ctx));
    validate_einvoice_xml(xml_path: String) => |ctx, a| {
        validator::validate_einvoice_xml(ctx, &a.xml_path)
    };
    validate_einvoice_pdf(pdf_path: String) => |ctx, a| {
        sidecar(ctx).and_then(|s| validator::validate_einvoice_pdf(ctx, &s, &a.pdf_path))
    };

    snapshot_db_path() => |ctx, a| backup::snapshot_db_path(ctx);
    auto_backup_target(filename: String) => |ctx, a| backup::auto_backup_target(ctx, &a.filename);
    bundle_backup(
        snapshot_path: String,
        target_zip: String,
        invoice_count: Option<u32>,
        db_schema_version: u32,
        password: Option<String>,
    ) => |ctx, a| {
        backup::bundle_backup(
            ctx,
            &a.snapshot_path,
            &a.target_zip,
            a.invoice_count,
            a.db_schema_version,
            a.password,
        )
    };
    stage_restore(
        source_zip: String,
        sections: Option<PartialRestoreSections>,
        password: Option<String>,
    ) => |ctx, a| backup::stage_restore(ctx, &a.source_zip, a.sections, a.password);
    apply_pending_partial_restore() => |ctx, a| backup::apply_pending_partial_restore(ctx);
    discard_pending_restore() => |ctx, a| backup::discard_pending_restore(ctx);

    fetch_ecb_exchange_rate(currency: String) => |ctx, a| {
        exchange::fetch_ecb_exchange_rate(&a.currency)
    };
}

/// Host commands that still run only inside the desktop app, with the cut of
/// docs/server-und-mobile.md that brings them to `zettel-host`.
pub static PENDING: &[(&str, &str)] = &[];
