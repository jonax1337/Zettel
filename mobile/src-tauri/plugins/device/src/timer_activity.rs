use serde::Serialize;

/// The phone timer as its iOS Live Activity shows it, on the Lock Screen and in the Dynamic Island,
/// counting up from `started_at`.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TimerActivity {
    /// Tells one timer from the next: the activity of another timer ends.
    pub timer_id: String,
    pub project_name: String,
    pub description: String,
    /// Unix seconds.
    pub started_at: u64,
}
