# Task 3.18.5. Runs on the REAL Windows PC (not in Codespaces). It only READS and writes ONE report file. It never starts the app, never asks a
# question (nothing can hang), never uses the network, never reads a secret value and never changes anything on the PC.
# Use:  powershell -NoProfile -ExecutionPolicy Bypass -File scripts\windows-pc-check.ps1 -Exe "C:\path\sis-windows-app.exe"
# Run it twice: once BEFORE the first start of the app (-Stage before) and once AFTER you set up the owner and signed in (-Stage after).
param(
  [string]$Exe = "",
  [ValidateSet("before", "after")][string]$Stage = "after",
  [string]$Out = ""
)
$ErrorActionPreference = "Continue"
$ProgressPreference = "SilentlyContinue"
if ($Out -eq "") { $Out = Join-Path (Get-Location).Path ("sis-pc-report-" + $Stage + ".json") }
# The report holds no path and no user name: only the names of our own credential entries, hashes and yes/no answers.

# 1) the system
$os = Get-CimInstance Win32_OperatingSystem
$system = [ordered]@{
  caption      = [string]$os.Caption
  version      = [string]$os.Version
  build        = [string]$os.BuildNumber
  architecture = [string]$os.OSArchitecture
  productType  = [int]$os.ProductType   # 1 = a PC (workstation), 2 or 3 = a server or a domain controller
  language     = [string](Get-Culture).Name
}

# 2) WebView2 runtime (the three places the installer writes its version)
$webview2 = $null
$guid = "{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}"
foreach ($key in @(
  "HKLM:\SOFTWARE\WOW6432Node\Microsoft\EdgeUpdate\Clients\$guid",
  "HKLM:\SOFTWARE\Microsoft\EdgeUpdate\Clients\$guid",
  "HKCU:\Software\Microsoft\EdgeUpdate\Clients\$guid")) {
  try {
    $item = Get-ItemProperty -Path $key -ErrorAction Stop
    if ($item.pv) { $webview2 = [string]$item.pv; break }
  } catch { }
}

# 3) the program file
$exeInfo = [ordered]@{ found = $false }
if ($Exe -ne "" -and (Test-Path -LiteralPath $Exe -PathType Leaf)) {
  $f = Get-Item -LiteralPath $Exe
  $sig = Get-AuthenticodeSignature -LiteralPath $Exe
  $mark = $false
  try { $null = Get-Content -LiteralPath $Exe -Stream Zone.Identifier -ErrorAction Stop; $mark = $true } catch { }
  $exeInfo = [ordered]@{
    found           = $true
    name            = $f.Name
    bytes           = [int64]$f.Length
    sha256          = (Get-FileHash -LiteralPath $Exe -Algorithm SHA256).Hash.ToLowerInvariant()
    signature       = [string]$sig.Status          # NotSigned is expected until task 12.6
    downloadedMark  = $mark                        # true: Windows saw it come from the internet, so SmartScreen may warn
  }
}

# 4) the database file in the app data folder (Tauri: %APPDATA%\<identifier>)
$folder = Join-Path $env:APPDATA "com.sispharma.windows"
$database = [ordered]@{ folderExists = (Test-Path -LiteralPath $folder -PathType Container); fileExists = $false }
$dbPath = Join-Path $folder "sis-pharma.db"
function Scan-Plain([string]$path) {
  # Reads at most 64 MB in blocks. Returns the readable markers found. A SQLCipher file has none.
  $markers = @("SQLite format 3", "CREATE TABLE", "sis_users", "audit_events")
  $found = New-Object System.Collections.Generic.List[string]
  $stream = $null
  try {
    $stream = [System.IO.File]::Open($path, [System.IO.FileMode]::Open, [System.IO.FileAccess]::Read, [System.IO.FileShare]::ReadWrite)
    $buffer = New-Object byte[] 1048576
    $total = 0
    $tail = ""
    while ($total -lt 67108864) {
      $n = $stream.Read($buffer, 0, $buffer.Length)
      if ($n -le 0) { break }
      $total += $n
      $text = $tail + [System.Text.Encoding]::GetEncoding(28591).GetString($buffer, 0, $n)
      foreach ($m in $markers) { if ($text.Contains($m) -and -not $found.Contains($m)) { $found.Add($m) } }
      $tail = if ($text.Length -gt 32) { $text.Substring($text.Length - 32) } else { $text }
    }
  } finally { if ($stream) { $stream.Dispose() } }
  return ,$found.ToArray()
}
if (Test-Path -LiteralPath $dbPath -PathType Leaf) {
  $database.fileExists = $true
  $database.bytes = [int64](Get-Item -LiteralPath $dbPath).Length
  try {
    $stream = [System.IO.File]::Open($dbPath, [System.IO.FileMode]::Open, [System.IO.FileAccess]::Read, [System.IO.FileShare]::ReadWrite)
    $head = New-Object byte[] 16
    $read = $stream.Read($head, 0, 16)
    $stream.Dispose()
    $database.plainSqliteHeader = ($read -eq 16 -and [System.Text.Encoding]::ASCII.GetString($head, 0, 15) -eq "SQLite format 3")
    $database.readableMarkers = @(Scan-Plain $dbPath)
  } catch { $database.readError = "read_failed" }
  foreach ($side in @("sis-pharma.db-wal", "sis-pharma.db-journal")) {
    $p = Join-Path $folder $side
    if (Test-Path -LiteralPath $p -PathType Leaf) {
      try { $database[$side] = @(Scan-Plain $p) } catch { $database[$side] = "read_failed" }
    }
  }
}

# 5) Credential Manager: only the NAMES of our own entries (cmdkey never shows a value; nothing here reads one).
#    The match does not depend on the words cmdkey prints around the name, because they are translated on an Arabic Windows.
$names = @()
try {
  $lines = & cmdkey.exe /list 2>$null
  foreach ($line in $lines) {
    $text = [string]$line
    if ($text -match "(database-key-v1|secret-v1\.[^\s]+?)\.SIS PHARMA") { $names += $Matches[1] }
    elseif ($text -match "SIS PHARMA\.(database-key-v1|secret-v1\.[^\s]+)") { $names += $Matches[1] }
  }
} catch { }
$names = @($names | Select-Object -Unique)
$credentials = [ordered]@{
  names       = $names
  databaseKey = ($names -contains "database-key-v1")
  secrets     = @($names | Where-Object { $_ -like "secret-v1.*" })
}

$report = [ordered]@{
  tool       = "windows-pc-check"
  version    = 1
  stage      = $Stage
  takenAt    = (Get-Date).ToUniversalTime().ToString("yyyy-MM-dd'T'HH:mm:ss'Z'")
  system     = $system
  webview2   = $webview2
  exe        = $exeInfo
  database   = $database
  credential = $credentials
}
$json = $report | ConvertTo-Json -Depth 6
[System.IO.File]::WriteAllText($Out, $json, (New-Object System.Text.UTF8Encoding($false)))

Write-Host ""
Write-Host "System     : $($system.caption) ($($system.version)), product type $($system.productType)"
Write-Host "WebView2   : $(if ($webview2) { $webview2 } else { 'NOT FOUND' })"
Write-Host "Program    : $(if ($exeInfo.found) { $exeInfo.name + ', signature ' + $exeInfo.signature + ', downloaded mark ' + $exeInfo.downloadedMark } else { 'not given (use -Exe)' })"
Write-Host "Database   : $(if ($database.fileExists) { 'file found, plain SQLite header: ' + $database.plainSqliteHeader } else { 'no file yet' })"
Write-Host "Credentials: database key $($credentials.databaseKey), secrets $($credentials.secrets.Count)"
Write-Host "Report     : $Out"
Write-Host "Copy this file to Codespaces and run scripts/verify-windows-pc-report.mjs on it."
