import { FACTION_LIST, FACTIONS } from './data/factions';
import { DEFAULT_MAP } from './data/maps';
import type { FactionId } from './data/types';
import { APP_VERSION } from './ota/manifest';
import { checkAndApplyOtaUpdate, confirmOtaBoot, type OtaStatusInfo } from './ota/updater';
import { Camera } from './render/camera';
import { GameRenderer } from './render/renderer';
import { AiCommander } from './sim/ai';
import { GameSimulation } from './sim/engine';
import type { OrderType } from './sim/state';
import { dist, type Vec2 } from './sim/vec';
import { CommandDeck } from './ui/commandDeck';
import './ui/styles.css';

const appEl = document.getElementById('app')!;
const canvas = document.getElementById('game-canvas') as HTMLCanvasElement;
const ctx = canvas.getContext('2d')!;

let selectedPlayerFaction: FactionId = 'terran';
let selectedEnemyFaction: FactionId = 'swarm';

let sim = new GameSimulation(DEFAULT_MAP, selectedPlayerFaction, selectedEnemyFaction);
let ai = new AiCommander();
let camera = new Camera(DEFAULT_MAP);
const renderer = new GameRenderer();

let paused = true;
let activeOrderMode: OrderType = 'attack_move';
let placingBuildingDefId: string | null = null;
let placementWorldPos: Vec2 | null = null;
let rallyMode = false;

// Finger-drawn flanking path state
let drawingPointerId: number | null = null;
let drawingPath: Vec2[] | null = null;

// UI Feedback elements
const statusBanner = document.createElement('div');
statusBanner.className = 'status-banner';
appEl.appendChild(statusBanner);

const toastEl = document.createElement('div');
toastEl.className = 'toast-msg';
appEl.appendChild(toastEl);
let toastTimer: number | null = null;

function showToast(msg: string): void {
  toastEl.textContent = msg;
  toastEl.classList.add('show');
  if (toastTimer !== null) window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => {
    toastEl.classList.remove('show');
  }, 1900);
}

function updateStatusBanner(): void {
  if (placingBuildingDefId) {
    const def = sim.getBuildingDef(placingBuildingDefId);
    statusBanner.innerHTML = `
      <span>Build: <b>${def.name}</b></span>
      <div class="status-banner-actions">
        <button class="auto-btn" data-act="auto">AUTO-BUILD</button>
        <button data-act="cancel">CANCEL</button>
      </div>
    `;
    statusBanner.classList.add('visible');
    statusBanner.querySelector('[data-act="cancel"]')!.addEventListener('click', () => {
      placingBuildingDefId = null;
      placementWorldPos = null;
      updateStatusBanner();
    });
    statusBanner.querySelector('[data-act="auto"]')!.addEventListener('click', () => {
      autoPlaceBuildingForPlayer(placingBuildingDefId!);
    });
  } else if (rallyMode) {
    statusBanner.innerHTML = `
      <span>Tap map to set Rally Point</span>
      <div class="status-banner-actions">
        <button data-act="cancel">CANCEL</button>
      </div>
    `;
    statusBanner.classList.add('visible');
    statusBanner.querySelector('[data-act="cancel"]')!.addEventListener('click', () => {
      rallyMode = false;
      updateStatusBanner();
    });
  } else {
    statusBanner.classList.remove('visible');
  }
}

function autoPlaceBuildingForPlayer(defId: string): void {
  const def = sim.getBuildingDef(defId);
  const hq = sim.state.buildings.find(
    (b) => b.team === 0 && sim.getBuildingDef(b.defId).role === 'hq'
  );
  const anchor = hq ? { x: hq.x, y: hq.y } : sim.state.map.playerStart;

  if (def.mustPlaceNearResource) {
    // Find nearest unoccupied gas geyser to player's HQ
    let bestGeyser = null;
    let bestD = Infinity;
    for (const r of sim.state.resources) {
      if (r.kind !== 'gas' || r.amount <= 0 || r.extractorBuildingId !== null) continue;
      const d = dist(r, anchor);
      if (d < bestD) {
        bestD = d;
        bestGeyser = r;
      }
    }
    if (bestGeyser && sim.placeBuilding(0, defId, bestGeyser.x, bestGeyser.y)) {
      showToast(`Building ${def.name}!`);
      placingBuildingDefId = null;
      placementWorldPos = null;
      updateStatusBanner();
      return;
    }
    showToast('No free gas geyser or low resources');
    return;
  }

  for (let attempt = 0; attempt < 30; attempt++) {
    const angle = (attempt / 30) * Math.PI * 2;
    const radius = 110 + Math.floor(attempt / 8) * 65;
    const x = anchor.x + Math.cos(angle) * radius;
    const y = anchor.y + Math.sin(angle) * radius - 40;
    if (sim.placeBuilding(0, defId, x, y)) {
      showToast(`Building ${def.name} at base!`);
      placingBuildingDefId = null;
      placementWorldPos = null;
      updateStatusBanner();
      return;
    }
  }
  showToast('Could not auto-place — tap open ground');
}

// Command Deck (5-Orb Thumb Arc)
const deck = new CommandDeck(appEl, sim, camera, {
  onOrderModeChanged: (order) => {
    activeOrderMode = order;
  },
  onStartPlaceBuilding: (defId) => {
    rallyMode = false;
    placingBuildingDefId = defId;
    placementWorldPos = { x: camera.x, y: camera.y };
    updateStatusBanner();
  },
  onStartRallyMode: () => {
    placingBuildingDefId = null;
    rallyMode = true;
    updateStatusBanner();
  },
  onToast: showToast,
  onOpenMenu: () => {
    paused = true;
    showLaunchModal(true);
  },
});

// Launch / Faction Select / Victory Modal
const modalEl = document.createElement('div');
modalEl.className = 'fullscreen-modal';
appEl.appendChild(modalEl);

let otaStatus: OtaStatusInfo = {
  state: 'idle',
  message: `v${APP_VERSION} • Signed OTA Ready`,
  currentVersion: APP_VERSION,
};

function updateOtaBarDom(): void {
  const el = modalEl.querySelector<HTMLElement>('[data-ota-msg]');
  if (el) el.textContent = otaStatus.message;
}

function runOtaCheck(showToastOnDone = false): void {
  void checkAndApplyOtaUpdate((info) => {
    otaStatus = info;
    updateOtaBarDom();
    if (showToastOnDone && (info.state === 'up_to_date' || info.state === 'error')) {
      showToast(info.message);
    }
  });
}

function showTutorialModal(isMidMatch = false): void {
  modalEl.innerHTML = `
    <div class="modal-box">
      <div class="game-logo">
        <h1>FIELD MANUAL</h1>
        <p>Tactical Instrument Orbs &amp; Controls</p>
      </div>
      <div class="tutorial-card">
        <div class="tutorial-item">
          <h4>1. THE 5 INSTRUMENT ORBS (TAP vs FLICK)</h4>
          <p>Each orb is a live tactical gauge: <b>RADAR</b> (sonar + viewport), <b>BUILD</b> (blueprint + build arc), <b>ORDERS</b> (4-way compass dial), <b>TRAIN</b> (outer green unit ring + inner amber tech ring), and <b>UNITS</b> (live silhouettes of your selected units). <b>Tap</b> to open full controls; <b>Hold &amp; Drag</b> for instant flick shortcuts.</p>
        </div>
        <div class="tutorial-item">
          <h4>2. UNITS ORB — LIVE ICONS &amp; SWIPE DOWN TO CLEAR</h4>
          <p>Your currently selected unit silhouettes &amp; count are drawn right on the <b>UNITS</b> orb. <b>Swipe your thumb DOWN</b> (↓CLR) on the UNITS orb at any time to instantly deselect all units.</p>
        </div>
        <div class="tutorial-item">
          <h4>3. SPLIT UNIT MENU (MAP vs SCREEN + DRAG QUANTITY)</h4>
          <p>Tap <b>UNITS</b> to open the split roster: <b>LEFT = Whole Map</b>, <b>RIGHT = On Screen Now</b>. <b>Tap</b> any drawn unit tile to select ALL of them. <b>Drag DOWN</b> on a tile to reduce down to <b>1 unit</b>, or <b>UP</b> to max—perfect for peeling off exact flank squads!</p>
        </div>
        <div class="tutorial-item">
          <h4>4. 5×7 ODD RADAR &amp; FINGER-DRAWN FLANKS</h4>
          <p>Column <b>C</b> is dead-center (<b>C7</b> = South HQ, <b>C4</b> = Midfield, <b>C1</b> = Enemy HQ). Drag across the battlefield (or Radar in <b>DRAW FLANK</b> mode) to sketch curved paths with <b>2.5s ETA dots</b> and time multi-army collisions.</p>
        </div>
        <div class="tutorial-item">
          <h4>5. MACRO WHILE FIGHTING + LIVE OTA UPDATES</h4>
          <p>Use the thumb-zone <b>AUTO-BUILD</b> bar above the orbs to build at base without panning home, and queue units remotely in <b>TRAIN</b>. Signed OTA updates download automatically with zero APK reinstalls.</p>
        </div>
      </div>
      <button class="primary-cta" data-back="1">BACK TO COMMAND MENU</button>
    </div>
  `;
  modalEl.classList.remove('hidden');
  modalEl.querySelector('[data-back]')!.addEventListener('click', () => {
    showLaunchModal(isMidMatch);
  });
}

function showLaunchModal(isMidMatch = false): void {
  const fCards = FACTION_LIST.map(
    (f) => `
    <div class="faction-card ${selectedPlayerFaction === f.id ? 'selected' : ''}" data-pf="${f.id}" style="border-left-color:${f.primaryColor}">
      <h3 style="color:${f.glowColor}">
        <span>${f.name}</span>
        <span style="font-size:10px;opacity:0.8">${f.id.toUpperCase()}</span>
      </h3>
      <p>${f.tagline}</p>
    </div>
  `
  ).join('');

  const enemyBtns = FACTION_LIST.map(
    (f) => `
    <button class="pill-btn ${selectedEnemyFaction === f.id ? 'active' : ''}" data-ef="${f.id}">
      vs ${f.name.split(' ')[0]}
    </button>
  `
  ).join('');

  modalEl.innerHTML = `
    <div class="modal-box">
      <div class="game-logo">
        <h1>STARFRONT RTS</h1>
        <p>Tactical Portrait Command • v${APP_VERSION}</p>
      </div>
      ${fCards}
      <div class="radar-toolbar" style="margin-bottom:0">${enemyBtns}</div>
      <button class="primary-cta" data-start="1">${isMidMatch ? 'START NEW MATCH' : 'DEPLOY TO BATTLEFIELD'}</button>
      ${isMidMatch ? '<button class="secondary-cta" data-resume="1">RESUME CURRENT MATCH</button>' : ''}
      <button class="secondary-cta" data-tutorial="1">HOW TO PLAY / CONTROLS TUTORIAL</button>
      <div class="ota-bar">
        <span data-ota-msg="1">${otaStatus.message}</span>
        <button data-ota-chk="1">CHECK OTA</button>
      </div>
    </div>
  `;
  modalEl.classList.remove('hidden');

  modalEl.querySelectorAll<HTMLElement>('[data-pf]').forEach((el) => {
    el.addEventListener('click', () => {
      selectedPlayerFaction = el.dataset.pf as FactionId;
      showLaunchModal(isMidMatch);
    });
  });

  modalEl.querySelectorAll<HTMLElement>('[data-ef]').forEach((el) => {
    el.addEventListener('click', () => {
      selectedEnemyFaction = el.dataset.ef as FactionId;
      showLaunchModal(isMidMatch);
    });
  });

  modalEl.querySelector('[data-start]')!.addEventListener('click', () => {
    startNewMatch();
  });

  modalEl.querySelector('[data-tutorial]')!.addEventListener('click', () => {
    showTutorialModal(isMidMatch);
  });

  modalEl.querySelector('[data-ota-chk]')!.addEventListener('click', () => {
    runOtaCheck(true);
  });

  const resumeBtn = modalEl.querySelector('[data-resume]');
  if (resumeBtn) {
    resumeBtn.addEventListener('click', () => {
      modalEl.classList.add('hidden');
      paused = false;
    });
  }
}

let victoryShown = false;

function showVictoryModal(winner: 0 | 1): void {
  victoryShown = true;
  const p = sim.state.players[0];
  const mins = Math.floor(sim.state.elapsedTime / 60);
  const secs = Math.floor(sim.state.elapsedTime % 60);
  const win = winner === 0;

  modalEl.innerHTML = `
    <div class="modal-box">
      <div class="game-logo">
        <h1 style="background:none;-webkit-text-fill-color:${win ? '#34d399' : '#f43f5e'}">
          ${win ? 'VICTORY!' : 'DEFEAT'}
        </h1>
        <p>${win ? 'Enemy North Base Eliminated' : 'Your South Command Was Overrun'}</p>
      </div>
      <div class="faction-card">
        <h3><span>Match Summary</span><span>${mins}m ${secs}s</span></h3>
        <p>Faction: ${FACTIONS[p.faction].name} vs ${FACTIONS[sim.state.players[1].faction].name}</p>
        <p>Enemy Units Destroyed: ${p.unitsKilled} • Friendly Units Lost: ${p.unitsLost}</p>
      </div>
      <button class="primary-cta" data-rematch="1">PLAY AGAIN</button>
      <button class="pill-btn" data-menu="1" style="padding:11px">CHANGE FACTION</button>
    </div>
  `;
  modalEl.classList.remove('hidden');
  modalEl.querySelector('[data-rematch]')!.addEventListener('click', () => startNewMatch());
  modalEl.querySelector('[data-menu]')!.addEventListener('click', () => showLaunchModal(false));
}

function startNewMatch(): void {
  sim = new GameSimulation(DEFAULT_MAP, selectedPlayerFaction, selectedEnemyFaction);
  ai = new AiCommander();
  camera = new Camera(DEFAULT_MAP);
  resizeCanvas();
  deck.rebind(sim, camera);
  placingBuildingDefId = null;
  placementWorldPos = null;
  rallyMode = false;
  drawingPath = null;
  drawingPointerId = null;
  victoryShown = false;
  paused = false;
  updateStatusBanner();
  modalEl.classList.add('hidden');
  showToast(`Deployed as ${FACTIONS[selectedPlayerFaction].name}!`);
}

// Canvas resize handling (DPR crispness)
function resizeCanvas(): void {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const w = window.innerWidth;
  const h = window.innerHeight;
  canvas.width = Math.floor(w * dpr);
  canvas.height = Math.floor(h * dpr);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  camera.resize(w, h);
}

window.addEventListener('resize', resizeCanvas);
resizeCanvas();

// Battlefield Direct Touch / Mouse Input (Tap-Order, Draw Flanking Path, Place Building)
canvas.addEventListener('pointerdown', (e) => {
  if (paused || deck.activeOverlay !== null) return;
  const world = camera.screenToWorld(e.clientX, e.clientY);

  if (placingBuildingDefId) {
    placementWorldPos = world;
    const placed = sim.placeBuilding(0, placingBuildingDefId, world.x, world.y);
    if (placed) {
      showToast(`Constructing ${sim.getBuildingDef(placingBuildingDefId).name}`);
      placingBuildingDefId = null;
      placementWorldPos = null;
      updateStatusBanner();
    } else {
      const chk = sim.canPlaceBuilding(0, placingBuildingDefId, world.x, world.y);
      showToast(chk.reason ?? 'Cannot build here');
    }
    return;
  }

  if (rallyMode) {
    sim.setRallyPoint(0, world.x, world.y);
    rallyMode = false;
    updateStatusBanner();
    showToast('Rally Point updated');
    return;
  }

  // Start potential tactical flanking path stroke!
  canvas.setPointerCapture(e.pointerId);
  drawingPointerId = e.pointerId;
  drawingPath = [world];
});

canvas.addEventListener('pointermove', (e) => {
  if (paused) return;
  const world = camera.screenToWorld(e.clientX, e.clientY);
  if (placingBuildingDefId) {
    placementWorldPos = world;
    return;
  }
  if (drawingPointerId === e.pointerId && drawingPath) {
    const last = drawingPath[drawingPath.length - 1];
    if (dist(world, last) > 16) {
      drawingPath.push(world);
    }
  }
});

function finishBattlefieldStroke(e: PointerEvent): void {
  if (drawingPointerId !== e.pointerId || !drawingPath) return;
  const pts = drawingPath;
  drawingPointerId = null;
  drawingPath = null;

  const endWorld = pts[pts.length - 1];
  const isTap = pts.length <= 2 && dist(pts[0], endWorld) < 35;

  // Check if player tapped a friendly unit when nothing is selected (or double-tapped to select nearby)
  let selected = sim.getSelectedUnits(0);
  if (isTap) {
    // Check if tapped an enemy to focus fire
    const enemyUnit = sim.state.units.find(
      (u) => u.team === 1 && dist(u, endWorld) <= u.radius + 26
    );
    const enemyBld = !enemyUnit
      ? sim.state.buildings.find((b) => b.team === 1 && dist(b, endWorld) <= b.radius + 22)
      : null;

    if (enemyUnit || enemyBld) {
      const target = enemyUnit ?? enemyBld!;
      if (selected.length === 0) {
        sim.selectByFilter(0, 'combat');
      }
      sim.issuePathOrderToSelected(0, 'attack_move', [{ x: target.x, y: target.y }], target.id);
      return;
    }

    // Check if tapped a friendly unit when no units selected
    if (selected.length === 0) {
      const friendly = sim.state.units.find(
        (u) => u.team === 0 && dist(u, endWorld) <= u.radius + 32
      );
      if (friendly) {
        // Select nearby friendly units of same role!
        for (const u of sim.state.units) {
          if (u.team === 0 && u.role === friendly.role && dist(u, friendly) < 220) {
            u.selected = true;
          }
        }
        showToast(`Selected ${sim.getSelectedUnits(0).length} ${friendly.role}s`);
        return;
      }
    }
  }

  if (selected.length === 0) {
    const n = sim.selectByFilter(0, 'combat');
    if (n === 0) {
      showToast('Train units via the Train orb!');
      return;
    }
    selected = sim.getSelectedUnits(0);
  }

  // Issue tap or drawn flanking course!
  const orderToUse: OrderType = !isTap && activeOrderMode === 'attack_move' ? 'attack_move' : activeOrderMode;
  sim.issuePathOrderToSelected(0, orderToUse, pts);
}

canvas.addEventListener('pointerup', finishBattlefieldStroke);
canvas.addEventListener('pointercancel', finishBattlefieldStroke);

// Main Fixed-Timestep Loop
const FIXED_DT = 1 / 25;
let accumulator = 0;
let lastFrameTime = performance.now();

function loop(now: number): void {
  const frameDt = Math.min(0.1, (now - lastFrameTime) / 1000);
  lastFrameTime = now;

  if (!paused) {
    // Analog Map/Radar orb joystick pan
    if (deck.joystickVec.x !== 0 || deck.joystickVec.y !== 0) {
      camera.panByVelocity(deck.joystickVec.x, deck.joystickVec.y, frameDt);
    }

    accumulator += frameDt;
    let steps = 0;
    while (accumulator >= FIXED_DT && steps < 4) {
      sim.step(FIXED_DT);
      ai.update(sim, FIXED_DT);
      accumulator -= FIXED_DT;
      steps++;
    }

    if (sim.state.winner !== null && !victoryShown) {
      showVictoryModal(sim.state.winner);
    }
  }

  camera.update(frameDt);
  renderer.render(ctx, sim, camera, {
    drawingPath,
    drawingOrder: activeOrderMode,
    placingBuildingDefId,
    placementWorldPos,
  });
  deck.updateVisuals();

  requestAnimationFrame(loop);
}

showLaunchModal(false);
void confirmOtaBoot();
runOtaCheck(false);
requestAnimationFrame(loop);
