fn main() {
    // The Hersteller-ID for ELSTER is compiled in (src/eric/mod.rs).
    println!("cargo:rerun-if-env-changed=ERIC_HERSTELLER_ID");
    let mut attributes = tauri_build::Attributes::new();
    if embeds_manifest_itself() {
        attributes = attributes
            .windows_attributes(tauri_build::WindowsAttributes::new_without_app_manifest());
    }
    tauri_build::try_build(attributes).expect("failed to run tauri-build");
}

/// The tests that run the SQL plugin on Tauri's mock runtime pull in code that needs Common
/// Controls v6 (`TaskDialogIndirect`). tauri-build embeds the manifest declaring it only into the
/// app binary, so on Windows the test binaries stopped with `STATUS_ENTRYPOINT_NOT_FOUND`. The
/// linker therefore embeds the same manifest into every target, the app included, and tauri-build
/// leaves its own out (tauri's build.rs does the same for its tests).
fn embeds_manifest_itself() -> bool {
    let windows_msvc = std::env::var("CARGO_CFG_TARGET_OS").is_ok_and(|os| os == "windows")
        && std::env::var("CARGO_CFG_TARGET_ENV").is_ok_and(|env| env == "msvc");
    if windows_msvc {
        let manifest =
            std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("windows-app-manifest.xml");
        println!("cargo:rerun-if-changed={}", manifest.display());
        println!("cargo:rustc-link-arg=/MANIFEST:EMBED");
        println!("cargo:rustc-link-arg=/MANIFESTINPUT:{}", manifest.display());
    }
    windows_msvc
}
