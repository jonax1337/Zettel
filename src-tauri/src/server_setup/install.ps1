# The elevated step of the setup: the firewall rule, the task, and its start. $Step names what failed;
# it is the exit code, and the only thing the app learns of an elevated run.

# One argument of the task's command line, quoted by the rules the server's C runtime reads it with: backslashes right before the closing quote are doubled, so that a folder at the root of a drive ("C:\") does not escape it.
function Quote-Argument([string]$Value) { '"' + ($Value -replace '(\\+)$', '$1$1') + '"' }
$Step = 20
$Checked = $false
try {
  $Step = 25
  Assert-OurTask
  $Step = 26
  Assert-OurRule
  $Checked = $true
  $Step = 21
  Remove-Setup
  $Step = 22
  New-NetFirewallRule -Name $RuleName -DisplayName $RuleDisplayName -Direction Inbound -Action Allow -Protocol TCP -LocalPort $Port -Profile Private -Program $Exe | Out-Null
  $Step = 23
  # S4U (no stored password, runs at boot without anyone logged on) is only for the account that registers
  # the task: Windows refuses it for another one (spike S6). Whoever else confirms the prompt gets a task that
  # starts when the user logs on.
  $own = [Security.Principal.WindowsIdentity]::GetCurrent().User.Value -eq $Sid
  if ($own) {
    $start = New-ScheduledTaskTrigger -AtStartup
    $logon = 'S4U'
  } else {
    $start = New-ScheduledTaskTrigger -AtLogOn -User $Sid
    $logon = 'Interactive'
  }
  # RestartCount does not start a server that ended again (S6); a trigger that repeats every minute does.
  $restart = New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(-1) -RepetitionInterval (New-TimeSpan -Minutes 1)
  # The server is in server\ below the folder of the app, whose sidecar, JRE and validator zettel-host needs (--resources); a task
  # has no console, so the log goes to a file in the private state folder of the data folder.
  $resources = Split-Path -Parent (Split-Path -Parent $Exe)
  $log = Join-Path (Join-Path $Data 'state') 'server.log'
  $action = New-ScheduledTaskAction -Execute $Exe -Argument ('serve --data {0} --port {1} --resources {2} --log-file {3}' -f (Quote-Argument $Data), $Port, (Quote-Argument $resources), (Quote-Argument $log)) -WorkingDirectory (Split-Path -Parent $Exe)
  $principal = New-ScheduledTaskPrincipal -UserId $Sid -LogonType $logon -RunLevel Limited
  $settings = New-ScheduledTaskSettingsSet -ExecutionTimeLimit ([TimeSpan]::Zero) -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable -MultipleInstances IgnoreNew
  Register-ScheduledTask -TaskPath $TaskPath -TaskName $TaskName -Action $action -Trigger @($start, $restart) -Principal $principal -Settings $settings | Out-Null
  $Step = 24
  Start-ScheduledTask -TaskPath $TaskPath -TaskName $TaskName
} catch {
  Write-Output ('Schritt {0}: {1}' -f $Step, $_.Exception.Message)
  # The checks passed, so whatever is there under our names is ours or was made by this run: take it back, so that
  # a failure leaves no rule that opens the port and no task that starts a server nobody asked for.
  if ($Checked) {
    try { Remove-Setup } catch { Write-Output ('Aufräumen: {0}' -f $_.Exception.Message) }
  }
  exit $Step
}
exit 0
