# Third-party software and assets

This project's own code is licensed under the GNU AGPL-3.0 (see [LICENSE](LICENSE)). This file lists what
this project uses from other people, under which license, and where it comes from. None of these components
were changed, unless said otherwise.

## In this repository

| What | Where | License | Source |
|---|---|---|---|
| M PLUS Rounded 1c font (Latin and Cyrillic subsets, weight 500) | `api/public/fonts/` | SIL Open Font License 1.1 — text in `api/public/fonts/OFL-M-PLUS-Rounded-1c.txt` | [Google Fonts](https://fonts.google.com/specimen/M+PLUS+Rounded+1c), © The M+ Project Authors |
| Fira Sans font (Latin and Cyrillic subsets, weights 400–700) | `frontend/public/ui-fonts/` | SIL Open Font License 1.1 — text in `frontend/public/ui-fonts/OFL-FiraSans.txt` | [Google Fonts](https://fonts.google.com/specimen/Fira+Sans), © The Mozilla Foundation and Telefonica S.A. |
| Tiny5 font (Latin subset, weight 400), used for the MIMIKIN name in the header | `frontend/public/ui-fonts/` | SIL Open Font License 1.1 — text in `frontend/public/ui-fonts/OFL-Tiny5.txt` | [Google Fonts](https://fonts.google.com/specimen/Tiny5), © The Tiny5 Project Authors |
| Logos of the sites the library links to (Steam, VNDB, itch.io) | `frontend/public/*-logo.*` | Trademarks of their owners, **not** covered by this project's license | Used only to mark links to those sites |

The cheat menu (`api/public/cheats.js`) is this project's own code. Version 6.0 shipped a third-party
cheat menu plugin instead; it was removed.

## Engine for RPG Maker XP, VX and VX Ace games (in this repository)

The browser sends these files to everyone who opens such a game, so they are distributed with Mimikin. They are not
Mimikin's code and keep their own licenses.

| What | Where | License | Source |
|---|---|---|---|
| mkxp-z libretro core with the RetroArch web frontend, built for the browser (build 2 and build 3 with JSPI, both built on 2026-12-12; mkxp-z with the kit's patch that removes its built-in GMGSx.sf2 sound font, Mimikin's JSPI read wrap in build 3) | `api/src/rgss/core/` (build 2), `api/src/rgss/core-jspi/` (build 3) | GPL-3.0-or-later as a whole (mkxp-z GPL-2.0-or-later, RetroArch GPL-3.0-or-later); everything compiled in — Ruby 3.3, FreeType, FluidSynth, PhysicsFS, Boost, Ogg, Vorbis, Opus, FLAC, libsndfile, mpg123, Theora, OpenAL Soft, libiconv, libidn, uchardet, zlib, the Emscripten and WASI runtimes with LLVM libc++ and compiler-rt, and more — under its own license, texts in `api/src/rgss/core/LICENSES/` and `api/src/rgss/core-jspi/LICENSES/` (also the notice of the Khronos EGL and OpenGL registry headers it is compiled against: `khronos-registry.NOTICE.txt`); Mimikin's JSPI read wrap compiled into build 3 (`tools/rgss-core-kit/kit/jspi/`) is GPL-3.0-or-later | [github.com/white-axe/mkxp-z](https://github.com/white-axe/mkxp-z), [github.com/libretro/RetroArch](https://github.com/libretro/RetroArch); exact commits, flags and the source archive: `SOURCE.md` next to each build; build kit: `tools/rgss-core-kit/` |
| Liberation Sans 2.00.1 font (stands in for Arial and similar; also built into the core) | `api/src/rgss/fonts/LiberationSans-Regular.ttf` | SIL Open Font License 1.1 — `api/src/rgss/fonts/LiberationSans.LICENSE.txt` | mkxp-z `assets/liberation.ttf`; © 2010 Google Corporation, © 2012 Red Hat, Inc. |
| WenQuanYi Micro Hei 0.2.0-beta font (stands in for Japanese fonts) | `api/src/rgss/fonts/WenQuanYiMicroHei.ttf` | Apache-2.0 — `api/src/rgss/fonts/WenQuanYiMicroHei.LICENSE.txt` | mkxp-z `assets/wqymicrohei.ttf`; © 2007 Google Corporation, © 2008–2009 WenQuanYi Board of Trustees and Qianqian Fang |
| TimGM6mb 1.3-5 sound font (MIDI music for games that can play it) | `api/src/rgss/soundfonts/TimGM6mb.sf2` (about 6 MB) | GPL-2 (as a separate data file, not linked into the core) — `api/src/rgss/soundfonts/TimGM6mb.LICENSE.txt`, notes in `TimGM6mb.copyright.txt` | Debian package `timgm6mb-soundfont` 1.3-5 from [github.com/musescore/musescore-old](https://github.com/musescore/musescore-old) commit `90c33ef9d87b3f5ff92efd3b07d89eb455fb1fef`; © 2004 Tim Brechbill, © 2010 David Bolton; sha256 `c5378b62…1c854`, details in `api/src/rgss/soundfonts/README.md` |
| Build kit of the core | `tools/rgss-core-kit/` | This project's own scripts (AGPL-3.0), except: the JSPI read wrap in `kit/jspi/` (GPL-3.0-or-later, compiled into build 3), the patches to mkxp-z and RetroArch in `kit/patches/` (under the license of the code they patch), GNU `config.guess` and `config.sub` in `kit/gnu/` (GPL-3.0-or-later with the Autoconf exception, © Free Software Foundation) and the license texts in `kit/licenses/` | GNU config (timestamps 2021-01-25 and 2021-10-27, pinned by sha256 in `kit/files.sha256`) |

Portions of this software are copyright © 2025 The FreeType Project (www.freetype.org). All rights reserved.

**Complete source code of the core.** One archive per build, `mkxp-z-core-source-<build>.tar.gz` (build 2 `9abc6552a45b`,
build 3 `ae8bc04014f7`, each about 263 MB, with `SHA256SUMS`), is published in the release
[`rgss-core-sources-2026-12-12`](https://github.com/Raven632/Mimikin/releases/tag/rgss-core-sources-2026-12-12) of this
project. It holds every pinned source the build was made from, the patches and the build kit; `tools/rgss-core-kit/make-source-archive.sh`
makes the same archive byte for byte from the same sources. `SOURCE.md` next to each core says what is inside.

The server sends the core's license texts and `SOURCE.md` next to the core at `/rgss/core/<build>/` on the games address.
At `/rgss/core/<build>/mkxp-z-core-source-<build>.tar.gz` it sends its own copy of the source archive when the operator
has placed one (`RGSS_SOURCE_DIR`), otherwise it redirects to the file in that release. The font licenses are sent next to
the fonts at `/rgss/fonts/`, the sound font and its license at `/rgss/soundfonts/`.
The cores, both fonts and the sound font were taken from their pinned sources and checked by sha256 (`SHA256SUMS` next to each core,
`api/src/rgss/fonts/README.md`, `api/src/rgss/soundfonts/README.md`).

This project (AGPL-3.0) and the core (GPL-3.0-or-later) may be distributed together: section 13 of each license allows
combining with the other, and each part keeps its own license. TimGM6mb is a separate data file under GPL-2: it is not
linked into the core, and the file here is the one from its Debian package, unchanged.

## Installed when the server and the interface are built (npm)

Server (`api/package.json`):

| Package | License |
|---|---|
| express, compression, cookie-parser, multer, express-rate-limit, helmet | MIT |
| socket.io, @redis/client (node-redis), sqlite, lz-string, bcrypt | MIT |
| sqlite3 | BSD-3-Clause |
| dotenv | BSD-2-Clause |
| onnxruntime-node, ssh2 | MIT |

Interface (`frontend/package.json`): react, react-dom, socket.io-client, lean-qr (the QR code of the library address) — MIT.
The interface contains no Spine or Live2D code. Version 7.1 bundled pixi.js, pixi-live2d-display (whose Cubism 4 build
contains the Live2D Cubism Framework) and `@pixi-spine/*` (ports of the Spine Runtimes, which are not MIT); 8.0 removed them.
Spine sets and Live2D models play with the game's own player or with one the owner uploads (both below). Build and check tools
(not shipped to users): vite, @vitejs/plugin-react, eslint and its plugins, globals, @types/* — MIT.
Tests (`tests/`): Playwright — Apache-2.0.

Each package brings its own dependencies; their licenses are in `node_modules/<package>/` after
`npm ci`. Almost all are permissive (MIT, ISC, BSD, Apache-2.0 and similar); the build tools also pull in
MPL-2.0 packages (lightningcss) and CC-BY-4.0 data (caniuse-lite), which are used only while building and
are not shipped. SQLite itself, built into sqlite3, is in the public domain.

## Players taken from the games (not distributed with Mimikin)

Some games bring their own animation players. Mimikin uses the copy inside each game's folder and does not ship these
players itself:

| What | License | How Mimikin uses it |
|---|---|---|
| Spine runtime for PixiJS (pixi-spine) with the game's own pixi.js — in `js/libs` or inside a game plugin | [Spine Runtimes License](http://esotericsoftware.com/spine-runtimes-license) (not open source) | Plays the game's Spine sets in the gallery and in scenes. The server only finds the files (`api/src/services/spineRuntime.js`); the browser loads them from the game folder into the player page on the games address (`api/src/rig/`). Version 7.1 bundled @pixi-spine in the interface; 8.0 removed it |
| Live2D Cubism Core (`live2dcubismcore*.js` in the game folder) | Live2D Proprietary Software License | Loaded from the game folder into the player page on the games address, never into the library page |
| pixi-live2d-display build inside a game plugin (for example `cubism4ForMZ.js` of Live2DInterfaceMZ) with the game's pixi.js | MIT; contains the Live2D Cubism Framework (Live2D Open Software License) | Plays the game's Live2D models in the gallery and in scenes. The server only finds the files (`api/src/services/live2dRuntime.js`); the player page is `api/src/rig/live2d.js`. Version 7.1 bundled pixi-live2d-display in the interface; 8.0 removed it |
| The own Live2D renderer of a game plugin (PictureLive2D, `PIXI.Live2D`), run with the game's engine scripts | License of the plugin's author | Same as above |

A game that has no such player shows a still frame instead of the animation, unless the owner uploaded one (below).

## Files the owner uploads (not distributed with Mimikin)

In Settings → Analysis → "Spine and Live2D" the owner of a library can upload a player as a spare: PixiJS (MIT), pixi-spine
(Spine Runtimes License), the Live2D Cubism Core (Live2D Proprietary Software License) or a pixi-live2d-display build (MIT with
the Live2D Cubism Framework under the Live2D Open Software License). Mimikin does not download them: the owner takes them from
the official pages and accepts their licenses. They are kept in `GAMES_DIR/_media/.rig-libs` on the owner's server and served
only to the player page on the games address, with the key of a game the viewer may open (`api/src/services/rigLibs.js`).
The library never runs them on its own address.

## In the Docker image of the library

| What | License | Source |
|---|---|---|
| Node.js 22 (`node:22-slim`, Debian 12) | MIT; Debian packages — their own licenses | [nodejs.org](https://nodejs.org/), [debian.org](https://www.debian.org/) |
| FFmpeg 5.1, built from the unmodified Debian source package `ffmpeg` (Debian 12, with Debian's patches) with only the parts Mimikin uses; run as a separate program | LGPL-2.1+ (built without the GPL and nonfree parts); license texts in `/opt/ffmpeg/doc/` in the image | [ffmpeg.org](https://ffmpeg.org/); source: `apt-get source ffmpeg` on Debian 12 or [snapshot.debian.org](https://snapshot.debian.org/package/ffmpeg/), the exact version — `ffmpeg -version` in the image; build options: `docker/ffmpeg-flags.txt`, build steps: `Dockerfile` |
| libwebp, libvpx, dav1d (Debian packages `libwebp7`, `libwebpmux3`, `libvpx7`, `libdav1d6`), used by FFmpeg | BSD-3-Clause; dav1d — BSD-2-Clause | sources in Debian, `/usr/share/doc/<package>/copyright` in the image |
| 7-Zip `7zz` 26.00, run as a separate program | GNU LGPL-2.1+ with the unRAR license restriction; some parts BSD-3-Clause | [7-zip.org](https://www.7-zip.org/), [github.com/ip7z/7zip](https://github.com/ip7z/7zip) |
| DejaVu Sans Mono font (Debian package `fonts-dejavu-core`); sent to the browser in place of Courier New in RPG Maker XP / VX / VX Ace games | Bitstream Vera Fonts license, DejaVu changes in the public domain | [dejavu-fonts.github.io](https://dejavu-fonts.github.io/), `/usr/share/doc/fonts-dejavu-core/copyright` in the image |

## Services in `docker-compose.yml`

| What | License | Note |
|---|---|---|
| Redis 7 (`redis:7-alpine`) | 7.4 and later: RSALv2 / SSPLv1 (source-available); earlier 7.x: BSD-3-Clause | Used unchanged, as its own container |
| Text-on-pictures service (`ocr/`) | this project's own code (AGPL-3.0) | Its parts are listed below |
| LibreTranslate (`libretranslate/libretranslate`) with Argos Translate language models — optional, profile `libretranslate` | AGPL-3.0; the models — their own open licenses | Used unchanged, as its own container; Docker downloads it from its authors only when the profile is on |

### The text-on-pictures service (`ocr/`)

Base image `python:3.12-slim` (Python — PSF License; Debian packages — their own licenses).

Models, downloaded and checked by SHA-256 when the image is built (`ocr/fetch_models.py`):

| Model | License | Source |
|---|---|---|
| PaddleOCR PP-OCRv6 small, text detection and recognition, and PP-OCRv5 server, recognition (ONNX); when the image is built, vanishingly small weights are set to zero and the weights of both recognition models are stored in half precision (float16) | Apache-2.0 | [PaddlePaddle/PaddleOCR](https://github.com/PaddlePaddle/PaddleOCR), ONNX files from [RapidAI/RapidOCR](https://github.com/RapidAI/RapidOCR) |
| manga-ocr (`kha-white/manga-ocr-base`) | Apache-2.0 | [kha-white/manga-ocr](https://github.com/kha-white/manga-ocr) |
| manga-ocr in ONNX (`mayocream/manga-ocr-onnx`); quantized to int8 when the image is built | Apache-2.0 | [huggingface.co/mayocream/manga-ocr-onnx](https://huggingface.co/mayocream/manga-ocr-onnx) |

Python packages (`ocr/requirements.txt`):

| Package | License |
|---|---|
| rapidocr, opencv-python-headless (OpenCV), requests | Apache-2.0 |
| onnxruntime, pyclipper, six, PyYAML, colorlog, urllib3, charset-normalizer | MIT |
| numpy | BSD-3-Clause (with 0BSD, MIT and Zlib parts) |
| shapely, omegaconf, antlr4-python3-runtime, idna | BSD-3-Clause |
| pillow | MIT-CMU |
| tqdm | MPL-2.0 and MIT |
| certifi | MPL-2.0 |
| onnx (build stage only, to quantize and lighten the models; not in the final image) | Apache-2.0 |

These packages bring their own dependencies (installed by pip; licenses in `site-packages`). Parts the service never loads
(tests, model-preparation tools, a second copy of the onnxruntime library, protobuf, flatbuffers) are removed from the image. The
opencv-python-headless wheel includes FFmpeg libraries under LGPL-2.1+.

## Models downloaded while the library runs

The gallery's picture search and picture analysis ("Picture analysis" in the settings) download their models once into
`_media/_models` in the library folder and check each file by SHA-256. Nothing is bundled in the image or in this
repository. An analysis helper on another computer gets the same files from the library server.

| What | License | Source |
|---|---|---|
| `Xenova/clip-vit-base-patch32` (quantized vision model, ONNX), picture search | MIT | [huggingface.co/Xenova/clip-vit-base-patch32](https://huggingface.co/Xenova/clip-vit-base-patch32) |
| `sentence-transformers/clip-ViT-B-32-multilingual-v1` (text encoder), finds pictures by words | Apache-2.0 | [huggingface.co/sentence-transformers/clip-ViT-B-32-multilingual-v1](https://huggingface.co/sentence-transformers/clip-ViT-B-32-multilingual-v1) |
| `SmilingWolf/wd-vit-tagger-v3` (ONNX) and its tag list, picture tags | Apache-2.0 | [huggingface.co/SmilingWolf/wd-vit-tagger-v3](https://huggingface.co/SmilingWolf/wd-vit-tagger-v3) |
| Anime face detector `face_detect_v1.4_n` (YOLOv8n, ONNX, 12 MB), finds faces on scene pictures so that a character without a face sheet can get a head crop ("Who's who") | MIT (model card of the dataset repository) | [huggingface.co/deepghs/anime_face_detection](https://huggingface.co/deepghs/anime_face_detection) |
| onnxruntime-node, runs the models | MIT | [github.com/microsoft/onnxruntime](https://github.com/microsoft/onnxruntime) |

## In the image of the analysis helper (`Dockerfile.helper`)

The helper image is not published: you build it yourself on the computer with the graphics card (README, "Analysis
helper"), and the build downloads these parts from their makers.

| What | License | Source |
|---|---|---|
| Node.js 22 (`node:22-slim`, Debian 12, pinned by digest) and FFmpeg (Debian package) | MIT; FFmpeg LGPL-2.1+ / GPL-2.0+; Debian packages — their own licenses | [nodejs.org](https://nodejs.org/), [debian.org](https://www.debian.org/) |
| NVIDIA CUDA 12.8 runtime libraries (cudart, NVRTC, cuBLAS, cuFFT, cuRAND) and cuDNN 9 | NVIDIA's own license agreements (CUDA Toolkit EULA, cuDNN license), proprietary | NVIDIA's Debian 12 repository, `developer.download.nvidia.com` |
| ONNX Runtime GPU libraries for onnxruntime-node | MIT | NuGet package `Microsoft.ML.OnnxRuntime.Gpu.Linux` from `api.nuget.org`, checked by sha256 in `Dockerfile.helper` |
| onnxruntime-node, dotenv (npm) | MIT, BSD-2-Clause | npm registry |

## Games

Games are not part of Mimikin: each one belongs to its authors and is kept, unchanged, in your own
library folder.
