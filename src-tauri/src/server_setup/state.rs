//! What is set up on this PC: the task, the firewall rule, the profile of the home network and whether
//! the server runs. `read.ps1` reads it without elevation; this turns its answer into the state.

use base64::engine::general_purpose::STANDARD;
use base64::Engine;
use serde::{Deserialize, Serialize};

use super::adapters::{ConnectionProfile, NetworkProfile};
use super::script::{Sid, SERVER_EXECUTABLE_NAME};
use super::setup_file::SetupFile;

const TASK_RUNNING: &str = "Running";
const BOOT_TRIGGER: &str = "MSFT_TaskBootTrigger";
const LOGON_TRIGGER: &str = "MSFT_TaskLogonTrigger";
const REPEATING_TRIGGER: &str = "MSFT_TaskTimeTrigger";
const PRIVATE_PROFILE: &str = "Private";

/// The answer of `read.ps1`, as the cmdlets name things.
#[derive(Debug, Default, Deserialize)]
#[serde(default)]
pub struct Facts {
    task: Option<TaskFacts>,
    rule: Option<RuleFacts>,
    pub profiles: Vec<ConnectionProfile>,
}

#[derive(Debug, Default, Deserialize)]
#[serde(default, rename_all = "camelCase")]
struct TaskFacts {
    state: String,
    triggers: Vec<String>,
    /// The programs the task starts.
    actions: Vec<String>,
    /// The arguments of those programs, in the same order.
    arguments: Vec<String>,
    /// The SID of the account the task runs as.
    user_id: String,
}

#[derive(Debug, Default, Deserialize)]
#[serde(default, rename_all = "camelCase")]
struct RuleFacts {
    enabled: String,
    profile: String,
    program: String,
    local_port: String,
}

/// When the task starts the server.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Autostart {
    /// At the start of the PC, without anyone logged on.
    Boot,
    /// When the user logs on: the server runs only while they are.
    Logon,
    /// A task that someone changed, with neither.
    Other,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TaskState {
    /// Whether it is the task of this app for this user: it starts the server of this installation
    /// and runs as this user. The setup changes no other.
    pub ours: bool,
    pub autostart: Autostart,
    /// Whether the trigger that starts a server that ended again is there.
    pub restarts: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RuleState {
    pub enabled: bool,
    /// Whether the rule opens the port for the Private profile only.
    pub private_only: bool,
    pub program: String,
    pub port: Option<u16>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SetupState {
    pub task: Option<TaskState>,
    pub rule: Option<RuleState>,
    /// Whether the task is running, which is the server.
    pub running: bool,
    /// The profile of the home network; the rule does not open the port in a Public one.
    pub home_profile: Option<NetworkProfile>,
    pub setup: Option<SetupFile>,
}

/// What `read.ps1` printed: the JSON as base64 of its UTF-8.
pub fn parse_facts(output: &str) -> Result<Facts, String> {
    let json = STANDARD.decode(output.trim()).map_err(|e| {
        format!(
            "Der Zustand der Einrichtung ist unlesbar ({e}): {}",
            output.trim()
        )
    })?;
    serde_json::from_slice(&json)
        .map_err(|e| format!("Der Zustand der Einrichtung ist unlesbar: {e}"))
}

/// Whether a program of a task or a rule is the server. Only its file name counts, in whatever folder
/// (an app installed again elsewhere owns what the one before it made), and Windows takes no notice of the
/// case. `task.ps1` (`Test-ServerProgram`) decides the same way.
fn is_server(program: &str) -> bool {
    program
        .rsplit(['\\', '/'])
        .next()
        .is_some_and(|name| name.eq_ignore_ascii_case(SERVER_EXECUTABLE_NAME))
}

/// The data folder and the port of `serve --data "<folder>" --port <port> …`, the arguments `install.ps1`
/// gives the task (more options follow: the resources and the log file). A folder name has no quote
/// (the folder check refuses it), so the first one ends it.
fn parse_arguments(arguments: &str) -> Option<(&str, u16)> {
    let (data, rest) = arguments
        .strip_prefix(r#"serve --data ""#)?
        .split_once(r#"" --port "#)?;
    let port = rest.split(' ').next()?;
    Some((data, port.parse().ok()?))
}

impl Facts {
    /// Whether the task found at the place of ours is ours: one action, the server, as this user; `None`
    /// when there is none.
    pub fn task_is_ours(&self, user: &Sid) -> Option<bool> {
        let task = self.task.as_ref()?;
        Some(
            matches!(task.actions.as_slice(), [only] if is_server(only))
                && task.user_id.eq_ignore_ascii_case(user.as_str()),
        )
    }

    /// Whether the rule found under the name of ours is ours: it names the server as its program.
    /// `None` when there is none.
    pub fn rule_is_ours(&self) -> Option<bool> {
        self.rule.as_ref().map(|rule| is_server(&rule.program))
    }

    /// What an install that went through leaves behind: the folder the task serves and the port of the rule,
    /// when both are ours and agree. A caller that lost sight of the elevated step (it did not end in time)
    /// can finish from this instead of asking Windows again.
    pub fn finished_install(&self, user: &Sid) -> Option<(String, u16)> {
        let task = self
            .task
            .as_ref()
            .filter(|_| self.task_is_ours(user) == Some(true))?;
        let rule = self
            .rule
            .as_ref()
            .filter(|_| self.rule_is_ours() == Some(true))?;
        let (data, port) = parse_arguments(task.arguments.first()?)?;
        (rule.local_port.parse() == Ok(port)).then(|| (data.to_owned(), port))
    }

    pub fn into_state(
        self,
        user: &Sid,
        home_profile: Option<NetworkProfile>,
        setup: Option<SetupFile>,
    ) -> SetupState {
        let ours = self.task_is_ours(user);
        let running = self
            .task
            .as_ref()
            .is_some_and(|task| task.state == TASK_RUNNING);
        let task = self.task.map(|task| {
            let has = |kind: &str| task.triggers.iter().any(|trigger| trigger == kind);
            TaskState {
                ours: ours.unwrap_or(false),
                autostart: if has(BOOT_TRIGGER) {
                    Autostart::Boot
                } else if has(LOGON_TRIGGER) {
                    Autostart::Logon
                } else {
                    Autostart::Other
                },
                restarts: has(REPEATING_TRIGGER),
            }
        });
        let rule = self.rule.map(|rule| RuleState {
            enabled: rule.enabled == "True",
            private_only: rule.profile == PRIVATE_PROFILE,
            program: rule.program,
            port: rule.local_port.parse().ok(),
        });
        SetupState {
            task,
            rule,
            running,
            home_profile,
            setup,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const USER: &str = "S-1-5-21-1004336348-1177238915-682003330-1001";

    fn user() -> Sid {
        Sid::parse(USER).unwrap()
    }

    fn state_of(facts: Facts, home: Option<NetworkProfile>) -> SetupState {
        facts.into_state(&user(), home, None)
    }

    fn read(json: &str) -> Facts {
        parse_facts(&STANDARD.encode(json)).unwrap()
    }

    /// The shape of what `read.ps1` prints: from a run on the maintainer's PC (profiles) and from the
    /// run of the setup workflow on a runner (task and rule).
    fn set_up_at_boot(actions: &str, user_id: &str) -> String {
        format!(
            r#"{{"task":{{"state":"Running","triggers":["MSFT_TaskBootTrigger","MSFT_TaskTimeTrigger"],"actions":{actions},"userId":"{user_id}"}},"rule":{{"enabled":"True","profile":"Private","program":"C:\\Program Files\\Zettel\\server\\zettel-server.exe","localPort":"8420"}},"profiles":[{{"index":8,"category":"Public"}}]}}"#
        )
    }
    const OUR_ACTIONS: &str = r#"["C:\\Program Files\\Zettel\\server\\zettel-server.exe"]"#;
    const NOTHING_SET_UP: &str = r#"{"task":null,"rule":null,"profiles":[{"index":8,"category":"Public"},{"index":7,"category":"Private"}]}"#;

    #[test]
    fn a_task_that_starts_at_boot_and_repeats_with_a_private_rule() {
        let state = state_of(
            read(&set_up_at_boot(OUR_ACTIONS, USER)),
            Some(NetworkProfile::Public),
        );

        assert_eq!(
            state.task,
            Some(TaskState {
                ours: true,
                autostart: Autostart::Boot,
                restarts: true
            })
        );
        assert_eq!(
            state.rule,
            Some(RuleState {
                enabled: true,
                private_only: true,
                program: r"C:\Program Files\Zettel\server\zettel-server.exe".to_owned(),
                port: Some(8420)
            })
        );
        assert!(state.running);
        assert_eq!(state.home_profile, Some(NetworkProfile::Public));
    }

    #[test]
    fn a_task_is_ours_only_for_a_server_started_as_this_user() {
        let ours = |actions: &str, user_id: &str| {
            read(&set_up_at_boot(actions, user_id)).task_is_ours(&user())
        };

        assert_eq!(ours(OUR_ACTIONS, USER), Some(true));
        // Windows takes no notice of the case of a path or a SID.
        assert_eq!(
            ours(&OUR_ACTIONS.to_uppercase(), &USER.to_lowercase()),
            Some(true)
        );
        // The file name decides, not the folder: the app may have been installed again elsewhere.
        assert_eq!(
            ours(r#"["D:\\Neuer Ort\\server\\zettel-server.exe"]"#, USER),
            Some(true)
        );
        assert_eq!(ours(r#"["C:/Zettel/Zettel-Server.EXE"]"#, USER), Some(true));
        assert_eq!(ours(r#"["zettel-server.exe"]"#, USER), Some(true));
        for other in [
            r#"["C:\\Tools\\other.exe"]"#,
            r#"["C:\\Tools\\zettel-server.exe.bat"]"#,
            r#"["C:\\Tools\\my-zettel-server.exe"]"#,
            r#"["C:\\zettel-server.exe\\run.cmd"]"#,
            r#"["\"C:\\Zettel\\zettel-server.exe\""]"#,
            r#"[""]"#,
        ] {
            assert_eq!(ours(other, USER), Some(false), "{other}");
        }
        assert_eq!(ours("[]", USER), Some(false));
        assert_eq!(
            ours(
                r#"["C:\\Program Files\\Zettel\\server\\zettel-server.exe","calc.exe"]"#,
                USER
            ),
            Some(false)
        );
        assert_eq!(ours(OUR_ACTIONS, "S-1-5-21-1-2-3-500"), Some(false));
        assert_eq!(ours(OUR_ACTIONS, ""), Some(false));
        assert_eq!(read(NOTHING_SET_UP).task_is_ours(&user()), None);
        assert!(
            !state_of(read(&set_up_at_boot("[]", USER)), None)
                .task
                .unwrap()
                .ours
        );
    }

    #[test]
    fn a_rule_is_ours_only_for_the_server_as_its_program() {
        let rule = |program: &str| {
            read(&format!(
                r#"{{"task":null,"rule":{{"enabled":"True","profile":"Private","program":{program},"localPort":"9"}},"profiles":[]}}"#
            ))
            .rule_is_ours()
        };

        assert_eq!(
            rule(r#""C:\\Program Files\\Zettel\\server\\zettel-server.exe""#),
            Some(true)
        );
        assert_eq!(rule(r#""D:\\Alter Ort\\ZETTEL-SERVER.EXE""#), Some(true));
        assert_eq!(rule(r#""C:\\Windows\\System32\\whoami.exe""#), Some(false));
        assert_eq!(rule(r#""Any""#), Some(false));
        assert_eq!(rule(r#""""#), Some(false));
        assert_eq!(read(NOTHING_SET_UP).rule_is_ours(), None);
    }

    #[test]
    fn what_a_finished_install_leaves_is_the_folder_of_the_task_and_the_port_of_the_rule() {
        let facts = |arguments: &str, port: &str, user_id: &str, program: &str| {
            read(&format!(
                r#"{{"task":{{"state":"Running","triggers":[],"actions":["C:\\Zettel\\zettel-server.exe"],"arguments":[{arguments}],"userId":"{user_id}"}},"rule":{{"enabled":"True","profile":"Private","program":"{program}","localPort":"{port}"}},"profiles":[]}}"#
            ))
            .finished_install(&user())
        };
        let ours = r#""serve --data \"D:\\Zettel Server\" --port 8420""#;
        // What `install.ps1` gives the task: the resources and the log file follow the port.
        let with_options = r#""serve --data \"D:\\Zettel Server\" --port 8420 --resources \"C:\\Program Files\\Zettel\" --log-file \"D:\\Zettel Server\\state\\server.log\"""#;
        let server = "C:\\\\Zettel\\\\zettel-server.exe";

        for arguments in [ours, with_options] {
            assert_eq!(
                facts(arguments, "8420", USER, server),
                Some((r"D:\Zettel Server".to_owned(), 8420)),
                "{arguments}"
            );
        }
        // The rule and the task must agree, and both be ours.
        assert_eq!(facts(ours, "8421", USER, server), None);
        assert_eq!(facts(ours, "Any", USER, server), None);
        assert_eq!(facts(ours, "8420", "S-1-5-21-1-2-3-500", server), None);
        assert_eq!(facts(ours, "8420", USER, "C:\\\\x\\\\whoami.exe"), None);
        for other in [
            r#""serve --data \"D:\\Zettel Server\"""#,
            r#""serve --data D:\\Server --port 8420""#,
            r#""serve --data \"D:\\Server\" --port 99999""#,
            r#""serve --data \"D:\\Server\" --port 8420x --resources \"C:\\Z\"""#,
            r#""stop --data \"D:\\Server\" --port 8420""#,
            r#""""#,
        ] {
            assert_eq!(facts(other, "8420", USER, server), None, "{other}");
        }
        assert_eq!(read(NOTHING_SET_UP).finished_install(&user()), None);
    }

    #[test]
    fn a_task_that_starts_at_logon_is_told_apart() {
        let state = state_of(
            read(
                r#"{"task":{"state":"Ready","triggers":["MSFT_TaskLogonTrigger","MSFT_TaskTimeTrigger"]},"rule":null,"profiles":[]}"#,
            ),
            None,
        );

        assert_eq!(state.task.unwrap().autostart, Autostart::Logon);
        assert!(!state.running);
    }

    #[test]
    fn a_task_someone_changed_and_a_rule_for_every_profile() {
        let state = state_of(
            read(
                r#"{"task":{"state":"Disabled","triggers":[]},"rule":{"enabled":"False","profile":"Any","program":"","localPort":"Any"},"profiles":[]}"#,
            ),
            None,
        );

        assert_eq!(
            state.task,
            Some(TaskState {
                ours: false,
                autostart: Autostart::Other,
                restarts: false
            })
        );
        let rule = state.rule.unwrap();
        assert!(!rule.enabled && !rule.private_only);
        assert_eq!(rule.port, None);
    }

    #[test]
    fn nothing_set_up_is_not_running() {
        let state = state_of(read(NOTHING_SET_UP), None);

        assert_eq!((state.task, state.rule, state.running), (None, None, false));
    }

    #[test]
    fn an_answer_that_is_not_base64_or_not_json_is_an_error_that_shows_it() {
        assert!(parse_facts("Fehler: Zugriff verweigert")
            .unwrap_err()
            .contains("Zugriff"));
        assert!(parse_facts(&STANDARD.encode("kein JSON")).is_err());
    }
}
