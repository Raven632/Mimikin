# Sound font for MIDI music in RPG Maker XP / VX / VX Ace games

RPG Maker XP and VX play MIDI files (their RTP music is MIDI), and VX Ace games may too. The mkxp-z core renders MIDI
with FluidSynth and a sound font. Both builds of the core have none built in (mkxp-z's own `GMGSx.sf2`, whose author and
origin are unknown, is removed by the build kit), so without one MIDI is silent. Mimikin gives the core this sound font: `api/src/rgss/mkxpConfig.js`
puts `"midiSoundFont": "/System/SoundFonts/TimGM6mb.sf2"` into the `mkxp.json` of a game that can play MIDI (XP and VX
always; VX Ace when its folder has `.mid` files, is too large to look through, or its data is in an encrypted archive)
and the page puts the file into the core's `System` folder before the game starts (served at
`/rgss/soundfonts/TimGM6mb.sf2` on the games address, with the license texts next to it). A game's own `midiSoundFont`
in its `mkxp.json` is never replaced.

| File | What | License |
|---|---|---|
| `TimGM6mb.sf2` | TimGM6mb 1.3-5, General MIDI, 5 969 788 bytes (about 6 MB; stored in git like the core files, no Git LFS) | GPL-2 — `TimGM6mb.LICENSE.txt` (full text); copyright and origin notes — `TimGM6mb.copyright.txt` |

- Authors: © 2004 Tim Brechbill, © 2010 David Bolton. Tim Brechbill wrote that he made some of the samples himself and
  all others are public domain or under the GNU GPL (musescore.org/en/node/1463#comment-9168).
- Source: Debian package `timgm6mb-soundfont` 1.3-5, which packs the file from MuseScore's old repository,
  `github.com/musescore/musescore-old`, commit `90c33ef9d87b3f5ff92efd3b07d89eb455fb1fef`.
- sha256 `c5378b62028c920cb11e4803327983fee2f2cdff5dc89c708e39da417e51c854`, checked after copying. The file and
  `TimGM6mb.copyright.txt` come from the installed Debian package; `TimGM6mb.LICENSE.txt` is Debian's
  `/usr/share/common-licenses/GPL-2`.
- The file is data (a SoundFont bank, no code), used unchanged, as a separate file next to the core — it is not linked into
  the core, so the GPL-2 stays with this file only. The core is built with FluidSynth without libsndfile: only `.sf2` is
  read, not `.sf3` or DLS.
- Since 2026-12-12 both builds of the core (`api/src/rgss/core/` and `api/src/rgss/core-jspi/`) are built without
  `GMGSx.sf2` (`tools/rgss-core-kit/kit/patches/mkxp-z-no-gmgsx.patch`): MIDI plays only with the sound font given here,
  and is silent without one. That is why `usesMidi` says "yes" when in doubt.
