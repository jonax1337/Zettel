fn main() {
    // The Hersteller-ID for ELSTER is compiled in (src/eric/mod.rs).
    println!("cargo:rerun-if-env-changed=ERIC_HERSTELLER_ID");
    tauri_build::build()
}
