# Fonts for RPG Maker XP / VX / VX Ace games

Games made with these engines ask for Windows fonts by name (Arial, MS Gothic, …), and some check with `Font.exist?` at
start and quit when the font is missing. The browser has none of them, so Mimikin gives the core free fonts in their place:
`api/src/rgss/mkxpConfig.js` (`DEFAULT_FONTS`) maps the names to these files, and the page puts the files into the core's
`Fonts` folder before the game starts (served at `/rgss/fonts/<file>` on the games address, the license texts too).

| File | Font | Stands in for | License |
|---|---|---|---|
| `LiberationSans-Regular.ttf` | Liberation Sans 2.00.1 | Arial, Arial Unicode MS, Tahoma, Verdana, Times New Roman | SIL OFL 1.1 — `LiberationSans.LICENSE.txt` |
| `WenQuanYiMicroHei.ttf` | WenQuanYi Micro Hei 0.2.0-beta | MS Gothic, MS PGothic, MS UI Gothic, MS Mincho, MS PMincho, Meiryo (also written in Japanese), UmePlus Gothic, VL Gothic | Apache-2.0 — `WenQuanYiMicroHei.LICENSE.txt` |

Both come unchanged from the source of the core itself: they were taken from mkxp-z commit
`2a6e4be5ba2b993993c754da63470c42992ed353`, and the mkxp-z source both builds of the core are made from (commit
`5cd3203660d16ab8cfb8dd962e04216662f8f8e9` with the fixes, see `api/src/rgss/core/SOURCE.md`) has the same two files,
byte for byte (checked against the source archive of each build).

| File | mkxp-z path | git blob | sha256 |
|---|---|---|---|
| `LiberationSans-Regular.ttf` | `assets/liberation.ttf` | `626dd9364f12c6036ec8eae38c4fc73735b9ed23` | `e5b0af421ea2bfbc1ac8d251d647268087ae82786234c57f757d1f0b90fa8b49` |
| `WenQuanYiMicroHei.ttf` | `assets/wqymicrohei.ttf` | `61e2583a6c231b9c31b2131694a427b91bc82fa8` | `5e2297609126d20a5c3f35eb0ed8ac8bc7e4a2290a820f4055c0703d2c598912` |

Liberation Sans has the same letter widths as Arial and is also the core's built-in font, so text looks the same as
before; the change is that `Font.exist?` now finds the names above. WenQuanYi Micro Hei has the Japanese and Chinese
characters; without it they are empty boxes. DejaVu Sans Mono (for Courier New, Lucida Console, Consolas) comes from
the Docker image.

A game's own fonts win: the core reads the `Fonts` folder of the game by itself, and Mimikin drops its replacement for
any name the game ships in that folder or replaces in its own `mkxp.json`.
