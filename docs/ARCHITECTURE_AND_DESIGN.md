# StarFront RTS (MobileRTS) — Detailed Architecture & Game Design Document

> **Version:** 0.1.1  
> **Target Platform:** Portrait Mobile (Android via Capacitor, Web/PWA for rapid iteration; future iOS & native/WASM optimization path)  
> **Core Engineering Principle:** *Never patch broken edge cases with special-case exceptions. When an output is wrong, fix the underlying model or geometry.*

---

## 1. Project Vision & Gameplay Pillars

StarFront RTS brings **classic StarCraft II–style macro + micro Real-Time Strategy** (resource expansion, branching tech trees, base construction, upgrades, and huge specialized armies colliding) to **portrait-mode mobile phones** without sacrificing tactical depth.

### Core Design Pillars
1. **Portrait South-vs-North Battlefield:** The player commands from the **South** and advances **North** against the enemy, naturally matching how a smartphone is held.
2. **Two-Thumb Ergonomics (Zero Stretching):** Every frequent action—camera navigation, building, remote production, tech upgrades, tactical orders, and squad selection—lives inside the natural lower thumb arc (where a mobile keyboard sits).
3. **Muscle-Memory Controls (Counter-Strike Buy-Menu Philosophy):** Every menu uses **fixed geometric slots** that never shuffle, and every orb supports **Tap (full overlay)** + **Hold & Drag (instant flick/joystick)** so players build fast, eyes-free muscle memory.
4. **Finger-Drawn Tactical Flanking & Timing:** Drawing a curved path with your finger is a first-class RTS mechanic—complete with **live ETA calculation** and **2.5-second time-tick markers** so you can synchronize a frontal assault with a wide flanking maneuver.
5. **Iterate Fast Now, Optimize & Expand Later:** Strict separation between pure simulation (`src/sim/`), declarative content (`src/data/`), rendering (`src/render/`), UI (`src/ui/`), and signed OTA delivery (`src/ota/`).

---

## 2. Repository & Module Architecture

```
MobileRTS/
├── index.html                        # Portrait-locked mobile viewport shell
├── capacitor.config.ts               # Native Android/iOS wrapper config
├── src/
│   ├── main.ts                       # App bootstrap, fixed-timestep loop, modals, tutorial, battlefield touch input
│   ├── data/
│   │   ├── types.ts                  # Pure TypeScript schemas for Factions, Units, Buildings, Upgrades, Maps
│   │   ├── factions.ts               # 3 SC2-inspired starter factions (Terran Vanguard, Xeno Swarm, Aetheris Conclave)
│   │   └── maps.ts                   # Obsidian Rift (2500×3500, 5×7 odd-column overlapping sector grid)
│   ├── sim/
│   │   ├── vec.ts                    # 2D vector math, Douglas–Peucker simplification, uniform resampling, ETA sampling
│   │   ├── spatialHash.ts            # O(1) Spatial Hash Grid for large-army queries, separation, and splash damage
│   │   ├── navGrid.ts                # Walkability grid, cached BFS flow-field pathfinding, exact circle-AABB collision
│   │   ├── state.ts                  # Pure serializable simulation state types (zero DOM/Canvas references)
│   │   ├── engine.ts                 # Deterministic fixed-timestep RTS simulation engine (25 Hz)
│   │   └── ai.ts                     # Macro + tactical AI opponent (economy, tech, defense, multi-lane waves)
│   ├── render/
│   │   ├── camera.ts                 # Smooth portrait camera, 5×7 overlapping sector math, thumb-safe vertical offset
│   │   └── renderer.ts               # Top-down 2D Canvas renderer (basalt terrain, silhouettes, shields, ETA path preview)
│   ├── ui/
│   │   ├── commandDeck.ts            # 5-Orb Thumb Arc controller, live orb canvases, 5×7 radar, CS-style overlays
│   │   └── styles.css                # Hard-sci-fi gunmetal & tactical amber console styling
│   └── ota/
│       └── manifest.ts               # Signed OTA bundle manifest schema & Web Crypto Ed25519/SHA-256 verification
├── android/                          # Capacitor Android project (portrait-locked MainActivity, GCS mirror init script)
├── releases/                         # Packaged versioned APK builds
└── docs/
    ├── ARCHITECTURE_AND_DESIGN.md    # This detailed reference
    └── SUMMARY_5MIN.md               # 5-minute executive overview
```

### Hard Architectural Boundaries
- **`src/sim/` never imports from `src/render/` or `src/ui/`.** The entire game can run headlessly in Node/WebWorker/WASM for deterministic multiplayer, replays, or balance simulations.
- **`src/data/` is purely declarative.** Faction quirks (Zergling pairs via `spawnCount: 2`, Baneling detonation via `isSuicideSplash: true`, Protoss shields via `maxShield`/`shieldRegen`, Medivac healing via `healPerSec`, Sentinel recharging via `shieldRechargePerSec`) are all **data fields**, not hardcoded faction `if/else` branches.

---

## 3. Simulation Engine Design (`src/sim/`)

### 3.1 Fixed-Timestep Loop
- Simulation advances at a constant `FIXED_DT = 1 / 25` seconds (25 ticks/sec), decoupled from the 60–120 Hz display refresh rate (`requestAnimationFrame` accumulator clamped to max 4 catch-up steps per frame).

### 3.2 Scaling to Huge Armies
1. **O(1) Spatial Hash Grid (`SpatialHashGrid`):**
   - Rebuilt each tick for units (`cellSize = 120`) and buildings (`cellSize = 160`).
   - All combat targeting, AoE splash damage, local unit separation, and support-beam healing query only adjacent buckets instead of scanning all $N$ entities.
2. **Cached Flow-Field Pathfinding (`NavGrid`):**
   - The `2500 × 3500` map is discretized into `40 × 40` navigation cells (`63 × 88` grid).
   - Moving 150 units to a destination computes **one** 4-neighbor BFS distance field, derives smooth 8-direction flow vectors (preventing diagonal corner clipping), and caches up to 28 active fields.
   - Combined with exact **circle-vs-AABB obstacle resolution** (`resolveObstacles`) and Spatial Hash separation, armies flow fluidly around monoliths and chokepoints without getting stuck.

### 3.3 Unified Waypoint Queue & Finger-Drawn Flanking Paths
- A single tap produces a 1-waypoint path; dragging a curved route across the battlefield or radar captures raw points and processes them through:
  1. **Ramer–Douglas–Peucker simplification** (`epsilon = 28`) to remove finger jitter.
  2. **Uniform resampling** (`spacing = 130`) so corners turn smoothly.
- **Cornering:** Intermediate waypoints use a generous capture radius (`58` world units) so flanking columns glide through curves without clumping.
- **Formation Fan-Out:** The final waypoint applies a deterministic spiral spread offset per unit in the squad so large armies fan out naturally into a firing arc.
- **Live ETA Timing Mini-Game:** While drawing, `etaSec = pathLength / minSelectedUnitSpeed`, and `samplePathAtInterval(points, minSpeed * 2.5)` renders glowing **2.5-second time-tick dots** along the curve.

### 3.4 Economy, Production & Tech
- **Minerals:** Workers automatically cycle between the nearest Mineral Cluster and nearest completed HQ, visibly carrying crystal chunks back. High-yield Rich Crystal fields in the contested mid-map flanks (`A4` & `E4`) harvest 45% faster.
- **Gas:** Completed Extractors/Refineries/Assimilators automatically extract gas continuously (+8.5/s standard, +11.5/s rich, scaled by Harvest Speed upgrades)—eliminating tedious mobile gas-worker micromanagement while rewarding expansion.
- **Remote Production:** Tapping a unit in the `TRAIN` orb automatically routes the order to the least-busy completed production structure of the matching role (`hq`, `barracks`, `factory`), spawning units toward the player's **Rally Point** and optionally auto-assigning them to Control Group `G1`–`G3`.

---

## 4. Camera & Odd-Column 5×7 Overlapping Sector Grid (`src/render/camera.ts`)

- **Why Odd Columns (`5 × 7`)?** An even grid (like `4 × 6`) has a seam down the middle, making it impossible to center the player's South HQ (`x = 1250`) or the central lane via sector clicks. With **5 columns (`A, B, C, D, E`) × 7 rows (`1..7`)**, each sector is an exact `500 × 500` square:
  - **Column `C`** is dead-center (`C7` = South Player HQ, `C4` = Midfield Clash, `C1` = North Enemy HQ).
  - **Columns `A` and `E`** are the West and East flanking corridors and rich crystal expansions.
- **Overlapping Viewports:** Default camera zoom sizes the screen width to `1.46 × sectorWidth` (`~730` world units). Jumping to any sector centers it cleanly while showing **~23% overlap** into neighboring up/down/left/right sectors—so fights on boundaries are never sliced in half.
- **Thumb-Safe Vertical Centering:** Because the 5-orb thumb dock occupies the bottom `~185px`, `Camera.getScreenCenterY()` shifts the world focal point upward (`-58px`), ensuring your centered base or army sits cleanly in the unobstructed middle of the screen rather than behind your thumbs.

---

## 5. The 5-Orb Thumb Arc Command System (`src/ui/commandDeck.ts`)

Arranged in an ergonomic lower U-arc so 80%+ of the portrait screen remains pure battlefield:

| Position | Orb | Live Orb Visual | Tap (Expanded Overlay) | Hold & Drag (Instant Muscle Memory) |
| :--- | :--- | :--- | :--- | :--- |
| **1. Far Left** | **RADAR** | Live mini-map + white viewport box | **5×7 Sector Radar** (`JUMP VIEW`, `DRAW FLANK`, `SOUTH HQ`, `BATTLE`) | **Analog Camera Pan Joystick** |
| **2. Bottom-Left** | **BUILD** | Construction progress arc | Fixed CS-style base construction grid + thumb-zone `AUTO-BUILD` bar | Flick: Up=Supply, Right=Barracks, Left=Extractor, Down=Turret |
| **3. Bottom-Center** | **ORDERS** | Active order glyph | Tactical Order grid (`Attack-Move`, `Flank Move`, `Hold`, `Retreat`, `Set Rally`) | Flick: Up=Attack-Move, Right=Flank, Left=Hold, Down=Retreat |
| **4. Bottom-Right** | **TRAIN** | Production progress arc | Fixed CS-style remote Unit Production + Tech Upgrades + `AUTO G1–G3` | Flick: Left=Worker, Up=Core, Right=Heavy, Down=Siege |
| **5. Far Right** | **UNITS** | Selected count / total army | `ALL ARMY`, `G1–G3` (select/assign), & 6 specialized Role filters | Flick: Up=All Army, Left=G1, Right=G2, Down=G3 |

---

## 6. Visual Direction & Starter Factions

- **Aesthetic:** Hard-sci-fi military tactical console—oxidized volcanic basalt terrain (`#14191e`–`#1a1516`), crater decals, armored landing pads, `A1`–`E7` sector watermarks, 3D-extruded bastion cliffs, and gunmetal/tactical-amber (`#d4a24c`) HUD panels with monospace readouts.
- **3 SC2-Inspired Starter Factions** (designed to feel immediately familiar while we evolve our own sci-fi universe):
  1. **Terran Vanguard** (Steel Cobalt `#4e8fd9` & Amber `#e5a93c`) — Ranged core, Siege Tank splash, Medivac healing.
  2. **Xeno Swarm** (Carapace Crimson `#c2365c` & Acid `#a6e22e`) — Zergling pairs, Baneling detonations, Ultralisk cleave, passive HP regen.
  3. **Aetheris Conclave** (Solar Gold `#d9a441` & Psionic Teal `#3dd6d0`) — Elite high-tech units with regenerating Energy Shields, Immortals, Colossus AoE, Shield Sentinels.

---

## 7. Signed OTA Live-Update Architecture (`src/ota/manifest.ts`)

To support frequent balance, unit, story, and UI updates **without native APK signature mismatches**:
1. **Thin Native Shell (Capacitor):** Rarely updated via store/APK; provides WebView, portrait lock, and local storage.
2. **Signed Web/Data Bundles:** Every OTA update ships a manifest containing `bundleVersion`, `[minEngineApiVersion, maxEngineApiVersion]`, `sha256`, and `signatureBase64` (Ed25519).
3. **Verification Before Activation:** `verifyOtaBundle()` verifies engine API compatibility, SHA-256 payload digest, and Ed25519 signature via Web Crypto before swapping the active bundle—automatically falling back to the last known good bundle on any mismatch.

---

## 8. Future Roadmap (Iteration & Optimization Path)

- **Gameplay & Feel:** Fog of war & scouting vision, custom original sci-fi factions (Earth, Orbital, Deep-Space) & story campaign, unit abilities (Stimpack, Blink, Siege Mode toggle), sound effects & haptics.
- **Performance Migration Path:** Swap Canvas 2D renderer (`src/render/`) to PixiJS/WebGL2 instanced sprites for 500+ units at 120 FPS; optionally compile `src/sim/` hot loops to Rust/WASM without changing UI or data schemas.
- **Multiplayer & Live Ops:** Lockstep deterministic multiplayer over WebSockets (leveraging our pure fixed-timestep `src/sim/`) + automated CI signed OTA bundle publishing.
