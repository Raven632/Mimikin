# mkxp-z for the browser — where the source code is

`mkxp-z_libretro.js` and `mkxp-z_libretro.wasm` are the [mkxp-z](https://github.com/white-axe/mkxp-z) libretro core
(a player for RPG Maker XP, VX and VX Ace games) linked with the [RetroArch](https://github.com/libretro/RetroArch) web
frontend and built for the browser with Emscripten. Mimikin serves them to the browser of everyone who opens such a game.

**License of the core: GPL-3.0-or-later** (mkxp-z GPL-2.0-or-later + RetroArch GPL-3.0-or-later). Everything compiled
into it and the license of each part: `LICENSES/` next to this file (where each text comes from: `LICENSES/SOURCES.txt`).
Portions of this software are copyright © 2025 The FreeType Project (www.freetype.org). All rights reserved.

| File | sha256 |
|---|---|
| mkxp-z_libretro.js | 892ac66571e5afdf72df91202ccc7c0c5d2f8118955378b1584631f8acb90c94 |
| mkxp-z_libretro.wasm (38 047 531 bytes) | 9abc6552a45b44bc5fe997de46b4d3fa8923ddc6196b635a314d6dfc4182e7d1 |
| mkxp-z_libretro.wasm.gz (`gzip -9 -n` of the above, as stored and served) | bc3d3fc8d394644c41cca16e0572ccf1f70e7c73f8f8b2ba5efd06ce230b6ab7 |

This is build 2, rebuilt on 2026-12-12 without the built-in GMGSx.sf2 sound font (see Sources): no network code
(`HAVE_NETWORKING=0`, no cheevos, Discord, cloud sync, translation or net logger), no OpenAL and no Asyncify (`HAVE_AL=0`,
audio through RetroArch's `rwebaudio`). Browsers that support JSPI get build 3 instead (`api/src/rgss/core-jspi/` in the Mimikin source, the same sources
plus a read wrap). How and with what it was built: `BUILD-INFO.txt` and `VERSIONS.txt` next to this file.

## Complete source code in one archive

**`mkxp-z-core-source-9abc6552a45b.tar.gz`**: 263 342 083 bytes, sha256 `525ad52a8b9539b61b9596a4ad8d28f8759333b3d8c64b331e422f0e7bd06f9c`.
It holds every pinned source the core was built from (below), the two fixes and the kit's mkxp-z patch as patches,
the source archives of libiconv, libidn and uchardet, and the build kit; `SOURCES.txt` at its top lists each part with
its commit and tree id, and names anything that was not available when the archive was made.

Where to get it:

- **Always:** from the Mimikin release `rgss-core-sources-2026-12-12` on GitHub:
  https://github.com/Raven632/Mimikin/releases/download/rgss-core-sources-2026-12-12/mkxp-z-core-source-9abc6552a45b.tar.gz
  (the release page also has `SHA256SUMS` for the archives of both builds: https://github.com/Raven632/Mimikin/releases/tag/rgss-core-sources-2026-12-12).
- **From this server:** next to this file, at the same address
  ([link](mkxp-z-core-source-9abc6552a45b.tar.gz)). The server sends its own copy when its operator has placed one; otherwise
  this address redirects to the GitHub file above.

For server operators: nothing to do for the core as shipped, the address above works without a local copy. To serve the
archive yourself (it is not in git, about 263 MB), download it from the release above or make it with
`tools/rgss-core-kit/make-source-archive.sh` from the Mimikin source: it takes git bundles, clones and source archives you
already have, checks each one against the pins (commit ids, sha256) and writes the same archive byte for byte from the same
sources:

```
tools/rgss-core-kit/make-source-archive.sh -o <folder> <bundles, clones, folders with source archives>...
```

Put the file into `RGSS_SOURCE_DIR` (default: `_media/.rgss-core-source/` in the games folder, `/games/_media/.rgss-core-source/`
in Docker). The server serves it here as is, without a restart; a file with another build's name is not served.
`RGSS_SOURCE_URL` names another folder to redirect to when there is no local copy — needed for a core you built yourself,
because the release holds only the archives of the builds shipped with Mimikin; a value that is not an http(s) address
turns the redirect off. Details: `tools/rgss-core-kit/README.md`.

## Sources (all pinned by commit or sha256)

- **mkxp-z**: https://github.com/white-axe/mkxp-z, branch `libretro-syntax-transform`, commit
  `5cd3203660d16ab8cfb8dd962e04216662f8f8e9` plus two fixes by the same author, cherry-picked in this order:
  `a51febb2b2755beb4dc0dbeedab21b23a3d7764f` (out-of-bounds read in `advanceMagicN()`) and
  `334092c3e03bbf6c2118028382a52b2b853fceee` (infinite recursion when parsing RGSSAD archives), then the kit's own patch
  `tools/rgss-core-kit/kit/patches/mkxp-z-no-gmgsx.patch` (sha256 `1985e60b05e9ff127c2806f494c663843bd74d061c820a6a8bda33ad9eaa7daf`:
  removes the built-in GMGSx.sf2 sound font, whose author and origin are unknown). Result: commit
  `cf66e2b7d4e99364ec3386caa0e850ecd8b4d10c`, tree `958c34a5d1b069f3ed64523b08908b73eae44da6`.
- **Build recipe**: https://github.com/white-axe/mkxp-z-libretro-emscripten, commit `0b0a95277171dfdb2a261c8e50888bf48691ad6e`.
- **RetroArch**: https://github.com/libretro/RetroArch, tag v1.22.2, commit `69a4f0ea1e8aaf442ae4858f2e7f2b31a1776576`.
- **Ruby** 3.3.10 (https://github.com/ruby/ruby, tag v3_3_10, commit `343ea050023cfc0374fdea6fdf625b2f57b716a4`) with the
  patches in mkxp-z (`syntax-transform/3.3/*.patch`, `libretro/ruby-*.patch`), compiled to WASI and turned into C by wabt
  1.0.37 (`5e81f6aeddf94fd7743c8c2049f5084c74ff6ab1`); with libyaml 0.2.5 (`2c891fc7a770e8ba2fec34fc6b545c672beb37e6`),
  zlib 1.3.1 (`51b7f2abdade71cd9bb0e7a373ef2610ec6f9daf`), Boost.Predef 1.90.0 (`e1211a4ca467bb6512e99025772ca25afa8d6159`)
  and PicoSHA2 (`picosha2.h`, sha256 `b13c180161ffac8d0adc81e033e493c409457c4d1258ab9781ac80579ba3bdd8`).
- **Libraries** (meson subprojects of mkxp-z, each at the commit or archive sha256 in VERSIONS.txt and in the kit's
  `kit/pins.txt`): Boost 1.90.0 (asio, assert, config, container_hash, core, describe, mp11, optional, preprocessor,
  static_assert, throw_exception, type_traits), FLAC 1.5.0, FluidSynth 2.5.0 with gcem, FreeType 2.14.1, libiconv 1.18,
  libidn 1.43, libretro-common, libsndfile 1.2.2, mpg123, Ogg 1.3.6, OpenAL Soft 1.24.3, Opus 1.5.2, PhysicsFS 3.2.0,
  PicoSHA2 1.0.1, pixman-region, Priority-Deque, stb, Theora 1.2.0, TheoraPlay, uchardet 0.0.8, Vorbis 1.3.7, zlib 1.3.1,
  EGL and OpenGL registry headers.
- **Built in**: the Liberation Sans 2.00.1 font from mkxp-z `assets/` (license in `LICENSES/`). No sound font is built in:
  Mimikin hands the core TimGM6mb 1.3-5 for MIDI music (GPL-2, a separate data file: `api/src/rgss/soundfonts/`, served at
  `/rgss/soundfonts/`, license `TimGM6mb.LICENSE.txt`, via `midiSoundFont` in `mkxp.json`); without it MIDI is silent.

## Tools and flags

- Emscripten 4.0.8: image `emscripten/emsdk@sha256:92c97951b9a6835cb5da9592e9d95226f67e09ecd01a541d817a5b4801f235a4`.
- Stage 1: image `ubuntu@sha256:168a88cc61bdd95c8f871e3903d4e0a525e340c2b28a70dadd6d1503ecc7c391` with packages from the
  Ubuntu snapshot of 2026-12-05; WASI SDK 30.0 (sha256 `0507679dff16814b74516cd969a9b16d2ced1347388024bc7966264648c78bfb`),
  Binaryen 126 (sha256 `e487e0eac1f02a6739816c617270b033e5d3f8ca90439301fd0286460322fd76`).
- meson 1.3.2, ninja 1.11.1.1, cmake 3.31.6 from pip with `--require-hashes` (hashes in the kit's `kit/requirements.txt`).
- Core: `meson setup --cross-file <emscripten cross.ini> --wrap-mode=nodownload --buildtype release -Db_lto=true
  -Dlibretro=true -Dlibretro_save_states=true -Demscripten_threaded=false -Dlibretro_stage1_path=<stage 1>`.
- Frontend: `emmake make -f Makefile.emscripten LIBRETRO=mkxp-z HAVE_THREADS=0 PROXY_TO_PTHREAD=0 HAVE_AUDIOWORKLET=0
  HAVE_RWEBAUDIO=1 HAVE_AL=0 ASYNC=0 MIN_ASYNC=0 ALLOW_AUDIO_BUSYWAIT=0 HAVE_WASMFS=0 HAVE_EXTRA_WASMFS=0 HAVE_NETWORKING=0
  HAVE_NETPLAYDISCOVERY=0 HAVE_NETLOGGER=0 HAVE_CHEEVOS=0 HAVE_DISCORD=0 HAVE_CLOUDSYNC=0 HAVE_TRANSLATE=0`.

## Building it yourself

The kit that built this core is in the Mimikin source code: `tools/rgss-core-kit/` (its `README.md` says how to run it,
`VERSIONS.txt` lists every pin). It runs in Docker: images by digest, sources by commit, files by sha256, the compile
steps without network. A build takes about an hour and needs 14 GB of memory for Docker (24 GB is safer).

Two builds of the same sources are not identical byte for byte: mkxp-z's `libretro/Makefile` writes random bytes from
`/dev/urandom` into a generated header. Compare sources, not binaries.
