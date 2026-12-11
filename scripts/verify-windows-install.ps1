param([Parameter(Mandatory)][ValidateSet('fresh','upgrade','upgrade-default','upgrade-interrupted','runfex-upgrade','public-update')][string]$Scenario)
$ErrorActionPreference = 'Stop'
# This script intentionally exercises the production installer identity. Never run it on a host install.
if ($env:GITHUB_ACTIONS -ne 'true' -or $env:RUNNER_ENVIRONMENT -ne 'github-hosted' -or $env:RUNNER_OS -ne 'Windows') {
  throw 'Use only a disposable GitHub-hosted Windows runner.'
}
$profilePath = Join-Path $env:APPDATA 'Meridian'
$key = 'HKCU:\Software\142f0647-14b0-5c03-a7de-b9cdb5cd6a52'
if ((Test-Path -LiteralPath $profilePath) -or (Test-Path -LiteralPath $key) -or (Test-Path -LiteralPath (Join-Path $env:APPDATA 'RunFex'))) {
  throw 'Expected a clean runner with no app install or profile.'
}
$root = Join-Path $env:RUNNER_TEMP "runfex-$Scenario"
$install = Join-Path $root 'AI Command Center'
$exe = Join-Path $install 'Meridian.exe'
New-Item -ItemType Directory -Path $root | Out-Null
$version = (Get-Content 'package.json' -Raw | ConvertFrom-Json).version
if ($Scenario -ne 'public-update') {
  $candidate = (Resolve-Path "dist/RunFex-Setup-$version.exe").Path
}
function Install-Checked([string]$File, [string]$Arguments, [switch]$LearnDefault) {
  $p = Start-Process -FilePath $File -ArgumentList $Arguments -WindowStyle Hidden -PassThru
  if (!$p.WaitForExit(120000)) { throw "Installer did not exit: $File" }
  if ($p.ExitCode -ne 0) { throw "Installer failed ($($p.ExitCode)): $File" }
  $registered = Get-ItemPropertyValue -LiteralPath $key -Name InstallLocation
  if ($LearnDefault) {
    # Take the default install path from the installer registration.
    $prefix = [IO.Path]::GetFullPath($env:LOCALAPPDATA) + [IO.Path]::DirectorySeparatorChar
    if (!([IO.Path]::GetFullPath($registered).StartsWith($prefix, [StringComparison]::OrdinalIgnoreCase))) {
      throw "Default per-user install escaped LOCALAPPDATA: $registered"
    }
    $script:install = $registered
    $script:exe = Join-Path $registered 'Meridian.exe'
  }
  if ($registered -ne $install -or !(Test-Path -LiteralPath $exe)) {
    throw "Installed app did not stay at the expected location: $install (registered $registered)"
  }
}
function Wait-App([string]$Version, [hashtable]$Headers = @{}) {
  $deadline = (Get-Date).AddSeconds(70)
  do {
    try {
      $s = Invoke-RestMethod 'http://127.0.0.1:4317/api/auth/status' -Headers $Headers -TimeoutSec 3
      if ($s.version -eq $Version) { return $s }
    } catch {}
    Start-Sleep -Milliseconds 350
  } until ((Get-Date) -gt $deadline)
  throw "App version $Version did not answer at its loopback endpoint."
}
function Stop-FixtureApp {
  Get-Process -Name 'Meridian' -ErrorAction SilentlyContinue |
    Where-Object { $_.Path -eq $exe } |
    Stop-Process -Force -PassThru | Wait-Process -Timeout 15 -ErrorAction SilentlyContinue
}
try {
  $headers = @{}
  $sourceVersion = '1.33.0'
  if ($Scenario -eq 'fresh') {
    Install-Checked $candidate '/S' -LearnDefault
  } else {
    if ($Scenario -eq 'public-update') {
      $fixtureInstaller = (Resolve-Path 'dist-update-fixture/RunFex-Setup-1.33.0.exe').Path
      Install-Checked $fixtureInstaller '/S' -LearnDefault
      if ((Get-Item -LiteralPath $exe).VersionInfo.ProductName -cne 'RunFex') { throw 'The update fixture must be RunFex.' }
    } elseif ($Scenario -eq 'runfex-upgrade') {
      $sourceVersion = '1.33.1'
      if ([version]$version -le [version]$sourceVersion) { throw 'The RunFex candidate must be newer than the source release.' }
      $previous = Join-Path $root 'RunFex-Setup-1.33.1.exe'
      Invoke-WebRequest 'https://github.com/Ayaan-M-Khan/RunFex/releases/download/v1.33.1/RunFex-Setup-1.33.1.exe' -OutFile $previous
      if ((Get-FileHash $previous -Algorithm SHA256).Hash -ne '5706620925ab0c1b5c36e8f5cf364a787746dfa71facec87bf8d79d689236eba') {
        throw 'The previous RunFex installer hash does not match the recorded GitHub release.'
      }
      Install-Checked $previous '/S' -LearnDefault
    } else {
      $legacy = Join-Path $root 'Meridian-Setup-1.33.0.exe'
      Invoke-WebRequest 'https://github.com/Ayaan-M-Khan/Meridian/releases/download/v1.33.0/Meridian-Setup-1.33.0.exe' -OutFile $legacy
      if ((Get-FileHash $legacy -Algorithm SHA256).Hash -ne 'c855ad6e595431fea0c9b2a58cde680ecdc34b8bf875757b2ecf307d11432f5d') {
        throw 'Legacy installer hash does not match the recorded GitHub release.'
      }
      if ($Scenario -eq 'upgrade-default') {
        Install-Checked $legacy '/S' -LearnDefault
      } else {
        Install-Checked $legacy "/S /D=$install"
      }
    }
    Start-Process -FilePath $exe -ArgumentList '--hidden' -WindowStyle Hidden | Out-Null
    if (!(Wait-App $sourceVersion).setupRequired) { throw 'The source installation unexpectedly has an account.' }
    Stop-FixtureApp
    $db = Join-Path $profilePath 'data\acc.db'
    if (!(Test-Path -LiteralPath $db)) { throw 'Legacy profile database not found.' }
    $fixture = @'
const { createHash } = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');
const db = new DatabaseSync(process.argv[2]);
const token = process.argv[3];
const t = Date.now();
const username = 'runfex-ci-fixture';
const id = db.prepare('INSERT INTO users(username,pass_hash,created_at) VALUES(?,?,?)').run(username,'not-a-login-password',new Date(t).toISOString()).lastInsertRowid;
db.prepare('INSERT INTO sessions(token_hash,user_id,expires_at,created_at,last_seen,user_agent,method,persistent) VALUES(?,?,?,?,?,?,?,?)')
  .run(createHash('sha256').update(token).digest('hex'),id,t+3600000,t,t,'RunFex CI fixture','password',1);
const row = db.prepare("SELECT value FROM settings WHERE key='settings'").get();
const settings = { ...(row ? JSON.parse(row.value) : {}), monthly_ceiling_usd: 123.45, desktop: { check_updates: false } };
db.prepare('INSERT OR REPLACE INTO settings(key,value) VALUES(?,?)').run('settings',JSON.stringify(settings));
db.prepare('INSERT INTO assistant_threads(title,messages,created_at,updated_at) VALUES(?,?,?,?)')
  .run('RunFex CI saved conversation','[]',new Date(t).toISOString(),new Date(t).toISOString());
db.close();
'@
    $fixturePath = Join-Path $root 'seed.cjs'
    Set-Content -LiteralPath $fixturePath -Value $fixture -Encoding utf8
    $token = [guid]::NewGuid().ToString('N')
    node $fixturePath $db $token
    if ($LASTEXITCODE -ne 0) { throw 'Could not seed the disposable legacy profile.' }
    if ($Scenario -eq 'upgrade-interrupted') {
      # As in the app: the old copy is still running when the updater starts the installer. This first attempt is
      # stopped part-way (as a crash, sign-out or power loss would), and must leave the profile untouched.
      Start-Process -FilePath $exe -ArgumentList '--hidden' -WindowStyle Hidden | Out-Null
      Wait-App '1.33.0' @{ Cookie = "acc_session=$token" } | Out-Null
      $first = Start-Process -FilePath $candidate -ArgumentList '/S --updated --force-run' -WindowStyle Hidden -PassThru
      Start-Sleep -Seconds 4
      if ($first.HasExited) { Write-Host "First attempt already finished ($($first.ExitCode)); the retry still has to succeed." }
      else { taskkill /PID $first.Id /T /F | Out-Null; Write-Host 'Stopped the first installer attempt part-way.' }
      Stop-FixtureApp
      foreach ($f in @($db, (Join-Path $profilePath 'Local Storage'))) {
        if (!(Test-Path -LiteralPath $f)) { throw "An interrupted update removed profile data: $f" }
      }
    }
    $headers = @{ Cookie = "acc_session=$token"; 'X-Acc-Request' = '1' }
    if ($Scenario -eq 'public-update') {
      Start-Process -FilePath $exe -ArgumentList '--hidden' -WindowStyle Hidden | Out-Null
      $null = Wait-App '1.33.0' $headers
      $update = Invoke-RestMethod 'http://127.0.0.1:4317/api/update/check' -Method Post -Headers $headers -TimeoutSec 40
      if (!$update.available -or !$update.can_install) { throw 'The installed RunFex fixture could not find a verified public update.' }
      $started = Invoke-RestMethod 'http://127.0.0.1:4317/api/update/install' -Method Post -Headers $headers -TimeoutSec 180
      if (!$started.ok -or $started.version -ne $update.latest) { throw 'RunFex did not confirm that Setup started.' }
      $version = $started.version
      Write-Host "RunFex confirmed Setup launch for $version; waiting for automatic relaunch."
    } else {
      if ($Scenario -eq 'runfex-upgrade') {
        Start-Process -FilePath $exe -ArgumentList '--hidden' -WindowStyle Hidden | Out-Null
        $null = Wait-App $sourceVersion $headers
      }
      # The installer must relaunch without a separate manual app start.
      Install-Checked $candidate '/S --updated --force-run'
    }
    $user = (Wait-App $version $headers).user
    if ($user.username -ne 'runfex-ci-fixture') { throw 'The existing login session did not survive.' }
    $state = Invoke-RestMethod 'http://127.0.0.1:4317/api/state' -Headers $headers
    if ($state.settings.monthly_ceiling_usd -ne 123.45) { throw 'The existing settings did not survive.' }
    $threads = Invoke-RestMethod 'http://127.0.0.1:4317/api/assistant/threads' -Headers $headers
    if (-not ($threads | Where-Object { $_.title -eq 'RunFex CI saved conversation' })) { throw 'The saved conversation did not survive.' }
    # Electron can create a bootstrap directory before main.js runs. Do not mistake
    # crash reports or empty folders for a second persisted data/session profile.
    $alternate = Join-Path $env:APPDATA 'RunFex'
    if (Test-Path -LiteralPath $alternate) {
      $paths = @(Get-ChildItem -LiteralPath $alternate -File -Recurse -Force |
        ForEach-Object { [IO.Path]::GetRelativePath($alternate, $_.FullName) })
      Write-Host ("Alternate startup files: " + ($paths -join ', '))
      foreach ($relative in $paths) {
        if ($relative -match '(^|[\\/])(acc\.db(?:-wal|-shm)?|Cookies(?:-journal)?|Local Storage|Session Storage)([\\/]|$)') {
          throw "Upgrade wrote user or browser-session data under the new name: $relative"
        }
      }
    }
    $legacySession = Join-Path $profilePath 'Local Storage'
    if (!(Test-Path -LiteralPath $legacySession -PathType Container)) { throw 'Legacy Chromium session storage not found.' }
  }
  if ((Get-Item -LiteralPath $exe).VersionInfo.ProductName -cne 'RunFex') { throw 'Executable metadata is not RunFex.' }
  $locations = @([Environment]::GetFolderPath('Desktop'), (Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu\Programs'))
  $wsh = New-Object -ComObject WScript.Shell
  foreach ($location in $locations) {
    $link = Join-Path $location 'RunFex.lnk'
    if (!(Test-Path -LiteralPath $link) -or $wsh.CreateShortcut($link).TargetPath -ne $exe) { throw "Invalid RunFex shortcut: $link" }
    $old = Join-Path $location 'Meridian.lnk'
    if ((Test-Path -LiteralPath $old) -and $wsh.CreateShortcut($old).TargetPath -ne $exe) {
      throw "Legacy shortcut targets a different installation: $old"
    }
    Stop-FixtureApp
    Start-Process -FilePath $link -WindowStyle Hidden | Out-Null
    $status = Wait-App $version $headers
    if ($Scenario -eq 'fresh') {
      if (!$status.setupRequired) { throw "First-run setup was missing after launching $link" }
    } elseif ($status.user.username -ne 'runfex-ci-fixture') {
      throw "The existing login session did not survive launching $link"
    }
    Write-Host "Verified RunFex launch and account state from $link"
  }
  if ($Scenario -eq 'fresh') {
    node scripts/verify-published-update.mjs
    if ($LASTEXITCODE -ne 0) { throw 'The RunFex updater could not verify the published download.' }
  }
  Write-Host "RunFex $Scenario install, live endpoint, executable metadata and shortcut launches passed."
} finally {
  Stop-FixtureApp
}
