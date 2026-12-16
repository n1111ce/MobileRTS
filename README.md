# StarFront RTS (MobileRTS)

Portrait-mode, two-thumb sci-fi Real-Time Strategy game built for mobile with a clean, data-driven architecture designed for rapid iteration and signed OTA updates.

## Features (v0.1.0)
- **3 StarCraft II–Inspired Factions:**
  - **Terran Vanguard** — Marines, Marauders, Hellions, Siege Tanks (splash), Medivacs (nano-heal)
  - **Xeno Swarm** — Zergling pairs, Roaches, Hydralisks, Banelings (suicide splash), Ultralisks (cleave), passive HP regen
  - **Aetheris Conclave** — Zealots, Stalkers, Immortals, Colossus (thermal AoE), Shield Sentinels, regenerating Energy Shields
- **5-Orb Thumb Arc Command Deck:**
  - **Radar** — Tap to open the **4×6 Overlapping Sector Grid** (or cross-map flanking route drawer); drag as an analog camera pan joystick
  - **Build** — Fixed CS-style base construction grid + quick-flick shortcuts + Auto-Place
  - **Orders** — Attack-Move, Flank Move, Hold, Retreat, Set Rally + instant flick gestures
  - **Train & Tech** — Train units remotely while watching frontline battles + full Tech Upgrades + Auto-Group assignment
  - **Units** — Control Groups (`G1`–`G3`), `All Army`, and specialized Role selectors (`Frontline`, `Ranged`, `Raiders`, `Siege`, `Support`, `Workers`)
- **Finger-Drawn Flanking Paths:** Drag across the battlefield (or radar) to draw curved routes with **live ETA timing ticks** so you can synchronize multi-pronged attacks.
- **Large-Army Engine:** Fixed-timestep deterministic simulation (`src/sim/`) with an O(1) Spatial Hash Grid and cached Flow-Field pathfinding.
- **OTA Ready:** Signed bundle manifest & Ed25519/SHA-256 verification scaffold in `src/ota/manifest.ts`.

## Development & Building
```bash
npm install
npm run dev          # Local dev server
npm run build        # Type-check + production bundle
npx cap sync android # Sync web bundle into Android shell
cd android && ./gradlew assembleDebug --init-script gradle-mirror.init.gradle
```