# Guarded stand-in PowerShell profile for shell-refresh check.
# Only active when QA_SHELL_CTRL points to an existing JSON control file.
$ctrlPath = $env:QA_SHELL_CTRL
if ($ctrlPath -and (Test-Path -LiteralPath $ctrlPath)) {
  try {
    $ctrl = Get-Content -LiteralPath $ctrlPath -Raw | ConvertFrom-Json
    $cmdLine = [Environment]::CommandLine
    $probeKind = 'other'
    if ($cmdLine -like '*__ORCA_LOGIN_SHELL_ENV_START__*') {
      $probeKind = 'env'
    } elseif ($cmdLine -like '*__ORCA_SHELL_PATH__*') {
      $probeKind = 'path'
    }
    $seq = 0
    if ($probeKind -eq 'env' -and $ctrl.seqFile) {
      $prev = 0
      if (Test-Path -LiteralPath $ctrl.seqFile) {
        $raw = (Get-Content -LiteralPath $ctrl.seqFile -Raw).Trim()
        if ($raw -match '^\d+$') { $prev = [int]$raw }
      }
      $seq = $prev + 1
      Set-Content -LiteralPath $ctrl.seqFile -Value $seq -NoNewline
    }
    if ($ctrl.mode -eq 'extra-path' -and $ctrl.extraPath) {
      $env:Path = "$($ctrl.extraPath);$($env:Path)"
    }
    if ($ctrl.mode -eq 'new-prog' -and $ctrl.newProgBin) {
      $env:Path = "$($ctrl.newProgBin);$($env:Path)"
    }
    if ($ctrl.logFile) {
      $t = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
      $line = "{`"t`":$t,`"pid`":$PID,`"seq`":$seq,`"probe`":`"$probeKind`",`"mode`":`"$($ctrl.mode)`"}"
      Add-Content -LiteralPath $ctrl.logFile -Value $line
    }
    if ($probeKind -eq 'env' -and $ctrl.delayMs -and [int]$ctrl.delayMs -gt 0) {
      Start-Sleep -Milliseconds ([int]$ctrl.delayMs)
    }
    if ($probeKind -eq 'env' -and $ctrl.doneFile) {
      Set-Content -LiteralPath $ctrl.doneFile -Value $PID -NoNewline
    }
  } catch {
    # Never fail shell startup on harness error.
  }
}
