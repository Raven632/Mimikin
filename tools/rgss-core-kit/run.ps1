# Сборка ядра mkxp-z для браузера на этом ПК через Docker Desktop. Запуск — start.cmd.
# Цели — по очереди в одном запуске: сборка 3 (jspi: сборка 2 + ожидание файлов игры без остановки страницы, JSPI) и
# сборка 2 (unthreaded: без потоков, без OpenAL и сети). Скачивание и этап 1 (Ruby) — общие, идут один раз.
# Результат — в out\jspi\ и out\unthreaded\. Готовые шаги прошлого запуска берутся готовыми, если их тома живы.
# Набор v2 (06.12, после проверки безопасности — Безопасность.md, раздел 5):
#  - раннер (контейнер docker:cli с docker.sock) тома не монтирует и файлов сборки не трогает: он только запускает
#    внутренние контейнеры. Вся работа с файлами — в них, без сокета; компиляция — без сети (kit/runner.sh);
#  - образы — по digest, коммиты, архивы, колёса pip и пакеты Ubuntu закреплены (kit/pins.txt, kit/files.sha256 ...);
#  - результат приходит одним tar из обычных файлов, и этот скрипт распаковывает его сам: ссылки, пути с ..
#    и пути от корня не принимает.
# Повторный запуск продолжает с места остановки (метки готовых шагов лежат в томах Docker mkxpz-*).
# Файл в UTF-8 с BOM: без BOM Windows PowerShell 5.1 читает кириллицу как ANSI.

# 'Stop' в Windows PowerShell 5.1 роняет скрипт, как только docker напишет что-то в stderr
$ErrorActionPreference = 'Continue'
try { [Console]::OutputEncoding = [System.Text.Encoding]::UTF8 } catch { }
try { $Host.UI.RawUI.WindowTitle = 'Сборка mkxp-z' } catch { }

$Prefix      = 'mkxpz'
$Runner      = "$Prefix-runner"
$RunnerImage = 'docker@sha256:4e60c31615e83523afbb59773b25d055c0da9edcd5f80a4c6a6eebad49de1a25'   # docker:cli 29.10.1
$Targets     = @('jspi', 'unthreaded')   # сборка 3 и сборка 2 (kit/runner.sh); собрать одну — оставить одно имя
$TargetName  = @{ 'jspi' = 'Сборка 3'; 'unthreaded' = 'Сборка 2'; 'threaded' = 'Сборка threaded' }
$Helper      = 'mimikin-helper'
$MinDesktop  = [version]'4.44.3'   # раньше любой контейнер мог управлять Docker без сокета (CVE-2025-9074)
$KitTmp      = Join-Path $env:TEMP 'mkxpz-kit'
$OutTmp      = Join-Path $env:TEMP 'mkxpz-out'
$HelperFlag  = Join-Path $env:TEMP 'mkxpz-helper-stopped.txt'
$Out         = Join-Path $PSScriptRoot 'out'
$Volumes     = "$Prefix-fetch $Prefix-stage1" + (($Targets | ForEach-Object { " $Prefix-core-$_ $Prefix-front-$_" }) -join '')
$StopCmd     = "docker rm -f $Runner $Prefix-fetch-apt $Prefix-fetch $Prefix-stage1 $Prefix-core $Prefix-frontend $Prefix-check $Prefix-pack"
$Clock       = [Diagnostics.Stopwatch]::StartNew()

function Say([string]$Text, [string]$Color = 'Gray') { Write-Host $Text -ForegroundColor $Color }

# помощника разбора включаем обратно, только если его остановил этот набор
function Restore-Helper {
  if (Test-Path -LiteralPath $HelperFlag) {
    & docker start $Helper 2>$null | Out-Null
    if ($LASTEXITCODE -eq 0) { Say "Помощник $Helper снова запущен." Green }
    else { Say "Не получилось запустить помощника. Запусти сам: docker start $Helper" Yellow }
    Remove-Item -LiteralPath $HelperFlag -Force -ErrorAction SilentlyContinue
  }
}

function Finish([int]$Code) {
  Write-Host ''
  Read-Host 'Нажми Enter, чтобы закрыть окно' | Out-Null
  exit $Code   # 10 — готово, 11 — нет: по ним start.cmd понимает, что пауза уже была
}

function Get-StateTime([string]$Name, [string]$Field) {
  # Docker пишет время с наносекундами, а .NET понимает не больше 7 знаков дроби
  $s = & docker inspect -f "{{.State.$Field}}" $Name 2>$null
  try { return [DateTimeOffset]::Parse(("$s" -replace '(\.\d{7})\d+', '$1'), [Globalization.CultureInfo]::InvariantCulture) }
  catch { return $null }
}

# --- распаковка результата: только обычные файлы и папки (ustar), без ссылок, без .. и без путей от корня ---
function Read-Block($Stream, [byte[]]$Buffer, [int]$Count) {
  $got = 0
  while ($got -lt $Count) {
    $n = $Stream.Read($Buffer, $got, $Count - $got)
    if ($n -le 0) { break }
    $got += $n
  }
  return $got
}

function Get-TarString([byte[]]$B, [int]$Off, [int]$Len) {
  $end = $Off
  while ($end -lt ($Off + $Len) -and $B[$end] -ne 0) { $end++ }
  return [Text.Encoding]::ASCII.GetString($B, $Off, $end - $Off)
}

function Get-TarOctal([byte[]]$B, [int]$Off, [int]$Len) {
  if ($B[$Off] -band 0x80) { throw 'в архиве слишком большой файл' }
  $s = (Get-TarString $B $Off $Len).Trim()
  if ($s -notmatch '^[0-7]+$') { throw "испорчен заголовок архива ('$s')" }
  return [Convert]::ToInt64($s, 8)
}

function Expand-SafeTar([string]$TarPath, [string]$Dest, $FileList) {   # $FileList — список, куда пишутся пути распакованных файлов
  $reserved = '^(con|prn|aux|nul|com[0-9]|lpt[0-9])(\..*)?$'
  $sep = [IO.Path]::DirectorySeparatorChar   # на Windows — \
  [IO.Directory]::CreateDirectory($Dest) | Out-Null
  $root = [IO.Path]::GetFullPath($Dest).TrimEnd($sep) + $sep
  $files = 0
  $total = [int64]0
  $fs = [IO.File]::OpenRead($TarPath)
  try {
    $h = New-Object byte[] 512
    $buf = New-Object byte[] 65536
    while ($true) {
      $n = Read-Block $fs $h 512
      if ($n -eq 0) { break }
      if ($n -ne 512) { throw 'архив обрезан' }
      $sum = 0
      for ($i = 0; $i -lt 512; $i++) {
        if ($i -ge 148 -and $i -lt 156) { $sum += 32 } else { $sum += $h[$i] }
      }
      if ($sum -eq 256) { break }   # пустой блок — конец архива
      if ((Get-TarOctal $h 148 8) -ne $sum) { throw 'испорчен заголовок архива (сумма)' }
      if ([Text.Encoding]::ASCII.GetString($h, 257, 5) -ne 'ustar') { throw 'архив не в формате ustar' }
      $name = Get-TarString $h 0 100
      $prefix = Get-TarString $h 345 155
      if ($prefix) { $name = "$prefix/$name" }
      $type = $h[156]
      $size = Get-TarOctal $h 124 12
      $isDir = ($type -eq 53)                    # '5'
      $isFile = ($type -eq 48 -or $type -eq 0)   # '0' или NUL
      if (-not ($isDir -or $isFile)) { throw ("в архиве не обычный файл (тип {0}): {1}" -f [char]$type, $name) }
      $rel = $name.TrimEnd('/')
      if ($rel -notmatch '^[A-Za-z0-9._+-]+(/[A-Za-z0-9._+-]+)*$') { throw "недопустимое имя в архиве: $name" }
      foreach ($seg in $rel.Split('/')) {
        if ($seg -eq '.' -or $seg -eq '..' -or $seg.EndsWith('.') -or $seg -match $reserved) { throw "недопустимое имя в архиве: $name" }
      }
      $target = [IO.Path]::GetFullPath($root + $rel.Replace('/', [string]$sep))
      if (-not $target.StartsWith($root, [StringComparison]::OrdinalIgnoreCase)) { throw "путь вне папки out: $name" }
      if ($isDir) {
        if ($size -ne 0) { throw "испорчен заголовок архива: $name" }
        [IO.Directory]::CreateDirectory($target) | Out-Null
        continue
      }
      if ($size -gt 2GB) { throw "слишком большой файл в архиве: $name" }
      $total += $size
      if ($total -gt 4GB) { throw 'архив слишком большой' }
      [IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($target)) | Out-Null
      if (Test-Path -LiteralPath $target) {
        $old = Get-Item -LiteralPath $target -Force
        if (($old.Attributes -band [IO.FileAttributes]::ReparsePoint) -or $old.PSIsContainer) { throw "на месте файла лежит ссылка или папка: $target" }
      }
      $w = [IO.File]::Open($target, [IO.FileMode]::Create, [IO.FileAccess]::Write)
      try {
        $left = [int64]$size
        while ($left -gt 0) {
          $want = [int][Math]::Min([int64]$buf.Length, $left)
          $got = Read-Block $fs $buf $want
          if ($got -ne $want) { throw 'архив обрезан' }
          $w.Write($buf, 0, $got)
          $left -= $got
        }
      } finally { $w.Close() }
      $pad = [int]((512 - ($size % 512)) % 512)
      if ($pad -gt 0) {
        if ((Read-Block $fs $buf $pad) -ne $pad) { throw 'архив обрезан' }
      }
      $files++
      $FileList.Add($rel)
    }
  } finally { $fs.Close() }
  return $files
}

Say 'Сборка ядра mkxp-z для браузера (набор v2)' White

# --- снимок набора во временную папку, и уже КОПИИ сверяются с SHA256SUMS.txt ----------------------
# Сначала копия, потом суммы: папку набора (сетевую) могут поменять, пока окно ждёт Enter, а в раннер должно уйти
# ровно то, что проверено. В снимок идут только kit\ и VERSIONS.txt; run.ps1 и start.cmd сверяются на месте.
$sumsPath = Join-Path $PSScriptRoot 'SHA256SUMS.txt'
$kitList = @()
$bad = @()
if (-not (Test-Path -LiteralPath $sumsPath)) { Say 'Нет файла SHA256SUMS.txt рядом с run.ps1 — набор неполный.' Red; Finish 11 }
Remove-Item -LiteralPath $KitTmp -Recurse -Force -ErrorAction SilentlyContinue
New-Item -ItemType Directory -Path $KitTmp -Force | Out-Null
foreach ($line in (Get-Content -LiteralPath $sumsPath -Encoding UTF8)) {
  if ($line -notmatch '^([0-9a-f]{64})  (\S.*)$') { continue }
  $want = $Matches[1]
  $rel = $Matches[2]
  # путь только внутри папки набора: без . и .., без \, без начала от корня и без : (диск, поток NTFS)
  if ($rel -match '(^|/)\.\.?(/|$)' -or $rel -match '^/|\\|:') { $bad += $rel; continue }
  $src = Join-Path $PSScriptRoot ($rel -replace '/', '\')
  if (-not (Test-Path -LiteralPath $src -PathType Leaf)) { $bad += $rel; continue }
  if ($rel -like 'kit/*') { $dst = Join-Path $KitTmp ($rel.Substring(4) -replace '/', '\') }
  elseif ($rel -eq 'VERSIONS.txt') { $dst = Join-Path $KitTmp 'VERSIONS.txt' }
  else { $dst = $src }
  if ($dst -ne $src) {
    New-Item -ItemType Directory -Path (Split-Path -Parent $dst) -Force | Out-Null
    Copy-Item -LiteralPath $src -Destination $dst -Force
  }
  $got = "$((Get-FileHash -LiteralPath $dst -Algorithm SHA256 -ErrorAction SilentlyContinue).Hash)".ToLower()
  if ($got -ne $want) { $bad += $rel; continue }
  $kitList += $rel
}
if ($bad.Count -gt 0 -or $kitList.Count -lt 10 -or -not (Test-Path -LiteralPath (Join-Path $KitTmp 'runner.sh'))) {
  Say 'Файлы набора не совпадают с SHA256SUMS.txt (изменены, повреждены или не скопированы):' Red
  $bad | ForEach-Object { Say "  $_" }
  Finish 11
}
Say ("Файлы набора проверены: {0} шт., суммы совпали с SHA256SUMS.txt." -f $kitList.Count)

# --- Docker: есть, запущен, это Docker Desktop на этом ПК, версия не ниже 4.44.3, Linux-контейнеры ---------
if (-not (Get-Command docker -ErrorAction SilentlyContinue)) {
  Say 'Не нашёл Docker. Поставь Docker Desktop, запусти его и снова открой start.cmd.' Red
  Finish 11
}
foreach ($v in 'DOCKER_HOST', 'DOCKER_CONTEXT', 'DOCKER_TLS_VERIFY', 'DOCKER_CERT_PATH') {
  if ([Environment]::GetEnvironmentVariable($v)) {
    Say "Задана переменная ${v}: Docker может смотреть не на этот ПК. Убери её и снова открой start.cmd." Red
    Finish 11
  }
}
while ($true) {
  $info = & docker info --format '{{.MemTotal}}|{{.NCPU}}|{{.OSType}}|{{.OperatingSystem}}' 2>$null
  if ($LASTEXITCODE -eq 0 -and "$info".Trim()) { break }
  Say 'Запусти Docker Desktop и подожди, пока он загрузится' Yellow
  Read-Host 'Потом нажми Enter' | Out-Null
}
$memBytes, $cpus, $osType, $osName = "$info".Trim() -split '\|'
$ctx = "$(& docker context show 2>$null)".Trim()
$endpoint = "$(& docker context inspect $ctx --format '{{.Endpoints.docker.Host}}' 2>$null)".Trim()
if ($endpoint -notmatch '^npipe:////\./pipe/(dockerDesktopLinuxEngine|docker_engine)$' -or $osName -ne 'Docker Desktop') {
  Say "Docker подключён не к Docker Desktop этого ПК: контекст '$ctx', адрес '$endpoint', система '$osName'." Red
  Say 'Переключи: docker context use desktop-linux — и снова открой start.cmd.'
  Finish 11
}
$platform = "$(& docker version --format '{{.Server.Platform.Name}}' 2>$null)".Trim()
if ($platform -notmatch '^Docker Desktop (\d+)\.(\d+)\.(\d+)') {
  Say "Не понял версию Docker Desktop ('$platform'). Обнови Docker Desktop до 4.44.3 или новее." Red
  Finish 11
}
$ddVersion = [version]('{0}.{1}.{2}' -f $Matches[1], $Matches[2], $Matches[3])
if ($ddVersion -lt $MinDesktop) {
  Say "Docker Desktop $ddVersion — слишком старый, нужен $MinDesktop или новее (в старых любой контейнер мог управлять Docker)." Red
  Say 'Обнови: значок Docker у часов, Check for updates. Потом снова start.cmd.'
  Finish 11
}
if ($osType -ne 'linux') {
  Say 'Docker Desktop сейчас в режиме Windows-контейнеров.' Red
  Say 'Правый щелчок по значку Docker у часов, Switch to Linux containers, потом снова start.cmd.'
  Finish 11
}
Say "Docker Desktop $ddVersion, контекст '$ctx' (этот ПК), Linux-контейнеры."

# --- памяти у машины Docker хватает -----------------------------------------------------
$memGB = [math]::Round([int64]$memBytes / 1GB, 1)
Say "Docker: $memGB ГБ памяти, $cpus ядер"
if ([int64]$memBytes -lt 14GB) {
  Say 'Docker''у мало памяти: нужно хотя бы 14 ГБ, лучше 24.' Red
  Say "1. Открой в Блокноте файл $env:USERPROFILE\.wslconfig (нет такого — создай)."
  Say '2. Впиши две строки (если строка [wsl2] уже есть — только вторую, под ней):'
  Say '     [wsl2]' White
  Say '     memory=24GB' White
  Say '3. Закрой Docker Desktop и выполни в PowerShell: wsl --shutdown'
  Say '4. Запусти Docker Desktop и снова start.cmd.'
  Finish 11
}
if ([int64]$memBytes -lt 20GB) {
  Say 'Памяти впритык. Надёжнее 24 ГБ: строка memory=24GB под [wsl2] в .wslconfig, потом wsl --shutdown.' Yellow
}

# --- места на диске, где Docker Desktop держит свои данные (по умолчанию — диск профиля) ---
# раннер получает это число: df в машине Docker видит её виртуальный диск, а не свободное место на диске Windows
$hostFree = ''
try {
  $drive = Get-PSDrive -Name $env:LOCALAPPDATA.Substring(0, 1) -ErrorAction Stop
  $hostFree = [string][math]::Floor($drive.Free / 1GB)
  if ($drive.Free -lt 30GB) {
    Say ('На диске {0}: свободно {1} ГБ, а Docker займёт около 20 ГБ.' -f $drive.Name, [math]::Round($drive.Free / 1GB)) Yellow
    Read-Host 'Освободи место и нажми Enter (или просто Enter — попробовать так)' | Out-Null
  }
} catch { }

# пока окно открыто, Windows не уснёт (экран гаснуть может); ES_CONTINUOUS | ES_SYSTEM_REQUIRED
try {
  Add-Type -Namespace Mkxpz -Name Power -MemberDefinition '[DllImport("kernel32.dll")] public static extern uint SetThreadExecutionState(uint flags);'
  [void][Mkxpz.Power]::SetThreadExecutionState([uint32]2147483649)
} catch { }

# --- раннер: уже идёт (окно закрывали) — подключаемся, иначе запускаем заново -----------------
$state = & docker ps -a --filter ('name=^{0}$' -f $Runner) --format '{{.State}}' 2>$null
if ("$state" -eq 'running') {
  Say 'Сборка уже идёт с прошлого запуска — показываю её ход.' Yellow
  $follow = @('--tail', '15')
} else {
  if ("$state") { & docker rm -f $Runner 2>$null | Out-Null }   # прошлый раннер закончил: начинаем новый

  # помощник разбора на время сборки выключаем (раздел 5 Безопасность.md), после сборки включаем обратно
  $hstate = & docker ps -a --filter ('name=^{0}$' -f $Helper) --format '{{.State}}' 2>$null
  if ("$hstate" -eq 'running') {
    Say "Помощник разбора $Helper работает. На время сборки его лучше остановить, после сборки окно включит его снова." Yellow
    $ans = Read-Host 'Enter — остановить и продолжить, n — продолжить с ним'
    if ("$ans".Trim().ToLower() -ne 'n') {
      & docker stop $Helper 2>$null | Out-Null
      if ($LASTEXITCODE -eq 0) { Set-Content -LiteralPath $HelperFlag -Value 'stopped by mkxp-z kit' -Encoding ASCII; Say 'Помощник остановлен.' }
      else { Say "Не получилось остановить помощника: docker stop $Helper" Yellow }
    }
  }

  Say 'Запускаю. Первый раз Docker скачает около 5 ГБ.'
  # часовой пояс Windows строкой POSIX (знак наоборот): без него контейнеры пишут время по UTC
  $o = [TimeZoneInfo]::Local.GetUtcOffset((Get-Date))
  $sign = '-'; if ($o -lt [TimeSpan]::Zero) { $sign = '+' }
  $tz = 'LOC{0}{1}:{2:00}' -f $sign, [math]::Abs($o.Hours), [math]::Abs($o.Minutes)
  # раннеру — только сокет Docker и проверенный снимок набора (docker cp); томов у него нет.
  # label=disable нужен только на хостах с SELinux (Linux), Docker Desktop его просто пропускает
  & docker create --name $Runner --label mkxpz=1 --security-opt label=disable `
      -v '/var/run/docker.sock:/var/run/docker.sock' -e "TZ=$tz" -e "HOST_FREE_GB=$hostFree" `
      --entrypoint sh $RunnerImage /kit/runner.sh $Targets | Out-Null
  if ($LASTEXITCODE -ne 0) { Say 'Не получилось создать контейнер сборки (нет интернета?).' Red; Restore-Helper; Finish 11 }
  & docker cp $KitTmp "${Runner}:/kit"
  if ($LASTEXITCODE -ne 0) { Say 'Не получилось передать набор в контейнер.' Red; & docker rm -f $Runner 2>$null | Out-Null; Restore-Helper; Finish 11 }
  & docker start $Runner | Out-Null
  if ($LASTEXITCODE -ne 0) { Say 'Контейнер сборки не запустился.' Red; Restore-Helper; Finish 11 }
  $follow = @()
}
Say 'Окно можно закрыть — сборка продолжится. Снова start.cmd покажет её ход и заберёт результат.'
Say "Остановить сборку совсем: $StopCmd"
Write-Host ''

& docker logs -f @follow $Runner
# связь с Docker оборвалась, а сборка ещё идёт — подключаемся снова
while ((& docker inspect -f '{{.State.Running}}' $Runner 2>$null) -eq 'true') {
  Start-Sleep -Seconds 2
  & docker logs -f --tail 0 $Runner
}
$code = & docker wait $Runner 2>$null
if ("$code" -match '^\d+$') { $code = [int]"$code" } else { $code = -1 }
$t0 = Get-StateTime $Runner 'StartedAt'
$t1 = Get-StateTime $Runner 'FinishedAt'
if ($t0 -and $t1 -and $t1 -gt $t0) { $mins = [math]::Round(($t1 - $t0).TotalMinutes) }
else { $mins = [math]::Round($Clock.Elapsed.TotalMinutes) }

# --- результат: один tar из раннера, сверка суммы с его строкой RESULT, своя распаковка в out ------------
Write-Host ''
Say 'Забираю результат...'
$runnerLog = (& docker logs $Runner 2>&1 | Out-String)
$want = $null
$wantBytes = [int64]0
# строку RESULT пишет только сам раннер с начала строки (чужой вывод он печатает с отступом)
foreach ($m in [regex]::Matches($runnerLog, '(?m)^RESULT sha256=([0-9a-f]{64}) bytes=([0-9]{1,15})[ \t\r]*$')) {
  $want = $m.Groups[1].Value; $wantBytes = [int64]$m.Groups[2].Value
}
if ($want -and $wantBytes -gt 1GB) {
  Say ("Архив результата слишком большой ({0} МБ, ждали меньше 1 ГБ) — не забираю." -f [math]::Round($wantBytes / 1MB)) Red
  $want = $null
}
Remove-Item -LiteralPath $OutTmp -Recurse -Force -ErrorAction SilentlyContinue
New-Item -ItemType Directory -Path $OutTmp -Force | Out-Null
$tar = Join-Path $OutTmp 'mkxpz-result.tar'
$unpacked = 0
$gotFiles = New-Object 'System.Collections.Generic.List[string]'
if ($want) {
  & docker cp "${Runner}:/result/mkxpz-result.tar" $tar 2>$null
  if (Test-Path -LiteralPath $tar -PathType Leaf) {
    $got = (Get-FileHash -LiteralPath $tar -Algorithm SHA256).Hash.ToLower()
    if ($got -eq $want) {
      try { $unpacked = Expand-SafeTar $tar $Out $gotFiles }
      catch { Say "Архив результата не принят: $($_.Exception.Message)" Red; $unpacked = 0; $gotFiles.Clear() }
    } else { Say "Сумма архива не совпала ($got, ждали $want) — не распаковываю." Red }
  }
}
if ($unpacked -eq 0) { Say 'Архив с результатом и логами не получен.' Yellow }
# вывод раннера (то, что было в этом окне) — в out\logs всегда, даже если архива нет
try {
  $logDir = Join-Path $Out 'logs'
  [IO.Directory]::CreateDirectory($logDir) | Out-Null
  if ((Get-Item -LiteralPath $logDir -Force).Attributes -band [IO.FileAttributes]::ReparsePoint) { throw 'out\logs — ссылка' }
  [IO.File]::WriteAllText((Join-Path $logDir 'runner-console.txt'), $runnerLog, (New-Object Text.UTF8Encoding($true)))
} catch { Say "Не получилось записать out\logs\runner-console.txt: $($_.Exception.Message)" Yellow }
& docker rm $Runner 2>$null | Out-Null
Restore-Helper

Write-Host ''
# цель готова, только если её ядро пришло в этом архиве (старые файлы в out от прошлых запусков не в счёт)
$done = @($Targets | Where-Object { $gotFiles.Contains("$_/mkxp-z_libretro.wasm") })
$failed = @($Targets | Where-Object { -not $gotFiles.Contains("$_/mkxp-z_libretro.wasm") })
if ($code -eq 0 -and $failed.Count -eq 0) {
  Say "Готово за $mins мин." Green
  foreach ($t in $done) { Say ('{0}: {1}' -f $TargetName[$t], (Join-Path $Out $t)) Green }
  Say 'Суммы файлов — в BUILD-INFO.txt рядом с ними.'
  $exitCode = 10
} else {
  if ($done.Count -gt 0) {
    Say "Готово не всё, прошло $mins мин." Yellow
    foreach ($t in $done) { Say ('{0} готова: {1}' -f $TargetName[$t], (Join-Path $Out $t)) Green }
    foreach ($t in $failed) { Say ('{0} не получилась.' -f $TargetName[$t]) Red }
  } else {
    Say "Сборка не получилась (код $code), прошло $mins мин." Red
  }
  Say "Логи сохранены в папке $(Join-Path $Out 'logs'). Что случилось — в последних строках выше и в runner-console.txt."
  Say 'Запусти start.cmd ещё раз — сборка продолжится с места остановки, готовые шаги не повторяются.'
  Say 'Не поможет — пришли папку out\logs целиком.'
  $exitCode = 11
}
Say "Промежуточная сборка осталась в томах Docker (около 20 ГБ), с ней повтор идёт быстрее."
Say "Удалить, когда станет не нужна: docker volume rm $Volumes"
Finish $exitCode
