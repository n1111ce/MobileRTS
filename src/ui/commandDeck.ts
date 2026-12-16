import { FACTIONS } from '../data/factions';
import type { UnitRole } from '../data/types';
import type { Camera } from '../render/camera';
import type { GameSimulation } from '../sim/engine';
import type { OrderType } from '../sim/state';
import { computePathLength, type Vec2 } from '../sim/vec';

export type ActiveOverlay = null | 'radar' | 'build' | 'orders' | 'train' | 'units';

export interface DeckCallbacks {
  onOrderModeChanged: (order: OrderType) => void;
  onStartPlaceBuilding: (buildingDefId: string | null) => void;
  onStartRallyMode: () => void;
  onToast: (msg: string) => void;
  onOpenMenu: () => void;
}

interface OrbDragState {
  orb: 'radar' | 'build' | 'orders' | 'train' | 'units';
  pointerId: number;
  startX: number;
  startY: number;
  currX: number;
  currY: number;
  dragged: boolean;
}

/**
 * The 5-Orb Thumb Arc Command Deck:
 *   1. Far Left:      MAP / RADAR (Tap = 4x6 Overlapping Sector Grid, Drag = Analog Camera Pan)
 *   2. Bottom Left:   BUILD       (Tap = CS-style Build Grid, Drag = Quick-Flick Blueprint)
 *   3. Bottom Center: ORDERS      (Tap = Order Wheel, Drag = Instant Flick Order)
 *   4. Bottom Right:  TRAIN/TECH  (Tap = CS-style Buy & Tech Menu, Drag = Quick-Train Flick)
 *   5. Far Right:     UNITS       (Tap = Army Selection Matrix, Drag = Quick-Select Group)
 */
export class CommandDeck {
  activeOverlay: ActiveOverlay = null;
  activeOrderMode: OrderType = 'attack_move';
  radarMode: 'camera' | 'command' = 'camera';
  assignGroupMode = false;

  // Exposed analog joystick vector for Map/Radar orb panning
  joystickVec: Vec2 = { x: 0, y: 0 };

  private sim: GameSimulation;
  private camera: Camera;
  private callbacks: DeckCallbacks;

  private root: HTMLElement;
  private dockEl!: HTMLElement;
  private backdropEl!: HTMLElement;
  private overlayCardEl!: HTMLElement;
  private flickEl!: HTMLElement;

  // HUD top elements
  private mineralsEl!: HTMLElement;
  private gasEl!: HTMLElement;
  private supplyEl!: HTMLElement;
  private timeEl!: HTMLElement;

  // Orb live-drawing canvases & dynamic texts
  private radarOrbCanvas!: HTMLCanvasElement;
  private trainOrbCanvas!: HTMLCanvasElement;
  private buildOrbCanvas!: HTMLCanvasElement;
  private ordersOrbText!: HTMLElement;
  private unitsOrbCount!: HTMLElement;
  private unitsOrbSub!: HTMLElement;

  // Expanded Radar canvas + cross-map path drawing
  private expandedRadarCanvas: HTMLCanvasElement | null = null;
  private radarDrawPath: Vec2[] | null = null;

  private dragState: OrbDragState | null = null;
  private lastOverlayRenderTime = 0;

  constructor(
    container: HTMLElement,
    sim: GameSimulation,
    camera: Camera,
    callbacks: DeckCallbacks
  ) {
    this.root = container;
    this.sim = sim;
    this.camera = camera;
    this.callbacks = callbacks;
    this.mountDom();
  }

  rebind(sim: GameSimulation, camera: Camera): void {
    this.sim = sim;
    this.camera = camera;
    this.closeOverlay();
    this.activeOrderMode = 'attack_move';
    this.joystickVec = { x: 0, y: 0 };
  }

  private mountDom(): void {
    // Top resource bar
    const topHud = document.createElement('div');
    topHud.className = 'hud-top';
    topHud.innerHTML = `
      <div class="hud-res-group">
        <span class="hud-pill minerals">◆ <span data-k="min">0</span></span>
        <span class="hud-pill gas">⬢ <span data-k="gas">0</span></span>
        <span class="hud-pill supply">⚑ <span data-k="sup">0/0</span></span>
      </div>
      <div class="hud-res-group">
        <span class="hud-pill time" data-k="time">00:00</span>
        <button class="hud-menu-btn" data-k="menu">MENU</button>
      </div>
    `;
    this.root.appendChild(topHud);
    this.mineralsEl = topHud.querySelector('[data-k="min"]')!;
    this.gasEl = topHud.querySelector('[data-k="gas"]')!;
    this.supplyEl = topHud.querySelector('[data-k="sup"]')!;
    this.timeEl = topHud.querySelector('[data-k="time"]')!;
    topHud.querySelector('[data-k="menu"]')!.addEventListener('click', () => {
      this.callbacks.onOpenMenu();
    });

    // Flick feedback badge
    this.flickEl = document.createElement('div');
    this.flickEl.className = 'flick-indicator';
    this.root.appendChild(this.flickEl);

    // 5-Orb Dock
    this.dockEl = document.createElement('div');
    this.dockEl.className = 'orb-dock';
    this.dockEl.innerHTML = `
      <div class="orb-btn orb-radar" data-orb="radar">
        <canvas width="120" height="120"></canvas>
        <span class="orb-label">RADAR</span>
      </div>
      <div class="orb-btn orb-build" data-orb="build">
        <canvas width="100" height="100"></canvas>
        <span class="orb-center-text" style="font-size:17px">⚒</span>
        <span class="orb-label">BUILD</span>
      </div>
      <div class="orb-btn orb-orders" data-orb="orders">
        <span class="orb-center-text" data-k="ord-ico" style="font-size:16px">⚔</span>
        <span class="orb-label" data-k="ord-lbl">ATK</span>
      </div>
      <div class="orb-btn orb-train" data-orb="train">
        <canvas width="100" height="100"></canvas>
        <span class="orb-center-text" style="font-size:16px">★</span>
        <span class="orb-label">TRAIN</span>
      </div>
      <div class="orb-btn orb-units" data-orb="units">
        <span class="orb-center-text" data-k="unit-cnt">0</span>
        <span class="orb-sub-text" data-k="unit-sub">SEL</span>
        <span class="orb-label">UNITS</span>
      </div>
    `;
    this.root.appendChild(this.dockEl);

    this.radarOrbCanvas = this.dockEl.querySelector('.orb-radar canvas')!;
    this.buildOrbCanvas = this.dockEl.querySelector('.orb-build canvas')!;
    this.trainOrbCanvas = this.dockEl.querySelector('.orb-train canvas')!;
    this.ordersOrbText = this.dockEl.querySelector('[data-k="ord-ico"]')!;
    this.unitsOrbCount = this.dockEl.querySelector('[data-k="unit-cnt"]')!;
    this.unitsOrbSub = this.dockEl.querySelector('[data-k="unit-sub"]')!;

    // Bind pointer events for Tap + Drag/Joystick on all 5 orbs
    this.dockEl.querySelectorAll<HTMLElement>('.orb-btn').forEach((el) => {
      const orb = el.dataset.orb as OrbDragState['orb'];
      el.addEventListener('pointerdown', (e) => this.onOrbPointerDown(e, orb, el));
      el.addEventListener('pointermove', (e) => this.onOrbPointerMove(e));
      el.addEventListener('pointerup', (e) => this.onOrbPointerUp(e, el));
      el.addEventListener('pointercancel', (e) => this.onOrbPointerUp(e, el));
    });

    // Expanded Overlay Backdrop
    this.backdropEl = document.createElement('div');
    this.backdropEl.className = 'overlay-backdrop';
    this.backdropEl.addEventListener('pointerdown', (e) => {
      if (e.target === this.backdropEl) {
        this.closeOverlay();
      }
    });

    this.overlayCardEl = document.createElement('div');
    this.overlayCardEl.className = 'overlay-card';
    this.backdropEl.appendChild(this.overlayCardEl);
    this.root.appendChild(this.backdropEl);
  }

  private onOrbPointerDown(
    e: PointerEvent,
    orb: OrbDragState['orb'],
    el: HTMLElement
  ): void {
    e.stopPropagation();
    el.setPointerCapture(e.pointerId);
    el.classList.add('active');
    this.dragState = {
      orb,
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      currX: e.clientX,
      currY: e.clientY,
      dragged: false,
    };
  }

  private onOrbPointerMove(e: PointerEvent): void {
    if (!this.dragState || e.pointerId !== this.dragState.pointerId) return;
    e.stopPropagation();
    const dx = e.clientX - this.dragState.startX;
    const dy = e.clientY - this.dragState.startY;
    const d = Math.hypot(dx, dy);
    this.dragState.currX = e.clientX;
    this.dragState.currY = e.clientY;

    if (d > 14) {
      this.dragState.dragged = true;
    }

    if (this.dragState.orb === 'radar') {
      if (this.dragState.dragged) {
        const maxR = 46;
        const mag = Math.min(1, d / maxR);
        this.joystickVec = { x: (dx / (d || 1)) * mag, y: (dy / (d || 1)) * mag };
        this.showFlickLabel(e.clientX, e.clientY, 'PAN');
      }
      return;
    }

    if (this.dragState.dragged) {
      const dir = this.getFlickDirection(dx, dy);
      const label = this.getFlickActionLabel(this.dragState.orb, dir);
      this.showFlickLabel(e.clientX, e.clientY, label);
    }
  }

  private onOrbPointerUp(e: PointerEvent, el: HTMLElement): void {
    if (!this.dragState || e.pointerId !== this.dragState.pointerId) return;
    e.stopPropagation();
    el.classList.remove('active');
    this.flickEl.classList.remove('visible');

    const ds = this.dragState;
    this.dragState = null;
    this.joystickVec = { x: 0, y: 0 };

    if (!ds.dragged) {
      // TAP -> Toggle Expanded Overlay!
      if (this.activeOverlay === ds.orb) {
        this.closeOverlay();
      } else {
        this.openOverlay(ds.orb);
      }
      return;
    }

    // DRAG RELEASE -> Execute CS-style quick-flick action!
    if (ds.orb !== 'radar') {
      const dir = this.getFlickDirection(ds.currX - ds.startX, ds.currY - ds.startY);
      this.executeFlickAction(ds.orb, dir);
    }
  }

  private getFlickDirection(dx: number, dy: number): 'up' | 'down' | 'left' | 'right' {
    if (Math.abs(dx) > Math.abs(dy)) {
      return dx > 0 ? 'right' : 'left';
    }
    return dy > 0 ? 'down' : 'up';
  }

  private getFlickActionLabel(
    orb: Exclude<OrbDragState['orb'], 'radar'>,
    dir: 'up' | 'down' | 'left' | 'right'
  ): string {
    if (orb === 'orders') {
      return dir === 'up'
        ? '⚔ ATTACK-MOVE'
        : dir === 'right'
        ? '➜ FLANK MOVE'
        : dir === 'left'
        ? '🛡 HOLD'
        : '↩ RETREAT BASE';
    }
    if (orb === 'units') {
      return dir === 'up'
        ? 'SELECT ALL ARMY'
        : dir === 'left'
        ? 'SELECT G1'
        : dir === 'right'
        ? 'SELECT G2'
        : 'SELECT G3';
    }
    if (orb === 'build') {
      return dir === 'up'
        ? 'BUILD SUPPLY'
        : dir === 'right'
        ? 'BUILD BARRACKS'
        : dir === 'left'
        ? 'BUILD EXTRACTOR'
        : 'BUILD TURRET';
    }
    // train
    const units = this.sim.getFactionUnits(0);
    if (dir === 'left') return `TRAIN ${units[0]?.shortName ?? 'WORKER'}`;
    if (dir === 'up') return `TRAIN ${units[1]?.shortName ?? 'CORE'}`;
    if (dir === 'right') return `TRAIN ${units[2]?.shortName ?? 'HEAVY'}`;
    return `TRAIN ${units[4]?.shortName ?? 'SIEGE'}`;
  }

  private executeFlickAction(
    orb: Exclude<OrbDragState['orb'], 'radar'>,
    dir: 'up' | 'down' | 'left' | 'right'
  ): void {
    if (orb === 'orders') {
      if (dir === 'up') {
        this.setOrderMode('attack_move');
      } else if (dir === 'right') {
        this.setOrderMode('move');
      } else if (dir === 'left') {
        this.sim.issuePathOrderToSelected(0, 'hold', []);
        this.callbacks.onToast('Selected units Holding Position');
      } else {
        const home = this.sim.state.map.playerStart;
        this.sim.issuePathOrderToSelected(0, 'retreat', [{ x: home.x, y: home.y - 160 }]);
        this.callbacks.onToast('Retreating to South Base!');
      }
      return;
    }

    if (orb === 'units') {
      const filter = dir === 'up' ? 'combat' : dir === 'left' ? 'g1' : dir === 'right' ? 'g2' : 'g3';
      const n = this.sim.selectByFilter(0, filter);
      this.callbacks.onToast(`Selected ${n} units (${filter.toUpperCase()})`);
      return;
    }

    if (orb === 'build') {
      const roleMap = { up: 'supply', right: 'barracks', left: 'extractor', down: 'turret' } as const;
      const bDef = this.sim.getFactionBuildings(0).find((b) => b.role === roleMap[dir]);
      if (bDef) {
        this.callbacks.onStartPlaceBuilding(bDef.id);
        this.callbacks.onToast(`Tap map to build ${bDef.name}`);
      }
      return;
    }

    // Train quick-flick
    const units = this.sim.getFactionUnits(0);
    const idx = dir === 'left' ? 0 : dir === 'up' ? 1 : dir === 'right' ? 2 : 4;
    const uDef = units[idx] ?? units[1];
    if (uDef) {
      if (this.sim.trainUnit(0, uDef.id)) {
        this.callbacks.onToast(`Queued ${uDef.name}`);
      } else {
        const chk = this.sim.canTrainUnit(0, uDef.id);
        this.callbacks.onToast(`${uDef.shortName}: ${chk.reason ?? 'Busy'}`);
      }
    }
  }

  private showFlickLabel(x: number, y: number, text: string): void {
    this.flickEl.textContent = text;
    this.flickEl.style.left = `${x}px`;
    this.flickEl.style.top = `${y}px`;
    this.flickEl.classList.add('visible');
  }

  setOrderMode(mode: OrderType): void {
    this.activeOrderMode = mode;
    const lbl = this.dockEl.querySelector('[data-k="ord-lbl"]')!;
    if (mode === 'attack_move') {
      this.ordersOrbText.textContent = '⚔';
      lbl.textContent = 'ATK';
    } else if (mode === 'move') {
      this.ordersOrbText.textContent = '➜';
      lbl.textContent = 'FLANK';
    } else if (mode === 'hold') {
      this.ordersOrbText.textContent = '🛡';
      lbl.textContent = 'HOLD';
    } else {
      this.ordersOrbText.textContent = '↩';
      lbl.textContent = 'RET';
    }
    this.callbacks.onOrderModeChanged(mode);
  }

  openOverlay(which: Exclude<ActiveOverlay, null>): void {
    this.activeOverlay = which;
    this.dockEl.classList.add('dimmed');
    this.backdropEl.classList.add('open');
    this.renderActiveOverlay();
  }

  closeOverlay(): void {
    this.activeOverlay = null;
    this.expandedRadarCanvas = null;
    this.radarDrawPath = null;
    this.dockEl.classList.remove('dimmed');
    this.backdropEl.classList.remove('open');
  }

  private renderActiveOverlay(): void {
    if (!this.activeOverlay) return;
    this.lastOverlayRenderTime = performance.now();

    if (this.activeOverlay === 'radar') {
      this.renderRadarOverlay();
    } else if (this.activeOverlay === 'build') {
      this.renderBuildOverlay();
    } else if (this.activeOverlay === 'orders') {
      this.renderOrdersOverlay();
    } else if (this.activeOverlay === 'train') {
      this.renderTrainOverlay();
    } else if (this.activeOverlay === 'units') {
      this.renderUnitsOverlay();
    }
  }

  private renderRadarOverlay(): void {
    const cols = this.sim.state.map.sectorCols;
    const rows = this.sim.state.map.sectorRows;
    this.overlayCardEl.innerHTML = `
      <div class="overlay-header">
        <span class="overlay-title">Sector Radar (${cols}×${rows})</span>
        <button class="overlay-close" data-close="1">DONE</button>
      </div>
      <div class="radar-toolbar">
        <button class="pill-btn ${this.radarMode === 'camera' ? 'active' : ''}" data-rm="camera">JUMP VIEW</button>
        <button class="pill-btn ${this.radarMode === 'command' ? 'active' : ''}" data-rm="command">DRAW FLANK</button>
        <button class="pill-btn" data-snap="base">SOUTH HQ</button>
        <button class="pill-btn danger" data-snap="front">BATTLE</button>
      </div>
      <div class="radar-canvas-wrap">
        <canvas width="300" height="420"></canvas>
      </div>
    `;

    this.overlayCardEl.querySelector('[data-close]')!.addEventListener('click', () => this.closeOverlay());
    this.overlayCardEl.querySelectorAll<HTMLElement>('[data-rm]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.radarMode = btn.dataset.rm as 'camera' | 'command';
        this.renderRadarOverlay();
      });
    });
    this.overlayCardEl.querySelector('[data-snap="base"]')!.addEventListener('click', () => {
      this.camera.jumpToWorld(this.sim.state.map.playerStart.x, this.sim.state.map.playerStart.y - 100);
      this.closeOverlay();
    });
    this.overlayCardEl.querySelector('[data-snap="front"]')!.addEventListener('click', () => {
      const target = this.sim.state.lastBattlePos ?? {
        x: this.sim.state.map.width / 2,
        y: this.sim.state.map.height / 2,
      };
      this.camera.jumpToWorld(target.x, target.y);
      this.closeOverlay();
    });

    const canvas = this.overlayCardEl.querySelector('canvas')!;
    this.expandedRadarCanvas = canvas;

    const toWorld = (e: PointerEvent): Vec2 => {
      const rect = canvas.getBoundingClientRect();
      const nx = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
      const ny = Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height));
      return { x: nx * this.sim.state.map.width, y: ny * this.sim.state.map.height };
    };

    canvas.addEventListener('pointerdown', (e) => {
      e.stopPropagation();
      canvas.setPointerCapture(e.pointerId);
      const wp = toWorld(e);
      if (this.radarMode === 'camera') {
        const col = Math.min(
          this.sim.state.map.sectorCols - 1,
          Math.floor((wp.x / this.sim.state.map.width) * this.sim.state.map.sectorCols)
        );
        const row = Math.min(
          this.sim.state.map.sectorRows - 1,
          Math.floor((wp.y / this.sim.state.map.height) * this.sim.state.map.sectorRows)
        );
        this.camera.jumpToSector(col, row);
        this.closeOverlay();
      } else {
        this.radarDrawPath = [wp];
      }
    });

    canvas.addEventListener('pointermove', (e) => {
      if (!this.radarDrawPath) return;
      e.stopPropagation();
      const wp = toWorld(e);
      const last = this.radarDrawPath[this.radarDrawPath.length - 1];
      if (Math.hypot(wp.x - last.x, wp.y - last.y) > 45) {
        this.radarDrawPath.push(wp);
      }
    });

    const finishRadarStroke = (e: PointerEvent) => {
      if (!this.radarDrawPath) return;
      e.stopPropagation();
      const pts = this.radarDrawPath;
      this.radarDrawPath = null;
      const count = this.sim.issuePathOrderToSelected(0, this.activeOrderMode, pts);
      if (count > 0) {
        const eta = computePathLength(pts) / Math.max(20, this.sim.getSelectedMinSpeed(0));
        this.callbacks.onToast(`Cross-map route sent to ${count} units (~${eta.toFixed(0)}s)`);
        this.closeOverlay();
      } else {
        this.callbacks.onToast('Select units first (Units orb)');
      }
    };

    canvas.addEventListener('pointerup', finishRadarStroke);
    canvas.addEventListener('pointercancel', finishRadarStroke);

    this.drawExpandedRadar();
  }

  private renderBuildOverlay(): void {
    const buildings = this.sim.getFactionBuildings(0);
    const p = this.sim.state.players[0];

    const slotsHtml = buildings
      .map((b) => {
        const prereqOk = !b.requiresBuilding || this.sim.hasCompletedBuilding(0, b.requiresBuilding);
        const canAfford = p.minerals >= b.costMinerals && p.gas >= b.costGas;
        const locked = !prereqOk || !canAfford;
        const costTxt = b.costGas > 0 ? `◆${b.costMinerals} ⬢${b.costGas}` : `◆${b.costMinerals}`;
        return `
          <button class="cs-slot ${locked ? 'locked' : ''}" data-b="${b.id}">
            <span class="cs-slot-title">${b.shortName}</span>
            <span class="cs-slot-cost">${costTxt}</span>
            <span class="cs-slot-sub">${b.name.split(' ')[0]}</span>
          </button>
        `;
      })
      .join('');

    this.overlayCardEl.innerHTML = `
      <div class="overlay-header">
        <span class="overlay-title">Base Construction</span>
        <button class="overlay-close" data-close="1">DONE</button>
      </div>
      <div class="cs-grid">${slotsHtml}</div>
      <div class="section-label">Tip: Select a structure, then tap map or hit Auto-Build</div>
    `;

    this.overlayCardEl.querySelector('[data-close]')!.addEventListener('click', () => this.closeOverlay());
    this.overlayCardEl.querySelectorAll<HTMLElement>('[data-b]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const defId = btn.dataset.b!;
        const def = this.sim.getBuildingDef(defId);
        if (def.requiresBuilding && !this.sim.hasCompletedBuilding(0, def.requiresBuilding)) {
          this.callbacks.onToast(`Requires ${def.requiresBuilding} first`);
          return;
        }
        this.callbacks.onStartPlaceBuilding(defId);
        this.closeOverlay();
      });
    });
  }

  private renderOrdersOverlay(): void {
    const orders: { id: OrderType | 'rally'; icon: string; title: string; sub: string }[] = [
      { id: 'attack_move', icon: '⚔', title: 'Attack-Move', sub: 'Advance & engage' },
      { id: 'move', icon: '➜', title: 'Flank Move', sub: 'Ignore until end' },
      { id: 'hold', icon: '🛡', title: 'Hold Ground', sub: 'Stop & defend' },
      { id: 'retreat', icon: '↩', title: 'Retreat HQ', sub: 'Pull back South' },
      { id: 'rally', icon: '⚑', title: 'Set Rally', sub: 'New unit spawn' },
    ];

    const html = orders
      .map(
        (o) => `
        <button class="cs-slot ${this.activeOrderMode === o.id ? 'selected-mode' : ''}" data-ord="${o.id}">
          <span style="font-size:18px">${o.icon}</span>
          <span class="cs-slot-title">${o.title}</span>
          <span class="cs-slot-sub">${o.sub}</span>
        </button>
      `
      )
      .join('');

    this.overlayCardEl.innerHTML = `
      <div class="overlay-header">
        <span class="overlay-title">Tactical Orders</span>
        <button class="overlay-close" data-close="1">DONE</button>
      </div>
      <div class="cs-grid">${html}</div>
      <div class="section-label">Drag on battlefield to draw a flanking course with live ETA!</div>
    `;

    this.overlayCardEl.querySelector('[data-close]')!.addEventListener('click', () => this.closeOverlay());
    this.overlayCardEl.querySelectorAll<HTMLElement>('[data-ord]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.dataset.ord!;
        if (id === 'rally') {
          this.callbacks.onStartRallyMode();
          this.closeOverlay();
          return;
        }
        if (id === 'hold') {
          this.sim.issuePathOrderToSelected(0, 'hold', []);
          this.callbacks.onToast('Holding Position');
          this.closeOverlay();
          return;
        }
        if (id === 'retreat') {
          const home = this.sim.state.map.playerStart;
          this.sim.issuePathOrderToSelected(0, 'retreat', [{ x: home.x, y: home.y - 170 }]);
          this.callbacks.onToast('Retreating to South HQ');
          this.closeOverlay();
          return;
        }
        this.setOrderMode(id as OrderType);
        this.callbacks.onToast(`Order mode: ${id === 'attack_move' ? 'Attack-Move' : 'Flank Move'}`);
        this.closeOverlay();
      });
    });
  }

  private renderTrainOverlay(): void {
    const units = this.sim.getFactionUnits(0);
    const upgrades = this.sim.getFactionUpgrades(0);
    const p = this.sim.state.players[0];

    const unitHtml = units
      .map((u) => {
        const chk = this.sim.canTrainUnit(0, u.id);
        const queued = this.sim.state.buildings.reduce(
          (sum, b) => (b.team === 0 ? sum + b.queue.filter((q) => q.unitDefId === u.id).length : sum),
          0
        );
        const costTxt = u.costGas > 0 ? `◆${u.costMinerals} ⬢${u.costGas}` : `◆${u.costMinerals}`;
        return `
          <button class="cs-slot ${chk.ok ? '' : 'locked'}" data-u="${u.id}">
            <span class="cs-slot-title">${u.shortName}${queued > 0 ? ` (${queued})` : ''}</span>
            <span class="cs-slot-cost">${costTxt}</span>
            <span class="cs-slot-sub">${chk.ok ? u.role : chk.reason ?? ''}</span>
          </button>
        `;
      })
      .join('');

    const upHtml = upgrades
      .map((up) => {
        const chk = this.sim.canStartResearch(0, up.id);
        const info = this.sim.getUpgradeCost(0, up.id);
        const pips = '●'.repeat(info.level) + '○'.repeat(Math.max(0, up.maxLevel - info.level));
        return `
          <button class="cs-slot ${chk.ok ? '' : 'locked'}" data-up="${up.id}">
            <span class="cs-slot-title">${up.shortName} ${pips}</span>
            <span class="cs-slot-cost">${info.level >= up.maxLevel ? 'MAXED' : `◆${info.minerals} ⬢${info.gas}`}</span>
            <span class="cs-slot-sub">${chk.ok ? up.name.split(' ')[0] : chk.reason ?? ''}</span>
          </button>
        `;
      })
      .join('');

    this.overlayCardEl.innerHTML = `
      <div class="overlay-header">
        <span class="overlay-title">Train & Tech Tree</span>
        <button class="overlay-close" data-close="1">DONE</button>
      </div>
      <div class="radar-toolbar">
        <button class="pill-btn ${p.autoAssignGroup === 0 ? 'active' : ''}" data-ag="0">NO GRP</button>
        <button class="pill-btn ${p.autoAssignGroup === 1 ? 'active' : ''}" data-ag="1">AUTO G1</button>
        <button class="pill-btn ${p.autoAssignGroup === 2 ? 'active' : ''}" data-ag="2">AUTO G2</button>
        <button class="pill-btn ${p.autoAssignGroup === 3 ? 'active' : ''}" data-ag="3">AUTO G3</button>
      </div>
      <div class="section-label">Production (Trains remotely while you fight!)</div>
      <div class="cs-grid">${unitHtml}</div>
      <div class="section-label">Tech Upgrades</div>
      <div class="cs-grid">${upHtml}</div>
    `;

    this.overlayCardEl.querySelector('[data-close]')!.addEventListener('click', () => this.closeOverlay());
    this.overlayCardEl.querySelectorAll<HTMLElement>('[data-ag]').forEach((btn) => {
      btn.addEventListener('click', () => {
        p.autoAssignGroup = Number(btn.dataset.ag);
        this.renderTrainOverlay();
      });
    });
    this.overlayCardEl.querySelectorAll<HTMLElement>('[data-u]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.dataset.u!;
        if (this.sim.trainUnit(0, id)) {
          this.renderTrainOverlay();
        } else {
          const chk = this.sim.canTrainUnit(0, id);
          this.callbacks.onToast(chk.reason ?? 'Cannot train');
        }
      });
    });
    this.overlayCardEl.querySelectorAll<HTMLElement>('[data-up]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.dataset.up!;
        if (this.sim.startResearch(0, id)) {
          this.callbacks.onToast(`Researching ${this.sim.getUpgradeDef(id).name}`);
          this.renderTrainOverlay();
        } else {
          const chk = this.sim.canStartResearch(0, id);
          this.callbacks.onToast(chk.reason ?? 'Cannot research');
        }
      });
    });
  }

  private renderUnitsOverlay(): void {
    const myUnits = this.sim.state.units.filter((u) => u.team === 0);
    const countOf = (fn: (u: (typeof myUnits)[number]) => boolean) => myUnits.filter(fn).length;

    const roles: { role: UnitRole; label: string }[] = [
      { role: 'frontline', label: 'Frontline' },
      { role: 'ranged', label: 'Ranged' },
      { role: 'raider', label: 'Raiders' },
      { role: 'siege', label: 'Siege/AoE' },
      { role: 'support', label: 'Support' },
      { role: 'worker', label: 'Workers' },
    ];

    const roleHtml = roles
      .map((r) => {
        const cnt = countOf((u) => u.role === r.role);
        return `
          <button class="cs-slot ${cnt === 0 ? 'locked' : ''}" data-sel="${r.role}">
            <span class="cs-slot-title">${cnt}</span>
            <span class="cs-slot-sub">${r.label}</span>
          </button>
        `;
      })
      .join('');

    this.overlayCardEl.innerHTML = `
      <div class="overlay-header">
        <span class="overlay-title">Army Selection</span>
        <button class="overlay-close" data-close="1">DONE</button>
      </div>
      <div class="radar-toolbar">
        <button class="pill-btn ${!this.assignGroupMode ? 'active' : ''}" data-am="0">SELECT MODE</button>
        <button class="pill-btn ${this.assignGroupMode ? 'active' : ''}" data-am="1">ASSIGN TO G#</button>
      </div>
      <div class="cs-grid-2" style="margin-bottom:8px">
        <button class="cs-slot" data-sel="combat">
          <span class="cs-slot-title">ALL ARMY (${countOf((u) => u.role !== 'worker')})</span>
          <span class="cs-slot-sub">All combat units</span>
        </button>
        <button class="cs-slot" data-grp="1">
          <span class="cs-slot-title">GROUP 1 (${countOf((u) => u.controlGroup === 1)})</span>
          <span class="cs-slot-sub">${this.assignGroupMode ? 'Tap to save G1' : 'Tap to select'}</span>
        </button>
        <button class="cs-slot" data-grp="2">
          <span class="cs-slot-title">GROUP 2 (${countOf((u) => u.controlGroup === 2)})</span>
          <span class="cs-slot-sub">${this.assignGroupMode ? 'Tap to save G2' : 'Tap to select'}</span>
        </button>
        <button class="cs-slot" data-grp="3">
          <span class="cs-slot-title">GROUP 3 (${countOf((u) => u.controlGroup === 3)})</span>
          <span class="cs-slot-sub">${this.assignGroupMode ? 'Tap to save G3' : 'Tap to select'}</span>
        </button>
      </div>
      <div class="section-label">Select By Specialized Role</div>
      <div class="cs-grid">${roleHtml}</div>
    `;

    this.overlayCardEl.querySelector('[data-close]')!.addEventListener('click', () => this.closeOverlay());
    this.overlayCardEl.querySelectorAll<HTMLElement>('[data-am]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.assignGroupMode = btn.dataset.am === '1';
        this.renderUnitsOverlay();
      });
    });

    this.overlayCardEl.querySelectorAll<HTMLElement>('[data-grp]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const g = Number(btn.dataset.grp) as 1 | 2 | 3;
        if (this.assignGroupMode) {
          const n = this.sim.assignSelectedToGroup(0, g);
          this.assignGroupMode = false;
          this.callbacks.onToast(`Assigned ${n} units to Group ${g}`);
          this.renderUnitsOverlay();
        } else {
          const n = this.sim.selectByFilter(0, `g${g}` as 'g1' | 'g2' | 'g3');
          this.callbacks.onToast(`Selected Group ${g} (${n})`);
          this.closeOverlay();
        }
      });
    });

    this.overlayCardEl.querySelectorAll<HTMLElement>('[data-sel]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const filter = btn.dataset.sel as 'combat' | UnitRole;
        const n = this.sim.selectByFilter(0, filter);
        this.callbacks.onToast(`Selected ${n} ${filter}`);
        this.closeOverlay();
      });
    });
  }

  /**
   * Called each render frame to keep HUD numbers and live orb mini-drawings fresh.
   */
  updateVisuals(): void {
    const p = this.sim.state.players[0];
    this.mineralsEl.textContent = String(Math.floor(p.minerals));
    this.gasEl.textContent = String(Math.floor(p.gas));
    this.supplyEl.textContent = `${p.supplyUsed}/${p.supplyCap}`;

    const totalSec = Math.floor(this.sim.state.elapsedTime);
    const mm = String(Math.floor(totalSec / 60)).padStart(2, '0');
    const ss = String(totalSec % 60).padStart(2, '0');
    this.timeEl.textContent = `${mm}:${ss}`;

    const selected = this.sim.getSelectedUnits(0);
    const totalArmy = this.sim.state.units.filter((u) => u.team === 0 && u.role !== 'worker').length;
    this.unitsOrbCount.textContent = String(selected.length);
    this.unitsOrbSub.textContent = `OF ${totalArmy}`;

    this.drawMiniRadarOrb();
    this.drawProgressOrb(this.trainOrbCanvas, '#34d399', this.getActiveProductionRatio());
    this.drawProgressOrb(this.buildOrbCanvas, '#fbbf24', this.getActiveBuildRatio());

    if (this.activeOverlay === 'radar' && this.expandedRadarCanvas) {
      this.drawExpandedRadar();
    } else if (
      (this.activeOverlay === 'train' || this.activeOverlay === 'build') &&
      performance.now() - this.lastOverlayRenderTime > 650
    ) {
      this.renderActiveOverlay();
    }
  }

  private getActiveProductionRatio(): number {
    for (const b of this.sim.state.buildings) {
      if (b.team === 0 && b.queue.length > 0) {
        const q = b.queue[0];
        return 1 - q.remaining / Math.max(0.1, q.totalTime);
      }
    }
    return 0;
  }

  private getActiveBuildRatio(): number {
    for (const b of this.sim.state.buildings) {
      if (b.team === 0 && b.buildProgress < 1) {
        return b.buildProgress;
      }
    }
    return 0;
  }

  private drawProgressOrb(canvas: HTMLCanvasElement, color: string, ratio: number): void {
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const w = canvas.width;
    const h = canvas.height;
    ctx.clearRect(0, 0, w, h);
    if (ratio <= 0.01) return;
    ctx.strokeStyle = color;
    ctx.lineWidth = 6;
    ctx.beginPath();
    ctx.arc(w / 2, h / 2, w / 2 - 6, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * ratio);
    ctx.stroke();
  }

  private drawMiniRadarOrb(): void {
    const canvas = this.radarOrbCanvas;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const w = canvas.width;
    const h = canvas.height;
    const map = this.sim.state.map;

    ctx.clearRect(0, 0, w, h);
    const sx = w / map.width;
    const sy = h / map.height;

    // Subtle obstacles
    ctx.fillStyle = 'rgba(100, 116, 139, 0.35)';
    for (const o of map.obstacles) {
      ctx.fillRect(o.x * sx, o.y * sy, o.w * sx, o.h * sy);
    }

    // Units & buildings dots
    const pColor = FACTIONS[this.sim.state.players[0].faction].glowColor;
    for (const b of this.sim.state.buildings) {
      ctx.fillStyle = b.team === 0 ? pColor : '#facc15';
      ctx.fillRect(b.x * sx - 3, b.y * sy - 3, 6, 6);
    }
    for (const u of this.sim.state.units) {
      ctx.fillStyle = u.team === 0 ? '#60a5fa' : '#f43f5e';
      ctx.fillRect(u.x * sx - 1.5, u.y * sy - 1.5, 3, 3);
    }

    // Current camera box
    const view = this.camera.getVisibleWorldRect();
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 2;
    ctx.strokeRect(view.left * sx, view.top * sy, view.width * sx, view.height * sy);

    // Joystick nub if dragging
    if (this.joystickVec.x !== 0 || this.joystickVec.y !== 0) {
      ctx.fillStyle = 'rgba(56, 189, 248, 0.65)';
      ctx.beginPath();
      ctx.arc(
        w / 2 + this.joystickVec.x * 26,
        h / 2 + this.joystickVec.y * 26,
        14,
        0,
        Math.PI * 2
      );
      ctx.fill();
    }
  }

  private drawExpandedRadar(): void {
    const canvas = this.expandedRadarCanvas;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const w = canvas.width;
    const h = canvas.height;
    const map = this.sim.state.map;
    const sx = w / map.width;
    const sy = h / map.height;

    ctx.fillStyle = '#0d1015';
    ctx.fillRect(0, 0, w, h);

    // Subtle highlight on the odd center column (Column C) for instant spatial orientation
    const centerCol = Math.floor(map.sectorCols / 2);
    const colW = w / map.sectorCols;
    const rowH = h / map.sectorRows;
    ctx.fillStyle = 'rgba(212, 162, 76, 0.05)';
    ctx.fillRect(centerCol * colW, 0, colW, h);

    // Obstacles
    ctx.fillStyle = '#262c35';
    for (const o of map.obstacles) {
      ctx.fillRect(o.x * sx, o.y * sy, o.w * sx, o.h * sy);
    }

    // Resources
    for (const r of this.sim.state.resources) {
      if (r.amount <= 0) continue;
      ctx.fillStyle = r.kind === 'gas' ? '#4fd18b' : r.rich ? '#e09f3e' : '#58a6ff';
      ctx.beginPath();
      ctx.arc(r.x * sx, r.y * sy, r.rich ? 3.5 : 2.3, 0, Math.PI * 2);
      ctx.fill();
    }

    // 5x7 Odd-Column Overlapping Sector Grid Lines
    ctx.strokeStyle = 'rgba(212, 162, 76, 0.45)';
    ctx.lineWidth = 1.2;
    for (let c = 1; c < map.sectorCols; c++) {
      const gx = c * colW;
      ctx.beginPath();
      ctx.moveTo(gx, 0);
      ctx.lineTo(gx, h);
      ctx.stroke();
    }
    for (let r = 1; r < map.sectorRows; r++) {
      const gy = r * rowH;
      ctx.beginPath();
      ctx.moveTo(0, gy);
      ctx.lineTo(w, gy);
      ctx.stroke();
    }

    // Sector labels (A1..E7)
    const letters = ['A', 'B', 'C', 'D', 'E', 'F', 'G'];
    ctx.fillStyle = 'rgba(212, 162, 76, 0.45)';
    ctx.font = 'bold 9px monospace';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    for (let r = 0; r < map.sectorRows; r++) {
      for (let c = 0; c < map.sectorCols; c++) {
        ctx.fillText(`${letters[c]}${r + 1}`, c * colW + 4, r * rowH + 3);
      }
    }

    // Buildings
    for (const b of this.sim.state.buildings) {
      ctx.fillStyle = b.team === 0 ? '#58a6ff' : '#e05252';
      ctx.beginPath();
      ctx.arc(b.x * sx, b.y * sy, b.radius * sx + 2.5, 0, Math.PI * 2);
      ctx.fill();
    }

    // Units
    for (const u of this.sim.state.units) {
      ctx.fillStyle = u.team === 0 ? (u.selected ? '#4fd18b' : '#7bb8f5') : '#f59e0b';
      ctx.beginPath();
      ctx.arc(u.x * sx, u.y * sy, 2.5, 0, Math.PI * 2);
      ctx.fill();
    }

    // Current overlapping camera viewport
    const view = this.camera.getVisibleWorldRect();
    ctx.strokeStyle = '#f8fafc';
    ctx.lineWidth = 2;
    ctx.strokeRect(view.left * sx, view.top * sy, view.width * sx, view.height * sy);

    // Cross-map flanking path preview on radar
    if (this.radarDrawPath && this.radarDrawPath.length > 1) {
      ctx.strokeStyle = '#4fd18b';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(this.radarDrawPath[0].x * sx, this.radarDrawPath[0].y * sy);
      for (let i = 1; i < this.radarDrawPath.length; i++) {
        ctx.lineTo(this.radarDrawPath[i].x * sx, this.radarDrawPath[i].y * sy);
      }
      ctx.stroke();
    }
  }
}
