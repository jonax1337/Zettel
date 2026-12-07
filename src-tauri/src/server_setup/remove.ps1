# The elevated step of the removal: the task (and with it the running server), then the firewall rule,
# each when it is ours.
$Step = 30
try {
  $Step = 25
  Assert-OurTask
  $Step = 30
  Remove-Setup
} catch {
  Write-Output ('Schritt {0}: {1}' -f $Step, $_.Exception.Message)
  exit $Step
}
exit 0
