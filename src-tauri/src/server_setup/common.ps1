# Start of every elevated command of the server setup (src/server_setup/script.rs puts a header with the
# values in front of it, see task.ps1 for the names).
$ErrorActionPreference = 'Stop'
# A progress bar of a cmdlet would be written as XML to the error output of a process without a console.
$ProgressPreference = 'SilentlyContinue'
# Cmdlets load their modules by this path; the user's own Documents folder, which is on it by default, is not for an elevated command.
$env:PSModulePath = [IO.Path]::Combine($PSHOME, 'Modules')
