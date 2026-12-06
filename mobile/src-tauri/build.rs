fn main() {
    tauri_build::try_build(
        tauri_build::Attributes::new()
            .plugin(
                "securestore",
                tauri_build::InlinedPlugin::new()
                    .commands(&["set", "get", "info"])
                    .default_permission(tauri_build::DefaultPermissionRule::AllowAllCommands),
            )
            .plugin(
                "capture",
                tauri_build::InlinedPlugin::new()
                    .commands(&["capture", "pick"])
                    .default_permission(tauri_build::DefaultPermissionRule::AllowAllCommands),
            ),
    )
    .expect("failed to run tauri-build");
}
