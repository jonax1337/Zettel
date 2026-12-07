//! What is set up on this PC: the task, the firewall rule, the profile of the home network and whether
//! the server runs. `read.ps1` reads it without elevation; this turns its answer into the state.

use base64::engine::general_purpose::STANDARD;
use base64::Engine;
use serde::{Deserialize, Serialize};

use super::adapters::{ConnectionProfile, NetworkProfile};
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
#[serde(default)]
struct TaskFacts {
    state: String,
    triggers: Vec<String>,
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

impl Facts {
    pub fn into_state(
        self,
        home_profile: Option<NetworkProfile>,
        setup: Option<SetupFile>,
    ) -> SetupState {
        let running = self
            .task
            .as_ref()
            .is_some_and(|task| task.state == TASK_RUNNING);
        let task = self.task.map(|task| {
            let has = |kind: &str| task.triggers.iter().any(|trigger| trigger == kind);
            TaskState {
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

    fn read(json: &str) -> Facts {
        parse_facts(&STANDARD.encode(json)).unwrap()
    }

    /// The shape of what `read.ps1` prints: from a run on the maintainer's PC (profiles) and from the
    /// run of the setup workflow on a runner (task and rule).
    const SET_UP_AT_BOOT: &str = r#"{"task":{"state":"Running","triggers":["MSFT_TaskBootTrigger","MSFT_TaskTimeTrigger"]},"rule":{"enabled":"True","profile":"Private","program":"C:\\Program Files\\Zettel\\server\\zettel-server.exe","localPort":"8420"},"profiles":[{"index":8,"category":"Public"}]}"#;
    const NOTHING_SET_UP: &str = r#"{"task":null,"rule":null,"profiles":[{"index":8,"category":"Public"},{"index":7,"category":"Private"}]}"#;

    #[test]
    fn a_task_that_starts_at_boot_and_repeats_with_a_private_rule() {
        let state = read(SET_UP_AT_BOOT).into_state(Some(NetworkProfile::Public), None);

        assert_eq!(
            state.task,
            Some(TaskState {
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
    fn a_task_that_starts_at_logon_is_told_apart() {
        let state = read(
            r#"{"task":{"state":"Ready","triggers":["MSFT_TaskLogonTrigger","MSFT_TaskTimeTrigger"]},"rule":null,"profiles":[]}"#,
        )
        .into_state(None, None);

        assert_eq!(state.task.unwrap().autostart, Autostart::Logon);
        assert!(!state.running);
    }

    #[test]
    fn a_task_someone_changed_and_a_rule_for_every_profile() {
        let state = read(
            r#"{"task":{"state":"Disabled","triggers":[]},"rule":{"enabled":"False","profile":"Any","program":"","localPort":"Any"},"profiles":[]}"#,
        )
        .into_state(None, None);

        assert_eq!(
            state.task,
            Some(TaskState {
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
        let state = read(NOTHING_SET_UP).into_state(None, None);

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
