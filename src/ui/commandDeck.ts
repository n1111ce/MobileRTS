import { FACTIONS } from '../data/factions';
import type { Camera } from '../render/camera';
import { drawUnitGlyph } from '../render/unitGlyph';
import type { GameSimulation } from '../sim/engine';
import type { OrderType } from '../sim/state';
import { clamp, computePathLength, type Vec2 } from '../sim/vec';
import { haptics } from './haptics';
import { UnitFanMenu } from './unitFan';

export type ActiveOverlay = null | 'radar' | 'build' | 'orders' | 'train' | 'units';

export interface DeckCallbacks {
  onOrderModeChanged: (order: OrderType) => void;
  onStartPlaceBuilding: (buildingDefId: string | null) => void;
  onStartRallyMode: () => void;
  onToast: (msg: string) => void;
  onOpenMenu: () => void;
  onTutorialEvent?: (event: string) => void;
}

interface OrbDragState {
  orb: 'radar' | 'build' | 'orders' | 'train' | 'units';
  pointerId: number;
  startX: number;
  startY: number;
  currX: number;
  currY: number;
  dragged: boolean;
  wasAlreadyOpen: boolean;
  hoveredTarget: HTMLElement | null;
}

/**
 * The 5-Orb Thumb Arc Tactical Command Deck:
 *   Unified Press-Drag-Release model on EVERY orb:
 *   - Press & Drag directly from the orb into its radial menu / fan / underneath Tower of Orbs,
 *     then lift your thumb to execute in ONE smooth motion!
 *   - Quick Tap toggles the menu open/closed (Double-Tap UNITS jumps camera to selected units).
 */
export class CommandDeck {
  activeOverlay: ActiveOverlay = null;
  activeOrderMode: OrderType = 'attack_move';
  radarMode: 'camera' | 'command' = 'camera';
  trainTab: 'units' | 'tech' = 'units';

  joystickVec: Vec2 = { x: 0, y: 0 };

  private sim: GameSimulation;
  private camera: Camera;
  private callbacks: DeckCallbacks;
  private unitFan!: UnitFanMenu;

  private root: HTMLElement;
  private dockEl!: HTMLElement;
  private backdropEl!: HTMLElement;
  private overlayCardEl!: HTMLElement;
  private flickEl!: HTMLElement;
  private unitsOrbEl!: HTMLElement;
  private unitsTowerEl!: HTMLElement;
  private radarTowerEl!: HTMLElement;

  // HUD top elements
  private mineralsEl!: HTMLElement;
  private gasEl!: HTMLElement;
  private supplyEl!: HTMLElement;
  private timeEl!: HTMLElement;

  // Live tactical instrument canvases for all 5 orbs
  private radarOrbCanvas!: HTMLCanvasElement;
  private buildOrbCanvas!: HTMLCanvasElement;
  private ordersOrbCanvas!: HTMLCanvasElement;
  private trainOrbCanvas!: HTMLCanvasElement;
  private unitsOrbCanvas!: HTMLCanvasElement;
  private ordersOrbLabel!: HTMLElement;

  private expandedRadarCanvas: HTMLCanvasElement | null = null;
  private radarDrawPath: Vec2[] | null = null;

  private dragState: OrbDragState | null = null;
  private lastUnitsTapTime = 0;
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
    this.unitFan = new UnitFanMenu(this.root, sim, camera, {
      onClose: () => this.closeOverlay(),
      onToast: callbacks.onToast,
      onTutorialEvent: callbacks.onTutorialEvent,
    });
  }

  rebind(sim: GameSimulation, camera: Camera): void {
    this.sim = sim;
    this.camera = camera;
    this.unitFan.rebind(sim, camera);
    this.closeOverlay();
    this.activeOrderMode = 'attack_move';
    this.joystickVec = { x: 0, y: 0 };
  }

  private mountDom(): void {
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

    this.flickEl = document.createElement('div');
    this.flickEl.className = 'flick-indicator';
    this.root.appendChild(this.flickEl);

    // 5 Tactical Instrument Orbs
    this.dockEl = document.createElement('div');
    this.dockEl.className = 'orb-dock';
    this.dockEl.innerHTML = `
      <div class="orb-btn orb-radar" data-orb="radar">
        <canvas width="128" height="128"></canvas>
        <span class="orb-label">RADAR</span>
      </div>
      <div class="orb-btn orb-build" data-orb="build">
        <canvas width="110" height="110"></canvas>
        <span class="orb-label">BUILD</span>
      </div>
      <div class="orb-btn orb-orders" data-orb="orders">
        <canvas width="110" height="110"></canvas>
        <span class="orb-label" data-k="ord-lbl">ATK</span>
      </div>
      <div class="orb-btn orb-train" data-orb="train">
        <canvas width="110" height="110"></canvas>
        <span class="orb-label">TRAIN</span>
      </div>
      <div class="orb-btn orb-units" data-orb="units">
        <canvas width="128" height="128"></canvas>
        <span class="orb-label">UNITS</span>
      </div>
    `;
    this.root.appendChild(this.dockEl);

    // Underneath Tower of Orbs for UNITS: (✕) Deselect All
    this.unitsTowerEl = document.createElement('div');
    this.unitsTowerEl.className = 'orb-tower tower-right';
    this.unitsTowerEl.innerHTML = `
      <button class="tower-orb danger" data-tower="clear_units">
        <span class="tower-orb-ico">✕</span>
        <span>CLEAR</span>
      </button>
    `;
    this.root.appendChild(this.unitsTowerEl);
    this.unitsTowerEl.querySelector('[data-tower="clear_units"]')!.addEventListener('click', (e) => {
      e.stopPropagation();
      this.executeTowerAction('clear_units');
    });

    // Underneath Tower of Orbs for RADAR: (⌂) Return to South Base
    this.radarTowerEl = document.createElement('div');
    this.radarTowerEl.className = 'orb-tower tower-left';
    this.radarTowerEl.innerHTML = `
      <button class="tower-orb" data-tower="home_base">
        <span class="tower-orb-ico">⌂</span>
        <span>BASE</span>
      </button>
    `;
    this.root.appendChild(this.radarTowerEl);
    this.radarTowerEl.querySelector('[data-tower="home_base"]')!.addEventListener('click', (e) => {
      e.stopPropagation();
      this.executeTowerAction('home_base');
    });

    this.radarOrbCanvas = this.dockEl.querySelector('.orb-radar canvas')!;
    this.buildOrbCanvas = this.dockEl.querySelector('.orb-build canvas')!;
    this.ordersOrbCanvas = this.dockEl.querySelector('.orb-orders canvas')!;
    this.trainOrbCanvas = this.dockEl.querySelector('.orb-train canvas')!;
    this.unitsOrbCanvas = this.dockEl.querySelector('.orb-units canvas')!;
    this.unitsOrbEl = this.dockEl.querySelector('.orb-units')!;
    this.ordersOrbLabel = this.dockEl.querySelector('[data-k="ord-lbl"]')!;

    this.dockEl.querySelectorAll<HTMLElement>('.orb-btn').forEach((el) => {
      const orb = el.dataset.orb as OrbDragState['orb'];
      el.addEventListener('pointerdown', (e) => this.onOrbPointerDown(e, orb, el));
      el.addEventListener('pointermove', (e) => this.onOrbPointerMove(e));
      el.addEventListener('pointerup', (e) => this.onOrbPointerUp(e, el));
      el.addEventListener('pointercancel', (e) => this.onOrbPointerUp(e, el));
    });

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

  private executeTowerAction(action: string): void {
    if (action === 'clear_units') {
      this.sim.clearSelection(0);
      haptics.confirm();
      this.callbacks.onToast('Selection cleared');
      this.callbacks.onTutorialEvent?.('clear_selection');
      this.closeOverlay();
    } else if (action === 'home_base') {
      this.camera.jumpToWorld(this.sim.state.map.playerStart.x, this.sim.state.map.playerStart.y);
      haptics.snapHeavy();
      this.callbacks.onToast('Returned to South Base (C7)');
      this.callbacks.onTutorialEvent?.('radar_home');
      this.closeOverlay();
    }
  }

  private clearHoveredTarget(): void {
    if (this.dragState?.hoveredTarget) {
      this.dragState.hoveredTarget.classList.remove('hovered', 'drag-hover');
      this.dragState.hoveredTarget = null;
    }
  }

  private findTowerHit(towerEl: HTMLElement, x: number, y: number): HTMLElement | null {
    const btns = towerEl.querySelectorAll<HTMLElement>('.tower-orb');
    for (const btn of btns) {
      const r = btn.getBoundingClientRect();
      // Generous 10px touch halo for effortless thumb hit
      if (x >= r.left - 10 && x <= r.right + 10 && y >= r.top - 10 && y <= r.bottom + 10) {
        return btn;
      }
    }
    return null;
  }

  private findOverlayButtonHit(x: number, y: number): HTMLElement | null {
    const els = document.elementsFromPoint(x, y);
    for (const el of els) {
      if (el instanceof HTMLElement && (el.classList.contains('radial-node') || el.classList.contains('cs-slot'))) {
        if (!el.classList.contains('locked')) return el;
      }
    }
    return null;
  }

  private onOrbPointerDown(
    e: PointerEvent,
    orb: OrbDragState['orb'],
    el: HTMLElement
  ): void {
    e.stopPropagation();
    el.setPointerCapture(e.pointerId);
    el.classList.add('active');

    const wasAlreadyOpen = this.activeOverlay === orb;

    this.dragState = {
      orb,
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      currX: e.clientX,
      currY: e.clientY,
      dragged: false,
      wasAlreadyOpen,
      hoveredTarget: null,
    };

    // Immediately bloom the orb's menu / tower on press so the player can drag straight into it!
    if (orb === 'units') {
      if (!wasAlreadyOpen) {
        this.openOverlay('units');
      }
      this.unitsTowerEl.classList.add('open');
      this.unitFan.beginExternalDrag(e.pointerId, e.clientX, e.clientY);
    } else if (orb === 'radar') {
      this.radarTowerEl.classList.add('open');
    } else {
      if (!wasAlreadyOpen) {
        this.openOverlay(orb);
      }
    }
  }

  setHighlightedOrb(orb: OrbDragState['orb'] | null): void {
    this.dockEl.querySelectorAll<HTMLElement>('.orb-btn').forEach((el) => {
      el.classList.toggle('tut-pulse', orb !== null && el.dataset.orb === orb);
    });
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

    // 1. UNITS ORB: Drag directly into Fanned Wedges OR down onto the (✕) Tower Orb underneath!
    if (this.dragState.orb === 'units') {
      const towerHit = this.findTowerHit(this.unitsTowerEl, e.clientX, e.clientY);
      if (towerHit) {
        if (this.dragState.hoveredTarget !== towerHit) {
          this.clearHoveredTarget();
          towerHit.classList.add('hovered');
          this.dragState.hoveredTarget = towerHit;
          haptics.lock();
        }
        // Keep fan idle while hovering underneath clear tower
        this.unitFan.moveExternalDrag(this.dragState.startX, this.dragState.startY);
        return;
      }
      this.clearHoveredTarget();
      if (this.dragState.dragged) {
        this.unitFan.moveExternalDrag(e.clientX, e.clientY);
      }
      return;
    }

    // 2. RADAR ORB: Drag down onto the (⌂ BASE) Tower Orb underneath, or Up/Left/Right to step grid!
    if (this.dragState.orb === 'radar') {
      const towerHit = this.findTowerHit(this.radarTowerEl, e.clientX, e.clientY);
      if (towerHit) {
        if (this.dragState.hoveredTarget !== towerHit) {
          this.clearHoveredTarget();
          towerHit.classList.add('hovered');
          this.dragState.hoveredTarget = towerHit;
          haptics.lock();
        }
        this.flickEl.classList.remove('visible');
        return;
      }
      this.clearHoveredTarget();
      if (this.dragState.dragged) {
        const dir = this.getFlickDirection(dx, dy);
        const curr = this.camera.getCurrentSector();
        const dc = dir === 'left' ? -1 : dir === 'right' ? 1 : 0;
        const dr = dir === 'up' ? -1 : dir === 'down' ? 1 : 0;
        const nc = clamp(curr.col + dc, 0, this.sim.state.map.sectorCols - 1);
        const nr = clamp(curr.row + dr, 0, this.sim.state.map.sectorRows - 1);
        const arrow = dir === 'up' ? '↑' : dir === 'down' ? '↓' : dir === 'left' ? '←' : '→';
        this.showFlickLabel(e.clientX, e.clientY, `${arrow} SECTOR ${this.camera.getSectorLabel(nc, nr)}`);
      }
      return;
    }

    // 3. BUILD / ORDERS / TRAIN ORBS: Live hit-test directly onto the bloomed radial/slot nodes!
    if (this.dragState.dragged) {
      const btnHit = this.findOverlayButtonHit(e.clientX, e.clientY);
      if (btnHit !== this.dragState.hoveredTarget) {
        this.clearHoveredTarget();
        if (btnHit) {
          btnHit.classList.add('drag-hover');
          this.dragState.hoveredTarget = btnHit;
          haptics.tick();
        }
      }
    }
  }

  private onOrbPointerUp(e: PointerEvent, el: HTMLElement): void {
    if (!this.dragState || e.pointerId !== this.dragState.pointerId) return;
    e.stopPropagation();
    el.classList.remove('active');
    this.flickEl.classList.remove('visible');

    const ds = this.dragState;
    const hovered = ds.hoveredTarget;
    this.clearHoveredTarget();
    this.dragState = null;
    this.joystickVec = { x: 0, y: 0 };

    // A. Released on an underneath Tower Orb ((✕) Clear or (⌂) Base)!
    if (hovered && hovered.dataset.tower) {
      this.executeTowerAction(hovered.dataset.tower);
      return;
    }

    // B. UNITS ORB release
    if (ds.orb === 'units') {
      if (ds.dragged) {
        const committed = this.unitFan.endExternalDrag();
        if (!committed) {
          // Released back on center or outside -> close cleanly
          this.closeOverlay();
        }
        return;
      }

      // Quick tap on UNITS orb: check double-tap -> jump camera to selected units!
      const now = performance.now();
      if (now - this.lastUnitsTapTime < 330) {
        this.lastUnitsTapTime = 0;
        const centroid = this.sim.getSelectedCentroid(0);
        if (centroid) {
          this.closeOverlay();
          this.camera.jumpToWorld(centroid.x, centroid.y);
          haptics.snapHeavy();
          this.callbacks.onToast('Centered on selected units');
          return;
        }
      }
      this.lastUnitsTapTime = now;

      haptics.tap();
      if (ds.wasAlreadyOpen) {
        this.closeOverlay();
      }
      return;
    }

    // C. RADAR ORB release
    if (ds.orb === 'radar') {
      if (ds.dragged) {
        this.radarTowerEl.classList.remove('open');
        const dx = ds.currX - ds.startX;
        const dy = ds.currY - ds.startY;
        const dir = this.getFlickDirection(dx, dy);
        if (dir === 'down' && dy > 66) {
          this.executeTowerAction('home_base');
        } else {
          const dc = dir === 'left' ? -1 : dir === 'right' ? 1 : 0;
          const dr = dir === 'up' ? -1 : dir === 'down' ? 1 : 0;
          const stepped = this.camera.stepSector(dc, dr);
          haptics.tick();
          this.callbacks.onToast(`Sector ${stepped.label}`);
          this.callbacks.onTutorialEvent?.('radar_step');
        }
        return;
      }

      // Quick tap on RADAR orb -> toggle 5x7 Sector Radar + keep Base tower available
      haptics.tap();
      if (ds.wasAlreadyOpen) {
        this.closeOverlay();
      } else {
        this.openOverlay('radar');
      }
      return;
    }

    // D. BUILD / ORDERS / TRAIN ORB release
    if (ds.dragged) {
      if (hovered) {
        haptics.tap();
        hovered.click();
        if (ds.orb === 'train') {
          this.closeOverlay();
        }
      } else {
        this.closeOverlay();
      }
      return;
    }

    // Quick tap on BUILD / ORDERS / TRAIN -> toggle open/closed
    haptics.tap();
    if (ds.wasAlreadyOpen) {
      this.closeOverlay();
    }
  }

  private getFlickDirection(dx: number, dy: number): 'up' | 'down' | 'left' | 'right' {
    if (Math.abs(dx) > Math.abs(dy)) {
      return dx > 0 ? 'right' : 'left';
    }
    return dy > 0 ? 'down' : 'up';
  }

  private showFlickLabel(x: number, y: number, text: string): void {
    this.flickEl.textContent = text;
    this.flickEl.style.left = `${x}px`;
    this.flickEl.style.top = `${y}px`;
    this.flickEl.classList.add('visible');
  }

  setOrderMode(mode: OrderType): void {
    this.activeOrderMode = mode;
    if (mode === 'attack_move') this.ordersOrbLabel.textContent = 'ATK';
    else if (mode === 'move') this.ordersOrbLabel.textContent = 'FLANK';
    else if (mode === 'hold') this.ordersOrbLabel.textContent = 'HOLD';
    else this.ordersOrbLabel.textContent = 'RET';
    this.callbacks.onOrderModeChanged(mode);
  }

  openOverlay(which: Exclude<ActiveOverlay, null>): void {
    this.unitFan.close();
    this.unitsTowerEl.classList.toggle('open', which === 'units');
    this.radarTowerEl.classList.toggle('open', which === 'radar');
    this.activeOverlay = which;
    this.dockEl.classList.add('has-open');
    this.dockEl.querySelectorAll<HTMLElement>('.orb-btn').forEach((el) => {
      el.classList.toggle('is-open', el.dataset.orb === which);
    });

    if (which === 'units') {
      this.backdropEl.classList.remove('open');
      this.unitFan.open(this.unitsOrbEl);
      return;
    }

    const originMap: Record<Exclude<ActiveOverlay, null>, string> = {
      radar: '15% 100%',
      build: '30% 100%',
      orders: '50% 100%',
      train: '70% 100%',
      units: '85% 100%',
    };
    this.overlayCardEl.style.transformOrigin = originMap[which];
    this.overlayCardEl.classList.toggle('radial-pod', which === 'build' || which === 'orders');

    this.overlayCardEl.style.animation = 'none';
    void this.overlayCardEl.offsetHeight;
    this.overlayCardEl.style.animation = '';

    this.backdropEl.classList.add('open');
    this.renderActiveOverlay();
  }

  closeOverlay(): void {
    this.activeOverlay = null;
    this.expandedRadarCanvas = null;
    this.radarDrawPath = null;
    this.unitFan.close();
    this.unitsTowerEl.classList.remove('open');
    this.radarTowerEl.classList.remove('open');
    this.flickEl.classList.remove('visible');
    this.dockEl.classList.remove('has-open');
    this.dockEl.querySelectorAll<HTMLElement>('.orb-btn').forEach((el) => {
      el.classList.remove('is-open');
    });
    this.backdropEl.classList.remove('open');
  }

  private renderActiveOverlay(): void {
    if (!this.activeOverlay) return;
    this.lastOverlayRenderTime = performance.now();

    if (this.activeOverlay === 'radar') this.renderRadarOverlay();
    else if (this.activeOverlay === 'build') this.renderBuildOverlay();
    else if (this.activeOverlay === 'orders') this.renderOrdersOverlay();
    else if (this.activeOverlay === 'train') this.renderTrainOverlay();
  }

  private renderRadarOverlay(): void {
    const cols = this.sim.state.map.sectorCols;
    const rows = this.sim.state.map.sectorRows;
    this.overlayCardEl.innerHTML = `
      <div class="overlay-header">
        <span class="overlay-title">Sector Radar (${cols}×${rows})</span>
        <span class="overlay-hint">TAP ORB TO CLOSE</span>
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

    this.overlayCardEl.querySelectorAll<HTMLElement>('[data-rm]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.radarMode = btn.dataset.rm as 'camera' | 'command';
        this.renderRadarOverlay();
      });
    });
    this.overlayCardEl.querySelector('[data-snap="base"]')!.addEventListener('click', () => {
      this.camera.jumpToWorld(this.sim.state.map.playerStart.x, this.sim.state.map.playerStart.y);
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
    const center = 143;
    const ringR = 102;

    const nodesHtml = buildings
      .map((b, idx) => {
        const prereqOk = !b.requiresBuilding || this.sim.hasCompletedBuilding(0, b.requiresBuilding);
        const canAfford = p.minerals >= b.costMinerals && p.gas >= b.costGas;
        const locked = !prereqOk || !canAfford;
        const costTxt = b.costGas > 0 ? `${b.costMinerals}/${b.costGas}` : `◆${b.costMinerals}`;
        const ang = (idx / buildings.length) * Math.PI * 2 - Math.PI / 2;
        const x = Math.round(center + Math.cos(ang) * ringR);
        const y = Math.round(center + Math.sin(ang) * ringR);
        return `
          <button class="radial-node ${locked ? 'locked' : ''}" data-b="${b.id}" style="left:${x}px;top:${y}px">
            <span class="cs-slot-title">${b.shortName}</span>
            <span class="cs-slot-cost">${costTxt}</span>
          </button>
        `;
      })
      .join('');

    this.overlayCardEl.innerHTML = `
      <div class="radial-center-badge">
        <span>BUILD</span>
        <span style="font-size:8px;color:#8b949e">GRID</span>
      </div>
      ${nodesHtml}
    `;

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
    const orders: { id: OrderType | 'rally' | 'mine'; icon: string; title: string }[] = [
      { id: 'attack_move', icon: '⚔', title: 'ATK' },
      { id: 'move', icon: '➜', title: 'FLANK' },
      { id: 'rally', icon: '⚑', title: 'RALLY' },
      { id: 'retreat', icon: '↩', title: 'BASE' },
      { id: 'mine', icon: '⛏', title: 'MINE' },
      { id: 'hold', icon: '🛡', title: 'HOLD' },
    ];
    const center = 143;
    const ringR = 100;

    const nodesHtml = orders
      .map((o, idx) => {
        const ang = (idx / orders.length) * Math.PI * 2 - Math.PI / 2;
        const x = Math.round(center + Math.cos(ang) * ringR);
        const y = Math.round(center + Math.sin(ang) * ringR);
        return `
          <button class="radial-node ${this.activeOrderMode === o.id ? 'selected-mode' : ''}" data-ord="${o.id}" style="left:${x}px;top:${y}px">
            <span style="font-size:17px">${o.icon}</span>
            <span class="cs-slot-title">${o.title}</span>
          </button>
        `;
      })
      .join('');

    this.overlayCardEl.innerHTML = `
      <div class="radial-center-badge">
        <span>ORDERS</span>
        <span style="font-size:8px;color:#8b949e">RADIAL</span>
      </div>
      ${nodesHtml}
    `;

    this.overlayCardEl.querySelectorAll<HTMLElement>('[data-ord]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.dataset.ord!;
        if (id === 'rally') {
          this.callbacks.onStartRallyMode();
          this.closeOverlay();
          return;
        }
        if (id === 'mine') {
          const n = this.sim.issueGatherOrderToSelected(0, null);
          this.callbacks.onToast(n > 0 ? `${n} workers returning to minerals` : 'Select workers first');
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
          this.sim.issueGatherOrderToSelected(0, null);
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

    const bodyHtml =
      this.trainTab === 'units'
        ? units
            .map((u) => {
              const chk = this.sim.canTrainUnit(0, u.id);
              const queued = this.sim.state.buildings.reduce(
                (sum, b) =>
                  b.team === 0 ? sum + b.queue.filter((q) => q.unitDefId === u.id).length : sum,
                0
              );
              const costTxt =
                u.costGas > 0 ? `◆${u.costMinerals} ⬢${u.costGas}` : `◆${u.costMinerals}`;
              return `
                <button class="cs-slot ${chk.ok ? '' : 'locked'}" data-u="${u.id}">
                  <span class="cs-slot-title">${u.shortName}${queued > 0 ? ` (${queued})` : ''}</span>
                  <span class="cs-slot-cost">${costTxt}</span>
                  <span class="cs-slot-sub">${chk.ok ? u.role : chk.reason ?? ''}</span>
                </button>
              `;
            })
            .join('')
        : upgrades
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
        <span class="overlay-title">${this.trainTab === 'units' ? 'Train Units' : 'Tech Tree'}</span>
        <span class="overlay-hint">TAP ORB TO CLOSE</span>
      </div>
      <div class="radar-toolbar">
        <button class="pill-btn ${this.trainTab === 'units' ? 'active' : ''}" data-tt="units">UNITS</button>
        <button class="pill-btn ${this.trainTab === 'tech' ? 'active' : ''}" data-tt="tech">TECH</button>
        <button class="pill-btn ${p.autoAssignGroup === 1 ? 'active' : ''}" data-ag="1">G1</button>
        <button class="pill-btn ${p.autoAssignGroup === 2 ? 'active' : ''}" data-ag="2">G2</button>
        <button class="pill-btn ${p.autoAssignGroup === 3 ? 'active' : ''}" data-ag="3">G3</button>
      </div>
      <div class="cs-grid">${bodyHtml}</div>
    `;

    this.overlayCardEl.querySelectorAll<HTMLElement>('[data-tt]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.trainTab = btn.dataset.tt as 'units' | 'tech';
        this.renderTrainOverlay();
      });
    });
    this.overlayCardEl.querySelectorAll<HTMLElement>('[data-ag]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const g = Number(btn.dataset.ag);
        p.autoAssignGroup = p.autoAssignGroup === g ? 0 : g;
        this.renderTrainOverlay();
      });
    });
    this.overlayCardEl.querySelectorAll<HTMLElement>('[data-u]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.dataset.u!;
        if (this.sim.trainUnit(0, id)) {
          haptics.tap();
          this.callbacks.onTutorialEvent?.('train_unit');
          this.renderTrainOverlay();
        } else {
          haptics.warn();
          const chk = this.sim.canTrainUnit(0, id);
          this.callbacks.onToast(chk.reason ?? 'Cannot train');
        }
      });
    });
    this.overlayCardEl.querySelectorAll<HTMLElement>('[data-up]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.dataset.up!;
        if (this.sim.startResearch(0, id)) {
          haptics.confirm();
          this.callbacks.onToast(`Researching ${this.sim.getUpgradeDef(id).name}`);
          this.callbacks.onTutorialEvent?.('research_started');
          this.renderTrainOverlay();
        } else {
          haptics.warn();
          const chk = this.sim.canStartResearch(0, id);
          this.callbacks.onToast(chk.reason ?? 'Cannot research');
        }
      });
    });
  }

  /**
   * Called each render frame to keep HUD readouts, all 5 live orb instruments,
   * and the Fanned Unit Menu updated smoothly.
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

    this.drawMiniRadarOrb();
    this.drawBuildOrb();
    this.drawOrdersOrb();
    this.drawTrainOrb();
    this.drawUnitsOrb();

    if (this.unitFan.isOpen) {
      this.unitFan.render();
    } else if (this.activeOverlay === 'radar' && this.expandedRadarCanvas) {
      this.drawExpandedRadar();
    } else if (
      (this.activeOverlay === 'train' || this.activeOverlay === 'build') &&
      performance.now() - this.lastOverlayRenderTime > 650
    ) {
      this.renderActiveOverlay();
    }
  }

  private drawBuildOrb(): void {
    const cv = this.buildOrbCanvas;
    const ctx = cv.getContext('2d');
    if (!ctx) return;
    const w = cv.width;
    const h = cv.height;
    const cx = w / 2;
    const cy = h / 2 - 5;
    ctx.clearRect(0, 0, w, h);

    // Subtle blueprint hex ring
    ctx.strokeStyle = 'rgba(212, 162, 76, 0.25)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2 - Math.PI / 2;
      const x = cx + Math.cos(a) * 26;
      const y = cy + Math.sin(a) * 26;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.closePath();
    ctx.stroke();

    // Stylized Citadel / Wrench-Base Blueprint Icon
    ctx.fillStyle = '#d4a24c';
    ctx.fillRect(cx - 12, cy - 8, 24, 16);
    ctx.fillStyle = '#0e1116';
    ctx.fillRect(cx - 6, cy - 4, 12, 8);
    ctx.strokeStyle = '#f3e6cc';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(cx - 16, cy + 12);
    ctx.lineTo(cx + 16, cy + 12);
    ctx.stroke();

    // Active construction progress arc
    let ratio = 0;
    for (const b of this.sim.state.buildings) {
      if (b.team === 0 && b.buildProgress < 1) {
        ratio = b.buildProgress;
        break;
      }
    }
    if (ratio > 0.01) {
      ctx.strokeStyle = '#d4a24c';
      ctx.lineWidth = 5;
      ctx.beginPath();
      ctx.arc(w / 2, h / 2, w / 2 - 5, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * ratio);
      ctx.stroke();
    }
  }

  private drawOrdersOrb(): void {
    const cv = this.ordersOrbCanvas;
    const ctx = cv.getContext('2d');
    if (!ctx) return;
    const w = cv.width;
    const h = cv.height;
    const cx = w / 2;
    const cy = h / 2 - 5;
    ctx.clearRect(0, 0, w, h);

    // 4-way flick compass notches (subtle muscle-memory cues)
    ctx.strokeStyle = 'rgba(224, 82, 82, 0.35)';
    ctx.lineWidth = 2;
    for (const [dx, dy] of [
      [0, -1],
      [1, 0],
      [0, 1],
      [-1, 0],
    ]) {
      ctx.beginPath();
      ctx.moveTo(cx + dx * 22, cy + dy * 22);
      ctx.lineTo(cx + dx * 30, cy + dy * 30);
      ctx.stroke();
    }

    const mode = this.activeOrderMode;
    const color =
      mode === 'attack_move' ? '#e05252' : mode === 'move' ? '#4fd18b' : '#d4a24c';

    ctx.strokeStyle = color;
    ctx.fillStyle = color;
    ctx.lineWidth = 2.6;

    if (mode === 'attack_move') {
      // Tactical Crosshair
      ctx.beginPath();
      ctx.arc(cx, cy, 13, 0, Math.PI * 2);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(cx - 18, cy);
      ctx.lineTo(cx - 8, cy);
      ctx.moveTo(cx + 8, cy);
      ctx.lineTo(cx + 18, cy);
      ctx.moveTo(cx, cy - 18);
      ctx.lineTo(cx, cy - 8);
      ctx.moveTo(cx, cy + 8);
      ctx.lineTo(cx, cy + 18);
      ctx.stroke();
    } else if (mode === 'move') {
      // Flanking Chevron Arrow
      ctx.beginPath();
      ctx.moveTo(cx, cy - 14);
      ctx.lineTo(cx + 12, cy + 8);
      ctx.lineTo(cx, cy + 2);
      ctx.lineTo(cx - 12, cy + 8);
      ctx.closePath();
      ctx.fill();
    } else {
      // Hold Shield
      ctx.beginPath();
      ctx.moveTo(cx, cy - 14);
      ctx.lineTo(cx + 12, cy - 8);
      ctx.lineTo(cx + 10, cy + 6);
      ctx.lineTo(cx, cy + 14);
      ctx.lineTo(cx - 10, cy + 6);
      ctx.lineTo(cx - 12, cy - 8);
      ctx.closePath();
      ctx.stroke();
    }
  }

  private drawTrainOrb(): void {
    const cv = this.trainOrbCanvas;
    const ctx = cv.getContext('2d');
    if (!ctx) return;
    const w = cv.width;
    const h = cv.height;
    const cx = w / 2;
    const cy = h / 2 - 5;
    ctx.clearRect(0, 0, w, h);

    let unitRatio = 0;
    let totalQueued = 0;
    let techRatio = 0;
    for (const b of this.sim.state.buildings) {
      if (b.team !== 0) continue;
      totalQueued += b.queue.length;
      if (unitRatio === 0 && b.queue.length > 0) {
        const q = b.queue[0];
        unitRatio = 1 - q.remaining / Math.max(0.1, q.totalTime);
      }
      if (techRatio === 0 && b.researchQueue.length > 0) {
        const rq = b.researchQueue[0];
        techRatio = 1 - rq.remaining / Math.max(0.1, rq.totalTime);
      }
    }

    // Inner track ring
    ctx.strokeStyle = 'rgba(79, 209, 139, 0.2)';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.arc(w / 2, h / 2, w / 2 - 6, 0, Math.PI * 2);
    ctx.stroke();

    // Outer emerald unit training arc
    if (unitRatio > 0.01) {
      ctx.strokeStyle = '#4fd18b';
      ctx.lineWidth = 5;
      ctx.beginPath();
      ctx.arc(w / 2, h / 2, w / 2 - 6, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * unitRatio);
      ctx.stroke();
    }

    // Inner amber tech research arc
    if (techRatio > 0.01) {
      ctx.strokeStyle = '#d4a24c';
      ctx.lineWidth = 3.5;
      ctx.beginPath();
      ctx.arc(w / 2, h / 2, w / 2 - 14, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * techRatio);
      ctx.stroke();
    }

    // Center queue count or chevron star
    ctx.fillStyle = totalQueued > 0 ? '#4fd18b' : '#e6edf3';
    ctx.font = 'bold 20px monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(totalQueued > 0 ? `+${totalQueued}` : '▲', cx, cy);
  }

  /**
   * Draws the currently selected unit silhouettes live inside the UNITS orb!
   */
  private drawUnitsOrb(): void {
    const cv = this.unitsOrbCanvas;
    const ctx = cv.getContext('2d');
    if (!ctx) return;
    const w = cv.width;
    const h = cv.height;
    const cx = w / 2;
    ctx.clearRect(0, 0, w, h);

    const faction = FACTIONS[this.sim.state.players[0].faction];
    const selected = this.sim.getSelectedUnits(0);

    // Count unique selected unit types
    const counts = new Map<string, number>();
    for (const u of selected) {
      counts.set(u.defId, (counts.get(u.defId) ?? 0) + 1);
    }
    const types = Array.from(counts.keys()).slice(0, 3);

    if (types.length > 0) {
      // Draw mini silhouettes of selected unit types in upper half of orb
      const spacing = types.length === 1 ? 0 : types.length === 2 ? 26 : 24;
      const startX = cx - ((types.length - 1) * spacing) / 2;
      for (let i = 0; i < types.length; i++) {
        const def = this.sim.getUnitDef(types[i]);
        drawUnitGlyph(
          ctx,
          def.shape,
          startX + i * spacing,
          38,
          types.length === 1 ? 13 : 10,
          faction.primaryColor,
          faction.secondaryColor
        );
      }

      // Bold count below silhouettes
      ctx.fillStyle = '#4fd18b';
      ctx.font = '900 20px monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(String(selected.length), cx, 74);
    } else {
      // No units selected state
      ctx.strokeStyle = 'rgba(88, 166, 255, 0.32)';
      ctx.lineWidth = 2;
      ctx.setLineDash([4, 4]);
      ctx.beginPath();
      ctx.arc(cx, 50, 22, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);

      ctx.fillStyle = '#8b949e';
      ctx.font = '800 18px monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('0', cx, 50);
    }

    // Subtle down-arrow cue reminding player: swipe down = clear selection
    ctx.fillStyle = 'rgba(224, 82, 82, 0.72)';
    ctx.font = '700 9px monospace';
    ctx.textAlign = 'center';
    ctx.fillText('↓CLR', cx, 93);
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

    // Rotating subtle radar sonar sweep
    const sweep = (this.sim.state.elapsedTime * 1.1) % (Math.PI * 2);
    ctx.save();
    ctx.translate(w / 2, h / 2);
    ctx.rotate(sweep);
    const grad = ctx.createLinearGradient(0, 0, 56, 0);
    grad.addColorStop(0, 'rgba(212, 162, 76, 0.24)');
    grad.addColorStop(1, 'rgba(212, 162, 76, 0)');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.arc(0, 0, 62, 0, 0.65);
    ctx.closePath();
    ctx.fill();
    ctx.restore();

    ctx.fillStyle = 'rgba(148, 163, 184, 0.28)';
    for (const o of map.obstacles) {
      ctx.fillRect(o.x * sx, o.y * sy, o.w * sx, o.h * sy);
    }

    const pColor = FACTIONS[this.sim.state.players[0].faction].glowColor;
    for (const b of this.sim.state.buildings) {
      if (b.team === 1 && !this.sim.fog.isExplored(b.x, b.y)) continue;
      ctx.fillStyle = b.team === 0 ? pColor : '#e05252';
      ctx.fillRect(b.x * sx - 3, b.y * sy - 3, 6, 6);
    }
    for (const u of this.sim.state.units) {
      if (u.team === 1 && !this.sim.fog.isVisible(u.x, u.y)) continue;
      ctx.fillStyle = u.team === 0 ? (u.selected ? '#4fd18b' : '#58a6ff') : '#f59e0b';
      ctx.fillRect(u.x * sx - 1.5, u.y * sy - 1.5, 3, 3);
    }

    const view = this.camera.getVisibleWorldRect();
    ctx.strokeStyle = '#f8fafc';
    ctx.lineWidth = 2;
    ctx.strokeRect(view.left * sx, view.top * sy, view.width * sx, view.height * sy);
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

    // Subtle highlight on the odd center column (Column C)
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

    // Fog of War overlay on Radar (sampled cleanly every 2 fog cells)
    const fog = this.sim.fog;
    const cellW = (fog.cellSize * 2) * sx;
    const cellH = (fog.cellSize * 2) * sy;
    for (let r = 0; r < fog.rows; r += 2) {
      for (let c = 0; c < fog.cols; c += 2) {
        const st = fog.cells[r * fog.cols + c];
        if (st === 2) continue;
        ctx.fillStyle = st === 0 ? 'rgba(4, 6, 9, 0.72)' : 'rgba(4, 6, 9, 0.34)';
        ctx.fillRect(c * fog.cellSize * sx, r * fog.cellSize * sy, cellW + 1, cellH + 1);
      }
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

    const letters = ['A', 'B', 'C', 'D', 'E', 'F', 'G'];
    ctx.fillStyle = 'rgba(212, 162, 76, 0.5)';
    ctx.font = 'bold 9px monospace';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    for (let r = 0; r < map.sectorRows; r++) {
      for (let c = 0; c < map.sectorCols; c++) {
        ctx.fillText(`${letters[c]}${r + 1}`, c * colW + 4, r * rowH + 3);
      }
    }

    // Buildings (Enemy buildings only shown once explored!)
    for (const b of this.sim.state.buildings) {
      if (b.team === 1 && !this.sim.fog.isExplored(b.x, b.y)) continue;
      ctx.fillStyle = b.team === 0 ? '#58a6ff' : '#e05252';
      ctx.beginPath();
      ctx.arc(b.x * sx, b.y * sy, b.radius * sx + 2.5, 0, Math.PI * 2);
      ctx.fill();
    }

    // Units (Enemy units hidden in Fog of War!)
    for (const u of this.sim.state.units) {
      if (u.team === 1 && !this.sim.fog.isVisible(u.x, u.y)) continue;
      ctx.fillStyle = u.team === 0 ? (u.selected ? '#4fd18b' : '#7bb8f5') : '#f59e0b';
      ctx.beginPath();
      ctx.arc(u.x * sx, u.y * sy, 2.5, 0, Math.PI * 2);
      ctx.fill();
    }

    const view = this.camera.getVisibleWorldRect();
    ctx.strokeStyle = '#f8fafc';
    ctx.lineWidth = 2;
    ctx.strokeRect(view.left * sx, view.top * sy, view.width * sx, view.height * sy);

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
