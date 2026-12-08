//! The PowerShell the assistant runs, and how its values reach it. The elevated step is the only part
//! of the setup that has more rights than the user, so nothing a user could influence is ever code:
//! a command is a header, then one constant text. The header has only numbers and base64 (a path,
//! a SID, a name are base64 of their UTF-8 and decoded by the script), the text is read from this
//! crate. Only validated values can be put into a header (`Sid`, `ServerExecutable`, `CheckedFolder`,
//! a port that is a number); each of them is checked where it is made.

use std::num::NonZeroU16;
use std::path::{Component, Path, PathBuf};

use base64::engine::general_purpose::STANDARD;
use base64::Engine;

use super::folder::CheckedFolder;
#[cfg(test)]
use super::folder::MAX_DATA_PATH_UNITS;

/// The folder of the Task Scheduler that holds the task of this app, and nothing else is looked for or
/// changed outside of it.
pub const TASK_FOLDER: &str = "\\Zettel\\";
const TASK_NAME_PREFIX: &str = "Server ";
const RULE_NAME_PREFIX: &str = "ZettelServer-";
/// What the firewall shows for the rule.
const RULE_DISPLAY_NAME: &str = "Zettel Server";
pub const SERVER_EXECUTABLE_NAME: &str = "zettel-server.exe";

const COMMON: &str = include_str!("common.ps1");
const TASK: &str = include_str!("task.ps1");
const INSTALL: &str = include_str!("install.ps1");
const REMOVE: &str = include_str!("remove.ps1");
const READ: &str = include_str!("read.ps1");

/// Flags in front of the encoded command: no profile (it is the user's file), no questions.
#[cfg(any(windows, test))]
pub const POWERSHELL_FLAGS: [&str; 3] = ["-NoProfile", "-NonInteractive", "-EncodedCommand"];

/// Shown when `server/zettel-server.exe` is not beside the app: the MSI and a build made by hand (`pnpm tauri:build`
/// without the overlay of plan 6.6) do not have it.
pub const NOT_BUNDLED: &str = "Dieser Zettel enthält den Server nicht. Der Server kommt nur mit dem Installer „…-setup.exe“ mit, nicht mit der MSI-Datei.";
/// The longest path of the server the setup takes, in UTF-16 units (`MAX_PATH`): the task and the rule
/// name the program by it, and Windows does not take a longer one there.
const MAX_EXECUTABLE_PATH_UNITS: usize = 260;
const EXECUTABLE_TOO_LONG: &str = "Der Pfad des Servers ist länger als 260 Zeichen. Die Aufgabenplanung und die Firewall nehmen keinen längeren Pfad.";
const VERBATIM_PATH: &str = "Der Pfad des Servers beginnt mit \\\\?\\. So nimmt ihn die Aufgabenplanung nicht, und die Firewall-Regel würde an einen Pfad gebunden, den kein Programm so nennt.";

/// What the elevated scripts report by their exit code: the step that failed (the `$Step` lines).
const STEP_FAILURES: [(u32, &str); 8] = [
    (
        20,
        "Beim Einrichten ist ein unerwarteter Fehler aufgetreten.",
    ),
    (21, "Eine frühere Einrichtung ließ sich nicht entfernen."),
    (22, "Die Firewall-Regel ließ sich nicht anlegen."),
    (
        23,
        "Die Aufgabe der Aufgabenplanung ließ sich nicht anlegen.",
    ),
    (24, "Die Aufgabe ließ sich nicht starten."),
    (
        25,
        "Am Ort der Zettel-Aufgabe liegt eine Aufgabe, die nicht den Server dieser Zettel-Installation startet. Zettel hat an Aufgabe und Firewall-Regel nichts geändert.",
    ),
    (
        26,
        "Unter dem Namen der Zettel-Regel liegt in der Windows-Firewall eine Regel für ein anderes Programm. Zettel hat an Aufgabe und Firewall-Regel nichts geändert.",
    ),
    (
        30,
        "Das Entfernen der Aufgabe oder der Firewall-Regel ist fehlgeschlagen.",
    ),
];

/// A security identifier of Windows as text (`S-1-5-21-…`); the identity of the user the task runs as.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Sid(String);

impl Sid {
    pub fn parse(text: &str) -> Result<Self, String> {
        let mut parts = text.split('-');
        let well_formed = parts.next() == Some("S") && parts.next() == Some("1") && {
            let rest: Vec<&str> = parts.collect();
            (2..=15).contains(&rest.len())
                && rest.iter().all(|part| {
                    !part.is_empty() && part.len() <= 10 && part.bytes().all(|b| b.is_ascii_digit())
                })
        };
        if well_formed {
            Ok(Self(text.to_owned()))
        } else {
            Err(format!("Keine gültige Sicherheitskennung: {text:?}"))
        }
    }

    pub fn as_str(&self) -> &str {
        &self.0
    }
}

/// The `zettel-server.exe` the task starts: an existing file of that name at an absolute path that is
/// not a verbatim one (`\\?\`): the Task Scheduler and the firewall name a program by its plain path,
/// and the ownership check compares them with it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ServerExecutable(PathBuf);

impl ServerExecutable {
    pub fn new(path: &Path) -> Result<Self, String> {
        let named_right = path
            .file_name()
            .is_some_and(|name| name.eq_ignore_ascii_case(SERVER_EXECUTABLE_NAME));
        if !path.is_absolute() || !named_right {
            return Err(NOT_BUNDLED.to_owned());
        }
        if path.as_os_str().to_string_lossy().encode_utf16().count() > MAX_EXECUTABLE_PATH_UNITS {
            return Err(EXECUTABLE_TOO_LONG.to_owned());
        }
        if !path.is_file() {
            return Err(NOT_BUNDLED.to_owned());
        }
        if matches!(path.components().next(), Some(Component::Prefix(prefix)) if prefix.kind().is_verbatim())
        {
            return Err(VERBATIM_PATH.to_owned());
        }
        Ok(Self(path.to_owned()))
    }

    pub fn path(&self) -> &Path {
        &self.0
    }
}

enum Value<'a> {
    Number(u32),
    Text(&'a str),
}

/// `$Name = …` lines for the values, then `body`; comments and indentation are left out (an elevated
/// command is sent on a command line, which is not long).
fn assemble(values: &[(&str, Value)], body: &[&str]) -> String {
    let mut lines: Vec<String> = values
        .iter()
        .map(|(name, value)| match value {
            Value::Number(number) => format!("${name} = {number}"),
            Value::Text(text) => format!(
                "${name} = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('{}'))",
                STANDARD.encode(text)
            ),
        })
        .collect();
    lines.extend(
        body.iter()
            .flat_map(|part| part.lines())
            .map(str::trim)
            .filter(|line| !line.is_empty() && !line.starts_with('#'))
            .map(str::to_owned),
    );
    lines.join("\n")
}

/// The name of the task of `user`: only the SID tells it from the task of another user of the PC.
pub fn task_name(user: &Sid) -> String {
    format!("{TASK_NAME_PREFIX}{}", user.as_str())
}

/// The name of the firewall rule of `user`.
pub fn rule_name(user: &Sid) -> String {
    format!("{RULE_NAME_PREFIX}{}", user.as_str())
}

/// The task as the setup file and the messages name it: folder and name.
pub fn task_full_name(user: &Sid) -> String {
    format!("{TASK_FOLDER}{}", task_name(user))
}

/// The header lines every script has: where the task is and what the rule is called, and the file name
/// of the server by which both are known as ours. The task and the rule have the SID in their names,
/// so that no other task and no other rule can be taken for them.
fn identity<'a>(task: &'a str, rule: &'a str, user: &'a Sid) -> Vec<(&'static str, Value<'a>)> {
    vec![
        ("TaskPath", Value::Text(TASK_FOLDER)),
        ("TaskName", Value::Text(task)),
        ("RuleName", Value::Text(rule)),
        ("Sid", Value::Text(user.as_str())),
        ("ExeName", Value::Text(SERVER_EXECUTABLE_NAME)),
    ]
}

/// The elevated command: rule, task, start. `data` and the executable must be where the user may
/// start from: the task runs with the user's rights.
pub fn install_script(
    executable: &ServerExecutable,
    data: &CheckedFolder,
    port: NonZeroU16,
    user: &Sid,
) -> Result<String, String> {
    Ok(install_text(
        utf8(executable.path())?,
        utf8(data.path())?,
        port,
        user,
    ))
}

fn install_text(executable: &str, data: &str, port: NonZeroU16, user: &Sid) -> String {
    let (task, rule) = (task_name(user), rule_name(user));
    let mut values = identity(&task, &rule, user);
    values.extend([
        ("RuleDisplayName", Value::Text(RULE_DISPLAY_NAME)),
        ("Port", Value::Number(port.get().into())),
        ("Exe", Value::Text(executable)),
        ("Data", Value::Text(data)),
    ]);
    assemble(&values, &[COMMON, TASK, INSTALL])
}

/// The longest command line the install can have: the longest paths the setup lets through for the
/// executable and the data folder, of the characters that take the most bytes in UTF-8 (a CJK
/// character: three bytes, one UTF-16 unit), and the longest SID.
#[cfg(test)]
pub fn longest_install_command_line() -> String {
    let longest_data = "\u{4e2d}".repeat(MAX_DATA_PATH_UNITS);
    let longest_executable = "\u{4e2d}".repeat(MAX_EXECUTABLE_PATH_UNITS);
    let longest_sid = Sid::parse(&format!("S-1-{}", ["4294967295"; 15].join("-"))).unwrap();
    command_line(&install_text(
        &longest_executable,
        &longest_data,
        NonZeroU16::MAX,
        &longest_sid,
    ))
}

/// The elevated command of the removal: the task of `user` and the rule, when they are ours.
pub fn remove_script(user: &Sid) -> String {
    let (task, rule) = (task_name(user), rule_name(user));
    assemble(&identity(&task, &rule, user), &[COMMON, TASK, REMOVE])
}

/// The command that reads what is set up; it runs without elevation.
pub fn read_script(user: &Sid) -> String {
    let (task, rule) = (task_name(user), rule_name(user));
    assemble(&identity(&task, &rule, user), &[TASK, READ])
}

fn utf8(path: &Path) -> Result<&str, String> {
    path.to_str().ok_or_else(|| {
        format!(
            "Der Pfad {} lässt sich nicht als Text übergeben.",
            path.display()
        )
    })
}

/// The argument after `-EncodedCommand`: the script as UTF-16, base64.
#[cfg(any(windows, test))]
pub fn encoded_command(script: &str) -> String {
    let utf16: Vec<u8> = script.encode_utf16().flat_map(u16::to_le_bytes).collect();
    STANDARD.encode(utf16)
}

/// The command line of PowerShell for `script`.
#[cfg(any(windows, test))]
pub fn command_line(script: &str) -> String {
    format!("{} {}", POWERSHELL_FLAGS.join(" "), encoded_command(script))
}

/// What an exit code of the elevated install or removal says.
pub fn failure_message(exit_code: u32) -> String {
    STEP_FAILURES
        .iter()
        .find(|(code, _)| *code == exit_code)
        .map_or_else(
            || format!("Der Befehl endete mit dem Code {exit_code}."),
            |(_, message)| (*message).to_owned(),
        )
}

#[cfg(test)]
mod tests {
    use std::fs;

    use super::*;
    use crate::server_setup::folder::{check_folder, DriveKind, Surroundings};
    use crate::testutil::TempDir;

    const USER: &str = "S-1-5-21-1004336348-1177238915-682003330-1001";

    fn fixed(_: &Path) -> DriveKind {
        DriveKind::Fixed
    }

    fn folder_at(text: &str) -> CheckedFolder {
        let around = Surroundings {
            app_folders: vec![],
            synced_roots: vec![],
        };
        check_folder(text, &around, &fixed).unwrap()
    }

    fn executable_in(dir: &TempDir) -> ServerExecutable {
        let path = dir.path().join(SERVER_EXECUTABLE_NAME);
        fs::write(&path, b"MZ").unwrap();
        ServerExecutable::new(&path).unwrap()
    }

    fn user() -> Sid {
        Sid::parse(USER).unwrap()
    }

    /// Where the values of the install script stand in its header (`identity`, then these).
    const EXE_LINE: usize = 7;
    const DATA_LINE: usize = 8;

    fn port() -> NonZeroU16 {
        NonZeroU16::new(8420).unwrap()
    }

    /// The lines of the header: those in front of the constant text that are a number or base64. A
    /// value that got into the text any other way is not one, and shows in the body.
    fn header_lines(script: &str) -> Vec<&str> {
        script
            .lines()
            .take_while(|line| is_number_line(line) || is_base64_line(line))
            .collect()
    }

    fn decoded(line: &str) -> String {
        let encoded = line
            .split("FromBase64String('")
            .nth(1)
            .and_then(|rest| rest.split("')").next())
            .unwrap();
        String::from_utf8(STANDARD.decode(encoded).unwrap()).unwrap()
    }

    fn is_number_line(line: &str) -> bool {
        line.split_once(" = ").is_some_and(|(_, value)| {
            !value.is_empty() && value.bytes().all(|b| b.is_ascii_digit())
        })
    }

    fn is_base64_line(line: &str) -> bool {
        const OPEN: &str = " = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('";
        line.split_once(OPEN).is_some_and(|(_, rest)| {
            rest.strip_suffix("'))").is_some_and(|encoded| {
                encoded
                    .bytes()
                    .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'+' | b'/' | b'='))
            })
        })
    }

    fn body_of(script: &str) -> String {
        script
            .lines()
            .skip(header_lines(script).len())
            .collect::<Vec<_>>()
            .join("\n")
    }

    /// Hostile text for a path, a name or a SID: each of the quotes PowerShell takes for a single
    /// quote (U+2018 to U+201B), the others, a subexpression, a line break, backtick and the
    /// separators of a command.
    const HOSTILE: [&str; 8] = [
        "'; Remove-Item -Recurse C:\\ ; '",
        "\u{2019}; calc; \u{2018}",
        "\u{201a}\u{201b}",
        "$(calc.exe)",
        "\"; calc; \"",
        "a\nb\r\nc",
        "`calc`",
        "x & y | z ; w",
    ];

    #[test]
    fn a_path_with_hostile_characters_reaches_the_script_only_as_base64() {
        let dir = TempDir::new("script-hostile");
        let exe = executable_in(&dir);
        let reference = install_script(
            &exe,
            &folder_at(&dir.path().join("Server").to_string_lossy()),
            port(),
            &user(),
        )
        .unwrap();
        let reference_body = body_of(&reference);

        for hostile in HOSTILE {
            // The name of a folder, as far as the folder check lets it through.
            let text = format!(
                "{}{}{hostile}",
                dir.path().display(),
                std::path::MAIN_SEPARATOR
            );
            let Ok(checked) = check_folder(
                &text,
                &Surroundings {
                    app_folders: vec![],
                    synced_roots: vec![],
                },
                &fixed,
            ) else {
                continue;
            };

            let script = install_script(&exe, &checked, port(), &user()).unwrap();

            assert_eq!(body_of(&script), reference_body, "{hostile:?}");
            assert!(!script.contains("calc"), "{hostile:?}");
            let data = decoded(header_lines(&script)[DATA_LINE]);
            assert_eq!(Path::new(&data), checked.path());
        }
    }

    #[test]
    fn some_hostile_names_pass_the_folder_check_so_that_the_encoding_is_what_keeps_them_out() {
        let dir = TempDir::new("script-hostile-passes");
        let exe = executable_in(&dir);
        let around = Surroundings {
            app_folders: vec![],
            synced_roots: vec![],
        };
        let name = "O\u{2019}Brien's $calc `x` & y; z";
        let text = format!(
            "{}{}{name}",
            dir.path().display(),
            std::path::MAIN_SEPARATOR
        );

        let checked = check_folder(&text, &around, &fixed).unwrap();
        let script = install_script(&exe, &checked, port(), &user()).unwrap();

        assert!(!script.contains("calc"));
        assert!(!script.contains('\u{2019}'));
        assert!(decoded(header_lines(&script)[DATA_LINE]).ends_with(name));
    }

    #[test]
    fn the_executable_with_a_hostile_directory_name_is_encoded_too() {
        let dir = TempDir::new("script-hostile-exe");
        let hostile_dir = dir.path().join("a'b\u{2019}c $(calc) `d`");
        fs::create_dir(&hostile_dir).unwrap();
        let path = hostile_dir.join(SERVER_EXECUTABLE_NAME);
        fs::write(&path, b"MZ").unwrap();
        let exe = ServerExecutable::new(&path).unwrap();

        let script = install_script(
            &exe,
            &folder_at(&dir.path().join("Server").to_string_lossy()),
            port(),
            &user(),
        )
        .unwrap();

        assert!(!script.contains("calc"));
        assert_eq!(Path::new(&decoded(header_lines(&script)[EXE_LINE])), path);
    }

    #[test]
    fn a_sid_is_only_digits_between_dashes() {
        assert!(Sid::parse(USER).is_ok());
        assert!(Sid::parse("S-1-5-18").is_ok());
        for bad in [
            "",
            "S-1-5-21-1'; calc; '",
            "S-1-5-21-\u{2019}",
            "S-1-",
            "S-1-5",
            "S-2-5-21-1-2",
            "S-1-5-21-1-2 ",
            "S-1-5-21--2",
            "s-1-5-21-1-2",
            "S-1-5-21-1\n-2",
            "S-1-5-21-12345678901-2",
            "S-1-5-21-1-2-3-4-5-6-7-8-9-10-11-12-13-14-15-16",
        ] {
            assert!(Sid::parse(bad).is_err(), "{bad:?}");
        }
    }

    #[test]
    fn the_executable_must_be_an_existing_file_named_like_the_server() {
        let dir = TempDir::new("script-exe");
        let elsewhere = dir.path().join("andere.exe");
        let missing = dir.path().join(SERVER_EXECUTABLE_NAME);
        fs::write(&elsewhere, b"MZ").unwrap();

        assert_eq!(
            ServerExecutable::new(&elsewhere),
            Err(NOT_BUNDLED.to_owned())
        );
        assert_eq!(ServerExecutable::new(&missing), Err(NOT_BUNDLED.to_owned()));
        assert_eq!(
            ServerExecutable::new(Path::new(SERVER_EXECUTABLE_NAME)),
            Err(NOT_BUNDLED.to_owned())
        );
        assert_eq!(
            ServerExecutable::new(dir.path()),
            Err(NOT_BUNDLED.to_owned())
        );
    }

    /// `resource_dir()` of Tauri is verbatim on Windows; such a path must not get as far as the task and the rule.
    #[cfg(windows)]
    #[test]
    fn a_verbatim_path_is_no_executable_for_the_task_and_the_rule() {
        let dir = TempDir::new("script-verbatim");
        let plain = dir.path().join(SERVER_EXECUTABLE_NAME);
        fs::write(&plain, b"MZ").unwrap();
        let verbatim = PathBuf::from(format!(r"\\?\{}", plain.display()));
        assert!(verbatim.is_file());

        assert_eq!(
            ServerExecutable::new(&verbatim),
            Err(VERBATIM_PATH.to_owned())
        );
        assert!(ServerExecutable::new(&plain).is_ok());
    }

    #[test]
    fn the_path_of_the_server_is_at_most_260_utf_16_units_long() {
        let dir = TempDir::new("script-exe-long");
        let units = |path: &Path| path.to_string_lossy().encode_utf16().count();
        let path_with = |filler: &str, count: usize| {
            dir.path()
                .join(filler.repeat(count))
                .join(SERVER_EXECUTABLE_NAME)
        };

        for filler in ["a", "\u{4e2d}", "\u{1F600}"] {
            // The longest folder name that keeps the path within the limit.
            let fits = (1..)
                .take_while(|count| units(&path_with(filler, *count)) <= MAX_EXECUTABLE_PATH_UNITS)
                .last()
                .unwrap();

            // Neither exists: the length is judged first, so that the answer does not depend on the disk.
            assert_eq!(
                ServerExecutable::new(&path_with(filler, fits)),
                Err(NOT_BUNDLED.to_owned()),
                "{filler}"
            );
            assert_eq!(
                ServerExecutable::new(&path_with(filler, fits + 1)),
                Err(EXECUTABLE_TOO_LONG.to_owned()),
                "{filler}"
            );
        }
    }

    #[test]
    fn the_install_script_carries_the_values_and_the_constant_text() {
        let dir = TempDir::new("script-install");
        let exe = executable_in(&dir);
        let data = folder_at(&dir.path().join("Server").to_string_lossy());

        let script = install_script(&exe, &data, port(), &user()).unwrap();

        let header = header_lines(&script);
        assert_eq!(header.len(), 9);
        assert_eq!(decoded(header[0]), TASK_FOLDER);
        assert_eq!(decoded(header[1]), format!("Server {USER}"));
        assert_eq!(decoded(header[2]), format!("ZettelServer-{USER}"));
        assert_eq!(decoded(header[3]), USER);
        assert_eq!(decoded(header[4]), SERVER_EXECUTABLE_NAME);
        assert_eq!(decoded(header[5]), RULE_DISPLAY_NAME);
        assert_eq!(header[6], "$Port = 8420");
        assert_eq!(Path::new(&decoded(header[EXE_LINE])), exe.path());
        assert_eq!(Path::new(&decoded(header[DATA_LINE])), data.path());
        assert!(body_of(&script).contains("New-NetFirewallRule"));
        assert!(body_of(&script).contains("-Profile Private -Program $Exe"));
    }

    #[test]
    fn the_body_is_the_same_whatever_the_values_are() {
        let one = TempDir::new("script-body-one");
        let two = TempDir::new("script-body-two");
        let first = install_script(
            &executable_in(&one),
            &folder_at(&one.path().join("a").to_string_lossy()),
            port(),
            &user(),
        )
        .unwrap();
        let second = install_script(
            &executable_in(&two),
            &folder_at(&two.path().join("b").to_string_lossy()),
            NonZeroU16::new(9443).unwrap(),
            &Sid::parse("S-1-5-21-1-2-3-500").unwrap(),
        )
        .unwrap();

        assert_ne!(first, second);
        assert_eq!(body_of(&first), body_of(&second));
    }

    #[test]
    fn the_removal_and_the_read_script_take_the_names_of_the_user_and_the_file_name_of_the_server()
    {
        let removal = remove_script(&user());
        let read = read_script(&user());

        for script in [&removal, &read] {
            let header = header_lines(script);
            assert_eq!(header.len(), 5);
            assert_eq!(decoded(header[1]), format!("Server {USER}"));
            assert_eq!(decoded(header[2]), format!("ZettelServer-{USER}"));
            assert_eq!(decoded(header[4]), SERVER_EXECUTABLE_NAME);
        }
    }

    #[test]
    fn the_task_and_the_rule_carry_the_sid_and_no_wildcard() {
        for sid in [USER, "S-1-5-18", "S-1-5-21-1-2-3-500"] {
            let sid = Sid::parse(sid).unwrap();

            for name in [task_name(&sid), rule_name(&sid)] {
                assert!(name.contains(sid.as_str()), "{name}");
                assert!(!name.contains(['*', '?', '[', ']']), "{name}");
            }
            assert_eq!(
                task_full_name(&sid),
                format!(r"\Zettel\Server {}", sid.as_str())
            );
        }
        assert_ne!(
            task_name(&user()),
            task_name(&Sid::parse("S-1-5-21-1-2-3-500").unwrap())
        );
    }

    /// Every cmdlet that takes a task by name names its folder as well: without `-TaskPath` a name
    /// is looked up in every folder, and a task of someone else that has it would be taken for ours.
    #[test]
    fn every_scheduled_task_cmdlet_of_the_scripts_names_the_folder() {
        const TAKES_A_TASK: [&str; 7] = [
            "Get-ScheduledTask",
            "Register-ScheduledTask",
            "Unregister-ScheduledTask",
            "Start-ScheduledTask",
            "Stop-ScheduledTask",
            "Disable-ScheduledTask",
            "Enable-ScheduledTask",
        ];
        let mut found = 0;

        for (file, script) in [
            ("common.ps1", COMMON),
            ("task.ps1", TASK),
            ("install.ps1", INSTALL),
            ("remove.ps1", REMOVE),
            ("read.ps1", READ),
        ] {
            for line in script.lines().filter(|line| !line.trim().starts_with('#')) {
                for cmdlet in TAKES_A_TASK.iter().filter(|cmdlet| line.contains(**cmdlet)) {
                    found += 1;
                    assert!(
                        line.contains("-TaskPath $TaskPath")
                            && line.contains("-TaskName $TaskName"),
                        "{file}: {cmdlet} without the folder and the name: {line}"
                    );
                }
            }
        }
        // Get, Disable, Stop, Unregister (task.ps1), Register and Start (install.ps1).
        assert!(
            found >= 6,
            "only {found} cmdlets found: the scan looks at the wrong lines"
        );
    }

    #[test]
    fn no_script_looks_for_a_task_or_a_rule_by_a_pattern() {
        for script in [COMMON, TASK, INSTALL, REMOVE, READ] {
            for line in script.lines().filter(|line| !line.trim().starts_with('#')) {
                assert!(!line.contains("-DisplayName *"), "{line}");
                assert!(
                    !line.contains("-TaskName *") && !line.contains("-TaskName '*"),
                    "{line}"
                );
                assert!(
                    !line.contains("-Name *") && !line.contains("-Name '*"),
                    "{line}"
                );
                assert!(!line.contains("-Like") && !line.contains("-like"), "{line}");
            }
        }
        assert!(TASK.contains("Get-NetFirewallRule -Name $RuleName"));
        assert!(READ.contains("Get-NetFirewallRule -Name $RuleName"));
    }

    /// The server of the installer has its sidecar, JRE and validator in the folder of the app, one above its own folder, and a
    /// task has no console: both reach it as options of `serve`.
    #[test]
    fn the_task_gives_the_server_the_folder_of_the_app_and_a_log_file() {
        let action = INSTALL
            .lines()
            .find(|line| line.contains("New-ScheduledTaskAction"))
            .unwrap();

        assert!(action.contains(
            "serve --data {0} --port {1} --resources {2} --log-file {3}' -f (Quote-Argument $Data), $Port, (Quote-Argument $resources), (Quote-Argument $log)"
        ));
        assert!(INSTALL.contains("$resources = Split-Path -Parent (Split-Path -Parent $Exe)"));
        assert!(INSTALL.contains(r"$log = Join-Path (Join-Path $Data 'state') 'server.log'"));
    }

    /// The task is ours by the file name of the server, not by the path it was installed at (an
    /// app that was installed again elsewhere owns what the one before it made); `state.rs` decides the same way.
    #[test]
    fn the_ownership_is_the_file_name_of_the_server_and_not_its_folder() {
        let decisive = |line: &&str| !line.trim().starts_with('#');

        assert!(TASK
            .lines()
            .filter(decisive)
            .any(|line| line.contains("Test-ServerProgram ([string]$actions[0].Execute)")));
        assert!(TASK
            .lines()
            .filter(decisive)
            .all(|line| !line.contains("-eq $Exe")));
        assert!(TASK.contains("[StringComparison]::OrdinalIgnoreCase"));
    }

    /// A rule under our name for another program is neither removed nor taken for ours.
    #[test]
    fn a_rule_is_removed_only_when_it_is_ours_and_checked_before_an_install_changes_anything() {
        for line in TASK
            .lines()
            .filter(|line| !line.trim().starts_with('#') && line.contains("Remove-NetFirewallRule"))
        {
            assert!(line.contains("Test-OurRule"), "{line}");
        }
        assert!(TASK.contains("Remove-NetFirewallRule"));
        let install = INSTALL.lines().map(str::trim).collect::<Vec<_>>();
        let position = |text: &str| install.iter().position(|line| *line == text);
        assert!(position("Assert-OurRule").is_some());
        assert!(position("Assert-OurRule") < position("Remove-Setup"));
        assert!(failure_message(26).contains("nichts geändert"));
    }

    /// A failure after the checks takes back what the run made or left of the old setup.
    #[test]
    fn a_failed_install_takes_back_what_it_made() {
        let install = INSTALL.lines().map(str::trim).collect::<Vec<_>>();
        let position = |text: &str| install.iter().position(|line| line.starts_with(text));
        let catch = position("} catch {").unwrap();
        let rollback = install[catch..]
            .iter()
            .position(|line| line.contains("Remove-Setup"))
            .map(|offset| catch + offset)
            .expect("the catch block takes the setup back");

        assert!(install[catch..rollback]
            .iter()
            .any(|line| line.starts_with("if ($Checked)")));
        assert!(position("$Checked = $true") > position("Assert-OurRule"));
        assert!(position("$Checked = $true") < position("Remove-Setup"));
        assert!(position("exit $Step") > Some(rollback));
    }

    #[test]
    fn the_task_is_checked_to_be_ours_before_anything_is_changed() {
        let install = INSTALL.lines().map(str::trim).collect::<Vec<_>>();
        let remove = REMOVE.lines().map(str::trim).collect::<Vec<_>>();
        let position = |lines: &[&str], text: &str| lines.iter().position(|line| *line == text);

        assert!(position(&install, "Assert-OurTask") < position(&install, "Remove-Setup"));
        assert!(position(&remove, "Assert-OurTask") < position(&remove, "Remove-Setup"));
        assert!(position(&install, "Assert-OurTask").is_some());
        assert!(position(&remove, "Assert-OurTask").is_some());
        assert!(failure_message(25).contains("nichts geändert"));
    }

    #[test]
    fn a_command_line_is_the_script_as_utf_16_in_base64() {
        let line = command_line("exit 7");

        let utf16_of_exit_7 = [b'e', 0, b'x', 0, b'i', 0, b't', 0, b' ', 0, b'7', 0];
        assert_eq!(
            line,
            format!(
                "-NoProfile -NonInteractive -EncodedCommand {}",
                STANDARD.encode(utf16_of_exit_7)
            )
        );
        let encoded = line.rsplit(' ').next().unwrap();
        let bytes = STANDARD.decode(encoded).unwrap();
        let units: Vec<u16> = bytes
            .chunks(2)
            .map(|c| u16::from_le_bytes([c[0], c[1]]))
            .collect();
        assert_eq!(String::from_utf16(&units).unwrap(), "exit 7");
    }

    #[test]
    fn a_non_ascii_script_survives_the_encoding() {
        let encoded = encoded_command("Write-Output 'Grüße \u{1F600}'");
        let bytes = STANDARD.decode(encoded).unwrap();
        let units: Vec<u16> = bytes
            .chunks(2)
            .map(|c| u16::from_le_bytes([c[0], c[1]]))
            .collect();

        assert_eq!(
            String::from_utf16(&units).unwrap(),
            "Write-Output 'Grüße \u{1F600}'"
        );
    }

    #[test]
    fn the_elevated_commands_stay_short_enough_for_a_command_line() {
        let dir = TempDir::new("script-length");
        let exe = executable_in(&dir);
        let data = folder_at(&dir.path().join("Server").to_string_lossy());

        let install = install_script(&exe, &data, port(), &user()).unwrap();
        let removal = remove_script(&user());

        // CreateProcess takes 32767 characters, the command line is the script in UTF-16 as base64.
        assert!(
            command_line(&install).len() < 16_000,
            "{}",
            command_line(&install).len()
        );
        assert!(command_line(&removal).len() < 16_000);
    }

    /// CreateProcess takes 32767 characters, with the quoted path of PowerShell in front of the flags.
    const COMMAND_LINE_LIMIT: usize = 32_000;

    #[test]
    fn the_longest_install_command_line_fits_the_limit_of_a_command_line() {
        let longest = longest_install_command_line();

        assert!(longest.len() < COMMAND_LINE_LIMIT, "{}", longest.len());
        assert!(
            longest.len() > 10_000,
            "{}: the longest case is not the longest",
            longest.len()
        );
    }

    #[test]
    fn every_step_a_script_can_fail_at_has_a_message() {
        for (script, steps) in [
            (INSTALL, "install.ps1"),
            (REMOVE, "remove.ps1"),
            (COMMON, "common.ps1"),
            (TASK, "task.ps1"),
        ] {
            for line in script.lines() {
                let Some(code) = line.trim().strip_prefix("$Step = ") else {
                    continue;
                };
                let code: u32 = code.parse().unwrap();
                assert!(
                    STEP_FAILURES.iter().any(|(known, _)| *known == code),
                    "{steps}: step {code} has no message"
                );
            }
        }
        assert!(failure_message(22).contains("Firewall"));
        assert_eq!(failure_message(77), "Der Befehl endete mit dem Code 77.");
    }

    #[test]
    fn the_scripts_do_not_ask_for_what_a_user_can_replace() {
        for script in [COMMON, TASK, INSTALL, REMOVE, READ] {
            assert!(!script.contains("Invoke-Expression"));
            assert!(!script.contains("iex "));
            assert!(!script.contains("-File"));
            assert!(!script.contains("Import-Module"));
        }
        assert!(COMMON.contains("$env:PSModulePath = [IO.Path]::Combine($PSHOME, 'Modules')"));
    }
}

#[cfg(all(test, windows))]
mod windows_tests {
    use std::process::Command;

    use super::*;
    use crate::server_setup::platform::powershell_path;

    /// Parses `script` with PowerShell's own parser and runs nothing of it.
    fn parse_errors(script: &str) -> String {
        let probe = "$t = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($env:ZETTEL_PARSE)); $e = $null; $null = [Management.Automation.Language.Parser]::ParseInput($t, [ref]$null, [ref]$e); $e | ForEach-Object { $_.Message }; exit $e.Count";
        let output = Command::new(powershell_path().unwrap())
            .args(POWERSHELL_FLAGS[..2].iter().copied())
            .arg("-Command")
            .arg(probe)
            .env("ZETTEL_PARSE", STANDARD.encode(script))
            .output()
            .unwrap();
        String::from_utf8_lossy(&output.stdout).into_owned()
    }

    #[test]
    fn the_scripts_parse() {
        let dir = crate::testutil::TempDir::new("script-parse");
        let exe_path = dir.path().join(SERVER_EXECUTABLE_NAME);
        std::fs::write(&exe_path, b"MZ").unwrap();
        let exe = ServerExecutable::new(&exe_path).unwrap();
        let around = crate::server_setup::folder::Surroundings {
            app_folders: vec![],
            synced_roots: vec![],
        };
        let data = crate::server_setup::folder::check_folder(
            &dir.path().join("Server").to_string_lossy(),
            &around,
            &|_| crate::server_setup::folder::DriveKind::Fixed,
        )
        .unwrap();
        let user = Sid::parse("S-1-5-21-1-2-3-1001").unwrap();

        let scripts = [
            (
                "install",
                install_script(&exe, &data, NonZeroU16::new(8420).unwrap(), &user).unwrap(),
            ),
            ("remove", remove_script(&user)),
            ("read", read_script(&user)),
        ];

        for (name, script) in scripts {
            assert_eq!(parse_errors(&script), "", "{name}");
        }
    }

    /// The server reads its command line like any Windows program (`CommandLineToArgvW`): a folder at the root of a drive,
    /// whose path ends in a backslash, must come out as it went in.
    #[test]
    fn the_arguments_of_the_task_come_back_as_they_were_given() {
        let function = INSTALL
            .lines()
            .find(|line| line.starts_with("function Quote-Argument"))
            .unwrap();
        let probe = format!(
            r#"{function}
            Add-Type -Namespace Zettel -Name Native -MemberDefinition '[DllImport("shell32.dll", SetLastError = true)] public static extern IntPtr CommandLineToArgvW([MarshalAs(UnmanagedType.LPWStr)] string line, out int count);'
            foreach ($path in 'C:\', 'D:\Zettel\', 'C:\Program Files\Zettel', 'C:\Programme (x86)\Zettel Server\') {{
              $line = 'server.exe --resources ' + (Quote-Argument $path) + ' --log-file x'
              $count = 0
              $argv = [Zettel.Native]::CommandLineToArgvW($line, [ref]$count)
              $parsed = 0..($count - 1) | ForEach-Object {{ [Runtime.InteropServices.Marshal]::PtrToStringUni([Runtime.InteropServices.Marshal]::ReadIntPtr($argv, $_ * [IntPtr]::Size)) }}
              if (($parsed -join '|') -ne ('server.exe|--resources|' + $path + '|--log-file|x')) {{ 'FAILED: ' + $line + ' => ' + ($parsed -join '|') }}
            }}"#
        );

        let output = Command::new(powershell_path().unwrap())
            .args(POWERSHELL_FLAGS[..2].iter().copied())
            .arg("-Command")
            .arg(probe)
            .output()
            .unwrap();

        assert_eq!(String::from_utf8_lossy(&output.stdout), "");
        assert_eq!(String::from_utf8_lossy(&output.stderr), "");
    }

    #[test]
    fn the_parse_check_finds_a_broken_script() {
        assert!(!parse_errors("if ($x {").is_empty());
    }
}
