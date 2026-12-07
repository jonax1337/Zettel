; NSIS pre-install hook: force-clean stale bundled resources before copying.
;
; Root cause (Tauri NSIS bug, see tauri-apps/tauri#15134): the bundled
; `sidecar/`, `cli/`, `jre/`, `kosit-validator/` and `server/` resource directories contain
; unversioned files (PyInstaller-frozen exes + DLLs, raw JRE/validator assets, the Node
; executable of the server, which carries the version information of node.exe).
; NSIS's default SetOverwrite logic sometimes skips re-copying files it
; considers "unchanged" for directories like these, so across several
; releases only zettel.exe got updated while sidecar/jre/kosit-validator
; silently stayed on whatever version was first installed — for months.
;
; Fix: unconditionally kill any running sidecar, CLI or server process and wipe these
; five resource directories before the installer copies the fresh ones.
; This makes every install/update byte-for-byte reproducible regardless of
; what NSIS's heuristics decide to skip.
;
; The server (plan 6.6) is only there on Windows, and runs only where the user set it up (a task of the
; Task Scheduler, `server-setup.json` in the app data folder). An update does not run the uninstaller, so
; the task and the firewall rule stay; the update stops the server before it replaces it and starts the
; task again after. The installer runs as the user (currentUser), and a user may start and end their own
; task without an administrator.

; Runs a command without a window and gives up on it after `timeout` milliseconds (a server that does not
; answer must not hold up an update for ever). nsExec leaves its result on the stack: it is dropped, and $0
; is the caller's again.
!macro ZETTEL_RUN_HIDDEN command timeout
  Push $0
  nsExec::Exec /TIMEOUT=${timeout} '${command}'
  Pop $0
  Pop $0
!macroend

; `zettel-server stop` waits up to a minute (STOP_TIMEOUT_MS in server/src/admin-client.ts) for a server that is
; still writing, and says so when it gives up; the hook waits longer than that so that it never kills a server
; that is just closing its database. server/src/installer-hooks.test.ts keeps the two apart.
!define ZETTEL_STOP_TIMEOUT_MS 70000
!define ZETTEL_QUICK_TIMEOUT_MS 30000

; Ends the server and its zettel-host, but only the ones that run from "$INSTDIR\server\": a zettel-server.exe from the archive
; that the user started somewhere else (taskkill /IM would end it too) is none of the installer's business. Nothing is
; done when there is no such folder (a first install, or the server was wiped). The folder reaches the script through an
; environment variable (no quoting of a path with spaces or quotes), and the script is passed encoded, so that nothing
; depends on a PowerShell profile or the execution policy. The script, which server/src/installer-hooks.test.ts decodes
; and compares with this text:
;
;   $dir = $env:ZETTEL_SERVER_DIR.TrimEnd('\') + '\'
;   Get-CimInstance Win32_Process | Where-Object { ($_.Name -ieq 'zettel-server.exe' -or $_.Name -ieq 'zettel-host.exe') -and $_.ExecutablePath -and $_.ExecutablePath.StartsWith($dir, [StringComparison]::OrdinalIgnoreCase) } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
!define ZETTEL_KILL_SERVER_SCRIPT "JABkAGkAcgAgAD0AIAAkAGUAbgB2ADoAWgBFAFQAVABFAEwAXwBTAEUAUgBWAEUAUgBfAEQASQBSAC4AVAByAGkAbQBFAG4AZAAoACcAXAAnACkAIAArACAAJwBcACcACgBHAGUAdAAtAEMAaQBtAEkAbgBzAHQAYQBuAGMAZQAgAFcAaQBuADMAMgBfAFAAcgBvAGMAZQBzAHMAIAB8ACAAVwBoAGUAcgBlAC0ATwBiAGoAZQBjAHQAIAB7ACAAKAAkAF8ALgBOAGEAbQBlACAALQBpAGUAcQAgACcAegBlAHQAdABlAGwALQBzAGUAcgB2AGUAcgAuAGUAeABlACcAIAAtAG8AcgAgACQAXwAuAE4AYQBtAGUAIAAtAGkAZQBxACAAJwB6AGUAdAB0AGUAbAAtAGgAbwBzAHQALgBlAHgAZQAnACkAIAAtAGEAbgBkACAAJABfAC4ARQB4AGUAYwB1AHQAYQBiAGwAZQBQAGEAdABoACAALQBhAG4AZAAgACQAXwAuAEUAeABlAGMAdQB0AGEAYgBsAGUAUABhAHQAaAAuAFMAdABhAHIAdABzAFcAaQB0AGgAKAAkAGQAaQByACwAIABbAFMAdAByAGkAbgBnAEMAbwBtAHAAYQByAGkAcwBvAG4AXQA6ADoATwByAGQAaQBuAGEAbABJAGcAbgBvAHIAZQBDAGEAcwBlACkAIAB9ACAAfAAgAEYAbwByAEUAYQBjAGgALQBPAGIAagBlAGMAdAAgAHsAIABTAHQAbwBwAC0AUAByAG8AYwBlAHMAcwAgAC0ASQBkACAAJABfAC4AUAByAG8AYwBlAHMAcwBJAGQAIAAtAEYAbwByAGMAZQAgAC0ARQByAHIAbwByAEEAYwB0AGkAbwBuACAAUwBpAGwAZQBuAHQAbAB5AEMAbwBuAHQAaQBuAHUAZQAgAH0A"
!macro ZETTEL_KILL_SERVER
  ${If} ${FileExists} "$INSTDIR\server"
    System::Call 'Kernel32::SetEnvironmentVariable(t "ZETTEL_SERVER_DIR", t "$INSTDIR\server")'
    !insertmacro ZETTEL_RUN_HIDDEN '"$WINDIR\System32\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -NonInteractive -EncodedCommand ${ZETTEL_KILL_SERVER_SCRIPT}' ${ZETTEL_QUICK_TIMEOUT_MS}
  ${EndIf}
!macroend

; The check whether the app runs is the template's own (`CheckIfAppIsRunning`, which asks the user to close the app and
; aborts when the user cancels). The template calls it after the hook, when the hook has stopped the server and wiped
; the folders already; a cancel there would leave an app without its resources and its server. Both pre-hooks therefore
; start with it (a second call, later in the template, finds the app closed). tools/test-installer-hooks.nsi has a stub.
!macro NSIS_HOOK_PREINSTALL
  !insertmacro CheckIfAppIsRunning "$INSTDIR\${MAINBINARYNAME}.exe" "${PRODUCTNAME}"

  ; Ask the server to end through its own command, which closes its database; `stop` reads the
  ; folder of the data from `server-setup.json` (NSIS reads no JSON). Only then is it killed.
  ${If} ${FileExists} "$INSTDIR\server\zettel-server.exe"
  ${AndIf} ${FileExists} "$APPDATA\${BUNDLEID}\server-setup.json"
    !insertmacro ZETTEL_RUN_HIDDEN '"$INSTDIR\server\zettel-server.exe" stop --setup-file "$APPDATA\${BUNDLEID}\server-setup.json"' ${ZETTEL_STOP_TIMEOUT_MS}
  ${EndIf}

  ; The sidecar may still run if the app wasn't fully closed, the CLI if a
  ; script is calling it, the server and its zettel-host if one is left; Windows can't delete a running exe.
  nsExec::Exec 'taskkill /F /IM zettel-sidecar.exe'
  nsExec::Exec 'taskkill /F /IM zettel-cli.exe'
  !insertmacro ZETTEL_KILL_SERVER
  Sleep 500

  ; Wipe stale bundled resources so the fresh copies always win.
  RMDir /r "$INSTDIR\sidecar"
  RMDir /r "$INSTDIR\cli"
  RMDir /r "$INSTDIR\jre"
  RMDir /r "$INSTDIR\kosit-validator"
  RMDir /r "$INSTDIR\server"

  ; The task of the server starts it again every minute, so one may have come back between the stop and the
  ; wipe: end it and wipe once more.
  ${If} ${FileExists} "$INSTDIR\server"
    !insertmacro ZETTEL_KILL_SERVER
    Sleep 1000
    RMDir /r "$INSTDIR\server"
  ${EndIf}
!macroend

; The task starts the new server within a minute by itself; this makes it the next second.
!macro NSIS_HOOK_POSTINSTALL
  ${If} ${FileExists} "$INSTDIR\server\zettel-server.exe"
  ${AndIf} ${FileExists} "$APPDATA\${BUNDLEID}\server-setup.json"
    !insertmacro ZETTEL_RUN_HIDDEN '"$INSTDIR\server\zettel-server.exe" start --setup-file "$APPDATA\${BUNDLEID}\server-setup.json"' ${ZETTEL_QUICK_TIMEOUT_MS}
  ${EndIf}
!macroend

; Uninstalling takes the server away: the task and the firewall rule go (one prompt of the User Account
; Control), through the app itself (`zettel.exe --remove-server`, the same steps as "Entfernen" in the settings), and the
; data folder of the server stays. The uninstaller goes on when the removal fails or the prompt is declined, and says what
; is left.
;
; Only a real uninstall does that. The template (tauri-bundler, `installer.nsi`, `PageLeaveReinstall`, label
; `reinst_uninstall`) also runs the old uninstaller when the user installs again over an installed version by hand:
; `"$INSTDIR\uninstall.exe" _?=$INSTDIR`, with `/UPDATE` added only by the updater. With `_?=` NSIS does not copy the
; uninstaller to the temp folder but runs it where it lies, so $EXEDIR is the install folder; a real uninstall (Settings,
; "Programs and Features") starts the file, which copies itself to %TEMP% and runs from there with `_?=` pointing back
; to the install folder, so $EXEDIR is the temp folder. A run in place is part of a reinstall, which puts the files
; back: it keeps the server, its task and its rule, as `/UPDATE` does. `tools/test-installer-hooks.nsi` builds a real
; uninstaller and `windows-setup.yml` runs it in all three ways.
!macro NSIS_HOOK_PREUNINSTALL
  !insertmacro CheckIfAppIsRunning "$INSTDIR\${MAINBINARYNAME}.exe" "${PRODUCTNAME}"

  ${If} $UpdateMode <> 1
  ${AndIf} $EXEDIR != $INSTDIR
    ${If} ${FileExists} "$INSTDIR\${MAINBINARYNAME}.exe"
      Push $0
      ExecWait '"$INSTDIR\${MAINBINARYNAME}.exe" --remove-server' $0
      ${If} $0 <> 0
        MessageBox MB_ICONEXCLAMATION|MB_OK "Der Zettel-Server konnte nicht entfernt werden. Die Aufgabe 'Server ...' im Ordner 'Zettel' der Aufgabenplanung und die Windows-Firewall-Regel 'Zettel Server' bleiben bestehen. Bitte entferne sie dort selbst. Die Daten des Servers sind nicht betroffen." /SD IDOK
      ${EndIf}
      Pop $0
    ${EndIf}
    !insertmacro ZETTEL_KILL_SERVER
    Sleep 500
  ${EndIf}
!macroend
