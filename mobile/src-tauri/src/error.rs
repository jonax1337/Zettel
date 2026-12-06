use std::fmt;

use serde::Serialize;

/// What went wrong, for the app to choose its hint; `message` is the German text to show.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum ErrorCode {
    InvalidInput,
    NotPaired,
    FingerprintMismatch,
    Certificate,
    Unreachable,
    ApiVersion,
    PairingFailed,
    DeviceLocked,
    Unauthorized,
    TooManyAttempts,
    NotFound,
    /// The server refused an operation for good (archived project, billed entry, wrong values).
    Rejected,
    Server,
    Storage,
    Device,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct AppError {
    pub code: ErrorCode,
    pub message: String,
}

impl AppError {
    pub fn new(code: ErrorCode, message: impl Into<String>) -> Self {
        Self {
            code,
            message: message.into(),
        }
    }
}

impl fmt::Display for AppError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(&self.message)
    }
}

impl std::error::Error for AppError {}

impl From<zettel_client::pairing::InvalidPairing> for AppError {
    fn from(error: zettel_client::pairing::InvalidPairing) -> Self {
        Self::new(ErrorCode::InvalidInput, error.0)
    }
}
