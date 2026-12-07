//! The path rules against the server's (`server/src/host-path-rules.json`, `host-path-text.json`) and
//! against real folders: each rule refuses what it is there for, and lets the data set through.

use std::fs;
use std::path::{Path, PathBuf};

use serde_json::{json, Map, Value};
use zettel_core::{Context, Documents};

use super::*;
use crate::tests::camel_case;
use crate::COMMANDS;

/// Written by `server/src/host-path-rules.test.ts` from the rules of `core-host.ts`.
const RULES_FIXTURE: &str = include_str!("../../../server/src/host-path-rules.json");
/// Path texts both sides must read alike.
const TEXT_FIXTURE: &str = include_str!("../../../server/src/host-path-text.json");

fn fixture(source: &str) -> Value {
    serde_json::from_str(source).unwrap()
}

fn rule_json(rule: Rule) -> Value {
    match rule {
        Rule::Value => json!({ "kind": "value" }),
        Rule::Name => json!({ "kind": "name" }),
        Rule::Stored => json!({ "kind": "stored" }),
        Rule::Document => json!({ "kind": "document" }),
        Rule::Path(path) => json!({
            "kind": "path",
            "origin": match path.origin {
                Origin::Server => "server",
                Origin::Upload => "upload",
                Origin::Pending => "pending",
            },
            "optional": path.optional,
            "archive": path.in_archives,
            "deviceBackup": path.device_backup.map(|used| match used {
                BackupUse::Read => "read",
                BackupUse::New => "new",
            }),
        }),
    }
}

fn sorted(names: impl IntoIterator<Item = impl ToString>) -> Vec<String> {
    let mut names: Vec<String> = names.into_iter().map(|n| n.to_string()).collect();
    names.sort();
    names
}

#[test]
fn every_offered_command_has_a_rule_for_each_of_its_arguments_and_no_other() {
    for spec in COMMANDS {
        let (_, rules) = RULES
            .iter()
            .find(|(name, _)| *name == spec.name)
            .unwrap_or_else(|| panic!("{} has no path rules", spec.name));
        let ruled: Vec<&str> = rules.iter().map(|(arg, _)| *arg).collect();
        let offered: Vec<String> = spec.args.iter().map(|a| camel_case(a)).collect();
        assert_eq!(ruled, offered, "{}", spec.name);
    }
    assert_eq!(
        RULES.len(),
        COMMANDS.len(),
        "rules for a command not offered"
    );
}

#[test]
fn the_rules_are_the_servers() {
    let expected = fixture(RULES_FIXTURE);
    let ours: Map<String, Value> = RULES
        .iter()
        .map(|(command, rules)| {
            let args: Map<String, Value> = rules
                .iter()
                .map(|(arg, rule)| (arg.to_string(), rule_json(*rule)))
                .collect();
            (command.to_string(), Value::Object(args))
        })
        .collect();

    assert_eq!(Value::Object(ours), expected["commands"]);
}

#[test]
fn the_documents_are_checked_as_the_server_checks_them() {
    let documents = &fixture(RULES_FIXTURE)["documents"];
    let document_commands = RULES
        .iter()
        .filter(|(_, rules)| rules.iter().any(|(_, rule)| *rule == Rule::Document))
        .map(|(command, _)| *command);
    let reading = document_commands.filter(|c| !WRITING_DOCUMENT_COMMANDS.contains(c));
    let names = |key: &str| {
        sorted(
            documents[key]
                .as_array()
                .unwrap()
                .iter()
                .map(|v| v.as_str().unwrap()),
        )
    };

    assert_eq!(documents["outputPath"], DOCUMENT_OUTPUT_PATH);
    assert_eq!(documents["logoPath"], DOCUMENT_LOGO_PATH);
    assert_eq!(
        DOCUMENT_LOGO_PATH,
        format!("{DOCUMENT_COMPANY}.{DOCUMENT_LOGO}")
    );
    assert_eq!(names("writing"), sorted(WRITING_DOCUMENT_COMMANDS));
    assert_eq!(names("reading"), sorted(reading));
    assert_eq!(documents["pathLikeEndings"], json!(PATH_LIKE_ENDINGS));
    assert_eq!(
        documents["notPathLikeEndings"],
        json!(NOT_PATH_LIKE_ENDINGS)
    );
}

#[test]
fn path_texts_read_as_the_server_reads_them() {
    let texts = fixture(TEXT_FIXTURE);
    let failing = |key: &str, read: fn(&str) -> bool, expected: bool| -> Vec<String> {
        texts[key]
            .as_array()
            .unwrap()
            .iter()
            .map(|v| v.as_str().unwrap())
            .filter(|text| read(text) != expected)
            .map(str::to_string)
            .collect()
    };

    assert_eq!(
        failing("win32Ambiguous", is_win32_ambiguous, true),
        Vec::<String>::new()
    );
    assert_eq!(
        failing("win32Plain", is_win32_ambiguous, false),
        Vec::<String>::new()
    );
    assert_eq!(
        failing("win32Devices", is_win32_device, true),
        Vec::<String>::new()
    );
    assert_eq!(
        failing("win32NotDevices", is_win32_device, false),
        Vec::<String>::new()
    );
    assert_eq!(
        failing("dotSegments", has_dot_segment, true),
        Vec::<String>::new()
    );
    assert_eq!(
        failing("noDotSegments", has_dot_segment, false),
        Vec::<String>::new()
    );
    assert_eq!(
        failing("storedWin32Plain", is_plain_stored_win32, true),
        Vec::<String>::new()
    );
    assert_eq!(
        failing("storedWin32Refused", is_plain_stored_win32, false),
        Vec::<String>::new()
    );
    assert_eq!(
        failing("bareNames", is_bare_name, true),
        Vec::<String>::new()
    );
    assert_eq!(
        failing("notBareNames", is_bare_name, false),
        Vec::<String>::new()
    );
}

/// The fold itself; which systems fold is `ZONES_FOLD_CASE` and `ROOTS_FOLD_CASE` (zones also on macOS),
/// which this machine cannot show for another system.
#[test]
fn a_zone_that_folds_case_covers_every_spelling_and_a_root_that_does_not_admits_none() {
    let zone = Path::new("/srv/zettel/documents/Backups");
    let spelled = Path::new("/srv/zettel/documents/backups/auto-mon.zip");

    assert!(at_or_below_one(zone, spelled, true));
    assert!(!at_or_below_one(zone, spelled, false));
    assert!(!at_or_below_one(
        zone,
        Path::new("/srv/zettel/documents/Backups-alt/a.zip"),
        true
    ));
}

#[test]
fn field_names_that_say_path_are_found_in_any_spelling() {
    for name in [
        "logoPath",
        "LOGO_PATH",
        "logo-path",
        "logopath",
        "logoURL",
        "xml_file",
        "logoPathname",
        "src",
    ] {
        assert!(is_path_like_field(name), "{name}");
    }
    for name in ["profile", "userProfile", "companyName", "pathways"] {
        assert!(!is_path_like_field(name), "{name}");
    }
}

/// A server's data directory as `zettel-host serve --data` lays it out, with the files of a test.
struct Server {
    root: PathBuf,
}

impl Server {
    fn new(label: &str) -> Self {
        let root =
            std::env::temp_dir().join(format!("zettel-host-paths-{label}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        for folder in [
            "documents/Rechnungen",
            "documents/Eingang",
            "cache",
            "state",
        ] {
            fs::create_dir_all(root.join(folder)).unwrap();
        }
        // Canonical, so that a path the test builds and the real path the check resolves compare alike.
        let root = simplify(fs::canonicalize(&root).unwrap());
        Self { root }
    }

    fn ctx(&self) -> Context {
        Context {
            data_dir: self.root.join("state"),
            config_dir: self.root.clone(),
            cache_dir: self.root.join("cache"),
            snapshot_dir: self.root.join("cache"),
            resource_dir: None,
            database: self.root.join("zettel.db"),
            documents: Documents::Fixed(self.root.join("documents")),
        }
    }

    /// `relative` below the data directory, as the absolute text a request carries.
    fn path(&self, relative: &str) -> String {
        self.root.join(relative).to_string_lossy().into_owned()
    }

    /// A file at `relative`, created with its folders.
    fn file(&self, relative: &str) -> String {
        let path = self.root.join(relative);
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(&path, b"%PDF").unwrap();
        path.to_string_lossy().into_owned()
    }

    fn check(&self, caller: Caller, command: &str, payload: Value) -> Result<Value, Failure> {
        checked_payload(&self.ctx(), caller, command, payload)
    }

    /// The message of a refusal, which must be one of the path check's.
    fn refusal(&self, caller: Caller, command: &str, payload: Value) -> String {
        match self.check(caller, command, payload.clone()) {
            Err(failure) => {
                assert_eq!(failure.code, code::PATH_REFUSED, "{command} {payload}");
                failure.message
            }
            Ok(checked) => panic!("{command} took {checked}"),
        }
    }

    fn accepts(&self, caller: Caller, command: &str, payload: Value) -> Value {
        self.check(caller, command, payload.clone())
            .unwrap_or_else(|f| panic!("{command} {payload}: {}", f.message))
    }
}

impl Drop for Server {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.root);
    }
}

const OUTSIDE: &str = "liegt nicht im Datenbestand des Servers";

/// A folder link: a junction on Windows, which needs no privilege.
fn link_dir(link: &Path, to: &Path) -> bool {
    #[cfg(unix)]
    let linked = std::os::unix::fs::symlink(to, link);
    #[cfg(windows)]
    let linked = {
        let backslashed = |p: &Path| p.to_string_lossy().replace('/', "\\");
        let output = std::process::Command::new("cmd")
            .args(["/C", "mklink", "/J"])
            .arg(backslashed(link))
            .arg(backslashed(to))
            .output();
        output.and_then(|o| {
            if o.status.success() {
                Ok(())
            } else {
                Err(std::io::Error::other(
                    String::from_utf8_lossy(&[o.stdout, o.stderr].concat()).into_owned(),
                ))
            }
        })
    };
    if let Err(e) = &linked {
        eprintln!("SKIPPED, cannot create a folder link here: {e}");
    }
    linked.is_ok()
}

/// A file link; Windows needs a privilege for it that a developer machine may lack.
fn link_file(link: &Path, to: &Path) -> bool {
    #[cfg(unix)]
    let linked = std::os::unix::fs::symlink(to, link);
    #[cfg(windows)]
    let linked = std::os::windows::fs::symlink_file(to, link);
    if let Err(e) = &linked {
        eprintln!("SKIPPED, cannot create a file link here: {e}");
    }
    linked.is_ok()
}

#[test]
fn a_path_in_the_documents_or_the_cache_passes_unchanged_also_one_still_to_be_written() {
    let server = Server::new("inside");
    let receipt = server.file("documents/Eingang/beleg.pdf");
    let payload = json!({ "srcPath": receipt, "vendorSlug": null });

    assert_eq!(
        server.accepts(Caller::Device, "import_expense_pdf", payload.clone()),
        payload
    );
    server.accepts(
        Caller::Device,
        "list_pdf_versions",
        json!({ "path": server.path("documents/Rechnungen/neu/RE-1.pdf") }),
    );
    server.accepts(
        Caller::Device,
        "extract_zugferd",
        json!({ "pdfPath": server.path("cache/pdf-preview/Vorschau-Rechnung-1.pdf") }),
    );
    server.accepts(Caller::Device, "list_inbox", Value::Null);
}

#[test]
fn a_path_outside_them_the_folder_itself_a_relative_one_and_a_value_that_is_no_path_are_refused() {
    let server = Server::new("outside");
    let secret = server.file("state/devices.json");
    let database = server.file("zettel.db");
    let refused = [
        ("import_expense_pdf", json!({ "srcPath": secret })),
        ("extract_text_pdf", json!({ "pdfPath": database })),
        (
            "list_pdf_versions",
            json!({ "path": server.path("documents") }),
        ),
        (
            "list_pdf_versions",
            json!({ "path": "Rechnungen/RE-1.pdf" }),
        ),
        (
            "add_to_inbox",
            json!({ "paths": [server.path("documents/Eingang/a.pdf"), database] }),
        ),
        (
            "restore_pdf_version",
            json!({ "archived": 42, "path": server.path("documents/Rechnungen/RE-1.pdf") }),
        ),
    ];

    for (command, payload) in refused {
        assert!(
            server
                .refusal(Caller::Device, command, payload)
                .contains(OUTSIDE),
            "{command}"
        );
    }
}

#[test]
fn dot_segments_are_refused_even_where_the_text_stays_inside() {
    let server = Server::new("dots");
    for path in [
        server.path("documents/Rechnungen/../Eingang/a.pdf"),
        server.path("documents/./a.pdf"),
        format!("{}/../state/devices.json", server.path("documents")),
    ] {
        assert!(server
            .refusal(Caller::Device, "list_pdf_versions", json!({ "path": path }))
            .contains(OUTSIDE));
    }
}

#[cfg(windows)]
#[test]
fn names_that_win32_opens_as_something_else_are_refused() {
    let server = Server::new("win32");
    let documents = server.path("documents");
    for path in [
        format!("{documents}\\Rechnungen\\RE-1.pdf:geheim"),
        format!("{documents}\\Rechnungen\\RE-1.pdf::$DATA"),
        format!("{documents}\\NUL"),
        format!("{documents}\\Rechnungen\\com1.pdf"),
        format!("{documents}\\Rechnungen.\\RE-1.pdf"),
        format!("{documents}\\RE-1.pdf "),
        format!("\\\\?\\{documents}\\RE-1.pdf"),
        format!("\\\\localhost\\{}$\\{}", &documents[..1], &documents[3..]),
    ] {
        assert!(
            server
                .refusal(Caller::Device, "list_pdf_versions", json!({ "path": path }))
                .contains(OUTSIDE),
            "{path}"
        );
    }
}

#[cfg(windows)]
#[test]
fn another_spelling_of_the_case_names_the_same_folder_on_windows() {
    let server = Server::new("case");
    let upper = server.path("DOCUMENTS/rechnungen/RE-1.pdf");

    server.accepts(
        Caller::Device,
        "list_pdf_versions",
        json!({ "path": upper }),
    );
    let uploaded = server.file("cache/uploads/id/a.zip").to_uppercase();
    assert!(server
        .refusal(
            Caller::Device,
            "stage_restore",
            json!({ "sourceZip": uploaded })
        )
        .contains("hochgeladene Datei"));
}

#[test]
fn a_link_out_of_the_data_set_is_followed_to_where_it_leads_and_refused() {
    let server = Server::new("link-out");
    let outside = server.root.join("draussen");
    fs::create_dir_all(&outside).unwrap();
    fs::write(outside.join("geheim.pdf"), b"%PDF").unwrap();
    let link = server.root.join("documents/Verweis");
    if !link_dir(&link, &outside) {
        return;
    }

    for path in [
        "documents/Verweis/geheim.pdf",
        "documents/Verweis/neu.pdf",
        "documents/Verweis",
    ] {
        assert!(
            server
                .refusal(
                    Caller::Device,
                    "import_expense_pdf",
                    json!({ "srcPath": server.path(path) })
                )
                .contains(OUTSIDE),
            "{path}"
        );
    }
}

#[test]
fn a_link_into_the_data_set_from_outside_counts_where_it_leads() {
    let server = Server::new("link-in");
    let receipt = server.file("documents/Eingang/beleg.pdf");
    let alias = server.root.join("state/alias");
    if !link_dir(&alias, &server.root.join("documents/Eingang")) {
        return;
    }

    // The text names no folder of the data set: refused before the file system is asked.
    assert!(server
        .refusal(
            Caller::Device,
            "import_expense_pdf",
            json!({ "srcPath": server.path("state/alias/beleg.pdf") })
        )
        .contains(OUTSIDE));
    server.accepts(
        Caller::Device,
        "import_expense_pdf",
        json!({ "srcPath": receipt }),
    );
}

#[test]
fn a_link_that_points_nowhere_is_refused_where_a_write_would_follow_it() {
    let server = Server::new("dangling");
    let dangling = server.root.join("documents/Rechnungen/RE-1.pdf");
    let gone = server.root.join("state/gibt-es-nicht.pdf");
    if !link_file(&dangling, &gone) {
        return;
    }
    let invoice = json!({ "payload": { "invoice": {}, "outputPath": dangling } });

    assert!(server
        .refusal(Caller::Device, "generate_invoice", invoice)
        .contains(OUTSIDE));
    assert!(!gone.exists());
}

#[test]
fn a_dangling_folder_link_is_refused_too() {
    let server = Server::new("dangling-dir");
    let dangling = server.root.join("documents/Nirgends");
    let gone = server.root.join("gibt-es-nicht");
    fs::create_dir_all(&gone).unwrap();
    if !link_dir(&dangling, &gone) {
        return;
    }
    fs::remove_dir_all(&gone).unwrap();

    let path = server.path("documents/Nirgends/RE-1.pdf");
    assert!(server
        .refusal(
            Caller::Device,
            "generate_invoice",
            json!({ "payload": { "outputPath": path } })
        )
        .contains(OUTSIDE));
}

#[test]
fn the_work_folder_of_the_validator_is_out_of_reach_also_through_a_link() {
    let server = Server::new("validator");
    let work = server.root.join("cache/zettel-validator");
    fs::create_dir_all(work.join("run-1")).unwrap();
    let shortcut = server.root.join("cache/Abkuerzung");
    let linked = link_dir(&shortcut, &work);

    let mut refused = vec![
        server.path("cache/zettel-validator/run-1/rechnung.xml"),
        server.path("cache/zettel-validator"),
    ];
    if linked {
        refused.push(server.path("cache/Abkuerzung/rechnung.xml"));
    }
    for path in refused {
        assert!(
            server
                .refusal(
                    Caller::Server,
                    "validate_einvoice_xml",
                    json!({ "xmlPath": path })
                )
                .contains(OUTSIDE),
            "{path}"
        );
    }
}

#[test]
fn a_desktop_upload_goes_only_to_the_commands_that_read_what_the_user_picked() {
    let server = Server::new("desktop-upload");
    let uploaded = server.file("cache/uploads/id/beleg.pdf");

    server.accepts(
        Caller::Device,
        "import_expense_pdf",
        json!({ "srcPath": uploaded }),
    );
    server.accepts(
        Caller::Device,
        "add_to_inbox",
        json!({ "paths": [uploaded] }),
    );
    for (command, payload) in [
        ("stage_restore", json!({ "sourceZip": uploaded })),
        ("remove_inbox_file", json!({ "path": uploaded })),
        (
            "archive_pdf_version",
            json!({ "path": server.path("documents/Rechnungen/RE-1.pdf"), "previous": uploaded }),
        ),
        (
            "list_pdf_versions",
            json!({ "path": server.path("cache/uploads") }),
        ),
    ] {
        assert!(
            server
                .refusal(Caller::Device, command, payload)
                .contains("hochgeladene Datei"),
            "{command}"
        );
    }
}

#[test]
fn the_phones_uploads_are_the_servers_alone() {
    let server = Server::new("phone-upload");
    let receipt = server.file("state/uploads/id/foto.jpg");
    let payload = json!({ "paths": [receipt] });

    server.accepts(Caller::Server, "add_to_inbox", payload.clone());
    assert!(server
        .refusal(Caller::Device, "add_to_inbox", payload)
        .contains(OUTSIDE));
    assert!(server
        .refusal(
            Caller::Server,
            "add_to_inbox",
            json!({ "paths": [server.file("state/devices.json")] })
        )
        .contains(OUTSIDE));
}

#[test]
fn a_year_archive_is_written_only_to_the_archives_folder() {
    let server = Server::new("archive");
    let archive = |target: String| json!({ "target": target, "texts": [], "files": [] });

    server.accepts(
        Caller::Device,
        "write_year_archive",
        archive(server.path("cache/archives/1-1/Jahresarchiv.zip")),
    );
    for target in [
        server.path("cache/Jahresarchiv.zip"),
        server.path("documents/Jahresarchiv.zip"),
        server.path("cache/archives"),
    ] {
        assert!(
            server
                .refusal(
                    Caller::Device,
                    "write_year_archive",
                    archive(target.clone())
                )
                .contains("Archiv-Ordner"),
            "{target}"
        );
    }
}

#[test]
fn the_stored_files_of_a_year_archive_need_plain_text_only() {
    let server = Server::new("stored");
    let archive = |files: Value| json!({ "target": server.path("cache/archives/1/a.zip"), "texts": [], "files": files });

    server.accepts(
        Caller::Device,
        "write_year_archive",
        archive(json!([
            "Steuer/UStVA/2025/protokoll.pdf",
            server.path("documents/Rechnungen/RE-1.pdf"),
            server.path("state/devices.json")
        ])),
    );
    for files in [
        json!(["Steuer/../../state/devices.json"]),
        json!([""]),
        json!([7]),
    ] {
        assert!(
            server
                .refusal(Caller::Device, "write_year_archive", archive(files.clone()))
                .contains(OUTSIDE),
            "{files}"
        );
    }
}

#[test]
fn a_device_adds_to_the_backups_folder_and_reads_from_it_but_changes_nothing_there() {
    let server = Server::new("backups");
    let existing = server.file("documents/Backups/pre-restore.zip");
    let snapshot = server.path("cache/zettel.backup.tmp.db");
    let bundle = |target: &str| json!({ "snapshotPath": snapshot, "targetZip": target, "dbSchemaVersion": 1 });

    server.accepts(
        Caller::Device,
        "bundle_backup",
        bundle(&server.path("documents/Backups/neu.zip")),
    );
    server.accepts(
        Caller::Device,
        "stage_restore",
        json!({ "sourceZip": existing }),
    );
    server.accepts(Caller::Server, "bundle_backup", bundle(&existing));
    for (command, payload) in [
        ("bundle_backup", bundle(&existing)),
        ("bundle_backup", bundle(&server.path("documents/Backups"))),
        ("archive_pdf_version", json!({ "path": existing })),
        (
            "restore_pdf_version",
            json!({ "archived": existing, "path": server.path("documents/Rechnungen/RE-1.pdf") }),
        ),
        (
            "generate_invoice",
            json!({ "payload": { "outputPath": server.path("documents/Backups/RE-1.pdf") } }),
        ),
    ] {
        assert!(
            server
                .refusal(Caller::Device, command, payload)
                .contains("nur neue Backups anlegen"),
            "{command}"
        );
    }
}

#[test]
fn a_file_name_is_a_bare_name() {
    let server = Server::new("names");
    server.accepts(
        Caller::Device,
        "export_target",
        json!({ "filename": "Jahresarchiv_2025.zip" }),
    );
    for name in [
        json!("../x.zip"),
        json!("a/b.zip"),
        json!("a\\b.zip"),
        json!("C:x.zip"),
        json!("."),
        json!(".."),
        json!(""),
        json!(3),
    ] {
        assert!(
            server
                .refusal(
                    Caller::Device,
                    "auto_backup_target",
                    json!({ "filename": name })
                )
                .contains("kein Dateiname"),
            "{name}"
        );
    }
}

#[test]
fn an_argument_the_command_does_not_take_is_refused() {
    let server = Server::new("unknown-arg");
    assert_eq!(
        server.refusal(
            Caller::Server,
            "list_inbox",
            json!({ "path": server.path("documents/x.pdf") })
        ),
        "Unbekanntes Argument eines Host-Befehls: path"
    );
}

#[test]
fn an_absent_optional_path_names_nothing_and_one_outside_is_refused() {
    let server = Server::new("optional");
    let path = server.path("documents/Rechnungen/RE-1.pdf");

    server.accepts(
        Caller::Device,
        "archive_pdf_version",
        json!({ "path": path, "previous": null }),
    );
    assert!(server
        .refusal(
            Caller::Device,
            "archive_pdf_version",
            json!({ "path": path, "previous": server.path("anderer-rechner/RE-1.pdf") })
        )
        .contains(OUTSIDE));
}

#[test]
fn the_documents_of_other_tenants_are_closed_to_every_caller() {
    let server = Server::new("tenants");
    let other = server.file("documents/Mandanten/abc/Rechnungen/RE-1.pdf");
    let own = server.file("documents/Rechnungen/RE-1.pdf");

    for caller in [Caller::Device, Caller::Server] {
        server.refusal(caller, "list_pdf_versions", json!({ "path": other }));
        server.refusal(
            caller,
            "list_pdf_versions",
            json!({ "path": server.path("documents/Mandanten") }),
        );
        server.accepts(caller, "list_pdf_versions", json!({ "path": own }));
    }
}

/// The documents or the cache overlapping the server's state or holding its database: every path is
/// refused, as `serve` refuses to start, though the roots alone would admit the tokens.
#[test]
fn a_layout_whose_folders_overlap_the_servers_state_is_refused() {
    let server = Server::new("layout");
    let tokens = server.file("state/devices.json");
    let database = server.file("zettel.db");
    let import = json!({ "srcPath": tokens });
    let with = |documents: PathBuf, cache: PathBuf| Context {
        documents: Documents::Fixed(documents),
        cache_dir: cache,
        ..server.ctx()
    };
    let root = server.root.clone();
    let layouts = [
        (
            "documents are the data directory",
            with(root.clone(), root.join("cache")),
        ),
        (
            "documents are the state",
            with(root.join("state"), root.join("cache")),
        ),
        (
            "documents below the state",
            with(root.join("state").join("documents"), root.join("cache")),
        ),
        (
            "cache is the data directory",
            with(root.join("documents"), root.clone()),
        ),
    ];

    for (layout, ctx) in &layouts {
        let failure = checked_payload(ctx, Caller::Device, "import_expense_pdf", import.clone())
            .expect_err(layout);
        assert_eq!(failure.code, code::PATH_REFUSED, "{layout}");
        assert!(
            failure
                .message
                .starts_with("Die Ordner des Servers überschneiden sich"),
            "{layout}: {}",
            failure.message
        );
    }
    let database_inside = Context {
        database: root.join("documents").join("zettel.db"),
        ..server.ctx()
    };
    assert!(Folders::of(&database_inside).is_err());
    assert!(fs::metadata(&database).is_ok());
    // Negative control: the server's own layout passes, and so the token file is refused as outside.
    let message = server.refusal(Caller::Device, "import_expense_pdf", import);
    assert!(message.contains(OUTSIDE), "{message}");
}

#[test]
fn a_folder_that_does_not_resolve_is_named_as_such() {
    let server = Server::new("layout-nowhere");
    let documents = server.root.join("linked-documents");
    if !link_dir(&documents, &server.root.join("gibt-es-nicht")) {
        eprintln!("skipped: no folder link here");
        return;
    }
    let ctx = Context {
        documents: Documents::Fixed(documents.clone()),
        ..server.ctx()
    };

    let Err(failure) = Folders::of(&ctx) else {
        panic!("a folder into nowhere");
    };

    assert_eq!(
        failure,
        format!(
            "Der Ordner {} lässt sich nicht auflösen (ein Link ins Leere?).",
            documents.display()
        )
    );
}

#[test]
fn a_cache_linked_into_the_state_is_refused_as_an_overlap() {
    let server = Server::new("layout-link");
    let cache = server.root.join("linked-cache");
    if !link_dir(&cache, &server.root.join("state")) {
        eprintln!("skipped: no folder link here");
        return;
    }
    let ctx = Context {
        cache_dir: cache,
        ..server.ctx()
    };

    let Err(failure) = Folders::of(&ctx) else {
        panic!("a cache inside the state");
    };

    assert!(
        failure.starts_with("Die Ordner des Servers überschneiden sich"),
        "{failure}"
    );
}

mod documents {
    use super::*;

    fn document(output: Value, logo: Value) -> Value {
        json!({ "payload": { "invoice": { "number": "RE-1" }, "company": { "companyName": "Firma", "logoPath": logo }, "outputPath": output } })
    }

    #[test]
    fn a_writing_command_writes_inside_the_data_set_with_a_logo_from_it() {
        let server = Server::new("doc-inside");
        let payload = document(
            json!(server.path("documents/Rechnungen/RE-1.pdf")),
            json!(server.path("documents/Logo/logo.png")),
        );

        assert_eq!(
            server.accepts(Caller::Device, "generate_invoice", payload.clone()),
            payload
        );
        server.accepts(
            Caller::Device,
            "generate_xrechnung",
            document(json!(server.path("cache/RE-1.xml")), Value::Null),
        );
    }

    #[test]
    fn the_documents_the_app_sends_pass_with_an_output_inside() {
        let server = Server::new("doc-payloads");
        let payloads = crate::sidecar_tests::repository().join("sidecar/test-payloads");
        let mut checked = 0;
        for entry in fs::read_dir(payloads).unwrap() {
            let request: Value =
                serde_json::from_str(&fs::read_to_string(entry.unwrap().path()).unwrap()).unwrap();
            let command = request["command"].as_str().unwrap();
            let mut document = request["payload"].clone();
            document[DOCUMENT_OUTPUT_PATH] = json!(server.path("documents/Rechnungen/RE-1.pdf"));
            let payload = json!({ "payload": document });

            assert_eq!(
                server.accepts(Caller::Device, command, payload.clone()),
                payload,
                "{command}"
            );
            checked += 1;
        }
        assert!(checked >= 13, "only {checked} test payloads");
    }

    #[test]
    fn a_writing_command_without_its_output_or_with_one_outside_is_refused() {
        let server = Server::new("doc-output");
        for output in [
            json!(server.path("state/devices.json")),
            json!(server.path("cache/uploads/id/RE-1.pdf")),
            json!(server.path("cache/zettel-validator/RE-1.pdf")),
            Value::Null,
            json!(7),
        ] {
            assert!(
                server
                    .refusal(
                        Caller::Device,
                        "generate_offer",
                        document(output.clone(), Value::Null)
                    )
                    .contains(OUTSIDE),
                "{output}"
            );
        }
        assert!(server
            .refusal(
                Caller::Device,
                "generate_reminder",
                json!({ "payload": { "invoice": {} } })
            )
            .contains(OUTSIDE));
    }

    #[test]
    fn a_reading_command_loses_the_output_it_does_not_write() {
        let server = Server::new("doc-reading");
        let payload = document(json!(server.path("state/devices.json")), Value::Null);

        let checked = server.accepts(Caller::Device, "render_document_html", payload);
        let preview = server.accepts(
            Caller::Device,
            "generate_pdf_preview",
            json!({ "kind": "invoice", "id": 1, "payload": { "outputPath": server.path("documents/RE-1.pdf") } }),
        );

        assert_eq!(checked["payload"].get(DOCUMENT_OUTPUT_PATH), None);
        assert_eq!(preview["payload"], json!({}));
    }

    #[test]
    fn a_logo_outside_the_data_set_or_uploaded_is_refused_as_the_server_would_have_left_it_out() {
        let server = Server::new("doc-logo");
        let output = json!(server.path("documents/Rechnungen/RE-1.pdf"));
        for logo in [
            json!(server.path("state/tls/key.pem")),
            json!(server.path("cache/uploads/id/logo.png")),
            json!(["a"]),
        ] {
            assert!(
                server
                    .refusal(
                        Caller::Device,
                        "generate_invoice",
                        document(output.clone(), logo.clone())
                    )
                    .contains(OUTSIDE),
                "{logo}"
            );
        }
        assert!(server
            .refusal(
                Caller::Device,
                "render_document_html",
                document(Value::Null, json!(server.path("documents/Backups/a.png")))
            )
            .contains("nur neue Backups anlegen"));
    }

    #[test]
    fn a_document_is_an_object_with_its_company_as_one_and_no_other_path_field() {
        let server = Server::new("doc-shape");
        let output = server.path("documents/Rechnungen/RE-1.pdf");
        for (payload, message) in [
            (json!({ "payload": [] }), "müssen ein Objekt sein"),
            (
                json!({ "payload": { "outputPath": output, "company": [["logoPath", "/etc/passwd"]] } }),
                "Firmendaten",
            ),
            (
                json!({ "payload": { "outputPath": output, "settings": { "fontPath": "/usr/share/fonts" } } }),
                "settings.fontPath",
            ),
            (
                json!({ "payload": { "outputPath": output, "items": [{ "imageUrl": "file:///etc/passwd" }] } }),
                "items.imageUrl",
            ),
            (
                json!({ "payload": { "outputPath": output, "LOGO_PATH": "/x" } }),
                "LOGO_PATH",
            ),
        ] {
            let refusal = server.refusal(Caller::Device, "generate_invoice", payload);
            assert!(refusal.contains(message), "{refusal}");
        }
    }
}
