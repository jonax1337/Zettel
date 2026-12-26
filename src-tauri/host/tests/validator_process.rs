//! A validation through the real `zettel-host`, which runs it in a child process. The module has the
//! name of the unit tests, so `server.yml` runs both with one filter.

#![cfg(unix)]

mod validator_tests {
    use std::fs::{self, Permissions};
    use std::io::{BufRead, BufReader, Write};
    use std::os::unix::fs::PermissionsExt;
    use std::path::Path;
    use std::process::{Command, Stdio};

    use serde_json::{json, Value};

    #[test]
    fn a_crashing_validation_leaves_the_host_running() {
        let root = std::env::temp_dir().join(format!("zettel-host-child-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        let documents = root.join("data/documents");
        fs::create_dir_all(&documents).unwrap();
        let invoice = documents.join("rechnung.xml");
        let golden = Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../../sidecar/tests/goldens/08-xrechnung-standard-19.xml");
        fs::copy(golden, &invoice).unwrap();
        // A copy, because the test puts another program in its place.
        let program = root.join("zettel-host");
        fs::copy(env!("CARGO_BIN_EXE_zettel-host"), &program).unwrap();

        let mut host = Command::new(&program)
            .arg("serve")
            .arg("--data")
            .arg(root.join("data"))
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .spawn()
            .unwrap();
        let mut requests = host.stdin.take().unwrap();
        let mut answers = BufReader::new(host.stdout.take().unwrap()).lines();
        let mut ask = |command: &str, payload: Value| -> Value {
            let request = json!({ "id": 1, "command": command, "payload": payload });
            writeln!(requests, "{request}").unwrap();
            serde_json::from_str(&answers.next().unwrap().unwrap()).unwrap()
        };

        let checked = ask("validate_einvoice_xml", json!({ "xmlPath": invoice }));
        let crashing = root.join("crashing");
        fs::write(&crashing, "#!/bin/sh\nkill -ABRT $$\n").unwrap();
        fs::set_permissions(&crashing, Permissions::from_mode(0o755)).unwrap();
        fs::rename(&crashing, &program).unwrap();
        let crashed = ask("validate_einvoice_xml", json!({ "xmlPath": invoice }));
        let after = ask("validator_status", json!({}));

        drop(requests);
        assert!(host.wait().unwrap().success());
        let _ = fs::remove_dir_all(&root);
        assert_eq!(checked["result"]["valid"], true, "{checked}");
        assert_eq!(crashed["success"], false, "{crashed}");
        assert!(crashed.to_string().contains("abgestürzt"), "{crashed}");
        assert_eq!(after["success"], true, "{after}");
    }
}
