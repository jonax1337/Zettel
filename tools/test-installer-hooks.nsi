; CI helper of .github/workflows/windows-setup.yml (plan 6.6): runs the macros of src-tauri/installer-hooks.nsh
; the way the installer of the app does, against a server that was set up with the assistant. Not part of any
; installer. Compile (the paths are absolute):
;   makensis /DSTEP=update /DUPDATE_MODE=0 /DHOOKS=<installer-hooks.nsh> /DNEW_APP_DIR=<folder> /DOUT=<exe> tools\test-installer-hooks.nsi
;   makensis /DSTEP=uninstall /DUPDATE_MODE=0|1 /DHOOKS=<installer-hooks.nsh> /DOUT=<exe> tools\test-installer-hooks.nsi
; Run: <exe> /S /D=<folder of the installed app>. `update` is what an update does between the
; pre-install and the post-install hook (the files of the next version, here the folder NEW_APP_DIR, are copied
; into the folder of the app), `uninstall` the pre-uninstall hook; UPDATE_MODE is the `/UPDATE` of the updater.
Unicode true
!include "LogicLib.nsh"

!define BUNDLEID "digital.laux.zettel"
!define MAINBINARYNAME "zettel"
!include "${HOOKS}"

Name "Zettel installer hooks"
OutFile "${OUT}"
RequestExecutionLevel user
SilentInstall silent
; Nothing to gain from compressing a few hundred megabytes of test files.
SetCompress off
InstallDir "$TEMP\zettel-hook-test"

Var UpdateMode

Section
  StrCpy $UpdateMode "${UPDATE_MODE}"
!if "${STEP}" == "update"
  !insertmacro NSIS_HOOK_PREINSTALL
  SetOutPath "$INSTDIR"
  File /r "${NEW_APP_DIR}\*.*"
  !insertmacro NSIS_HOOK_POSTINSTALL
!else if "${STEP}" == "uninstall"
  !insertmacro NSIS_HOOK_PREUNINSTALL
!else
  !error "STEP is update or uninstall"
!endif
SectionEnd
