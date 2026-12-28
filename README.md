# Button & Brush — Top-Down Curling

[![make.fun bounty](https://make.fun/badge/best-curling-game-20261228-2125.svg)](https://make.fun/bounty/best-curling-game-20261228-2125)
[![rank](https://make.fun/badge/best-curling-game-20261228-2125/yefan911/curling-game-20261228/rank.svg)](https://make.fun/bounty/best-curling-game-20261228-2125)
[![reward](https://make.fun/badge/best-curling-game-20261228-2125/yefan911/curling-game-20261228/reward.svg)](https://make.fun/bounty/best-curling-game-20261228-2125)

The whole sheet from above: hack on the left, the house and button on the
right, and four ends to out-read the ice. You are the teal Frostwick
Otters; the Coral Comets throw back at you — draws, guards and takeouts.

## How it plays

- **Aim, curl, weight:** move the mouse to aim (A/D for fine aim), set the
  curl with Q/E (out-turn ↶ / in-turn ↷, two strengths — the bend grows as
  the stone slows, just like real ice), then hold and release Space or the
  mouse to throw. The power meter is marked GUARD · DRAW · TAKEOUT, and a
  dotted line predicts where the stone would rest before sweeping.
- **Sweep!** While your stone slides, hold Space/mouse to sweep: the two
  sweepers scrub ahead of it, leaving a brush trail on polished ice that
  carries the stone farther and holds it straighter against the curl.
  Let go and the curl takes it. Timing the sweep is the game.
- **Real ends:** 4 ends, 4 stones each per end, alternating throws. Stones
  short of the red hog line are removed; stone-on-stone raises, freezes
  and takeouts all work through elastic collisions. Only the team with the
  stone closest to the button scores — one point per stone nearer than
  the opponents' best. A blank end keeps the hammer; otherwise the 🔨
  hammer (last stone) passes to the team that did not score. The HUD
  always shows the end, the hammer, the score and stones remaining.
- **The Comets** read the house: they draw to the button, guard a shot
  stone, or crack a takeout when you sit closest — and sweep their own.
- Title, help (H), pause (P), mute (N), restart (R). Every sound — the
  throw, stone clacks, sweeping, end chimes — is synthesised in WebAudio.
  No images, no libraries, no network; all art is painted in code.

## Run it

```sh
node serve.ts          # then open http://localhost:8080
```

Or open `game/index.html` in desktop Chrome. `main.ts` (Node 22) copies
`game/` and `screenshots/` to `/output` and writes `dossier.json` for the
make.fun harness; locally, `MAKEFUN_OUTPUT_DIR=out node main.ts`.

MIT licensed. Built for the make.fun curling bounty, 2026-12-28.
