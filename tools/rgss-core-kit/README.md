# Build kit for the RPG Maker XP / VX / VX Ace core

This kit builds the browser core that Mimikin uses for RPG Maker XP, VX and VX Ace games: the
[mkxp-z](https://github.com/white-axe/mkxp-z) libretro core linked with the [RetroArch](https://github.com/libretro/RetroArch)
web frontend, compiled with Emscripten. Both cores in Mimikin were built with it, in one run on 2026-12-12: build 2 in
`api/src/rgss/core/` and build 3 in `api/src/rgss/core-jspi/`.
Build 3 (target `jspi`) is build 2 plus one thing: when the game reads a file the page has not loaded yet, the core waits
for it without freezing the tab (JSPI); it goes to `api/src/rgss/core-jspi/`, and browsers without JSPI keep build 2.
`run.ps1` builds both in one run, build 3 first, then build 2 (target `unthreaded`); the download and stage 1 are shared,
so build 2 only adds its own core and frontend steps. Every source, tool and flag is listed in [`VERSIONS.txt`](VERSIONS.txt).

| File | What it is |
|---|---|
| `start.cmd`, `run.ps1` | Windows launcher (Docker Desktop): checks the kit, starts the build, unpacks the result |
| `kit/runner.sh` | the runner: the only container with the Docker socket; it starts the step containers, target by target |
| `kit/steps/*.sh` | the build steps, each in its own container without the Docker socket |
| `kit/pins.txt`, `kit/files.sha256`, `kit/requirements.txt` | git commits, file sha256 and pip hashes everything is checked against |
| `kit/patches/`, `kit/jspi/` | `mkxp-z-no-gmgsx.patch`: mkxp-z without the built-in GMGSx sound font (step `fetch`, every target); build 3 only: the RetroArch `Makefile.emscripten` patch, the read wrap (C) and its JS library |
| `kit/licenses/` | license texts of the runtime and libraries that the sources do not ship in a findable place |
| `kit/gnu/` | `config.guess` and `config.sub`, so Ruby's build does not download them |
| `kit/symlinks/` | the symlinks each step may contain; anything else stops the build |
| `SHA256SUMS.txt` | sha256 of every file above; `run.ps1` refuses to start if one differs |
| `make-source-archive.sh` | makes the source archive the server offers next to the core (below) |

## Security properties

- Images by digest (`docker`, `ubuntu`, `emscripten/emsdk`), git sources by commit, files by sha256, pip wheels with
  `--require-hashes`, Ubuntu packages from a dated, signed snapshot.
- The runner (`docker:cli` by digest) mounts no volume and touches no build file; it only creates, starts, watches and
  removes the step containers, with fixed arguments.
- Only two steps have network: `fetch-apt` (Ubuntu snapshot) and `fetch` (sources). Stage 1, the core and the frontend
  are compiled with `--network none` and read the sources read-only.
- Before every step a check container looks for unexpected symlinks and special files in the volumes.
- The result leaves the volumes as one tar of plain files; the launcher checks its sha256 and unpacks it itself,
  refusing links, `..` and absolute paths.
- The frontend step fails if the result contains Asyncify or socket code (`asyncify_start_unwind`, `___syscall_socket`,
  `emscripten_async_wget`). For build 3 it also fails if any JS setjmp frame (`invoke_*`) is left, if anything but
  `_mimikin_lazy_wait` can suspend, or if `main` and the main loop are not the promising exports.
- Build 3 adds no third-party code: the same emsdk 4.0.8 image, our patch and two small files, pinned by sha256 in
  `kit/steps/frontend.sh` (`JSPI_FILES`). They are not in `kit/files.sha256` on purpose: that file is part of every step's
  fingerprint, and a change there would make the kit download and build stage 1 again.

## Building on Windows

Needs Docker Desktop 4.44.3 or newer (older versions let any container control Docker, CVE-2025-9074), Linux containers,
at least 14 GB of memory for Docker (24 GB is safer: `memory=24GB` under `[wsl2]` in `%USERPROFILE%\.wslconfig`), about
30 GB of free disk space and about 1.5 to 2 hours for both builds (the first run downloads about 5 GB; build 2 adds about
30 to 40 minutes to build 3).

1. Check `SHA256SUMS.txt` against a copy you trust, then double-click `start.cmd`. `run.ps1` checks the other files itself.
2. The window can be closed; `start.cmd` again shows the progress and collects the result. A failed run continues from
   the last finished step.
3. The results are in `out\jspi\` (build 3) and `out\unthreaded\` (build 2): `mkxp-z_libretro.js`, `mkxp-z_libretro.wasm`,
   `LICENSES\`, `VERSIONS.txt`, `BUILD-INFO.txt` (with the sha256 of both files). Logs are in `out\logs\`. If one build
   fails, the other is still built and delivered; the window says which. To build only one, leave one name in `$Targets`
   in `run.ps1`.
4. Remove the intermediate build (about 20 GB) when it is no longer needed: `docker volume rm mkxpz-fetch mkxpz-stage1
   mkxpz-core-jspi mkxpz-front-jspi mkxpz-core-unthreaded mkxpz-front-unthreaded`.

## Building on Linux

The kit was run with `run.ps1` on Windows. On a Linux host with Docker the same steps by hand (run from this folder):

```sh
sha256sum -c SHA256SUMS.txt                      # every line must say OK
snap=$(mktemp -d) && cp -r kit/. "$snap/" && cp VERSIONS.txt "$snap/"
docker create --name mkxpz-runner --label mkxpz=1 --security-opt label=disable \
  -v /var/run/docker.sock:/var/run/docker.sock -e TZ=UTC \
  --entrypoint sh docker@sha256:4e60c31615e83523afbb59773b25d055c0da9edcd5f80a4c6a6eebad49de1a25 /kit/runner.sh jspi unthreaded
docker cp "$snap" mkxpz-runner:/kit && docker start mkxpz-runner && docker logs -f mkxpz-runner
docker cp mkxpz-runner:/result/mkxpz-result.tar . && sha256sum mkxpz-result.tar   # = the RESULT line of the log
tar -tvf mkxpz-result.tar | cut -c1 | sort -u    # only '-' and 'd': plain files and folders
mkdir out && tar -xf mkxpz-result.tar -C out --no-same-owner && docker rm mkxpz-runner
```

## Putting a new build into Mimikin

1. Copy `mkxp-z_libretro.js` into `api/src/rgss/core/` as is, and the wasm compressed: `gzip -9 -n -c mkxp-z_libretro.wasm >
   api/src/rgss/core/mkxp-z_libretro.wasm.gz`. Copy `BUILD-INFO.txt`, `VERSIONS.txt` and `LICENSES/` next to them. Keep the
   four notes that `kit/licenses/` does not have yet (`emscripten.libcxx.LICENSE.TXT`, `emscripten.libcxxabi.LICENSE.TXT`,
   `emscripten.compiler-rt.LICENSE.TXT`, `khronos-registry.NOTICE.txt`, listed at the end of `LICENSES/SOURCES.txt`).
2. Write the three sha256 into `api/src/rgss/core/SHA256SUMS`, and the js and wasm sha256 and the wasm size into `CORE_PIN`
   in `api/src/rgss/core.js` (and the tests in `core.test.js`). The server refuses any other build.
3. Update `api/src/rgss/core/SOURCE.md` (hashes, flags, the archive name `mkxp-z-core-source-<first 12 hex of the wasm
   sha256>.tar.gz`) and make the new source archive.

Build 3 goes the same way into `api/src/rgss/core-jspi/`, with its pin in `JSPI_PIN` (`api/src/rgss/core.js`). Until that pin
is set the server does not serve build 3 at all; `RGSS_JSPI=0` turns it off for everyone. A build 2 rebuilt by this kit
replaces `api/src/rgss/core/` the same way; its `LICENSES/` no longer has the GMGSx note, so the license list in
`api/src/rgss/core.test.js` changes with the pin.

## The source archive

The core is GPL-3.0-or-later, so whoever receives it must be able to get its complete source from the same place. The
server serves `mkxp-z-core-source-<w12>.tar.gz` next to the core (`/rgss/core/<w12>/` on the games address) when the
operator has placed it in `RGSS_SOURCE_DIR` (default: `_media/.rgss-core-source/` in the games folder). The archive is not
in git; make it with:

```sh
tools/rgss-core-kit/make-source-archive.sh -o <output folder or .tar.gz> [--jspi] [--partial] SOURCE...
```

SOURCE is any mix of git bundles, git repositories (clones, bare or not, shallow is fine) and folders or files with
source archives. The script never downloads anything. It takes from them only what the pins name: each commit of
`kit/pins.txt`, the mkxp-z tree the core was built from (named in the core's `BUILD-INFO.txt`, so the core must already be
in the repository; for build 3 and later it is the pinned tree plus `kit/patches/mkxp-z-no-gmgsx.patch`, applied here the
same way and checked by tree id), and the source archives whose sha256 is in `kit/files.sha256` or
in mkxp-z's `.wrap` files. The compilers (emsdk image, WASI SDK, Binaryen) are not part of it. It reads the given
repositories through git alternates and runs nothing inside them.

The archive has `src/` (mkxp-z, the recipe, RetroArch, Ruby and the stage 1 sources, the meson subprojects), `patches/`
(the two mkxp-z fixes; for build 3 and later also the kit's mkxp-z patch), `files/` (libiconv, libidn, uchardet,
picosha2.h), `build-kit/` (this folder) and `SOURCES.txt`, which lists every part with its commit and tree id. The same
sources give the same archive byte for byte (fixed dates, git's own tar, `gzip -n`). Without `--partial` the script
stops if a pinned source is missing; with it, the missing ones are listed in `SOURCES.txt`. The `fetch` volume of a
finished build (`mkxpz-fetch`) holds all of them. `--jspi` names the archive after build 3
(`api/src/rgss/core-jspi/SHA256SUMS`); its own sources are the same plus `build-kit/kit/patches/` and
`build-kit/kit/jspi/`.

## Changes since the kit that built build 2

- `README.md` (this file) replaces the Russian how-to and `make-source-archive.sh` is new; neither is in `SHA256SUMS.txt`.
- `kit/licenses/`: the license texts of FreeType, Boost, libretro-common, Liberation Sans and the GMGSx.sf2 note were
  added (they were missing from build 2's `LICENSES/`; the committed core has them added by hand).
- `kit/pins.txt` (a comment line) and `VERSIONS.txt` (the source archive section) no longer name a local path.
- Build 3 (2026-12): target `jspi` in `kit/runner.sh` and the steps (`core.sh`, `frontend.sh`, `check.sh`, `pack.sh`),
  `run.ps1` builds it by default, `kit/patches/` and `kit/jspi/` are new and pinned in `kit/steps/frontend.sh`, `VERSIONS.txt`
  has a BUILD 3 section. For target `unthreaded` the steps do what they did for build 2.
- 2026-12-12: mkxp-z is built without the built-in sound font `GMGSx.sf2` (its author and origin are unknown): the `fetch`
  step applies `kit/patches/mkxp-z-no-gmgsx.patch` on top of the two fixes as a commit with a fixed date and checks the tree
  (`VERSIONS.txt`, DEVIATION). Its sha256 is in `kit/steps/fetch.sh`. With an empty `midiSoundFont` the core now plays MIDI
  silently, like mkxp-z on the desktop; Mimikin always gives games that can play MIDI its own sound font
  (`api/src/rgss/soundfonts/`). `kit/licenses/GMGSx.sf2.NOTICE.txt` is gone. This touches every target: a rebuild of
  build 2 with this kit drops GMGSx too.
- 2026-12-12: one run builds several targets, `run.ps1` asks for build 3 and build 2 (`kit/runner.sh jspi unthreaded`).
  `fetch-apt`, `fetch` and `stage1` run once; each target has its own `core` and `frontend` steps and volumes. A failed
  target does not stop the next one (a volume check or a time, disk or memory guard still stops everything). `check.sh`
  and `pack.sh` take the list of targets and see the volumes as `/v/core-<target>` and `/v/front-<target>`; the result
  tar has one folder per finished target, and `run.ps1` reports each target by what that tar holds.
  `make-source-archive.sh`: the archive date is now 2026-12-06 as its comment says (the constant was 2025-12-07); an
  archive of the same sources made by the older script differs only in file dates.

## Сборки 3 и 2 на ПК: что делать

Ядро сборки 3 — та же сборка 2, но если игра читает файл, которого ещё нет в браузере, вкладка не замирает: ждёт файл,
показывает «Жду файл с сервера…» и кнопку «Выйти». Сборка 2 собирается тем же заходом заново: те же флаги, только без
вшитого звукового шрифта GMGSx. Обе собирает этот набор, на том же ПК.

1. Взять из репозитория папку `tools/rgss-core-kit` целиком. Сверить sha256 файла `SHA256SUMS.txt` с числом, которое я
   прислал (PowerShell: `Get-FileHash SHA256SUMS.txt`), как в прошлый раз.
2. Запустить Docker Desktop (память — те же 24 ГБ в `.wslconfig`). Двойной щелчок по `start.cmd`.
3. Что будет в окне:
   - «Файлы набора проверены: … шт., суммы совпали с SHA256SUMS.txt.» — набор цел;
   - версия Docker Desktop и память; если окно спросит про помощника разбора — Enter (после сборки он включится сам);
   - «Собираю: сборка 3, сборка 2»; общие шаги: fetch-apt, fetch (скачивание), stage1 (Ruby, ~15 мин); потом у сборки 3
     core (~15–20 мин) и frontend (~15–20 мин, памяти до ~21 ГБ), затем то же у сборки 2. Набор изменился с 06.12, поэтому
     в первый раз все шаги идут заново, даже если тома от прошлой сборки живы: ~5 ГБ скачивания и примерно 1,5–2 ч
     на обе сборки (сборка 2 из них — ~30–40 мин). Повторный запуск после правки только файлов сборки 3
     (`kit/jspi`, `kit/patches/retroarch-*.patch`) повторяет один шаг frontend сборки 3, ~15–20 мин;
   - в конце: «Готово за N мин.» и две строки: «Сборка 3: …\out\jspi», «Сборка 2: …\out\unthreaded». Окно можно
     закрыть — сборка идёт дальше, `start.cmd` снова покажет ход и заберёт результат.
4. В `out\jspi\` и в `out\unthreaded\` должны лежать: `mkxp-z_libretro.js` (~0,3 МБ), `mkxp-z_libretro.wasm`
   (~40–45 МБ), `LICENSES\`, `VERSIONS.txt`, `BUILD-INFO.txt`. В `BUILD-INFO.txt` — строка `Target: jspi = build 3` или
   `Target: unthreaded = build 2` и строка `mkxp-z: … + kit/patches/mkxp-z-no-gmgsx.patch (tree 958c34a5…)`; в `LICENSES\`
   нет `GMGSx.sf2.NOTICE.txt`. В `out\logs\frontend-jspi.log` — строка
   `JSPI check ok: promising main,emscripten_mainloop,…; suspending _mimikin_lazy_wait`.
5. Отдать мне папку `out\` целиком (`jspi\`, `unthreaded\`, `logs\`) тем же путём, что сборку 2. Дальше — моё: пины,
   сервер, проверки, потом iPhone вместе с тобой.

Если окно пишет «Готово не всё» или «Сборка не получилась» — запустить `start.cmd` ещё раз (готовые шаги не повторяются).
Не помогло — прислать папку `out\logs\` целиком.
