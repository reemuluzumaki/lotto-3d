# 🎱 Lotto 3D: physics draw machine

A local 3D web game that draws **Lotto Texas** (6 of 54) or **Mega Millions** (5 of 70 + 1 gold Mega Ball of 24)
with real rigid-body physics. Balls are mixed by air jets in a glass hopper, dropped onto a tilted course full of
mechanisms, and the first balls through the exit gate are the drawn numbers.

Stack: Vite + TypeScript + Three.js (WebGL, PBR materials, soft shadows, bloom) + Rapier 3D physics (WASM).

## Run it on Windows

Double-click **`install-desktop-shortcut.bat`** once. It puts **Lotto 3D** and **Stop Lotto 3D** icons on your Desktop.

- **Lotto 3D** (`launch-lotto-3d.vbs`) starts a tiny hidden server on **http://localhost:5174** and opens your browser.
  It finds Node in `%LOCALAPPDATA%\Programs\nodejs` first, runs `npm install` and builds `dist\` on first run.
  Logs: `data\install.log`, `data\build.log`, `data\server.log`.
- **Stop Lotto 3D** (`stop-lotto-3d.vbs`) shuts the server down.
- After updating the source, delete `dist\` (or run `npm run build`) so the launcher rebuilds.
- Manual: `npm install`, `npm run build`, `npm run serve` (or `npm run dev` for hot reload on port 5174).

This is a standalone app (not connected to other lottery projects).

## What's on the course

| Mechanism | What it does |
|---|---|
| 🌀 **Wormholes** | Two paired portals (purple and cyan). A ball entering one pops out of its twin with the same velocity. The cyan pair throws balls back to the top. |
| 💥 **Bumpers** | Pinball bumpers: high restitution plus an outward impulse kick, with a flash and a ping. |
| 🛝 **Slides & ramps** | Deflector rails, a splitter, three jump ramps, and a 3-turn **spiral chute** that returns lifted balls to the course. |
| 🌪️ **Vacuum tubes** | Two suction zones pull nearby balls into glass tubes that lift them over the table to the top of the spiral. |
| ⚡ **Accelerators** | Three boost pads that fire balls along their arrows, and a gold boost ring. |
| 🌀 **Spinning paddles** | Two kinematic paddles mid-table and a slow cross mixer in front of the exit. |
| 🚪 **Exit gate** | Opens briefly about once a second after a 4-second warm-up and closes as soon as a ball passes. Drawn balls fly up to the winners' rail. |

Each mechanism type can be switched off in the left panel (the colliders are removed too).

## Fairness

- A 128-bit seed from `crypto.getRandomValues` (shown in the results tray) sets every initial condition:
  which ball sits in which hopper spot, its spin and its starting velocity, plus the air-jet pattern and anti-stuck nudges.
- Physics then decides the outcome. In a 120-draw headless test the counts per number matched a uniform draw
  (chi-square 60.1 on 53 degrees of freedom, p ≈ 0.23).
- **Anti-stuck:** a ball that hasn't moved 0.7 units in about 3 s gets up to two random nudges; after 10 s it is respawned at the top
  of the spiral. A ball that leaves the course is respawned the same way.
- **Timeout fallback:** if no ball passes the gate for 20 s, a ball still on the table is picked with the crypto RNG and placed in front
  of the gate. This is logged in the Events panel and counted under "fallbacks".

## Controls

- **Draw** (Space or D): new seed, mix, release. **Reset** (R).
- **Speed** 0.25× to 3× (fixed 120 Hz physics step; frames run up to 18 steps).
- **Camera:** Overview, Table, Hopper, Spiral, Exit gate, Follow lead (keys 1 to 6), plus Auto-orbit. Drag to orbit, scroll to zoom.
- **Options:** sound effects (WebAudio synthesized, no files), bloom, shadows.
- **Copy numbers** copies the drawn numbers as plain text.
- History of the last 40 draws is kept in your browser (localStorage).

These are entertainment draws. Like any fair random draw, they don't make a ticket more likely to win.
