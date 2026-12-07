# The task and the rule this app made for this user, found by their own folder and names: the task by
# $TaskPath and $TaskName (the name carries the SID), the rule by $RuleName. Never by a pattern, and
# nothing else is ever changed: a task or a rule someone else made, also one of an older name, stays.
# Both are ours when they start $ExeName (zettel-server.exe, in whatever folder: an app that was installed
# again elsewhere owns what the one before it made) and, for the task, run as $Sid.

# The SID of an account, or the text itself when it already is one.
function Get-SidOf([string]$Account) {
  try { (New-Object Security.Principal.SecurityIdentifier $Account).Value } catch {
    try { (New-Object Security.Principal.NTAccount $Account).Translate([Security.Principal.SecurityIdentifier]).Value } catch { $Account }
  }
}

# Whether a program (a path as the Task Scheduler or the firewall reports it) is the server, by its file name.
function Test-ServerProgram([string]$Program) {
  $name = $Program.Substring($Program.LastIndexOfAny([char[]]@('\', '/')) + 1)
  [string]::Equals($name, $ExeName, [StringComparison]::OrdinalIgnoreCase)
}

function Get-OurRule { Get-NetFirewallRule -Name $RuleName -ErrorAction SilentlyContinue }

# Whether a rule is the one this app made: its program is the server.
function Test-OurRule($Rule) { Test-ServerProgram ([string]($Rule | Get-NetFirewallApplicationFilter).Program) }

function Get-OurTask { Get-ScheduledTask -TaskPath $TaskPath -TaskName $TaskName -ErrorAction SilentlyContinue }

# Whether a task is the one this app made: one action, the server, this user.
function Test-OurTask($Task) {
  $actions = @($Task.Actions)
  ($actions.Count -eq 1) -and (Test-ServerProgram ([string]$actions[0].Execute)) -and ((Get-SidOf $Task.Principal.UserId) -eq $Sid)
}

# Stops before anything is changed when the task at the place of ours is not ours.
function Assert-OurTask {
  $task = Get-OurTask
  if ($task -and -not (Test-OurTask $task)) { throw 'The task at this place does not start the server.' }
}

# Stops before anything is changed when the rule under the name of ours is not ours.
function Assert-OurRule {
  $rule = Get-OurRule
  if ($rule -and -not (Test-OurRule $rule)) { throw 'The firewall rule under this name is not the one of the server.' }
}

# The task goes first and is disabled before it is stopped: the trigger that repeats every minute would start the server again.
# A rule under our name for another program stays, as a task that is not ours does.
function Remove-Setup {
  if (Get-OurTask) {
    Disable-ScheduledTask -TaskPath $TaskPath -TaskName $TaskName | Out-Null
    Stop-ScheduledTask -TaskPath $TaskPath -TaskName $TaskName -ErrorAction SilentlyContinue
    Unregister-ScheduledTask -TaskPath $TaskPath -TaskName $TaskName -Confirm:$false
  }
  $rule = Get-OurRule
  if ($rule -and (Test-OurRule $rule)) { $rule | Remove-NetFirewallRule }
}
