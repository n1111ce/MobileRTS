# StarFront RTS — 5-Minute Project Summary

## What We Are Building
**StarFront RTS** is a **portrait-mode, two-thumb sci-fi Real-Time Strategy game** for mobile. You start in the **South**, expand to resource nodes, build your base, climb a tech tree, max out upgrades, and clash massive specialized armies against an enemy commander in the **North**.

Our guiding rule: **never hack around broken outputs with special-case exceptions—fix the root design.**

---

## Why the Controls Feel Different From Other Mobile RTS Games

1. **The 5-Orb Thumb Arc (Bottom Keyboard Zone):**
   - Five circular controls sit in a natural two-thumb U-arc, leaving **80%+ of the screen** unobstructed for watching battles.
   - Every orb works two ways: **Tap** to open a fixed Counter-Strike-style menu, or **Hold & Drag** to fire an instant flick/joystick command once you build muscle memory.
   - The 5 orbs: **RADAR** (far left) · **BUILD** (bottom-left) · **ORDERS** (center) · **TRAIN & TECH** (bottom-right) · **UNITS** (far right).

2. **Odd-Column 5×7 Overlapping Sector Radar:**
   - The map (`2500 × 3500`) is divided into **5 columns (`A–E`) × 7 rows (`1–7`)**.
   - Because 5 is odd, **Column `C` is dead-center**—so tapping `C7` centers your South Base, `C4` centers midfield, and `C1` centers the Enemy HQ.
   - Each camera view shows **~23% overlap** into neighboring squares (never blocky) and offsets slightly upward so your base never hides behind your thumbs.

3. **Finger-Drawn Flanking Courses + Live ETA:**
   - Drag your finger across the battlefield (or across the Radar in `DRAW FLANK` mode) to draw a curved flanking path.
   - Glowing **2.5-second time-tick dots** and a live **ETA timer** let you synchronize Group 1's frontal push with Group 2's rear flank.

4. **Macro Without Leaving the Fight:**
   - Train units and research upgrades remotely from the **TRAIN** orb while watching frontline combat, with optional `AUTO G1/G2/G3` group assignment.
   - Use the thumb-reachable **AUTO-BUILD** bar right above the 5 orbs to construct Supply, Refineries, or Factories at your base without panning home.

---

## Factions (SC2-Inspired Starter Roster)
Built with a **100% data-driven schema** (`src/data/factions.ts`) so we can play immediately with familiar StarCraft II rhythms and later swap in our own original space/Earth/planetary factions and story:
- **Terran Vanguard:** Marines, Marauders, Hellions, Siege Tanks (splash), Medivacs (healing).
- **Xeno Swarm:** Zergling pairs, Roaches, Hydralisks, Banelings (suicide splash), Ultralisks (cleave), passive HP regen.
- **Aetheris Conclave:** Zealots, Stalkers, Immortals, Colossus (thermal AoE), Shield Sentinels, regenerating Energy Shields.

---

## Technical Architecture (Fast Iteration Now, Easy Optimization Later)

| Layer | Folder | Responsibility |
| :--- | :--- | :--- |
| **Game Data** | `src/data/` | Declarative JSON-like definitions for factions, units, buildings, upgrades, and maps |
| **Simulation** | `src/sim/` | Pure deterministic 25 Hz RTS engine (Spatial Hash Grid, Flow-Field pathing, AI) — zero UI/rendering code |
| **Renderer** | `src/render/` | Top-down 2D Canvas visuals & portrait camera (easily swappable to PixiJS/WebGL later) |
| **UI / Controls** | `src/ui/` | 5-Orb Thumb Arc, 5×7 Sector Radar, CS-style overlays, hard-sci-fi console styling |
| **OTA Pipeline** | `src/ota/` | Signed bundle manifest + Web Crypto Ed25519 & SHA-256 verification scaffold (prevents signature mismatches) |
| **Mobile Shell** | `android/` | Thin portrait-locked Capacitor Android wrapper producing installable APKs |

---

## Quick Dev Commands
```bash
npm install
npm run dev          # Play/iterate in browser
npm run build        # Type-check + production bundle
npx cap sync android # Sync web bundle to Android
cd android && ./gradlew assembleDebug --init-script gradle-mirror.init.gradle
```

## What's Next
1. Playtest and refine combat pacing, unit responsiveness, and orb ergonomics.
2. Add Fog of War, active unit abilities, audio/haptics, and custom original factions + story lore.
3. Wire live signed OTA bundle hosting and scale visuals to WebGL/PixiJS for 500+ unit battles.
