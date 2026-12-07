; CI helper of .github/workflows/windows-setup.yml (plan 6.6): runs the macros of src-tauri/installer-hooks.nsh
; the way the installer of the app does, against a server that was set up with the assistant. Not part of any
; installer. Compile (the paths are absolute):
;   makensis /DSTEP=update /DHOOKS=<installer-hooks.nsh> /DNEW_APP_DIR=<folder> /DOUT=<exe> tools\test-installer-hooks.nsi
;   makensis /DSTEP=uninstall /DHOOKS=<installer-hooks.nsh> /DOUT=<exe> tools\test-installer-hooks.nsi
; `update` is what an update does: pre-install hook, the files of the next version (the folder NEW_APP_DIR is copied
; into the folder of the app), post-install hook. Run: <exe> /S /D=<folder of the installed app>.
; `uninstall` writes a real uninstaller, <folder of the installed app>\uninstall.exe, which runs the pre-uninstall hook:
;   uninstall.exe /S _?=<folder>           in place, as the template does it when the user installs over an installed version
;   uninstall.exe /S /UPDATE _?=<folder>   the same with the `/UPDATE` of the updater
;   uninstall.exe /S                       a real uninstall: the file copies itself to %TEMP% and returns at once
; CheckIfAppIsRunning is the template's macro (it needs a plug-in of Tauri): here a file in %TEMP% stands for a running app
; that the user does not close, and the macro aborts then, as the template's does when the user cancels.
Unicode true
!include "LogicLib.nsh"
!include "FileFunc.nsh"

!define BUNDLEID "digital.laux.zettel"
!define MAINBINARYNAME "zettel"
!define PRODUCTNAME "Zettel"

Var UpdateMode

!macro CheckIfAppIsRunning executablePath productName
  ${If} ${FileExists} "$TEMP\zettel-hook-test-app-running"
    Abort
  ${EndIf}
!macroend

!include "${HOOKS}"

Name "Zettel installer hooks"
OutFile "${OUT}"
RequestExecutionLevel user
SilentInstall silent
SilentUnInstall silent
; Nothing to gain from compressing a few hundred megabytes of test files.
SetCompress off
InstallDir "$TEMP\zettel-hook-test"

!insertmacro un.GetOptions

Function un.onInit
  StrCpy $UpdateMode 0
  ${un.GetOptions} $CMDLINE "/UPDATE" $UpdateMode
  ${IfNot} ${Errors}
    StrCpy $UpdateMode 1
  ${EndIf}
FunctionEnd

Section
!if "${STEP}" == "update"
  StrCpy $UpdateMode 0
  !insertmacro NSIS_HOOK_PREINSTALL
  SetOutPath "$INSTDIR"
  File /r "${NEW_APP_DIR}\*.*"
  !insertmacro NSIS_HOOK_POSTINSTALL
!else if "${STEP}" == "uninstall"
  WriteUninstaller "$INSTDIR\uninstall.exe"
!else
  !error "STEP is update or uninstall"
!endif
SectionEnd

Section Uninstall
  !insertmacro NSIS_HOOK_PREUNINSTALL
SectionEnd
