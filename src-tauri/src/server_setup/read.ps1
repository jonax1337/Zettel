# What is set up, read without elevation; the answer is the JSON of $facts as base64 of its UTF-8, so
# that no console code page can change a name.
$ProgressPreference = 'SilentlyContinue'
$task = Get-OurTask
$rule = Get-NetFirewallRule -Name $RuleName -ErrorAction SilentlyContinue
$facts = [ordered]@{ task = $null; rule = $null; profiles = @() }
if ($task) {
  $facts.task = [ordered]@{ state = [string]$task.State; triggers = @($task.Triggers | ForEach-Object { $_.CimClass.CimClassName }); actions = @($task.Actions | ForEach-Object { [string]$_.Execute }); arguments = @($task.Actions | ForEach-Object { [string]$_.Arguments }); userId = [string](Get-SidOf $task.Principal.UserId) }
}
if ($rule) {
  $program = $rule | Get-NetFirewallApplicationFilter
  $port = $rule | Get-NetFirewallPortFilter
  $facts.rule = [ordered]@{ enabled = [string]$rule.Enabled; profile = [string]$rule.Profile; program = [string]$program.Program; localPort = [string]$port.LocalPort }
}
$facts.profiles = @(Get-NetConnectionProfile -ErrorAction SilentlyContinue | ForEach-Object { [ordered]@{ index = [int]$_.InterfaceIndex; category = [string]$_.NetworkCategory } })
[Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes(($facts | ConvertTo-Json -Depth 4 -Compress)))
