//! The other end of the app: the paired Zettel Server, or the demo on the phone. Everything that
//! reads or sends goes through here, so nothing reaches a server while the demo runs.

use serde_json::Value;
use tauri::{AppHandle, Runtime};

use crate::connection::{self, Pairing};
use crate::demo;
use crate::error::{AppError, ErrorCode};
use crate::reads::Resource;
use crate::receipts::Receipt;
use crate::server::{OpFailure, Server};

pub enum Backend<R: Runtime> {
    Server { server: Server, token: String },
    Demo(AppHandle<R>),
}

impl<R: Runtime> Backend<R> {
    /// The other end of the pairing; fails without one.
    pub async fn open(app: &AppHandle<R>) -> Result<Self, AppError> {
        Ok(match connection::require(app).await? {
            Pairing::Server(connection) => Self::Server {
                server: Server::new(&connection.server, connection.fingerprint.as_deref())?,
                token: connection.token,
            },
            Pairing::Demo => Self::Demo(app.clone()),
        })
    }

    pub async fn get(&self, resource: Resource) -> Result<Value, AppError> {
        match self {
            Self::Server { server, token } => server.get(&resource.path(), token).await,
            Self::Demo(app) => demo::reply(app, resource).await,
        }
    }

    /// Sends one operation; the result the other end applied, or applied before.
    pub async fn post_op(&self, request: &Value) -> Result<Value, OpFailure> {
        match self {
            Self::Server { server, token } => server.post_op(request, token).await,
            Self::Demo(app) => demo::apply(app, request).await.map_err(unapplied),
        }
    }

    pub async fn post_receipt(
        &self,
        op_id: &str,
        receipt: &Receipt,
        bytes: Vec<u8>,
    ) -> Result<Value, OpFailure> {
        match self {
            Self::Server { server, token } => {
                server
                    .post_receipt(op_id, receipt.captured_at, bytes, token)
                    .await
            }
            Self::Demo(app) => demo::receive(app, op_id, receipt).await.map_err(unapplied),
        }
    }
}

/// The demo applies in one write of its file; only a failed write may have reached the disk.
fn unapplied(error: AppError) -> OpFailure {
    OpFailure {
        may_have_arrived: error.code == ErrorCode::Storage,
        error,
    }
}
