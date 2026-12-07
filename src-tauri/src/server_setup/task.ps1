# The task and the rule this app made for this user, found by their own folder and names: the task by
# $TaskPath and $TaskName (the name carries the SID), the rule by $RuleName. Never by a pattern, and
# nothing else is ever changed: a task or a rule someone else made, also one of an older name, stays.

# The SID of an account, or the text itself when it already is one.
function Get-SidOf([string]$Account) {
  try { (New-Object Security.Principal.SecurityIdentifier $Account).Value } catch {
    try { (New-Object Security.Principal.NTAccount $Account).Translate([Security.Principal.SecurityIdentifier]).Value } catch { $Account }
  }
}

function Get-OurTask { Get-ScheduledTask -TaskPath $TaskPath -TaskName $TaskName -ErrorAction SilentlyContinue }

# Whether a task is the one this app made: one action, the server of this installation, this user.
function Test-OurTask($Task) {
  $actions = @($Task.Actions)
  ($actions.Count -eq 1) -and ($actions[0].Execute -eq $Exe) -and ((Get-SidOf $Task.Principal.UserId) -eq $Sid)
}

# Stops before anything is changed when the task at the place of ours is not ours.
function Assert-OurTask {
  $task = Get-OurTask
  if ($task -and -not (Test-OurTask $task)) { throw 'The task at this place does not start the server of this Zettel.' }
}

# The task goes first and is disabled before it is stopped: the trigger that repeats every minute would start the server again.
function Remove-Setup {
  if (Get-OurTask) {
    Disable-ScheduledTask -TaskPath $TaskPath -TaskName $TaskName | Out-Null
    Stop-ScheduledTask -TaskPath $TaskPath -TaskName $TaskName -ErrorAction SilentlyContinue
    Unregister-ScheduledTask -TaskPath $TaskPath -TaskName $TaskName -Confirm:$false
  }
  Get-NetFirewallRule -Name $RuleName -ErrorAction SilentlyContinue | Remove-NetFirewallRule
}
