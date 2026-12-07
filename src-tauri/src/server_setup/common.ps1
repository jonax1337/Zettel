# Start of every command of the server setup (src/server_setup/script.rs puts a header with the
# values in front of it: $TaskName, $RuleName, and for the install also $Port, $Sid, $Exe, $Data).
$ErrorActionPreference = 'Stop'
# A progress bar of a cmdlet would be written as XML to the error output of a process without a console.
$ProgressPreference = 'SilentlyContinue'
# Cmdlets load their modules by this path; the user's own Documents folder, which is on it by default, is not for an elevated command.
$env:PSModulePath = [IO.Path]::Combine($PSHOME, 'Modules')

# The task goes first and is disabled before it is stopped: the trigger that repeats every minute would start the server again.
function Remove-Setup {
  if (Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue) {
    Disable-ScheduledTask -TaskName $TaskName | Out-Null
    Stop-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
    Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false
  }
  Get-NetFirewallRule -Name $RuleName -ErrorAction SilentlyContinue | Remove-NetFirewallRule
}
