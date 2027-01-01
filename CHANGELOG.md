# Changelog

All notable changes to this project are documented here.

## [8.1.1] — 2027-01-01

A security update, and we recommend it to everyone. Versions 8.0.0 to 8.1.0 read text on pictures with Pillow 12.3.0,
which has known holes, five of them critical. Nothing to set up: `git pull && docker compose up -d --build`.

Coming from 8.1.0, the database does not change, galleries are not rebuilt, pictures are not read again, and an analysis
helper keeps working as it is. Coming from 8.0, you also get everything 8.1.0 does once after the update: see "Upgrading
from 8.0" below. On 7.x or older a plain `git pull` does not work: see "Updating" in the README.

### Security

- **The text-on-pictures service uses Pillow 13.0.0**, which closes 43 known holes. In the worst of them a prepared
  picture could run somebody else's code, and this service opens pictures from the games you add. We found no way to do
  that through Mimikin: the library sends the service only PNG files and checks their size first, while the critical holes
  need other formats or functions Mimikin never calls. We went by the published descriptions and did not try the attacks
  ourselves, so please update anyway.
- **The service opens PNG only.** It used to recognise every format Pillow knows, which is where most of these holes are.
  Nothing changes for your games, because the library never sent it anything else.
- **Python packages are watched too.** The monthly check for new versions did not cover this service, which is how the old
  Pillow stayed.

### Fixed

- **"Sign out" says so when it did not work.** Without a connection, or while the server restarted, the page showed the
  sign-in screen although you were still signed in, and a reload opened the library again. Now you stay where you are and
  see "Connection to server lost", and nothing is cleared until the server confirms. This is about the menu and
  Settings; the lock screen already did it.
- **"Forgot PIN?" clears the PIN on a slow connection too.** If the answer to the sign-out came a moment after the live
  connection closed, the forgotten PIN stayed, and the next lock asked for it again.

## [8.1.0] — 2026-12-31

**Upgrading from 8.0:** `git pull && docker compose up -d --build`, nothing to set up. The database gets one new table on
the first start; games, saves, settings, keys, people and sign-ins stay. Afterwards the library does two things once, in
the background: it rebuilds every gallery, one game at a time and only while nobody is using the app (the old gallery
keeps working until its turn), and it reads the text on pictures again. The first build takes a few minutes longer than
before, because FFmpeg is now built from source. If you use an analysis helper, build its image again too. On 7.x or
older a plain `git pull` does not work: see "Updating" in the README.

### Added

- **Appearance.** Some games let the player choose how the main character looks: hair, outfit, body. The gallery now shows
  one look in every scene, cover and moving tile: the one you pick, otherwise the one from your latest save, otherwise the
  one the game starts with. The "Appearance" button is above the scene list (in "Filters" on a phone). Each person has a
  choice of their own.
- **Stacks of similar pictures.** Three or more neighbours in an album with the same drawing, such as another face or
  a slightly different tone, are one tile with a count. A click opens them in place, "Collapse" folds them back, and the
  arrows in the viewer still go through every picture.
- **Hide the game with one tap.** On a phone the on-screen controls have a "hide" button: the screen goes dark, the game
  pauses and falls silent, a tap brings it back. RPG Maker XP, VX and VX Ace games have it too. A short two-finger tap now
  hides everything on Home, in the Library, in Find and in the game window as well.
- **Large answer buttons on a phone.** Held upright, up to four answers stand under the picture as buttons, and one tap
  answers. Where they do not fit, the first tap on a line highlights it and the second one answers.
- **"Undo" after changing several games at once.** A status, rating or list set for the selected games can be taken back;
  every game gets its previous value.
- **Search in the Library forgives a typo** (one per word) and the wrong keyboard layout, Russian or English, and says that
  what it found is only similar. A game hidden by a status or a filter is offered with one button.
- **Space** lists the archives the library could not accept (`_inbox/_failed`) and has a line for the library's own
  backups.
- **Leftover gallery pictures are deleted.** Once a day, when nobody is using the server, pictures of earlier gallery
  builds that nothing points to any more are deleted once they are older than 14 days. Favorites, moments and covers do
  not depend on them. `VIEW_PREP=0` turns this off.

### Changed

- **Gallery scenes are closer to the game.** They follow the order of the game's own recollection list or room, take their
  names from it, and have better covers. Scenes that were missing are there now, including several scenes that share one
  animation. Pictures appear, fade and move at the game's pace, blend modes and layered pictures sit where the game puts
  them, a picture the game has taken away goes dark instead of staying bright, and up to four background sounds play at
  once.
- **Long choice branches play.** A branch that was too long used to be a grey option; now it is loaded when you get to it.
- **The scene player** has one row of buttons; sound, skip, speed and language are under "More". On a phone the Scenes
  header is one row too, and the rest is in "Filters".
- **Home shows what you really play.** "Continue" and "Recently played" list games you played for 10 minutes, or 3 with
  a save, and games you marked "Playing" yourself. "Not started" shows different games every day. When the game in
  "Continue" is open on another of your devices, the big picture says so and offers "Play here".
- **The Library remembers your place**, your order and your filters. "See all" on Home, a list or a tag opens it for one
  visit only. Titles that contain the word come first in search, and Enter opens the best match.
- **Phones held sideways, tablets and narrow windows** have layouts of their own on Home and in the Library: sheets from
  the bottom, whole titles in "List", no covers under the camera cutout. Very wide and vertical covers are shown whole.
- **Over a running game.** The ⚙ menu pauses the game (not while guests play along). All panels share one header and
  one close button. On-screen buttons step aside for the dialogue and stand out on bright scenes, and a wide keyboard
  covers less of it. Back and Escape close the open panel first instead of leaving the game.
- **Rewind** shows the lines as a conversation: who said it, the whole text, the newest at the bottom.
- **Cheat menu.** Search results and starred cheats come first, "Undo" returns the number you started from, and "On: 3"
  opens a list where each mode can be turned off by itself.
- **Play together and Nearby on a phone** are sheets at the bottom, or a strip on the right when the phone is held
  sideways, and the picture moves out from under them. The host's first screen has only the code, the link, the people and
  "Stop"; the rest is in "Room settings". A guest can hide their own screen with two fingers.
- **Less gold.** Gold is for the main button, what is selected, actions and scores. The list of shortcuts is grouped by
  place.
- **Smaller images.** The library image takes 0.51 GB on disk instead of 1.21, the text-on-pictures image 0.90 GB instead
  of 1.09. FFmpeg is built from Debian's own source package with only the parts Mimikin uses, so covers and thumbnails are
  made sooner. Pictures in rare formats (SVG, ICO) are shown as they are, without a small copy. The engine files for XP, VX
  and VX Ace games (38 MB) are a layer of their own and are not written again with every update.
- **The app opens faster**, and after an update the browser downloads much less. If the connection drops while a window is
  loading, the library stays on the screen.
- **Text on pictures** is read faster. The models load with the first picture and leave the memory after 10 minutes
  without pictures; `OCR_IDLE_SECONDS` in `.env` changes the time, `0` keeps them loaded.
- **Self-hosting.** On systems with SELinux the pull-based deploy reads the file labels before it stops the old version, so
  the library is away for less time (`DEPLOY_WARM_MAX`, in seconds; `0` turns it off). Crashed helper processes no longer
  leave core dumps on the host. Server tests live in `api/tests/`, split by topic.

### Fixed

- **"Continue" could open an older save** when you had played on another device while Home stayed open, or when the game was
  still running there. It starts from the newest place now.
- **A failed gallery build no longer replaces a good gallery.** The old one stays and the build is repeated later. Broken
  files in the picture cache are noticed and made again.
- **"Where you left" is no longer lost** when you lock the phone, leave while the game is hidden, or leave before a moment
  has been sent.
- **Search on a phone and a tablet:** a second tap on the magnifier hides the field and clears the search.
- **The Library no longer opens empty after an update from 7.x.** A saved filter or order that does not exist any more becomes
  "All" and "Newest first".
- **Taps in a running game do only what you aimed at.** Lists on the left side of the picture can be tapped (the stick's
  invisible area used to take the tap), a tap outside a panel only closes it, and a double tap on an answer no longer
  answers the next question too.
- **"»", a held finger and RT on a gamepad only skip the text.** They also pressed the game's own Ctrl, and in some games
  the dialogue disappeared or kept running.
- **Hiding a game hides all of it**, notices and the "Play together" badge too, and it stays silent until you bring it back.
- **Rewind:** closing it while a point is loading cancels the jump, and a server that does not answer is no longer shown as
  "No points yet".
- **Play together:** while the guest has control, the host's taps no longer reach the game's answers and menus, and the
  arrow keys work again after a click in the room's panel. A game started from "Together" no longer closes itself.
- **The PIN lock** no longer locks the library while you read by tapping the picture.
- **Some games on an iPhone did not hear Z and taps**, because two plugins read the buttons twice in one frame.
- **Scenes:** the same menu met twice keeps two separate answers, "Auto" waits while the picture is hidden, a jingle
  interrupts only the music, and "Watch in a row" keeps its sound on an iPhone.
- **Gallery viewer:** the open picture is loaded before its neighbours, one that did not load is asked for again and then
  offers "Try again", and `P` works while the controls are hidden.
- **Upload: an archive that failed to unpack is not lost on a full disk.** It stays on the server and is moved to
  `_inbox/_failed` later. The same archive rejected twice takes the space once.
- **Text on pictures no longer stops finding text** after the first label that had to be read on its own.
- **Picture analysis no longer gets stuck** when it is switched off and on, when a batch of the analysis helper fails, or
  while somebody is using the app.
- **DeepL Free after its one-time 1,000,000 characters.** The key answers "limit" while its own counter shows 0 used. The
  text goes to the next service, DeepL is tried again once an hour, and Settings says that it refuses.
- **The text-on-pictures service no longer tries to send usage statistics to Microsoft.** onnxruntime has this telemetry
  switched on in its Linux builds; it is off now, in the service and while its image is built.

### Security

- **Packages that check and build the interface:** cross-spawn 7.1.2 (GHSA-ghv9-86vm-4v8m, GHSA-m6qr-m48x-3xhh,
  GHSA-w3gc-668g-rf8f), minimatch 11.0.31 (GHSA-3924-r96c-gp9w, GHSA-p9q2-3w37-w9wr) with brace-expansion 5.1.6, and
  semver 6.3.2 (GHSA-rfgr-cjwv-66j6). They never reach the finished site, so a running library was not affected.
- `npm audit` still reports tar 7.5.24 in the server's packages: the rest is fixed only in tar 8, which sqlite3 and
  the onnxruntime-node version used here do not accept. Mimikin uses tar only while packages are being installed, and the
  finished image no longer contains it.

## [8.0.1] — 2026-12-23

A security update. **Everyone should update; do it today if people outside your home network can open your library.**
In 8.0.0 and every earlier version, one request could stop the server, without signing in. These holes stop the server;
they do not open games, saves or passwords. Nothing to set up: `git pull && docker compose up -d --build`. The database
does not change and galleries are not rebuilt. On 7.x or older a plain `git pull` does not work, because the repository
started a new history with 8.0: the one-time commands are in the release notes of v8.0.0 on GitHub.

### Security

- **One request without signing in could stop the server.** A compressed request with a few extra bytes after it ended
  the server process, on the library's port and on the games port (GHSA-27r3-jxmh-p828, body-parser 1.20.9). Docker
  starts it again, but whatever it was doing breaks off, and the request can be repeated.
- **A connection cut off at the right moment could stop it too.** Also without signing in: a WebSocket request to any
  address other than live sync, dropped at once (GHSA-v775-f652-7rv6, engine.io 6.6.13).
- **A signed-in person can no longer fill the server's memory through live sync**, or stop it that way:
  GHSA-c8pq-854x-25q2 in engine.io; GHSA-37g9-w4hg-h9qr, GHSA-rx28-c24h-x234, GHSA-w7p6-25gg-jppr,
  GHSA-8862-65x6-997w and GHSA-25qv-j4h4-x525 in ws 8.23.4.
- **The limit on sign-in attempts counts correctly** when an attempt ends after its 15-minute window
  (GHSA-j3cq-92fq-qg5f, express-rate-limit 8.7.5).
- **More known holes closed in packages**, although we found no way to reach them through Mimikin: express-rate-limit
  (GHSA-cppf-2hm6-mrvm), qs 6.16.2 (GHSA-6pq8-jhm2-2vcw, GHSA-w4cr-vjpx-p82q), ip-address 10.7.4 (GHSA-rxp7-6hxx-x8q5),
  semver 7.8.6 (GHSA-rfgr-cjwv-66j6), tar 7.5.24 (GHSA-ph3c-p786-j4rp) and nine in undici 6.29.2.
- `npm audit` still reports tar in the server's packages: the rest is fixed only in tar 8, which sqlite3 does not
  accept yet. Mimikin uses tar only while the image is built, never for the archives you upload. In `frontend` it
  reports cross-spawn, minimatch and semver, which only the build and the linter use; the finished site has none.

### Fixed

- **Tabs of "What's next" on a phone** use the whole width under the title. In 8.0.0 they stopped short under
  "See all" and scrolled sooner than they had to.

## [8.0.0] — 2026-12-18

**Upgrading from 7.1:** the database is upgraded on the first start; games, saves, settings, keys, people and
sign-ins stay. Before you update: 8.0 publishes one more port, `3478/udp`, for "Play together". If it is taken, set
`STUN_PORT` in `.env` to a free number (`0` turns it off), and if `docker-compose.override.yml` replaces the ports
with `!override`, add that port there too. Galleries are rebuilt once in the background. Details are under
"Updating" in the README.

### Added

- **RPG Maker XP, VX and VX Ace games.** They are recognised on upload, get a cover from their title picture, and
  run in the browser on mkxp-z with the RetroArch web frontend. The engine ships in the repository as two pinned
  builds (GPL-3.0-or-later; complete source in the release `rgss-core-sources-2026-12-12`). The browser fetches only
  the files a game reads, so a 2 GB game starts after a few MB. Cloud saves, save history and play time work as for
  MV and MZ; MIDI music plays through the TimGM6mb sound font. These games need the separate games address.
- **Play together.** Up to three guests see and hear your game from their own devices and can take the controls:
  together, take turns, watch only, or "Two heroes" with a second hero. Join by invitation, a six-letter code or
  "Connect" on your own second device. A STUN responder on UDP 3478 helps at home and over Tailscale; over the
  internet a TURN relay (Cloudflare or your own coturn) is set in Settings, with "Check connection".
- **Ghosts.** People of your library in the same game walk on your map: balloons, short phrases, notes left on the
  map, an item handed over. "Here now" lists who has the library open; anyone can hide in "For others".
- **Recommendations.** Recommend a game or send pictures to someone in your library; they land on the "From friends"
  shelf.
- **Who's who.** A game window tab with the game's people: faces from the game's pictures, names in your language,
  their scenes, and the numbers the game keeps for them, such as affection or trust. Inside the game the menu lists
  the people you have met.
- **Help inside the game.** A "Choices" tab with the map of every choice, "Endings of the game", "Where to go" with
  "Show the way" and "Take me there", a quiet line when a scene you have not seen is nearby, optional icons on risky
  answer choices, an easier battle after a second defeat, "Previously in the game" after a break with your own note
  for next time, the author's notes in the game menu, and "Saves found" for saves that came with the game.
- **In-game comfort.** Auto text and instant text, the picture without the text box (`V`), phone gestures (hold to
  run the text, two fingers to zoom or hide), the mouse wheel for earlier lines, a cheat menu in plain words, and
  moments kept in three shelves.
- **A language model, if you want one.** DeepSeek, or any service with the OpenAI API (OpenRouter, Ollama, LM
  Studio): "Ask the game", "What to do next?", library search in your own words, scene titles, "What the game is
  about", short notes in Who's who, recaps, and translation of whole scenes. Every paid button shows its price in
  cents, "Check model" tests the key first, and Settings lists what was spent.
- **Translation.** "Game words" pins names, places, items and menu words for the whole game. Long messages are
  translated as one piece, "As you play" translates each place when you reach it, text kept in plugin files is
  translated too, and a game that already has your language says so before you start.
- **Gallery window.** Feed, Favorites and Scenes in one window. Scene replays show the game's choices as buttons,
  put pictures together from their layers as the game does, play animations at the game's pace one loop at a time
  with the game's music and voices, and have "No spoilers". The gallery also opens from the game menu.
- **Picture analysis.** A queue in Settings, Analysis, a face detector for Who's who, and an analysis helper: another
  computer, with or without an NVIDIA card, takes the analysis over the network. Its image is built from
  `Dockerfile.helper`; there is no published image.
- **Backups by themselves.** One a day in `_backups`, kept for 7 days, 4 weeks and 12 months, the newest checked once
  a week, an optional second place on another disk (`BACKUP_HOST_DIR`), all backups restorable from one list, and
  Telegram delivery in parts.
- **Looking after the server.** A "Tasks" tab with every background job, a server log that survives a restart, an
  outside watchdog address, a Telegram message when the server is back after a cut, and a database snapshot in the
  pull-based deploy that comes back with a failed update.
- **Lock and disguise.** A PIN screen when you step away and a neutral tab title and icon. "Don't show" hides the
  picture tags you never want to see, for your account only.

### Changed

- **A calmer interface.** Home has one big picture and rows of covers, the game window shows at most five tabs,
  Settings has two parts, "Personal" and "Server", with 13 sections instead of 19, and there are fewer tooltips.
- **Spine and Live2D play with the game's own player** in a separate frame on the games address. If a game has no
  player, the owner can upload one from its official page in Settings, Analysis, "Spine and Live2D". Without a
  separate games address (`GAME_ISOLATION=off`) these albums show a still frame.
- **Picture tags are shown in English** in every language; Russian and German words still find them. A game's tags
  are sorted alphabetically.
- **Faster.** Gallery builds run in their own low-priority process, the browser composes scene frames itself, the
  Feed answers sooner, and a gallery rebuild no longer throws away pictures the device already keeps.
- **Data lookup.** A source that did not answer is asked again within hours, and a date in a folder name counts as
  the version.
- **Dependencies.** multer 2; Docker base images are pinned by digest and the 7-Zip download by sha256, GitHub Actions
  by commit; Dependabot opens one update a month. CI also runs the backup and save tests that need 7-Zip.

### Removed

- **pixi.js, pixi-live2d-display and `@pixi-spine` are no longer part of the interface.** Mimikin ships no Spine
  runtime and no Live2D code.

### Fixed

- The demo library command from "Quick start" works after the first start: it fills a library that has no games yet.
- MV and MZ games no longer stop on "ResizeObserver loop completed with undelivered notifications" on an iPhone.
- MZ games whose plugins read a global save before the database loads no longer stop at start.
- Saves of games that put their title in the slot name count for play time and "Continue" again.
- "Load saves from file" keeps replaced settings in the save history and refuses MV saves for an MZ game, and the reverse.
- Swiping with covers hidden (`H`) no longer stutters on an iPhone.
- After an update the page reloads quietly instead of showing "Page broke".
- A dropped seedbox connection no longer stops the transfer until a restart.
- A restart no longer reruns every background job at once.
- Two first-setup requests at the same moment no longer crash the server: the first creates the owner, the second is refused.
- Escape, Tab and "back" right after answering a question go to the window under it, not to the question that is fading out.
- "Game words": what you type while an edit is being saved is no longer overwritten; the field, the spellings, the gender
  buttons and "For all games" wait until the save is done.
- Closing the "View" pop-up of the library with the keyboard no longer pulls the focus back to its icon after you moved on.
- "Close" on the message that games do not open on this device no longer opens a broken game window for a person;
  the owner still gets "Open anyway".
- An archive from the inbox no longer waits on "Replace or separate?" until a restart when its time ran out just as
  Replace failed; it becomes a separate game a few seconds later. Of two answers at once, the first one wins.

## [7.1] — 2026-11-04

**Upgrading from 7.0:** nothing to do by hand. The database gets its new columns and tables on the first
start and your games, saves and settings stay as they are. A backup first is still cheap: "⋯ → Settings →
Backups". The first load rebuilds the gallery indexes once.

### Added

- **More than one person in a library.** The owner adds people in Settings, "Users": a name and a temporary
  password; at the first sign-in the person picks their own. Everyone sees the same games, and each person has
  their own saves, moments, path, play time, rating, status, notes, lists and saved games. Only the owner adds,
  edits, deletes or shelves games and changes settings. People get a name and a picture, their sign-in can be
  closed and opened again, and a person can be removed and brought back. Backups carry people and their saves but
  not their passwords. `node scripts/reset-password.js <name>` resets one person.
- **Library, much further.** A "View" row (details, large, list, wall, with a size), groups by status, list or
  date added, series ("Part 2 of 3", corrected by hand if the guess is wrong), select several games and set status,
  rating or a list at once, a letter column, sortable list columns, typing a letter to search, arrow keys between
  cards, a quick preview of screenshots on hover.
- **Your own lists and notes** on every game, shown as a filter and on the Home shelf.
- **Home.** A "Recently played" shelf and a "What's next" shelf.
- **"What to play?"** now picks among the games you own and have not started.
- **My playing days.** The statistics page shows a year of play as a calendar. Seconds per person, game and
  day are recorded from this version on and cannot be recovered for earlier play.
- **Find** has two modes: itch.io, and "Saved" for games you marked. Filters sit behind one "Filters" button.
- **Picture tags and picture feed.** Every analysed picture gets tags from one fixed list, shown in your language.
  Filter the library by what is drawn, browse all pictures as a feed, search by a picture of your own. A
  child-safety filter keeps unsuitable tags out.
- **Scenes.** A line bar under the scene player, the cast of a scene, a search through the dialogue lines
  of a game, and a "Scenes" window for the whole library.
- **Shelf.** "Put on the shelf" frees the disk space of a game but keeps its card with play time, notes, saves and
  moments; uploading its archive puts it back. Two copies of the same game can be merged into one.
- **Open on a phone:** a QR code of the library's address in the "⋯" menu.
- **Problem report and server journal.** Settings, About shows recent server warnings and a "Copy problem report"
  button; keys, cookies, paths and game titles are removed on the server.
- **Upload checks** for free disk space before an upload starts.

### Changed

- Less on screen until it is useful: status chips only for statuses you have, filters and view options folded,
  the eye and "Add game" kept in the header, an empty note folded to "+ Note".
- One word per job across the interface ("Saved", "Statistics", "Done", "Look for an update").
- The game window opens the Path and Moments tabs after the first launch, and the rating on a cover is a small
  number instead of five stars.
- Settings tabs are grouped, and rarely used rows appear only when they apply.

### Fixed

- A fresh install starts without a `.env`, without Redis in `docker run`, and with a games folder it does not own
  (a page explains a database that will not open).
- Several flaky API and interface tests are steadier: per-test timeout, a rerun of the API job with a warning,
  a nightly job that repeats the suite to find the rest.
- `GET /api/avatars` and the image address refuse `_trash`, `_old`, `_inbox` and `_tmp_uploads` to anyone but
  the owner.

## [7.0] — 2026-10-26

**Upgrading from 6.0:** the interface, the data lookup and the downloads were reworked, so read this
first.

- The project is now **licensed under AGPL-3.0** (6.0 was MIT); see "Changed".
- **Where data comes from:** itch.io (by link), VNDB and Steam. A ScraperAPI key (optional) opens itch.io
  pages; the other two need nothing. Links you saved earlier stay as they are.
- **Settings moved into the library.** Open "⋯ → Settings": keys, Telegram, backups, languages, favourite
  tags. Keys typed there are stored encrypted in the database; a key set in `.env` still wins.
- **The database changes by itself** on the first start (new columns, WAL mode). Make a backup before the
  update anyway: "⋯ → Settings → Backups".
- The CI moves a `deploy` branch after the tests pass; a server following it does not need GitHub's API.
- **Security:** in 6.0 a game's address key could be turned into a read of the whole library folder (see
  "Security"). Update even if you use nothing else from this release.
- The sign-in session survives the update. The first load after it rebuilds the gallery indexes once.

### Added

- **A new interface, in the same black and gold.** Home and Library are two pages, like in a game
  store. Home has shelves — "Continue" with a real card (cover, time played, where you left), "Your
  games", "Not started", "Recently added" — and a "What to play?" pick. The game window is laid out in
  two columns: the cover, status and play on one side, the summary and tabs on the other. Own fonts
  (Fira Sans, Tiny5 for headings), own pickers instead of the browser's lists, own tooltips and a
  confirmation dialog, one set of line icons. Everything fits a phone, a tablet and a 4K monitor.
- **A name and a mark: Mimikin.** The mimic — the RPG chest that turns out to be alive — is the
  loading indicator, a small figure in the header and a peeking guest on empty pages. With "reduce
  motion" on, nothing moves.
- **One transfer bar** at the bottom edge for uploads and downloads: a thin line while it runs, a panel
  with the queue on a click. Several archives can be dropped at once.
- **Gallery, much further.**
  - Albums are scenes: with their frames, dialogue and sound, "Watch scene" plays the event the way the
    game does, and "Dialogues" reads the text of a scene.
  - Videos and moving pictures, a **sound room** (the game's own music and jingles), **Spine** and
    **Live2D** models opened in the viewer and used in scenes.
  - **Picture search** by what is drawn, in your own words and language (a CLIP model on the server).
  - **Favourites**: a heart under any picture or video, one place to look through them.
  - Zoom, a slideshow with speed, swipe and arrows; large PNG pictures open as a lighter WebP copy.
- **Moments, rewind and Path.** `P` in a game (on a phone, "Screenshot" in the game menu) saves the
  picture together with a save, so a moment can be opened and played from. The game sets rewind points
  by itself (before a scene, a choice, a battle, a new map, every 10 minutes); `Backspace` rewinds, also
  line by line and by holding. "Path" lists what you went through, day by day.
- **Machine translation of RPG Maker MV/MZ games**, like MTool but on the server: texts, plugin
  parameters and the words the plugins draw; a translated game is checked and cannot stay broken.
  Labels drawn **on pictures** are found (PaddleOCR, manga-ocr) and translated too, without touching the
  game's files. Engines: DeepL, Microsoft, Google, or LibreTranslate (an optional service in `docker-compose.yml`).
- **A cheat menu of its own** (see "Changed"), with scene unlocking, teleport and three saved places.
- **Download a game as an archive** from "⋯" in the game window.
- **Download from a file-host link.** Paste a link (mega, gofile, pixeldrain…) into the downloads panel
  and MyJDownloader fetches the archive and the library installs it, with the archive password when you
  give one. Progress is shown in the window and in the transfer bar; a failed download has "Retry".
- **Inbox folder** (`_inbox`) and a **seedbox** (SFTP) as other ways to hand the library an archive.
- **New games from itch.io** by tag, period, price and platform, with a "Want to play" list and a mark
  on games you already have. Favourite tags put your genres first.
- **Trash for 30 days.** A deleted game moves to `_trash` with its saves and data; "Restore" brings it
  back whole. A **backup can be restored** from the library.
- **"Space"** in Statistics: disk used and free, split into games, previous versions, saves and media,
  with "Delete all previous versions".
- **Audit and a full check.** "Check everything" in the audit looks up data for the whole library, one
  game at a time, with a progress line you can leave and return to; the game window says what exactly was
  not found and "Maybe it's this one" lists near matches.
- **Languages you know.** On first start and in Settings you pick the languages you read; each
  game's card shows the language of its text.
- **Gamepad, keyboard, hide.** The gamepad drives the library's own keys (hold RT to skip text, LT to
  rewind, Back to remember a moment). `H` hides covers and the page title in the library and in a game.
  `?` lists every shortcut.
- **A demo library** (`api/scripts/demo-library.js`): sixteen made-up games with pixel-art covers, for
  screenshots and tests.
- **Tests of the interface.** Playwright tests click through the real interface in Docker without
  network access (`tests/e2e/run.sh`), including layout checks on phone widths.

### Changed

- **License: GNU AGPL-3.0 instead of MIT.** The project stays free to use, study, change and share, but
  a changed version that is shared or run for other people over a network must publish its source under
  the same license. Release 6.0 (tag v6.0) was published under MIT for its own code; the third-party
  cheat menu plugin it included was never covered. `THIRD_PARTY_NOTICES.md` lists every borrowed component
  with its license; site logos are marked as their owners' trademarks.
- **Own cheat menu.** The third-party cheat menu plugin had no license that allowed shipping it, so it
  was replaced with the project's own (`api/public/cheats.js`), loaded on first use from the ⚙ menu as
  before. It is a panel in the style of the ⚙ menu, made for touch as well as mouse: party (god mode
  per hero or for everyone, heal, clear states, level, EXP, stats, gold), items, weapons and armor with
  search, variables and switches with search by name or number, and the world (hero speed that events
  cannot reset, walk through walls, no random battles, win a battle at once or bring enemies to 1 HP,
  teleport to any map and three saved places). Typing and taps in the panel never reach the game;
  Escape closes it.
- **Lookup sources are itch.io, VNDB and Steam.** A source that does not answer is told apart from
  "nothing found" and retried on its own schedule; a link you removed stays removed; whatever a lookup
  finds is saved, even when only a link was found.
- **Settings in one window** with a state line under each section, and a full-screen index on a phone.
  Keys and passwords entered there are encrypted in the database.
- **The database runs in WAL mode:** reading no longer waits for writing and the other way round, and
  the nightly backup does not stall the library.
- **A smaller image without a compiler:** the Docker image is built in stages (interface, server
  modules, runtime) and keeps no build tools.
- **Dependencies updated** (React 19, Vite 8, eslint 10 and the rest).
- **A faster first load:** the texts of the three languages load as separate pieces, and styles are split
  by part of the interface.
- **The server deploys a branch the CI moves.** When the tests and the build of a commit on `main`
  pass, the CI moves the `deploy` branch to it, and `deploy/pull-deploy.sh` deploys that branch over
  SSH. It no longer asks GitHub's API whether the CI is green — a private repository would not answer
  that without a token, and tokens expire.
- **Telegram** reports finished uploads, backups and problems; it stays silent otherwise.
- **The installed app** (home-screen icon) is no longer locked upright on Android.

### Fixed

- **An MV game no longer hangs when an image name contains "%".** RPG Maker MV 1.6 decodes an image
  path before loading it, so a sprite like `$Hero%(8).png` (the naming of the ExtraMovementFrames
  plugin) was requested with a bare "%", and the server answered 400 before any of its own code ran.
  Both the game server and the library now read a "%" not followed by two hex digits as a percent
  sign. Found and fixed by @tk344 (#1).
- **Game crashes reach the error log** even when a plugin replaces the engine's error handler (about a
  third of the games do).
- **A game opened at a moment, a save slot or a rewind point** no longer crashes with "Game has
  encountered a bug".
- **Screenshots in RPG Maker MZ games** no longer come out empty; "Play from here" starts the right save
  in MZ.
- **Plugins written for RPG Maker MV 1.6** run on older engines.
- **Black and empty gallery tiles on a phone** are gone: pictures of the game's own files load again.
- **Works on Fedora and other systems with SELinux:** the games folder is mounted with `:z`.
- **"First run" screen** no longer shows while the server restarts.

### Security

- **A game's key opened the whole library folder.** The game server checked that a path stayed inside the
  library folder, not inside the game's folder: `/g/<key of one game>/<game>/..%2flibrary.db` returned the whole
  library database, with the session key in it, and other games' files. A path now has to start with the game the key
  was made for and may not step up with `..`.
- **Signing out needs to be signed in.** `POST /api/logout` changes the session key for every device and was open
  without the cookie: anyone who could reach the server could keep the owner signed out.
- **Secrets are sealed.** Keys, tokens and passwords saved in Settings are encrypted in the database, and
  a backup carries no sign-in key.
- **Dependencies:** compression 1.8.2 (memory leak when a response is closed early, which the gallery does all
  the time while scrolling thumbnails) and proxy-addr 2.0.8.

## [6.0] — 2026-09-29

**Upgrading from 5.x:** games now open on their own port, `GAME_PORT` (8081 by default) — open it
where `HTTP_PORT` is open (home network, Tailscale). Saves kept under a "corrected" folder name move to
the game's own name on the first start. If games in a frame do not run on some device,
`GAME_ISOLATION=off` in `.env` brings back the old way. Telegram is optional: `TELEGRAM_BOT_TOKEN`,
then "⋯ → Telegram" in the library.

### Added

- **A gallery from the game's own files.** "Gallery" in the game window opens every picture the
  game ships, decrypted on the fly (`.rpgmvp`, `.png_`), to look through without playing. Tabs:
  "CG", "Characters" (full-height portraits), "Backgrounds" (map and battle backdrops, pictures named
  like `Bg_…`, `Sky…`, `背景…`) and "All" (with the transparent layers the game builds its scenes
  from, and interface). An album is one scene with all its variants and frames — the name up to its
  first part with a number (`ada_c118_…` → CG 118, `CG_end_14` → `CG_end`): on a large game the
  album count went from 4,527 to 316. Its cover is its first real picture, not a transparent layer.
  Swipe or arrows flip through frames and on to the next album, "Play" runs the frames as an
  animation, the grid loads more as you scroll, and "Album 3 of 58 · frame 2 of 8" says where you
  are. The index is built once per game in the background — only the first 40 bytes of each picture
  are read, sizes are not encrypted — and opening the gallery prepares the covers of the first
  screens of every tab; thumbnails and the index live in `_media`, nothing is written into the game
  folder. An update, a patch or a restored version rebuilds it. "Hide covers" blurs the gallery too.
  Repacks that squeeze pictures into WebP but keep the `.png` name are read too, and a scene kept as
  a folder of numbered frames (`CG/Garden Walk/1.png`) is one album with the folder's name on it.
- **"What to play?"** in the menu: a random game among those you have not started or put in
  "Planned", narrowed by genre if you like; "Another one", "Play" and "Details" right there.
- **Errors in games from real devices.** A game that breaks — an error on the page, the engine's
  own error screen, a file that did not load — sends it to the server, and "Stats & audit" →
  "Audit" lists it under "Errors in games": which game, on which device (iPhone · Safari, web app,
  Windows · Chrome…), how many times, with the file, line, scene and stack a tap away. The same
  error is one line with a counter; the game server's key never gets into the log.
- **A deploy that does not come up is rolled back.** The deploy script keeps the running image as
  `:previous`; if the new version does not build or does not answer within two minutes (the library
  and the game server), it goes back to the previous code and image, sends a Telegram message and
  skips that commit until a new one arrives. The container reports its health to `docker ps`, and
  container logs are capped at 3 × 10 MB.
- **Save history.** When a game overwrites a slot, the previous save is kept on the server: the last
  five, older ones one per 10 minutes, up to 30 per slot. "Save history" in the game window's "⋯"
  lists each slot with its versions — date, level, gold, time played and map — and "Restore" puts
  any of them back; what was in the slot goes to the history too. A slot deleted in the game or
  replaced by an import goes there as well. A save written while a device was offline no longer
  overwrites a newer one from another device: the older one is kept in the history and the game
  says so. Saves are written to a temporary file first, so a cut-off write never leaves half a slot.
  The history stays on the server and is not part of the backups.
- **Games run on their own address**, apart from the library (port `GAME_PORT`, 8081). A game's code
  is third-party code; on the library's address it ran with your sign-in and could call the
  library's API — download the database or delete games. Now a game gets only its own files and
  saves, by a key in its address that signing out changes, and it cannot reach other sites
  (Content-Security-Policy; what gets blocked is logged). The library opens the game full-screen in
  a frame, so the iPhone web app stays itself; the browser's Back button and "Back to library" in the
  game close it after the saves are sent, and a reload during play opens the game again. The
  library's API answers only the library's own pages. `GAME_ISOLATION=off` brings back the old way,
  should games in a frame not run on some device.
- **Telegram.** Your own bot (from @BotFather, its token in `.env`) connects in the menu's
  "Telegram" window with one tap on a link. It sends uploads that finished while the page was closed,
  a backup of the database and saves once a day when something changed (a 7z with a password if
  `BACKUP_PASSWORD` is set), and problems: low disk space, a backup not sent, the nightly server
  backup or a deploy that failed. Everything but problems comes silently, the same problem at most
  once a day, at most ten messages an hour; each kind can be switched off.
- **Patches and mods.** "Install a patch or mod" in the game window's "⋯" takes an English patch,
  a fan translation, a walkthrough or cheat mod and lays it over the game: where its files go is
  found by the files it replaces, whatever the folder names and letter case. The game before the
  patch is set aside like a previous version, and "Remove the patch" brings it back. Unchanged files
  are shared between the two versions, so the copy takes almost no space. A Windows patcher program
  is refused with a plain explanation.
- **Download a backup** from the menu: a fresh zip of the database (games, found data, playtime,
  statuses, ratings) and the saves, with the list of games and how to restore. The nightly
  backup stays on the library's own disk; this one goes to your computer or phone. Server
  settings with keys are not included, and neither is the sign-in: the key that the login cookie
  carries and the password stay on the server — with the key from the file anyone could open the
  library without a password. A restored library asks to create the account again.
- **Update a game with its new version.** "Update the game" in the game window's "⋯" menu takes
  the new version's archive and puts it in place of the old one under the same game: saves,
  playtime, status and found data stay with it, instead of a second copy of the game. The title
  follows the new version's own title unless you set it by hand, and the version comes from the
  archive's name (or that title). The old version is not deleted but set aside in `_old`; the menu
  offers to bring it back — for a wrong archive or a version that does not run — or to delete it,
  with its size. A game that cannot be updated here (a read-only folder) is refused before anything
  is uploaded. The library sync no longer drops a game whose folder was missing only for a moment,
  and the audit lists previous versions of deleted games.
- **Archives with a password.** When an uploaded archive is locked — its files, or even the list
  of them — the upload card asks for the password and the server unpacks the archive with it;
  a wrong one asks again. The archive waits on the server for a day, so after a reload the
  password field is in the "Unfinished" card. The password lives only in the server's memory
  while unpacking: it is never written to disk or to the log.
- **A game packed inside another archive.** When an unpacked upload has no game in it, the
  server looks for archives inside — a zip in a rar, a multi-part archive packed once more —
  and unpacks them too: the largest first, a multi-part one from its first part, up to three
  levels deep. The upload's password is tried on them as well, and each inner archive is
  deleted as soon as it is unpacked, to keep the disk free.
- **Uploads resume where they stopped.** A game archive goes to the server in pieces sized to
  the connection — 16 MB at first, up to 256 MB on a fast one — straight from the file, and the
  server keeps what it has got. A dropped connection, a phone that fell asleep, a server
  restart on deploy — the page waits and carries on from the byte the server stopped at,
  however many times it takes; a piece that sends nothing for 20 seconds is cut off and
  retried. "×" on the upload card cancels.
  When a piece hangs, is retried or the upload ends, the page sends its own step-by-step log
  to the server log, so it shows where a device got stuck. Picking the same file again
  continues it too, after a reload or from another device: the server knows the file by its
  name, size and a hash of its first and last megabyte, and keeps an unfinished upload for a
  day. After a reload the page shows what is left ("Unfinished: 450 MB of 1.1 GB") with
  Continue and delete buttons; an upload running on another device is shown without them.
  Unpacking runs in the background: the last piece is answered at once and the page asks how
  it goes, so a phone asleep through it still gets the result, and a server restart in the
  middle finishes it on start. Before unpacking, the server checks there is room for the
  unpacked game, and says in plain words when an archive is damaged, points outside the game
  or comes in parts. Where the browser allows it (HTTPS), the screen stays on while uploading.
- **New games** window: RPG Maker games from the itch.io catalog feeds — popular, new, top rated,
  top sellers or featured, for the last week or month, free or on sale, playable in the browser,
  by tag — with a mark on the ones already in the library. Opening a game reads its page through
  ScraperAPI for screenshots, tags, rating and description — ten credits a page, so a page is kept
  for a week, and once the day's allowance is spent the window says the page comes tomorrow. Feeds
  are free and cached for half an hour, because itch.io refuses after a few quick requests.
- **Want to play list.** A star on any card in New games saves the game with everything the window
  showed about it; the list is the window's second tab, and games already downloaded are marked.
- **Library audit: "Can be filled in", duplicates by store page, coverage.** A new section lists
  games whose data was found before the lookup got smarter and still has gaps — no store page,
  description, developer or date, screenshots — with the gaps named and "Search again" for all of
  them; a searched game leaves the list whether or not something was found, so the button never
  loops. Duplicates are also found by store page — an English and a Japanese folder of one game —
  and Japanese titles are finally compared too (the old key kept only Latin and Cyrillic letters).
  A line on top shows how many games have an itch.io, Steam and VNDB page.
- **Daily ScraperAPI ceiling**: at most 30 credits a day (`SCRAPER_DAILY_LIMIT`), so one
  heavy day — a metadata sweep, browsing itch.io — cannot eat the 1000 monthly credits.
  Credits are counted at the price ScraperAPI reports for each request: an itch.io page costs ten.
  A request that costs more than what is left for the day is refused by ScraperAPI itself
  (`max_cost`) and costs nothing; the lookup then reports "ScraperAPI (limit)" among the sources
  that did not answer. Every request is given 75 seconds: ScraperAPI charges for a request
  cancelled before 70, and one that gave up after 15 seconds paid ten credits for nothing.
- **itch.io links in the game window.** A game's itch.io page pasted into "Edit" is read
  through ScraperAPI and cached for a week. Its tags, description, developer, release date,
  cover and screenshots fill the card, and the link gets its own icon. There is no lookup by
  title: itch.io has no search the server can use, and a title alone easily matches someone
  else's game.
- **Metadata lookup.** A game is matched through itch.io (a pasted link), VNDB and Steam (a link,
  or a search by title with every match checked against the game's names).
- **Game images** — a cover and up to six in-game screenshots from the game's store page.
  Everything is stored in `_media`, never inside a game folder.
- **Sign-out button**, which until now had a route but no way to reach it.

### Changed

- **Faster.** A game launched again loads from the browser's cache: its files are cached for a year,
  and their address changes with the game folder, so an update, a patch or a restored version is
  never mixed with the old files (a second launch of a mid-size game went from 4.1 MB and 194 checks
  to 2 KB, 3.8 s to 1.3 s). `rpg-fixes.js` is cached until it changes instead of being loaded anew
  every time, and so are the library's own build files. Cards and the "Continue" strip get covers
  resized to 360 px (720 in the game window, screenshots 360) as WebP made once and kept in
  `_media/.thumbs`: the first screen on a phone went from about 2 MB of covers to 0.5 MB. Rare
  windows — New games, Stats & audit, Telegram, "What to play?", sign-in, save history, the
  gallery — load when first opened: the page itself is lighter. The disk space line answers at
  once; the full count runs in the background.
- The game window no longer shows "Language: —" when the language is unknown, and "Arrived" is now
  "Added".
- **Statuses set themselves.** "Playing" — a game played for at least ten minutes in the last two
  weeks; "Not started" — one never launched. Both work in the filters and the stats. A status
  picked by hand still wins; an automatic one is shown dashed in the game window, and a click
  keeps it. Favorites are gone: nobody used them.
- **Less on screen.** On a phone the toolbar is one row — search and "Filters", which unfolds
  genre, language, sorting and the covers switch, with the number of active filters on the button;
  the first game moved up by about 140px. The wide screen keeps everything in one row as before.
  A card names its language only when it is not the library's usual one, and shortly: "JP",
  "CN" — "ENGLISH" on every card was noise. The "⋯" menu is shorter: "New games", "Stats & audit"
  — one window with two tabs — and "Add game" on a phone; the language, disk space and "Sign out"
  are a small line at the bottom. In the game window "Backup", "Import" and "Delete" moved into
  "⋯" next to "Edit": delete no longer sits by a button pressed every day. The game status "Want to
  play" is now "Planned": it read exactly like the "Want to play" list of New games, which is a
  different thing.
- **"Fetch missing metadata"** also queues games that have no images, and no longer skips
  games that a previous sweep remembered as a miss: the button is pressed by hand, usually
  right after the parser was improved.
- **Titles are cleaned before searching** — version tails such as `v1.2`, `-final` or
  `Steam` are stripped, which is what makes matching by name work at all.
- **Nothing is written inside game folders any more.** Scraped covers used to land next to
  the game's own files; they now go to `_media` like the rest of the media.
- **Line endings are LF everywhere**, enforced by `.gitattributes`. Mixed CRLF and LF made
  a one-line edit show up as a rewritten file.
- **Icons** are real 32 / 180 / 192 / 512 px files instead of one 623 KB image served for
  every size; 1.8 MB of unreferenced duplicates removed.

### Fixed

- **A game stopped after choosing the language.** Three things in a row: its localization plugin
  calls `path.parse`, which the browser stand-in for Node's `path` did not have ("this.path.parse
  is not a function"); its folders are `Audio`, `Fonts`, `Movies`, while the engine asks for
  `audio/…` and `fonts/…` — Windows does not care, the server matched the letter case of the file
  name only, so the font never loaded and the game waited for it forever; and it checks the saved
  language with `localStorage.hasOwnProperty`, which the per-game storage always answered "no", so
  the language choice came back in a loop. The stand-in is now a full `path`, the letter case is
  matched in every folder of the path, and `hasOwnProperty` answers from the game's storage.
- **Saves of 14 games were kept under a "corrected" folder name** — spaces and every letter but
  Latin and Cyrillic became "_", so export and progress did not find them, and two Japanese titles
  of the same length would have shared one set of saves. Saves now go under the game's own folder
  name; the old folders are moved on start, and a save queued on a device under the old name is
  sent under the new one.
- **An archive with a Japanese name became a folder of underscores** — "スターフォールの宿.zip"
  was added as `_________`: only Latin and Cyrillic letters were kept. Letters of any script
  stay now, and a long name is cut by bytes, as Linux counts them, not by characters.
- **Uploading a game from an iPhone got stuck after the first piece.** The page's own log
  showed where: the iPhone (iOS 27, Safari and Chrome alike) sends the whole piece and gets the
  server's whole answer — 40 bytes, and its network stack acknowledges them — yet the request
  never finishes, through XMLHttpRequest or fetch. Short requests work. So once a piece is sent,
  the page now asks the server how much it has, and when the server confirms the piece, the
  upload goes on without the stuck answer. Other devices get their answer before the first
  question and ask nothing. The server logs every piece that arrives or breaks off, and closes
  the file of a broken one — it used to stay open.
- **The upload card showed the previous upload's last message** — an error from the last try
  stayed on top of the new progress. The card now shows only its own upload.
- **On iPhone as a web app the header hid under the status bar**, and with it the "⋯" menu, which
  could not be opened at all. The page now keeps clear of the status bar and the home indicator:
  the header, windows, toasts and the image viewer. On phones the header also stays on top while
  scrolling — it used to scroll away, because `overflow-x: hidden` on both `html` and `body` made
  the body a scroll container of its own; `clip` trims the width the same way without that.
- **A game that names itself in short got someone else's data.** Its own short title matched
  another game on Steam, while the archive's name had the whole title. The lookup now uses every
  name — the game's, the archive's and the readme's (『…』, UTF-8 or Shift_JIS) — searches the
  fullest first and checks each match against it. Joined words are split for the search, release
  tails ("English Release by …") are dropped, and the library card shows the full name.
- **A wrong Steam or VNDB link stuck for good.** Found by title, it was fed into the next search
  as an exact one. It is now checked again each time and leaves the card once the store answers.
- **Pictures did not refresh after a new search.** The cover and screenshots were saved under
  the same names, so the browser kept showing the old ones until the page was reloaded — and the
  cover even flipped back a second after saving. Files are now named by their content; the old
  ones are removed a minute later.
- **A custom cover was written into the game folder.** It goes to `_media` now, and resetting it
  brings back the found cover instead of leaving the game without one.
- **Steam returned nothing for some games** — the store answers `success: false` for age-gated
  titles without age-check cookies, so those games were silently skipped.
- **Images saved as `.jpg` were not JPEG.** Sources serve AVIF or WebP over a `.jpg` address, and a
  cover can be a 1.6 MB animation; every image is now re-encoded through ffmpeg.
- **Small previews (400×250) were saved as screenshots** instead of the full-size originals.
- **Repeating images** in a gallery — near-identical pictures are dropped by a perceptual
  hash, not only by an exact byte match.
- **Imported desktop saves never appeared in the game**, and MZ saves (`.rmmzsave`) were
  deleted as foreign files; both formats are renamed to the keys the engine asks for.
- **One oddly named save file emptied the whole save list** for that game.
- **A partial `/edit` request wiped the title** and other fields it did not carry.
- **The background scrape queue** resumes after a restart instead of waiting for a new task.

### Security

- **Signing out rotates the server session key**, so the cookie stops working everywhere at
  once and open sockets are dropped. Before, logout only cleared the cookie in that one
  browser.

## [5.0] — 2026-09-20

### Security

- **Auth bypass removed.** The hardcoded fallback session token is gone; the token is
  either taken from `SESSION_SECRET` or generated once and stored in the database.
- **Path traversal blocked.** Game ids containing `.`, `..` or slashes are rejected by a
  shared `router.param` validator, so a crafted `DELETE /api/games/..` can no longer
  reach the library root.
- **Redis is no longer published.** The cache is reachable only over the internal Docker
  network.
- **Login brute force.** `/api/login` and `/api/setup/init` allow 10 failed attempts per
  15 minutes per address; successful logins do not consume the budget.
- **Request body limit** lowered from 50 MB to 1 MB — bodies are parsed before
  authentication, so any unauthenticated client could tie up server memory.
- **Socket.io requires the session cookie.** Browsers do not apply CORS to WebSockets, so
  `cors: { origin: '*' }` left the event bus open to any page; connections are now checked
  in `allowRequest`.
- **Node 20 → Node 22 LTS** (Node 20 left support in April 2026).

### Added

- **Game status** — playing / finished / dropped / want to play — with a badge on the card
  and a filter row in the toolbar.
- **Favorites** with a star on the card and its own filter.
- **Live sync across devices.** Any change to the library is broadcast over Socket.io, so a
  status set on the phone appears on the desktop without a reload.
- **Hide covers** toggle that blurs every cover on the page; the choice is remembered.
- **Sorting** by oldest first and by size, with a stable order for equal values.
- **Last played** is now recorded when a game is launched, which makes "recently played"
  work.
- **Disk usage widget** in the header.
- **Automated compatibility check** (Playwright + headless Chromium) that opens every game
  and reports the scene it reached.
- **Pull-based deployment and backups** as systemd timers.

### Changed

- **Games list is cached in Redis** and invalidated on every change to the library.
- **Uploads stream to disk** instead of being buffered and re-written, which removes the
  I/O amplification on multi-gigabyte archives.
- **Covers get a cache-busting URL**, so a replaced cover updates on the main page too.
- **Background refresh is debounced** and silent, so a burst of server events causes a
  single request.
- Design pass: loading skeletons, keyboard focus styles, larger touch targets, mobile
  layout fixes, and no sticky `:hover` on touch devices.

### Fixed

- Games that hung on launch because of a `JSON.parse` patch in `rpg-fixes.js`.
- Missing languages in games that read files through `fs`.
- Audio that stopped after the phone screen was locked.
- Video playback on iOS, the on-screen D-Pad, and Steam/Greenworks stubs.
- Unit tests no longer depend on the environment's cookie name, and the dev container
  runs the current test file instead of the copy baked into the image.
