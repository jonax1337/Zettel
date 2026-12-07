//! KoSIT Validator: Tauri commands over `zettel_core::validator`, which runs the validator and
//! parses its report (where the tools are found is described there).

use tauri::{AppHandle, State};
use zettel_core::validator::{self, ValidationReport, ValidatorStatus};

use crate::local_reads::allow_read;
use crate::paths::context;
use crate::picked_files::PickedFiles;
use crate::process::run_blocking;
use crate::sidecar::resolve_launch;

#[tauri::command]
pub async fn validator_status(app: AppHandle) -> Result<ValidatorStatus, String> {
    let ctx = context(&app)?;
    run_blocking(move || Ok(validator::validator_status(&ctx))).await
}

#[tauri::command]
pub async fn validate_einvoice_pdf(
    app: AppHandle,
    picked: State<'_, PickedFiles>,
    pdf_path: String,
) -> Result<ValidationReport, String> {
    allow_read(&app, &picked, &[&pdf_path]).await?;
    let ctx = context(&app)?;
    run_blocking(move || validator::validate_einvoice_pdf(&ctx, &resolve_launch(&app)?, &pdf_path))
        .await
}

#[tauri::command]
pub async fn validate_einvoice_xml(
    app: AppHandle,
    picked: State<'_, PickedFiles>,
    xml_path: String,
) -> Result<ValidationReport, String> {
    allow_read(&app, &picked, &[&xml_path]).await?;
    let ctx = context(&app)?;
    run_blocking(move || validator::validate_einvoice_xml(&ctx, &xml_path)).await
}
