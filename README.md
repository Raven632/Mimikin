<div align="center">

<picture>
  <source media="(prefers-color-scheme: light)" srcset="rest/img/mimikin-light.png">
  <img src="rest/img/mimikin.png" alt="Mimikin logo, a pixel-art mimic chest" width="128">
</picture>

# Mimikin

A self-hosted library for RPG Maker games: MV and MZ, and since 8.0 also XP, VX and VX Ace. Upload the archive and the game runs in a browser tab, phone included. Try it without installing: [the live demo](https://raven632.github.io/Mimikin/demo/) runs the real interface with made-up games, right in your browser. Nothing is saved; a reload starts over. Parts that need a server of your own, such as Play together, Who's who or the language model, show their screens and say they are not in the demo.

English | [Русский](README.ru.md) | [Deutsch](README.de.md)

[![Release](https://img.shields.io/github/v/release/Raven632/Mimikin?style=flat-square&color=c9a84c)](https://github.com/Raven632/Mimikin/releases)
[![CI](https://img.shields.io/github/actions/workflow/status/Raven632/Mimikin/ci.yml?branch=main&style=flat-square&label=CI)](https://github.com/Raven632/Mimikin/actions)
[![License](https://img.shields.io/badge/license-AGPL--3.0-c9a84c?style=flat-square)](LICENSE)
![Tests](https://img.shields.io/badge/tests-2324_server%2C_1467_UI%2C_510_unit%2C_22_OCR-3fb950?style=flat-square)
[![docker compose up](https://img.shields.io/badge/docker_compose-up-2496ED?style=flat-square&logo=docker&logoColor=white)](#quick-start)
[![Demo](https://img.shields.io/badge/demo-in_the_browser-c9a84c?style=flat-square)](https://raven632.github.io/Mimikin/demo/)

<img src="rest/img/demo.gif" alt="Tour of the demo library: home, the library grid, a game window with its moments and characters, a scene playing with its lines, an animation, and an RPG Maker VX Ace game running in the browser" width="880">

</div>

RPG Maker MV and MZ games are HTML5 apps packed into NW.js. Mimikin serves the game folder from your server and replaces the NW.js parts with browser code (`api/public/rpg-fixes.js`), so a Windows build runs in Safari on an iPhone. XP, VX and VX Ace games are Ruby games for Windows; for them Mimikin brings an engine built for the browser. Saves are stored on the server: start at the desk, finish on the couch.

Around the player sits a library. It pulls covers and descriptions from itch.io, VNDB and Steam, builds a gallery out of the game's own image files, and can machine-translate a game without changing a byte on disk. Friends can join a game from their own devices.

The logo is a mimic, the treasure chest that bites. It lives in the page header. It chews while the server is busy, snaps shut when you press Play, and hops and drops a coin when a new game lands on the shelf. Press `H` to hide the covers and it closes its eyes.

<table>
  <tr>
    <td width="78%" valign="top"><img src="rest/img/library.webp" alt="The home page of the library"></td>
    <td width="22%" valign="top"><img src="rest/img/phone.webp" alt="The home page on a phone"></td>
  </tr>
  <tr>
    <td align="center"><sub>Home. Every title is made up; the demo set ships with the repo.</sub></td>
    <td align="center"><sub>Same page, phone.</sub></td>
  </tr>
  <tr>
    <td colspan="2"><img src="rest/img/game.webp" alt="The game window"></td>
  </tr>
  <tr>
    <td colspan="2" align="center"><sub>The game window: cover, Play and status on top, tabs with the summary and pictures below.</sub></td>
  </tr>
</table>

## New in 8.1

- **Scenes closer to the game.** They follow the game's own recollection list and take their names from it, scenes that were missing are there, long choice branches play, pictures appear, fade and move at the game's pace, and several background sounds play together.
- **Appearance.** When a game lets you choose how the main character looks, the gallery shows one look in every scene, and you can switch it.
- **Similar pictures in one stack.** Neighbours in an album that differ only a little are one tile with a count; a click opens them in place.
- **Playing on a phone.** One tap on "hide" darkens the screen, pauses the game and mutes it. Answers appear as large buttons under the picture, on-screen buttons step aside for the dialogue, and Play together and Nearby open as sheets that leave the picture visible.
- **Rewind** reads like a conversation: who said it, the whole line, the newest at the bottom.
- **Home and the Library.** Home lists the games you really play. The Library remembers your place and your choice, its search forgives a typo and the wrong keyboard layout, and a change to several games can be undone. Phones held sideways and tablets have layouts of their own.
- **Lighter.** The library image takes 0.51 GB instead of 1.21, the app opens faster, and the text-on-pictures service frees its memory when nobody needs it.

Updating from 8.0 is a plain `git pull && docker compose up -d --build`; afterwards every gallery is rebuilt once in the background. From 7.x it takes one more command, see [Updating](#-updating). Every change is in the [changelog](CHANGELOG.md).

<details>
<summary><b>New in 8.0</b></summary>

- **RPG Maker XP, VX and VX Ace.** These games now run in the browser too. The engine ships in the repository, and a 2 GB game starts after a few megabytes, because the browser fetches only the files the game reads.
- **Play together.** Friends join your game from their own phone or computer: they see and hear it and can take the controls. At home and over Tailscale it works as installed; over the internet it needs a relay server.
- **Ghosts.** Other people of your library who play the same game walk on your map. Wave, leave a note for whoever comes next, give an item.
- **Who's who.** A tab in the game window with the game's characters: face, name in your language, the scenes they are in, and numbers such as affection or trust when the game keeps them.
- **Help inside the game.** A map of every choice, the endings you found, "Where to go" with a marker that walks you there, "Previously in the game" when you come back after a break, an easier battle after a second defeat.
- **A language model, if you want one.** With a key (DeepSeek, OpenRouter, or a model of your own in Ollama or LM Studio) you can ask the game a question, get "What to do next?", search the library in your own words and translate whole scenes. Every paid action shows its price before you press it.
- **Gallery.** One Gallery window with Feed, Favorites and Scenes. A scene replay shows the game's choices as buttons, plays animations at the game's pace with the game's sound, and has a "No spoilers" mode.
- **Backups by themselves.** One a day, kept for 7 days, 4 weeks and 12 months, checked once a week, and if you like also on a second disk.
- **Analysis helper.** Another computer, with or without an NVIDIA card, can take picture analysis off the server. You build its image yourself from this repository.
- **A calmer interface.** Home with one big picture and rows of covers, a game window with at most five tabs, Settings in two parts (Personal and Server), a PIN lock and tab disguise, and a "Don't show" list for topics you never want to see.

</details>

## What it does

### Play

- PC builds run in a phone browser. `rpg-fixes.js` fills in what NW.js would provide: file access, sound on iPhone, videos, fonts, folder names in the wrong letter case.
- XP, VX and VX Ace games run on mkxp-z, built for the browser. They get cloud saves, save history and play time; the gallery, translation and the in-game tools below are for MV and MZ games.
- Saves live on the server. Overwritten slots go to "Save history" (the last five, then one per 10 minutes, up to 30 per slot). A save made offline never overwrites a newer one from another device. Saves that came inside the archive, or were left by an earlier copy of the game, show up as "Saves found" and are taken over when you say so.
- `P` keeps a moment: a screenshot plus a save you can play from. The game also sets rewind points before scenes, choices, battles and map changes, and `Backspace` steps back, down to a single line of dialogue. "Path" lists the playthrough day by day and keeps separate playthroughs apart.
- In the game: turbo ×3, auto and instant text, a cheat menu in plain words (party, items, variables, switches, teleport), saving anywhere on the map, on-screen and real gamepads, gestures and large answer buttons on a phone, the mouse wheel for earlier lines.
- Help when you are stuck: the "Choices" tab maps every choice, "Endings of the game" counts the ones you found, "Where to go" lists the exits and the people you have not finished talking to, and "Take me there" walks you to one. After a second defeat in the same battle the game offers to make it easier.
- After a break of three days or more, "Previously in the game" reminds you where you were: your own note for next time and, with a language model, a short recap of your Path. The author's notes from the game folder open in the game menu, translated if you want.
- Open the library on a phone: the "Together" menu shows a QR code of the address and how to add it to the home screen. When the same game is open on another of your devices, "Play here" moves it over.
- Games are served from a second port. A game's scripts can't reach the library's API or call other sites.

<table>
  <tr>
    <td width="50%" valign="top"><img src="rest/img/game-moments.webp" alt="Moments of a game"></td>
    <td width="50%" valign="top"><img src="rest/img/rgss.webp" alt="An RPG Maker VX Ace game in the browser"></td>
  </tr>
  <tr>
    <td align="center"><sub>Moments: a screenshot and a save you can play from.</sub></td>
    <td align="center"><sub>An RPG Maker VX Ace game running in the browser.</sub></td>
  </tr>
</table>

### With friends

- "Play together": the game runs in one browser, up to three guests see the picture and hear the sound. Four ways to play: together, take turns, watch only, and "Two heroes", where a guest or a second gamepad walks a hero of their own. Guests join by an invitation, a six-letter code or the "Connect" button on your own second device.
- Ghosts: people of your library who are in the same game appear on your map. Balloons and short phrases, notes left on the map for others, an item handed over within three steps. "Here now" shows who has the library open. Each person can hide from others in Settings, "For others".
- Recommend a game or send pictures to someone in your library. They find them under "From friends" on the shelf.

### Gallery

- Built from the game's files, so you don't have to play first: CG, characters and backgrounds sorted into albums, nearly identical neighbours in one stack, frame sequences played as animation, videos, a sound room. Spine sets and Live2D models play with the game's own player.
- One "Gallery" window for the whole library, with a picture Feed, your Favorites and Scenes.
- "Watch scene" replays an album the way the game stages it: pictures put together from their layers as the game does, its music and voices, animations at the game's pace, one loop at a time. Choices appear as buttons, as in the game. If the game lets you choose how the main character looks, "Appearance" sets one look for every scene. "No spoilers" hides what you have not reached yet.
- Search by what is drawn, typed in your own language. The CLIP model runs on your server.
- `H` hides the covers and the tab title at once. In a game it also blanks the screen and mutes the sound. On a phone a short two-finger tap does the same, and in a game the "hide" button. A PIN lock and a neutral tab title are in Settings, "Lock and disguise".

<table>
  <tr>
    <td width="34%" valign="top"><img src="rest/img/gallery.webp" alt="Gallery, Scenes"></td>
    <td width="33%" valign="top"><img src="rest/img/scene.webp" alt="A scene replay"></td>
    <td width="33%" valign="top"><img src="rest/img/animation.webp" alt="An animation playing"></td>
  </tr>
  <tr>
    <td align="center"><sub>Gallery → Scenes across the library.</sub></td>
    <td align="center"><sub>A scene replay with its lines.</sub></td>
    <td align="center"><sub>An animation album playing.</sub></td>
  </tr>
</table>

### Who's who

- A tab in the game window that lists the people of the game: their face from the game's pictures, the name in your language, the scenes they appear in and what the game counts for them, such as affection, friendship or trust.
- Inside the game the menu lists the people you have met. With a language model Who's who also writes a few lines about each person: two about the start of the story, two or three about the whole of it.

<table>
  <tr>
    <td width="100%" valign="top"><img src="rest/img/game-who.webp" alt="Who's who of a game"></td>
  </tr>
  <tr>
    <td align="center"><sub>Who's who: the people of a game, their scenes and numbers.</sub></td>
  </tr>
</table>

### Library

- Covers, screenshots, descriptions, tags, developer and release date come from itch.io, VNDB and Steam. Every hit is checked against all the names a game has (folder, archive, readme). When nothing fits, the game window lists close candidates under "Maybe it's this one". You can also press "Edit" and paste a link.
- Statuses follow your play time ("Playing", "Not started"). "What to play?" picks something you haven't started.
- New releases from the itch.io catalog by tag, period, price and platform, with a "Want to play" list.
- An audit page: play time, missing metadata, duplicates, the heaviest games, disk use, errors your devices reported. Deleted games stay in the trash for 30 days.
- Uploads of any size, from a phone too. A dropped upload resumes where it stopped, even from another device. Password-protected archives and archives inside archives unpack fine. The same archive is not unpacked twice.
- Paste a file-host link and your MyJDownloader fetches it; the library installs whatever arrives. An `_inbox` folder and an SFTP seedbox work the same way.
- Updating a game keeps its saves, play time and metadata. The old version moves to `_old` and comes back with one click.
- Several people in one library. The owner adds them in Settings, "Users"; everyone sees the same games and keeps their own saves, moments, notes, lists, ratings and play time. Only the owner changes the library.
- Your way of looking at it: views (details, large, list, wall) with groups by status, list or date, series, selecting several games at once (with "Undo"), a search that forgives a typo, your own lists and notes, a "My playing days" calendar on the statistics page.
- Picture tags: every analysed picture gets tags from one fixed list, always shown in English (Russian and German words find them too), so you can filter the library by what is drawn, browse all pictures as a feed or search by a picture of your own. "Don't show" hides the tags you never want to see, on your account only.

### Translate and ask

- Machine translation of MV/MZ games on the server: dialogue, plugin parameters, text kept in plugin files, and labels drawn on pictures (PaddleOCR and manga-ocr). The game server swaps the text in while it serves files, so the game on disk stays original and switching translation off is instant.
- "Game words": names, places, items and menu words are translated once for the whole game, and you can fix any of them. A long message goes to the translator as one piece. "As you play" translates the menus and the start first, then each place when you reach it; "Whole game now" does it in one go. If the game already has text in your language, the library says so before it starts.
- Engines run in order: DeepL, a language model, Microsoft, Google, LibreTranslate. When one runs out of its free allowance, the next takes over, and each line is translated once for all games. Into Russian the language model goes first. Keys go into ⋯ → Settings → Translation and Language model.
- With a language model: "Ask the game" (where is the key, where do I go next) answers from the game's own text, with or without spoilers; "What to do next?" suggests a next step from where you are; the library search understands a description in your own words; scenes get titles; the game window says what the game is about. Without a key, "Ask the game" still searches the game text. Prices are shown in cents, and Settings, "Language model" lists what was spent and on what.

<table>
  <tr>
    <td width="50%" valign="top"><img src="rest/img/translation.webp" alt="The Translation tab"></td>
    <td width="50%" valign="top"><img src="rest/img/game-hints.webp" alt="The Hints tab"></td>
  </tr>
  <tr>
    <td align="center"><sub>The Translation tab of a game.</sub></td>
    <td align="center"><sub>Hints: a word searched in the game's own text.</sub></td>
  </tr>
</table>

### Run it yourself

- One `docker compose up -d --build`. Redis and the OCR service start with it; LibreTranslate is an optional profile.
- English, Russian and German interface. Changes appear on every open device right away.
- Sign-in allows 10 attempts per 15 minutes. Keys typed into Settings are stored with AES-256-GCM. Telegram, if you connect it, sends finished uploads, a daily backup in parts and problem alerts, and tells you when the server is back after a cut.
- Backups by themselves, a weekly check and a second place on another disk; a "Tasks" tab with every background job; a server log that survives a restart; an outside watchdog that writes to you when the server stops answering.
- `deploy/` has systemd units for a nightly backup and a pull-based deploy that snapshots the database and goes back to the previous image and database when the new version doesn't answer within two minutes.

<table>
  <tr>
    <td width="50%" valign="top"><img src="rest/img/settings.webp" alt="Settings"></td>
    <td width="50%" valign="top"><img src="rest/img/settings-rig.webp" alt="Settings, Analysis, Spine and Live2D"></td>
  </tr>
  <tr>
    <td align="center"><sub>Settings: Personal and Server.</sub></td>
    <td align="center"><sub>Analysis → Spine and Live2D: players from the games, or ones you upload.</sub></td>
  </tr>
</table>

<table>
  <tr>
    <td width="25%" valign="top"><img src="rest/img/phone-game.webp" alt="Game window on a phone"></td>
    <td width="25%" valign="top"><img src="rest/img/phone-scene.webp" alt="A scene on a phone"></td>
    <td width="25%" valign="top"><img src="rest/img/phone-gallery.webp" alt="Gallery on a phone"></td>
    <td width="25%" valign="top"><img src="rest/img/phone-settings.webp" alt="Settings on a phone"></td>
  </tr>
  <tr>
    <td colspan="4" align="center"><sub>On a phone: the game window, a scene, the gallery and Settings.</sub></td>
  </tr>
</table>

## How it fits together

```mermaid
flowchart LR
    B["Browser<br/>library page + game frame"]
    F["Friends' devices<br/>Play together"]
    subgraph C["docker compose"]
        subgraph APP["rpg-library container, one Node process"]
            A["Library API<br/>Express + Socket.io<br/>HTTP_PORT, default 80"]
            G["Game server<br/>GAME_PORT, default 8081<br/>MV/MZ files, XP/VX/VX Ace engine"]
            S["STUN<br/>STUN_PORT, UDP 3478"]
            T["FFmpeg · 7-Zip · CLIP"]
        end
        R[("Redis<br/>cache")]
        O["OCR service<br/>PaddleOCR + manga-ocr"]
        LT["LibreTranslate<br/>optional profile"]
    end
    FS[("/games<br/>games, saves, media, backups,<br/>library.db (SQLite, WAL)")]
    EXT["itch.io · VNDB · Steam"]
    MT["DeepL · Microsoft · Google<br/>language model (optional)"]
    J["MyJDownloader"]
    H["Analysis helper<br/>another computer (optional)"]
    B <-->|"HTTP + WebSocket"| A
    B <-->|"game files and saves,<br/>signed key in the URL"| G
    B <-->|"WebRTC: picture, sound, buttons"| F
    B --> S
    A --- R
    A --> O
    A --> LT
    A --> MT
    A --> EXT
    A <-->|"file-host links"| J
    H <-->|"signed requests"| A
    APP --- FS
```

The library and the games live on two ports. A game reaches its own files and saves only through a signed key in its URL, so even a hostile game script can't read the library. Play together streams the host's tab to the guests over WebRTC; the STUN responder in the container helps the devices find each other.

## How it ships

Every push to `main` runs GitHub Actions: API tests (Node, Redis, ffmpeg, 7-Zip), a check of the deploy scripts, OCR tests, lint, unit tests and build of the interface, 1467 Playwright tests in Docker without network access, and a build and tour of the browser demo. When the tests and the build pass, CI moves the `deploy` branch. The server never asks the GitHub API anything. A systemd timer checks that branch every minute, rebuilds, and waits for the site to answer. If it doesn't answer within two minutes, the script puts the previous image and database back and sends a Telegram alert.

```mermaid
flowchart LR
    P["push to main"] --> CI["GitHub Actions<br/>API tests · OCR tests · interface tests and build · Playwright in Docker · demo"]
    CI -->|"all green"| D["deploy branch moves"]
    D --> T["server: rpg-deploy.timer<br/>pull, build, database snapshot, health check"]
    T -->|"answers within 2 min"| OK["new version live"]
    T -->|"no answer"| RB["back to the :previous image and database<br/>Telegram alert"]
```

## Quick start

You need Linux with Docker Engine. Docker Desktop works too, but big archives are slow through its VM. There is no prebuilt image; Compose builds it from this repository.

```bash
git clone https://github.com/Raven632/Mimikin.git
cd Mimikin
cp .env.example .env              # optional; every setting is described inside
docker compose up -d --build      # the first build takes a while: it compiles FFmpeg and downloads the OCR models (a few hundred MB)
```

Open `http://<server>` and create the owner account right away: until then anyone who reaches the port can take the server, so do not open the port to the internet before that. The server starts without a `.env`. These are the settings you are most likely to touch:

| Variable | Default | What it does |
|---|---|---|
| `SESSION_SECRET` | made on first start | Your own key: `openssl rand -hex 64` |
| `HTTP_PORT` | `80` | The library |
| `GAME_PORT` | `8081` | The games. Both ports must be reachable from your devices (home network, Tailscale) |
| `STUN_PORT` | `3478` | UDP port for "Play together": devices find each other at home and over Tailscale. Taken by something else: another number, or `0` to switch it off |
| `GAMES_HOST_DIR` | `./games` | Where games, saves and the database live |
| `BACKUP_HOST_DIR` | `./backups` | A second place for backups, another disk or a network folder. Nothing is written there until you switch it on in Settings, "Backups" |
| `SCRAPER_API_KEY` | none | Free ScraperAPI key (1000 credits a month) for itch.io pages. A page costs 10 credits; `SCRAPER_DAILY_LIMIT` caps a day at 30. VNDB and Steam need no key |
| `LLM_API` | none | A language model: a DeepSeek key, or address, model and key of any service that speaks the OpenAI API (OpenRouter, Ollama, LM Studio) |
| `TELEGRAM_BOT_TOKEN` | none | Notifications. Then ⋯ → Settings → Connections → Notifications → Connect |
| `COMPOSE_PROFILES` | none | `libretranslate` adds a translator of your own (several GB of models, 2 to 4 GB of memory) |

Translator and language model keys, MyJDownloader, the seedbox, the Telegram chat and the relay for Play together can also be set later in ⋯ → Settings.

To look around first, fill a library that has no games of its own yet with sixteen made-up games:

```bash
docker compose exec rpg-library node scripts/demo-library.js /games
```

<details>
<summary><b>Requirements</b></summary>

- Docker with Compose 2.24.4 or newer (the `!override` examples below need it), on a 64-bit system.
- Memory: picture analysis starts only with 2 GB or more; the OCR service may take up to 2 GB of its own (`OCR_MEMORY`) and gives it back after 10 minutes without pictures (`OCR_IDLE_SECONDS`).
- Disk: the images take about 1.5 GB (library 0.51, text on pictures 0.90), the build cache a few GB more. Then room for your games. Before an upload starts, the library checks that there is room to unpack about 1.5 times the archive.

**Skipping the text-on-pictures service.** Next to `docker-compose.yml` create `docker-compose.override.yml`:

```yaml
services:
  ocr:
    profiles: ["ocr"]
```

and put a line `OCR_URL=` in `.env`. `docker compose up -d --build` then neither builds nor starts it; only the reading of labels on pictures during a game's translation goes away. The repository has no such file, so `git pull` leaves yours alone.

</details>

<details>
<summary><b>Where files go</b></summary>

`GAMES_HOST_DIR` is mounted as `/games`:

- `/games/<game>`: the games, unpacked. Nothing is ever written into a game's folder.
- `/games/library.db`: the database.
- `/games/_saves`: cloud saves. `_saves/.history` keeps previous versions of slots.
- `/games/_media`: covers, screenshots, gallery index and thumbnails, downloaded models.
- `/games/_backups`: the daily backups.
- `/games/_old`: previous versions of updated or patched games.
- `/games/_trash`: deleted games, for 30 days.
- `/games/_inbox`: archives to install by themselves.
- `/games/_tmp_uploads`: uploads in progress.

`BACKUP_HOST_DIR` (`./backups` next to `docker-compose.yml` by default) is mounted as `/backups`, the second place for backups.

</details>

<details>
<summary><b>Development</b></summary>

```bash
docker compose -f docker-compose.yml -f docker-compose.dev.yml up -d --build
```

The API restarts on its own when `api/src` changes (`node --watch`). Vite serves the interface on port 5173 and looks for the API on `HTTP_PORT` from `.env` (8080 if unset). The game compatibility check runs only on request: `docker compose -f docker-compose.yml -f docker-compose.dev.yml run --rm --build compat`, with `COMPAT_USER` and `COMPAT_PASS` in `.env`.

</details>

<details>
<summary><b>Tests</b></summary>

```bash
(cd api && npm ci && npm test)                          # 2324 server and HTTP tests; needs ffmpeg, Redis for http.test.js, 7-Zip for the backup tests
(cd frontend && npm ci && npm run lint && npm test)     # ESLint and 510 unit tests of the interface
tests/e2e/run.sh                                        # 1467 Playwright tests in Docker, offline, desktop and phone widths
(cd ocr && python -m unittest test_pipeline)            # 22 OCR tests; needs numpy, pillow, opencv-python-headless
```

The server tests use Node's built-in runner and no network. External sources are faked; uploads and the game server run on real HTTP servers on free ports. Without `7zz` the 20 tests of backups and save archives are skipped. A separate check, `tests/compat`, opens every game of a library in headless Chromium and reports the scene it reached. `tests/demo` records and checks the browser demo. The screenshots above come from a demo library of made-up games (`api/scripts/demo-library.js`).

</details>

## Play together

The game runs in one browser, the host's. Guests see the picture, hear the sound and may press buttons; they never get the game's address or its files. Start it with **Play together** in a game's window or from the ⚙ menu inside the game. Guests join through an invitation, a six-letter code (⋯ → "Together"), or the "Connect" button on your own second device. A code is only a knock: the host lets the person in.

**At home and over Tailscale** nothing needs setting up. Devices on the same Wi-Fi connect directly. For Tailscale, and for Wi-Fi that keeps devices apart, the library answers STUN itself on **UDP 3478** (`STUN_PORT` in `.env`, `0` turns it off). Do not forward this port on the router: it is for the home network and Tailscale only.

**Over the internet**, behind a tunnel or on mobile data, the devices usually cannot reach each other directly, so a TURN relay is needed. Enter one in ⋯ → Settings → Connections → Play together (or in `.env`); "Check connection" there tests it from the browser you are in. Nothing calls a relay until you save one. Guests only get a 12-hour login; the secret stays on the server.

- **Cloudflare Realtime TURN**, nothing to open on the router. In the Cloudflare dashboard open Realtime → TURN, create a key and paste its key ID and API token under "Cloudflare" (or `TURN_KEY_ID` and `TURN_SECRET` in `.env`). The first 1000 GB a month are free, then it is billed per GB ([pricing](https://developers.cloudflare.com/realtime/pricing/)); a guest on a relay gets about 0.7 GB an hour. The picture is end-to-end encrypted: Cloudflare sees addresses and amounts of data, not the game.
- **Your own coturn** (`TURN_URL`, `TURN_SECRET`). Mimikin does not ship one. A minimal service next to the library, started with `docker compose --profile turn up -d` after adding it to `docker-compose.override.yml`:

  ```yaml
  services:
    coturn:
      image: coturn/coturn:<version>@sha256:<digest>   # pin the version and the digest you checked
      profiles: ["turn"]
      restart: unless-stopped
      network_mode: host        # relay ports are a range
      command: -n --use-auth-secret --static-auth-secret=${TURN_SECRET} --realm=mimikin --listening-port=3479
        --min-port=49160 --max-port=49200 --fingerprint --no-cli --no-tls --no-dtls
        --external-ip=${TURN_PUBLIC_IP}/${TURN_LAN_IP}
        --denied-peer-ip=10.0.0.0-10.255.255.255 --denied-peer-ip=172.16.0.0-172.31.255.255
        --denied-peer-ip=192.168.0.0-192.168.255.255 --denied-peer-ip=100.64.0.0-100.127.255.255
        --denied-peer-ip=fc00::-fdff:ffff:ffff:ffff:ffff:ffff:ffff:ffff
        --denied-peer-ip=fe80::-febf:ffff:ffff:ffff:ffff:ffff:ffff:ffff
  ```

  Then set `TURN_URL=turn:your.public.address:3479`, the same `TURN_SECRET`, and `TURN_PUBLIC_IP` and `TURN_LAN_IP` (the public address and the machine's address at home), and forward UDP 3479 and 49160–49200 on the router. Keep the `--denied-peer-ip` lines: without them a guest could reach other devices on your home network through the relay. The relay needs its own public IPv4 address (no CGNAT or DS-Lite).

Limits: the host's tab must stay in front, because a hidden tab stops drawing. Guests don't see the windows over the game (the ⚙ menu, rewind, hints, cheat menu) and see the host's language and translation. Saves, "Path" and moments stay the host's. Up to three guests; each one costs the host one more video encode. The game menu holds the host's saves, so only your own second device may open it unless you allow it for the room. At home the picture goes at 60 frames a second, through a relay at 30; to keep it at 30 everywhere, turn off "60 frames on the home network" in ⋯ → Settings → Status → About → For testing, or set `TOGETHER_FPS60=0`.

## Operating it

<details>
<summary><b>Windows, macOS, NAS, ARM</b></summary>

The project runs on Linux with Docker Engine on x86-64. The notes below follow from how the other systems work; none of them has been run by the project. If something is wrong, please open an issue.

- **Windows:** Docker Desktop with the WSL 2 backend. Clone and run inside the WSL home folder, not under `/mnt/c`: a folder shared from Windows into the VM makes big archives slow.
- **macOS:** Docker Desktop (Colima and OrbStack offer the same `docker` command). Give its VM at least 3 GB in Settings → Resources, because picture analysis counts only that part.
- **NAS (Synology, QNAP, Unraid, TrueNAS):** port 80 is usually taken by the NAS's own page, so set `HTTP_PORT=8090` in `.env`. At start the container gives the `games` folder to user `node` (UID 1000). If your NAS user is another one, run the container as that user with `user: "1026:100"` (your numbers from `id <user>`) under the `rpg-library` service in `docker-compose.override.yml`, or hand the folder over once with `sudo chown -R 1000:1000 /path/to/games`. Keep `games` on a disk of the NAS itself: SQLite is not reliable on an NFS or SMB share. Building the image is heavy for a NAS processor.
- **ARM (Raspberry Pi and other boards):** a 64-bit system is needed. Under 2 GB of memory picture analysis does not start by itself. An SSD is a better place for the games and the database than an SD card. The analysis helper image is x86-64 only.
- **Fedora, RHEL, other SELinux systems:** the `:z` on the games volume is already in `docker-compose.yml`. Put archives into `games/_inbox` by copying; `mv` keeps the file's label and the container is refused.

</details>

<details>
<summary><b>Changing ports</b></summary>

Set `HTTP_PORT`, `GAME_PORT` and `STUN_PORT` in `.env` and run `docker compose up -d`. Inside the container they stay 3000, 3001 and 3478. If the game port is not the one the page knows, or something else answers on it, a game does not open: the library shows the address it tried and what to change. Both TCP ports must be open in the firewall, and the STUN port for UDP on the home network (firewalld: `sudo firewall-cmd --permanent --add-port=80/tcp --add-port=8081/tcp --add-port=3478/udp && sudo firewall-cmd --reload`).

</details>

<a id="-updating"></a>
<details>
<summary><b>Updating</b></summary>

```bash
git pull && docker compose up -d --build
```

Games, the database and saves stay in the games folder. Take a backup first ("⋯ → Settings → Backups") before a jump to a new major version. ⋯ → Settings → Status → About says when a new version is out. Old images stay behind and take disk space; `docker image prune` removes them and does not touch your data.

**From 8.0 to 8.1.** The command above, nothing to set up. The first build takes a few minutes longer than before, because FFmpeg is now built from source. After the start the library does two things once, in the background: it rebuilds every gallery, one game at a time and only while nobody is using the app (the old gallery works until its turn), and it reads the text on pictures again (up to an hour per 3,000 pictures). An analysis helper needs a new image too, see "Analysis helper on another computer".

**From 7.x to 8.** The repository started a new history with 8.0, so `git pull` in a 7.x folder stops with an error. Update once with:

```bash
git fetch origin && git reset --hard origin/main
docker compose up -d --build
```

Your `.env`, `docker-compose.override.yml` and games are not in the repository and stay; changes you made to the repository's own files are discarded. After that `git pull` works as usual. The database is upgraded on the first start; games, saves, settings, keys, people and sign-ins stay.

- 8.0 publishes one more port, `3478/udp` (STUN for "Play together"). If something on the machine already uses it, the container does not start ("port is already allocated"): set `STUN_PORT` to a free number in `.env`, or `STUN_PORT=0`.
- If `docker-compose.override.yml` replaces the ports (`ports: !override`, see "Reverse proxy and HTTPS"), add `- "3478:3478/udp"` there as well: `!override` drops every port it does not list, the STUN one too.
- A `backups` folder appears next to `docker-compose.yml`. Nothing is written there until you turn it on in Settings, "Backups".
- Galleries are rebuilt once in the background; the first opening of a gallery may say it is being prepared.
- With picture analysis on, one more model is downloaded (face detection, 12 MB), and the OCR service reads picture texts again with its new version in the background (up to an hour per 3,000 pictures).
- A backup downloaded from 7.1 ("Download a backup") restores into 8.x.

**Update with a button.** The update helper in ⋯ → Settings → Status → About (Watchtower in HTTP API mode, or a compatible one) pulls a new image and restarts the container. It is for installs that run a ready image; with Compose and this repository, update with the two commands above. The helper gets access to Docker, which means the host, so let it listen only inside a network of its own.

**From 5.x or earlier:** games open on their own port, `GAME_PORT`; open it where you opened `HTTP_PORT`.

</details>

<details>
<summary><b>Reverse proxy and HTTPS</b></summary>

The library speaks plain HTTP. Outside your home network use Tailscale or a VPN, or put an HTTPS proxy in front of it. It needs two addresses, one for the library and one for the games, because a game's code must not get the library's sign-in: `mimikin.example.com` to port 3000 and `games.example.com` to port 3001. A subfolder (`/mimikin/`) does not work.

1. Publish the ports only to the proxy, in `docker-compose.override.yml`. The STUN port goes past the proxy and stays published:
   ```yaml
   services:
     rpg-library:
       ports: !override
         - "127.0.0.1:3000:3000"
         - "127.0.0.1:3001:3001"
         - "3478:3478/udp"
   ```
2. Tell the server, in `.env`:
   ```bash
   TRUST_PROXY=1                                  # one proxy in front; leave it out without one
   GAME_ORIGIN=https://games.example.com          # a page on HTTPS cannot open a game on HTTP
   ```
3. Caddy needs two blocks and no more, with certificates, WebSockets and large uploads handled by itself:
   ```caddy
   mimikin.example.com {
   	reverse_proxy 127.0.0.1:3000
   }

   games.example.com {
   	reverse_proxy 127.0.0.1:3001
   }
   ```

With nginx the same two servers need `client_max_body_size 0` (upload pieces are 16 to 256 MB), long `proxy_read_timeout` and `proxy_send_timeout`, `proxy_http_version 1.1`, and the `Upgrade` and `Connection` headers for live sync. An analysis helper that comes through the proxy also needs `proxy_buffering off;` for `/api/helper/`, so that thumbnails do not land on the proxy's disk.

</details>

<a id="-backup-and-restore"></a>
<details>
<summary><b>Backup and restore</b></summary>

"⋯ → Settings → Backups → Download a backup" makes a zip with the database, saves and covers, without the games, your password or any keys; with a backup password it is a locked 7z. "Restore from a backup" merges such a file in: your sign-in and keys stay, and the previous database goes to the trash for 30 days. Games whose folders are present come back whole; the others wait on the shelf with their play time, notes and saves until you upload the archive.

**By themselves.** Once a day the library writes a backup into `_backups` in the games folder and keeps the last 7 days, 4 weeks and 12 months. Once a week it opens the newest one and checks that the archive reads and the database is whole; a failed check turns red in "Backups" and goes to Telegram. A connected Telegram bot sends the same backup once a day when something changed, in parts if it is large. `BACKUP_AUTO=0` turns the daily backup off.

**A second place.** Backups next to the library protect against a mistake, not against a broken disk. Set `BACKUP_HOST_DIR` in `.env` to a folder on another disk or a network share and run `docker compose up -d`, then switch on "Also put backups here" for that folder in Settings, "Backups". The folder must be a mounted disk of its own: a plain folder, like the default `./backups`, shows as "not connected" and nothing is written there. The second place takes backups only with a backup password set, and compares each copy with the original after writing. Mount a network folder with `soft,timeo=50` (NFS), so a switched-off NAS does not hang the server.

By hand, stop the container first (a copy of a running database can be broken) and copy `library.db` (with `-wal` and `-shm` if present), `_saves/` and `_media/.secrets.key`; without that key, keys saved in Settings must be entered again. A manual copy holds your sign-in and encrypted keys, so treat it like a password. `deploy/` holds the scripts of the project's own server and is not part of an install.

</details>

<a id="optional-services-next-to-the-library"></a>
<details>
<summary><b>Optional services next to the library</b></summary>

**LibreTranslate** is the last translator in the queue: no limits and no internet, but weaker with Japanese. It runs in the same compose project and the library finds it by name, nothing to enter in Settings. Turn it on with one line in `.env` and run `docker compose up -d`:

```bash
COMPOSE_PROFILES=libretranslate
```

Its first start downloads language models, several GB; `LT_LOAD_ONLY` limits the languages and `LIBRETRANSLATE_MEMORY` its memory. A LibreTranslate of your own elsewhere goes into ⋯ → Settings → Translation or `LIBRETRANSLATE_URL`.

**A language model** does not run in the compose project. Use a service (DeepSeek, OpenRouter) or your own model in Ollama or LM Studio, and enter its address, model and key in ⋯ → Settings → Language model or `LLM_API`. "Check model" there tries it before anything is spent.

</details>

<details>
<summary><b>Picture analysis, models and the inbox</b></summary>

The server goes through your games' pictures in the background: each frame gets a vector and tags. Picture search, the feed, the tags and the faces in Who's who depend on it. It is on by default and can be switched in "⋯ → Settings → Analysis" (no restart), where a queue shows what is left. Quiet mode takes about one CPU core, Fast up to three. It does not start under 2 GB of memory. A large library takes a few days the first time, then minutes per new game. Models (about 750 MB) are downloaded once from Hugging Face into `games/_media/_models` and checked by sha256; with the analysis off nothing is downloaded.

A `.zip`, `.7z` or `.rar` put into `games/_inbox` joins the library by itself. The folder is checked every 15 seconds and an archive is taken once its size has stopped changing. Parts named `.part1.rar`, `.part2.rar` wait for each other. A failed archive goes to `_inbox/_failed`; ⋯ → Statistics → "Space" lists what lies there. `INBOX_DIR` moves the folder.

</details>

<details>
<summary><b>Analysis helper on another computer</b></summary>

Picture analysis is the slow part of a large library. A second computer, ideally with an NVIDIA graphics card, can do it instead of the server: the server prepares thumbnails, the helper runs the models and sends the answers back. A current helper also glues scene frames from their layers. The server checks the helper's results against its own and stops using a helper whose results differ.

1. ⋯ → Settings → Analysis → "Connect a computer": a name, with or without a graphics card, and the server address as that computer sees it (an IP, or a Tailscale or NetBird name, not `localhost`). Mimikin shows one `docker run` line with a key. The key is shown once; lost it, press "New command".
2. Build the image on that computer (below) and paste the line. The helper only goes out to the server, so no firewall rule is needed. It downloads its models from your server on the first start and shows up as "Connected".

Thumbnails of frames and whole layer pictures from every game go to that computer: connect only a computer you own. The helper keeps no pictures on disk (the line has `--tmpfs /tmp` for that); they stay in its memory, up to 1 GB. By default it is let in only from the home network and Tailscale; from elsewhere the key needs "Allow access from outside the home network" and an `https://` address.

**The image.** There is no ready helper image; build it from this repository on the helper computer:

```bash
docker build -f Dockerfile.helper -t mimikin-helper .
```

The image holds the helper's code, Node, FFmpeg and, for the graphics card, CUDA libraries from NVIDIA and ONNX Runtime from Microsoft's NuGet package, checked by sha256. It has no games, no models and no sign-in data. It is x86-64 only. `mimikin-helper:latest` is what the "Connect a computer" window uses by default; another name goes into its "Helper image" field. After a server update the helper says "Out of date": run `git pull` in the repository folder on that computer, build the image again, remove the old container with `docker rm -f mimikin-helper`, press "New command" and paste the new line. The models stay in their volume and are not downloaded again.

With a card you need the NVIDIA driver, and on Linux also the NVIDIA Container Toolkit; on Windows, Docker Desktop with the WSL 2 backend and a current driver on Windows itself. "Without a graphics card" runs the same image on the processor: slower, about like the server itself, but it takes the load off the server.

</details>

<details>
<summary><b>When something goes wrong</b></summary>

- **Forgot the password:** there is no mail server, so run `docker exec -it <container> node scripts/reset-password.js` (container name from `docker ps`). It asks for the new password twice. With a person's name as an argument it resets that person.
- **Forgot the PIN:** lock the library and press "Forgot the PIN?"; signing in with your password clears it.
- **Adding or locking out a person:** Settings → Users. "Close sign-in" signs the person's devices out and keeps their data, "Delete" keeps saves and notes in backups, "Reset password" gives a new temporary one.
- **The page says the database did not open:** the server stays up and says why (permissions, full disk, damaged file). It does not change the file. The exact error is in `docker logs <container>`, on the line starting with `[DB]`. If the container cannot take ownership of the games folder it stops earlier, with a line starting `Mimikin did not start`.
- **An XP, VX or VX Ace game does not start:** these games need the separate games address (`GAME_ISOLATION` must not be `off`). The game window says when a game is bigger than `RGSS_MAX_MB`.
- **Reporting a problem:** Settings → Status → About shows recent server warnings and has "Copy problem report". Keys, cookies, passwords, paths and game titles are removed on the server. "Log" next to it keeps the server's messages across restarts. Paste the report into a [bug report](https://github.com/Raven632/Mimikin/issues/new?template=bug_report.md).

</details>

## Under the hood

<details open>
<summary><b>Game isolation</b></summary>

Games are served from a separate origin (`GAME_PORT`). A game gets its files and saves only by a key in its address: an HMAC of the session secret, the game and its folder. Signing out or replacing the game changes it, and every path has to stay inside that game's folder. A Content-Security-Policy keeps the game's code from calling other sites, and the library's API checks Fetch Metadata (`Sec-Fetch-Site`), so a game cannot call it either. The library opens the game full-screen in a sandboxed frame and talks to it with `postMessage`.

</details>

<details>
<summary><b>NW.js in the browser</b></summary>

`api/public/rpg-fixes.js` gives PC builds what they expect from NW.js: stand-ins for Node's `fs` and `path`, a per-game `localStorage` namespace, cloud saves with an offline queue and conflict detection, a touch gamepad, the iOS audio unlock, and error reports back to the server.

</details>

<details>
<summary><b>RPG Maker XP, VX and VX Ace</b></summary>

These games run on mkxp-z with the RetroArch web frontend, compiled to WebAssembly. The engine has no network code, and the game's Ruby scripts stay inside it. Two pinned builds sit in `api/src/rgss/`: build 3 uses JSPI, so the page keeps drawing while a file is on its way (Chrome 137+, Safari 27+, Firefox 153+); other browsers get build 2. The server checks both against their sha256 at start. The browser reads a game file by file, only what the game asks for, and keeps the pieces in its cache, so a 2 GB game starts after a few MB and the next start downloads almost nothing. Saves are written as the game's own Windows files and synced to the server. MIDI music plays through the TimGM6mb sound font. `tools/rgss-core-kit` rebuilds the engine from pinned sources in Docker; the complete source of the shipped builds is described under "Third-party code".

</details>

<details>
<summary><b>Spine and Live2D</b></summary>

Mimikin ships no Spine runtime and no Live2D code. When a game brings its own player (pixi-spine, the Live2D Cubism Core, a pixi-live2d-display build or its own plugin), the server only finds those files in the game's folder, and the browser loads them into a separate frame on the games address, never into the library page. If a game has no player, the owner can upload a spare one in ⋯ → Settings → Analysis → "Spine and Live2D": [pixi-spine](https://github.com/pixijs/spine/releases), the [Live2D Cubism SDK for Web](https://www.live2d.com/en/sdk/download/web/), [pixi-live2d-display](https://github.com/guansss/pixi-live2d-display/releases) or [PixiJS](https://github.com/pixijs/pixijs/releases), from their official pages and under their own licenses ([Spine Runtimes License](http://esotericsoftware.com/spine-runtimes-license), the Live2D Proprietary Software License and Open Software License, MIT). The file stays on that server and is given only to that frame. Without a separate games address (`GAME_ISOLATION=off`) these albums show a still frame.

</details>

<details>
<summary><b>Resumable uploads</b></summary>

Archives go up in pieces sized to the connection (16 to 256 MB) and resume by a file fingerprint: name, size and a hash of the first and last megabyte. That works after a reload or from another device. Unpacking runs in the background and is finished after a server restart. On iOS the response to a large request never resolves, so the page confirms each piece with a short status request instead.

</details>

<details>
<summary><b>Saves and rewind</b></summary>

Writes are atomic (temporary file, then rename). The history per slot is thinned: the last five, then one per 10 minutes, at most 30. Conflicts are decided by the client's save time. Rewind points are saves that carry their playthrough, so rewinding follows the run you are in.

</details>

<details>
<summary><b>Updates and patches without copies</b></summary>

A patch is laid over a hard-linked copy of the game (`cp -al`). Changed files are unlinked before they are replaced, so the previous version keeps its own. Where a patch's files go is found by matching them against the game's files, case-insensitively.

</details>

<details>
<summary><b>Gallery index and scenes</b></summary>

Only the first 40 bytes of each picture are read: PNG `IHDR`, WebP `VP8`/`VP8L`/`VP8X` and RPG Maker's encrypted headers give the size. Size and byte density sort pictures into CG, characters, backgrounds and layers. Names group frames into albums, and the game's own events, read from its map and common-event files, give scenes with dialogue, choices, music and the pictures the game moves. Gallery builds run in a separate low-priority process, a build that fails leaves the previous gallery in place, and the browser composes scene frames itself from the layers, so the server mostly serves files. Thumbnails are WebP, made once by FFmpeg; files of earlier builds that nothing uses are deleted after 14 days. Picture search runs a quantized CLIP model in `onnxruntime-node`.

</details>

<details>
<summary><b>Data lookup</b></summary>

A lookup tracks which sources did not answer (`AsyncLocalStorage`), so "not found" and "could not ask" are different results: a source that did not answer is asked again within hours. Titles are cleaned and compared by a Dice coefficient; a date in a folder name counts as the version. ScraperAPI requests are capped by a daily credit budget.

</details>

<details>
<summary><b>Translation and the language model</b></summary>

Texts are taken from the game's data and plugin files, with what is shown told apart from what is code. They are translated by the engine you pick and kept in the database, one record per string for all games. The game server swaps them in as it serves a file, so the game on disk stays the original. Labels on pictures are read by a separate OCR service (`ocr/`, Python, ONNX) and drawn over the picture in the page. The language model gets a scene at a time, with the game's words fixed beforehand. Spend is counted per request and listed in Settings.

</details>

<details>
<summary><b>Operations</b></summary>

SQLite in WAL mode. Telegram alerts: everything but problems arrives without sound, at most 10 messages an hour. Backups run by themselves, from the menu, or from `rpg-backup.timer` at 04:00; `deploy/backup.sh` writes the archive of the project's own server. Background jobs are listed in Settings, "Tasks". The deploy path is described in "How it ships".

</details>

## Stack

| Part | What |
|---|---|
| Server | Node.js 22, Express, Socket.io, SQLite, Redis |
| Interface | React 19, Vite |
| Engine for XP, VX, VX Ace | mkxp-z and RetroArch, WebAssembly (GPL-3.0-or-later) |
| Services | OCR in Python (`ocr/`), LibreTranslate (optional), analysis helper (optional) |
| Tools | FFmpeg, 7-Zip, Docker Engine |
| Tests | Node test runner, Playwright, unittest |
| CI/CD | GitHub Actions, pull-based deploy with systemd timers |

## Status

8.1.0 is the current release. Mimikin is a one-person project, and I run it on my own home server.

Known limits:

- RPG Maker MV, MZ, XP, VX and VX Ace only. A 2000/2003, WOLF RPG, Ren'Py, Unity or KiriKiri game is recognised on upload and refused with the engine's name.
- For XP, VX and VX Ace games there is no gallery, translation, cheat menu or rewind yet.
- Games with heavy custom plugins can fail. `tests/compat` opens every game of a library in headless Chromium and reports how far each one got.
- Picture search and analysis download their models from Hugging Face on first use.
- Play together over the internet needs a TURN relay.

Every release is in the [changelog](CHANGELOG.md).

> [!WARNING]
> Running 6.0? Update. In 6.0 a game's address key could be used to read the whole library folder. Back up first (⋯ → Settings → Backups); the database migrates itself on first start. The license also changed from MIT to AGPL-3.0, and game data now comes from itch.io (by link), VNDB and Steam. Settings moved into the library, and a key in `.env` still wins over one typed there.

## License

Copyright © 2026 Raven. Mimikin is free software under the [GNU Affero General Public License v3.0](LICENSE) (AGPL-3.0-only). You may use, study, change and share it. If you share a changed version, or run one for other people over a network, you must publish its source under the same license. Borrowed components and their licenses are listed in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

### Third-party code

The engine for RPG Maker XP, VX and VX Ace games (mkxp-z with the RetroArch web frontend, built for the browser) is not Mimikin's code. It is GPL-3.0-or-later and sits in the repository as two pinned builds: the server checks their sha256 at start and serves nothing else. The complete source of each build is in the release [rgss-core-sources-2026-12-12](https://github.com/Raven632/Mimikin/releases/tag/rgss-core-sources-2026-12-12), and every server offers it next to the engine (`/rgss/core/<build>/SOURCE.md` on the games address).

Mimikin ships no Spine runtime and no Live2D code. Spine sets and Live2D models play with the player that the game itself brings, loaded from the game's folder into a frame on the games address. If a game has none, the owner can upload a spare one in Settings → Analysis → "Spine and Live2D", taken from its official page under its own license (Spine Runtimes License, Live2D licenses); it stays on that server and is given only to that frame. Without a separate games address (`GAME_ISOLATION=off`) these albums show a still frame.

New third-party code is checked before it goes in: who maintains it, what its install and build scripts do, whether it reaches the network, whether it hides data. npm packages are pinned by lock files, the engine by commit and sha256, and models are checked by sha256 when downloaded. Not everything was read line by line: the engine's code was searched for network access, program starts and hidden data, and about 8 % of what its fork adds was read in full. Docker base images are pinned by digest, GitHub Actions by commit, the 7-Zip download by sha256, and FFmpeg is compiled from Debian's source package, whose signature apt checks. Licenses and sources: [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

## Thanks

Mimikin is built on other people's work. mkxp-z and RetroArch run the XP, VX and VX Ace games, with TimGM6mb for their MIDI music. PaddleOCR (through RapidOCR) and manga-ocr read the text on pictures. LibreTranslate with Argos models translates without a cloud service. CLIP, in Xenova's ONNX export, powers picture search, and the WD tagger gives picture tags. FFmpeg makes the thumbnails, 7-Zip opens the archives, and Fira Sans and Tiny5 set the type. Licenses are in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
