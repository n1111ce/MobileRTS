import { FACTIONS } from '../data/factions';
import type { UnitShape } from '../data/types';
import type { Camera } from '../render/camera';
import { drawUnitGlyph } from '../render/unitGlyph';
import type { GameSimulation } from '../sim/engine';
import { clamp } from '../sim/vec';
import { haptics } from './haptics';

export interface FanWedge {
  id: string; // unit defId or '__combat__' | '__g1__' | '__g2__' | '__g3__'
  label: string;
  shape: UnitShape | null;
  screenCount: number;
  mapCount: number;
  accentColor: string;
}

export interface UnitFanCallbacks {
  onClose: () => void;
  onToast: (msg: string) => void;
  onTutorialEvent?: (event: string) => void;
}

/**
 * Ergonomic Right-Thumb Fanned Unit Selector.
 *
 * Geometry radiates from the UNITS orb center (bottom-right):
 *   - Angle (θ) across a ~148° arc chooses which available unit/group wedge.
 *   - 150ms dwell timer confirms the hovered wedge with a haptic lock pulse.
 *   - Radial distance (r) inside the locked wedge dials exact unit count (1..MAX ON SCREEN).
 *   - Snapping to the outer gold rim selects ALL ACROSS THE WHOLE MAP!
 *   - Left-thumb floating action bar provides +ADD, -SUB, SET G1/G2/G3, and CLR.
 */
export class UnitFanMenu {
  isOpen = false;
  selectionMode: 'replace' | 'add' | 'remove' = 'replace';

  private sim: GameSimulation;
  private camera: Camera;
  private callbacks: UnitFanCallbacks;

  private rootEl: HTMLElement;
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private leftStripEl: HTMLElement;
  private badgeEl: HTMLElement;

  private pivotX = 330;
  private pivotY = 700;
  private readonly innerR = 54;
  private readonly screenMaxR = 196;
  private readonly outerR = 234;

  // Fan angular span in radians: from straight-up (-1.62 rad ≈ -93°) counter-clockwise to down-left (-4.18 rad ≈ -240° / +120°)
  private readonly startAngle = -Math.PI * 0.52; // slightly past straight up
  private readonly sweepAngle = -Math.PI * 0.84; // 151° sweep to the left & down-left

  private wedges: FanWedge[] = [];
  private activePtr: number | null = null;
  private hoverIdx = -1;
  private hoverSince = 0;
  private lockedIdx = -1;
  private readonly dwellMs = 150;

  private currCount = 1;
  private snappedWholeMap = false;
  private lastCountTick = -1;
  private pointerX = 0;
  private pointerY = 0;

  constructor(
    container: HTMLElement,
    sim: GameSimulation,
    camera: Camera,
    callbacks: UnitFanCallbacks
  ) {
    this.sim = sim;
    this.camera = camera;
    this.callbacks = callbacks;

    this.rootEl = document.createElement('div');
    this.rootEl.className = 'unit-fan-overlay';

    this.canvas = document.createElement('canvas');
    this.canvas.className = 'unit-fan-canvas';
    this.ctx = this.canvas.getContext('2d')!;
    this.rootEl.appendChild(this.canvas);

    // Floating Left-Thumb Modifier & Group Bar (ergonomically reachable by left thumb!)
    this.leftStripEl = document.createElement('div');
    this.leftStripEl.className = 'fan-left-strip';
    this.rootEl.appendChild(this.leftStripEl);

    // Floating live selection quantity pill
    this.badgeEl = document.createElement('div');
    this.badgeEl.className = 'fan-qty-badge';
    this.rootEl.appendChild(this.badgeEl);

    container.appendChild(this.rootEl);
    this.bindPointerEvents();
  }

  rebind(sim: GameSimulation, camera: Camera): void {
    this.sim = sim;
    this.camera = camera;
    this.close();
  }

  open(unitsOrbEl: HTMLElement): void {
    const rect = unitsOrbEl.getBoundingClientRect();
    this.pivotX = rect.left + rect.width / 2;
    this.pivotY = rect.top + rect.height / 2;

    this.resizeCanvas();
    this.rebuildWedges();
    this.renderLeftStrip();

    this.isOpen = true;
    this.activePtr = null;
    this.hoverIdx = -1;
    this.lockedIdx = -1;
    this.snappedWholeMap = false;
    this.badgeEl.classList.remove('visible');
    this.rootEl.classList.add('open');
    this.render();
  }

  /**
   * Begins a continuous drag directly from a pointerdown on the UNITS orb.
   */
  beginExternalDrag(pointerId: number, clientX: number, clientY: number): void {
    this.activePtr = pointerId;
    this.hoverIdx = -1;
    this.lockedIdx = -1;
    this.snappedWholeMap = false;
    this.lastCountTick = -1;
    this.pointerX = clientX;
    this.pointerY = clientY;
  }

  moveExternalDrag(clientX: number, clientY: number): void {
    if (!this.isOpen) return;
    this.updateHoverAndQuantity(clientX, clientY);
  }

  /**
   * Commits whatever wedge/quantity was aimed at during a continuous press-drag from the UNITS orb.
   * Returns true if a selection was committed.
   */
  endExternalDrag(): boolean {
    if (!this.isOpen) return false;
    this.activePtr = null;
    this.badgeEl.classList.remove('visible');
    return this.commitActiveWedge(true);
  }

  close(): void {
    if (!this.isOpen) return;
    this.isOpen = false;
    this.activePtr = null;
    this.hoverIdx = -1;
    this.lockedIdx = -1;
    this.selectionMode = 'replace';
    this.badgeEl.classList.remove('visible');
    this.rootEl.classList.remove('open');
  }

  private resizeCanvas(): void {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = window.innerWidth;
    const h = window.innerHeight;
    this.canvas.width = Math.floor(w * dpr);
    this.canvas.height = Math.floor(h * dpr);
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  private rebuildWedges(): void {
    const faction = FACTIONS[this.sim.state.players[0].faction];
    const myUnits = this.sim.state.units.filter((u) => u.team === 0 && u.hp > 0);
    const view = this.camera.getVisibleWorldRect();
    const onScreen = (u: (typeof myUnits)[number]) =>
      u.x >= view.left &&
      u.x <= view.left + view.width &&
      u.y >= view.top &&
      u.y <= view.top + view.height;

    const wedges: FanWedge[] = [];

    // 1. ALL COMBAT wedge at top of fan
    const allCombatMap = myUnits.filter((u) => u.role !== 'worker').length;
    const allCombatScr = myUnits.filter((u) => u.role !== 'worker' && onScreen(u)).length;
    if (allCombatMap > 0) {
      wedges.push({
        id: '__combat__',
        label: 'ALL',
        shape: null,
        screenCount: allCombatScr,
        mapCount: allCombatMap,
        accentColor: '#4fd18b',
      });
    }

    // 2. Every owned unit type
    for (const def of faction.units) {
      const mCnt = myUnits.filter((u) => u.defId === def.id).length;
      if (mCnt === 0) continue;
      const sCnt = myUnits.filter((u) => u.defId === def.id && onScreen(u)).length;
      wedges.push({
        id: def.id,
        label: def.shortName,
        shape: def.shape,
        screenCount: sCnt,
        mapCount: mCnt,
        accentColor: faction.primaryColor,
      });
    }

    // 3. Populated Control Groups (G1, G2, G3) at lower end of fan
    for (const g of [1, 2, 3] as const) {
      const mCnt = myUnits.filter((u) => u.controlGroup === g).length;
      if (mCnt === 0) continue;
      const sCnt = myUnits.filter((u) => u.controlGroup === g && onScreen(u)).length;
      wedges.push({
        id: `__g${g}__`,
        label: `G${g}`,
        shape: null,
        screenCount: sCnt,
        mapCount: mCnt,
        accentColor: '#d4a24c',
      });
    }

    this.wedges = wedges;
  }

  private renderLeftStrip(): void {
    const myUnits = this.sim.state.units.filter((u) => u.team === 0);
    const gCnt = (g: number) => myUnits.filter((u) => u.controlGroup === g).length;

    this.leftStripEl.innerHTML = `
      <button class="fan-mod-btn ${this.selectionMode === 'add' ? 'active-add' : ''}" data-m="add">+ ADD</button>
      <button class="fan-mod-btn ${this.selectionMode === 'remove' ? 'active-sub' : ''}" data-m="remove">− SUB</button>
      <div class="fan-mod-sep"></div>
      <button class="fan-mod-btn" data-sg="1">SET G1<small>${gCnt(1)}</small></button>
      <button class="fan-mod-btn" data-sg="2">SET G2<small>${gCnt(2)}</small></button>
      <button class="fan-mod-btn" data-sg="3">SET G3<small>${gCnt(3)}</small></button>
      <button class="fan-mod-btn danger" data-clr="1">✕ CLR</button>
    `;

    this.leftStripEl.querySelectorAll<HTMLElement>('[data-m]').forEach((btn) => {
      btn.addEventListener('pointerdown', (e) => e.stopPropagation());
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        haptics.tap();
        const m = btn.dataset.m as 'add' | 'remove';
        this.selectionMode = this.selectionMode === m ? 'replace' : m;
        this.renderLeftStrip();
      });
    });

    this.leftStripEl.querySelectorAll<HTMLElement>('[data-sg]').forEach((btn) => {
      btn.addEventListener('pointerdown', (e) => e.stopPropagation());
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const g = Number(btn.dataset.sg) as 1 | 2 | 3;
        const n = this.sim.assignSelectedToGroup(0, g);
        if (n > 0) {
          haptics.confirm();
          this.callbacks.onToast(`Saved ${n} units to Group ${g}`);
          this.rebuildWedges();
          this.renderLeftStrip();
        } else {
          haptics.warn();
          this.callbacks.onToast('Select units first to save a group');
        }
      });
    });

    const clrBtn = this.leftStripEl.querySelector('[data-clr]')!;
    clrBtn.addEventListener('pointerdown', (e) => e.stopPropagation());
    clrBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      haptics.tap();
      this.sim.clearSelection(0);
      this.callbacks.onToast('Selection cleared');
      this.callbacks.onTutorialEvent?.('clear_selection');
      this.callbacks.onClose();
    });
  }

  private getPolarFromPivot(clientX: number, clientY: number): { r: number; t: number; idx: number } {
    const dx = clientX - this.pivotX;
    const dy = clientY - this.pivotY;
    const r = Math.hypot(dx, dy);

    // Angle in [-PI, PI], unwrapped to match our counter-clockwise sweep from startAngle (-0.52*PI) to startAngle + sweepAngle (-1.36*PI)
    let ang = Math.atan2(dy, dx);
    if (ang > this.startAngle + 0.35) {
      ang -= Math.PI * 2;
    }

    const t = (ang - this.startAngle) / this.sweepAngle; // 0 at top edge, 1 at bottom-left edge
    if (t < -0.06 || t > 1.06 || this.wedges.length === 0) {
      return { r, t, idx: -1 };
    }
    const clampedT = clamp(t, 0, 0.9999);
    const idx = Math.floor(clampedT * this.wedges.length);
    return { r, t: clampedT, idx };
  }

  private updateHoverAndQuantity(clientX: number, clientY: number): void {
    this.pointerX = clientX;
    this.pointerY = clientY;
    const { r, idx } = this.getPolarFromPivot(clientX, clientY);

    // Inside inner orb deadzone -> unlock / cancel hover
    if (r < this.innerR || idx === -1) {
      if (this.hoverIdx !== -1 || this.lockedIdx !== -1) {
        this.hoverIdx = -1;
        this.lockedIdx = -1;
        this.snappedWholeMap = false;
        this.badgeEl.classList.remove('visible');
      }
      return;
    }

    const now = performance.now();

    // If not yet locked onto a wedge (or user dragged sharply to another wedge before locking)
    if (this.lockedIdx === -1) {
      if (idx !== this.hoverIdx) {
        this.hoverIdx = idx;
        this.hoverSince = now;
        this.lastCountTick = -1;
        haptics.tick();
      } else if (now - this.hoverSince >= this.dwellMs) {
        // Dwell confirmed! Lock this wedge for radial quantity adjustment
        this.lockedIdx = idx;
        haptics.lock();
      }
    }

    const activeIdx = this.lockedIdx !== -1 ? this.lockedIdx : this.hoverIdx;
    const wedge = this.wedges[activeIdx];
    if (!wedge) return;

    // Outer rim snap -> WHOLE MAP!
    const wasSnapped = this.snappedWholeMap;
    this.snappedWholeMap = r >= this.screenMaxR;

    if (this.snappedWholeMap) {
      this.currCount = wedge.mapCount;
      if (!wasSnapped) {
        haptics.snapHeavy();
      }
      this.showBadge(
        clientX,
        clientY,
        `${wedge.label} • ALL MAP (${wedge.mapCount})`,
        true
      );
      return;
    }

    // Radial slider inside [innerR .. screenMaxR] -> 1 .. maxOnScreen (fallback to mapCount if 0 on screen)
    const effectiveMax = wedge.screenCount > 0 ? wedge.screenCount : wedge.mapCount;
    if (this.lockedIdx !== -1) {
      const ratio = clamp((r - this.innerR) / (this.screenMaxR - this.innerR), 0, 1);
      this.currCount =
        effectiveMax <= 1 ? 1 : Math.round(1 + ratio * (effectiveMax - 1));
      if (this.currCount !== this.lastCountTick) {
        this.lastCountTick = this.currCount;
        haptics.tick();
      }
      const scopeTag = wedge.screenCount > 0 ? 'SCR' : 'MAP';
      this.showBadge(
        clientX,
        clientY,
        `${wedge.label} • ${this.currCount}/${effectiveMax} (${scopeTag})`,
        false
      );
    } else {
      // Pre-lock hover preview
      this.currCount = effectiveMax;
      this.showBadge(clientX, clientY, `${wedge.label} • HOLD TO SLIDE`, false);
    }
  }

  private showBadge(x: number, y: number, text: string, isMapSnap: boolean): void {
    this.badgeEl.textContent = text;
    this.badgeEl.style.left = `${clamp(x, 86, window.innerWidth - 86)}px`;
    this.badgeEl.style.top = `${Math.max(62, y - 54)}px`;
    this.badgeEl.classList.toggle('map-snap', isMapSnap);
    this.badgeEl.classList.add('visible');
  }

  private bindPointerEvents(): void {
    this.canvas.addEventListener('pointerdown', (e) => {
      if (!this.isOpen) return;
      e.stopPropagation();
      const { r, idx } = this.getPolarFromPivot(e.clientX, e.clientY);

      // Tapping outside the fan closes it cleanly
      if (r > this.outerR + 28 || idx === -1) {
        haptics.tap();
        this.callbacks.onClose();
        return;
      }

      this.canvas.setPointerCapture(e.pointerId);
      this.activePtr = e.pointerId;
      this.hoverIdx = idx;
      this.hoverSince = performance.now();
      this.lockedIdx = -1;
      this.snappedWholeMap = false;
      this.lastCountTick = -1;
      haptics.tick();
      this.updateHoverAndQuantity(e.clientX, e.clientY);
    });

    this.canvas.addEventListener('pointermove', (e) => {
      if (!this.isOpen || this.activePtr !== e.pointerId) return;
      e.stopPropagation();
      this.updateHoverAndQuantity(e.clientX, e.clientY);
    });

    const finish = (e: PointerEvent) => {
      if (!this.isOpen || this.activePtr !== e.pointerId) return;
      e.stopPropagation();
      this.activePtr = null;
      this.badgeEl.classList.remove('visible');
      this.commitActiveWedge(false);
    };

    this.canvas.addEventListener('pointerup', finish);
    this.canvas.addEventListener('pointercancel', finish);
  }

  private commitActiveWedge(alwaysCloseOnSuccess: boolean): boolean {
    const chosenIdx = this.lockedIdx !== -1 ? this.lockedIdx : this.hoverIdx;
    const wedge = this.wedges[chosenIdx];
    if (!wedge) {
      this.hoverIdx = -1;
      this.lockedIdx = -1;
      return false;
    }

    const useWholeMap = this.snappedWholeMap || wedge.screenCount === 0;
    const rect = useWholeMap ? undefined : this.camera.getVisibleWorldRect();
    const targetMax = useWholeMap ? wedge.mapCount : wedge.screenCount;
    const count = this.lockedIdx !== -1 ? this.currCount : targetMax;

    const n = this.sim.selectUnitsByDef(
      0,
      wedge.id,
      count,
      rect,
      { x: this.camera.x, y: this.camera.y },
      this.selectionMode
    );

    haptics.confirm();
    const verb =
      this.selectionMode === 'add'
        ? 'Added'
        : this.selectionMode === 'remove'
        ? 'Removed'
        : 'Selected';
    const scopeTxt = useWholeMap ? 'Map' : 'Screen';
    this.callbacks.onToast(`${verb} ${n} ${wedge.label} (${scopeTxt})`);

    if (this.lockedIdx !== -1 && count < targetMax) {
      this.callbacks.onTutorialEvent?.('partial_select');
    }

    if (alwaysCloseOnSuccess || this.selectionMode === 'replace') {
      this.callbacks.onClose();
    } else {
      this.hoverIdx = -1;
      this.lockedIdx = -1;
      this.snappedWholeMap = false;
    }
    return true;
  }

  /**
   * Called each frame while open so the 150ms dwell confirmation ring & live counts animate smoothly!
   */
  render(): void {
    if (!this.isOpen) return;

    // Auto-lock when dwelling stationary on a wedge for >= 150ms!
    if (this.activePtr !== null && this.lockedIdx === -1 && this.hoverIdx !== -1) {
      if (performance.now() - this.hoverSince >= this.dwellMs) {
        this.updateHoverAndQuantity(this.pointerX, this.pointerY);
      }
    }

    const ctx = this.ctx;
    const w = window.innerWidth;
    const h = window.innerHeight;
    ctx.clearRect(0, 0, w, h);

    if (this.wedges.length === 0) return;

    const faction = FACTIONS[this.sim.state.players[0].faction];
    const px = this.pivotX;
    const py = this.pivotY;
    const step = this.sweepAngle / this.wedges.length;
    const activeIdx = this.lockedIdx !== -1 ? this.lockedIdx : this.hoverIdx;

    ctx.save();

    // Outer Whole-Map Snap Rim Arc
    ctx.strokeStyle = this.snappedWholeMap
      ? 'rgba(253, 230, 138, 0.95)'
      : 'rgba(212, 162, 76, 0.35)';
    ctx.lineWidth = this.snappedWholeMap ? 4 : 2;
    ctx.beginPath();
    ctx.arc(px, py, this.outerR, this.startAngle, this.startAngle + this.sweepAngle, true);
    ctx.stroke();

    // Draw each fan wedge
    for (let i = 0; i < this.wedges.length; i++) {
      const wedge = this.wedges[i];
      const a0 = this.startAngle + i * step;
      const a1 = a0 + step;
      const midA = (a0 + a1) / 2;
      const isHovered = i === activeIdx;
      const isLocked = i === this.lockedIdx;

      // Wedge background sector
      ctx.beginPath();
      ctx.arc(px, py, this.outerR, a0, a1, true);
      ctx.arc(px, py, this.innerR, a1, a0, false);
      ctx.closePath();

      ctx.fillStyle = isLocked
        ? 'rgba(212, 162, 76, 0.24)'
        : isHovered
        ? 'rgba(38, 48, 62, 0.94)'
        : 'rgba(15, 19, 25, 0.88)';
      ctx.fill();

      // Radial quantity fill inside locked wedge!
      if (isLocked) {
        const effMax = wedge.screenCount > 0 ? wedge.screenCount : wedge.mapCount;
        const fillR = this.snappedWholeMap
          ? this.outerR
          : this.innerR +
            ((this.currCount - 1) / Math.max(1, effMax - 1)) * (this.screenMaxR - this.innerR);
        ctx.beginPath();
        ctx.arc(px, py, Math.max(this.innerR + 12, fillR), a0, a1, true);
        ctx.arc(px, py, this.innerR, a1, a0, false);
        ctx.closePath();
        ctx.fillStyle = this.snappedWholeMap
          ? 'rgba(212, 162, 76, 0.48)'
          : 'rgba(79, 209, 139, 0.36)';
        ctx.fill();
      } else if (isHovered && this.activePtr !== null) {
        // 150ms dwell progress fill along inner rim
        const dwellRatio = clamp((performance.now() - this.hoverSince) / this.dwellMs, 0, 1);
        ctx.strokeStyle = '#fde68a';
        ctx.lineWidth = 4;
        ctx.beginPath();
        ctx.arc(px, py, this.innerR + 4, a0, a0 + step * dwellRatio, true);
        ctx.stroke();
      }

      // Wedge borders
      ctx.strokeStyle = isLocked
        ? '#fde68a'
        : isHovered
        ? 'rgba(212, 162, 76, 0.85)'
        : 'rgba(148, 163, 184, 0.26)';
      ctx.lineWidth = isLocked ? 2.2 : 1.2;
      ctx.beginPath();
      ctx.arc(px, py, this.outerR, a0, a1, true);
      ctx.arc(px, py, this.innerR, a1, a0, false);
      ctx.closePath();
      ctx.stroke();

      // Screen/Map divider arc inside each wedge
      ctx.strokeStyle = 'rgba(212, 162, 76, 0.25)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.arc(px, py, this.screenMaxR, a0, a1, true);
      ctx.stroke();

      // Drawn unit silhouette & label positioned along wedge bisector
      const iconR = 122;
      const ix = px + Math.cos(midA) * iconR;
      const iy = py + Math.sin(midA) * iconR;

      if (wedge.shape) {
        drawUnitGlyph(ctx, wedge.shape, ix, iy, 10.5, faction.primaryColor, faction.secondaryColor);
      } else {
        ctx.fillStyle = wedge.accentColor;
        ctx.font = '900 12px monospace';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(wedge.label, ix, iy);
      }

      // Short label + count closer to outer band
      const txtR = 166;
      const tx = px + Math.cos(midA) * txtR;
      const ty = py + Math.sin(midA) * txtR;
      ctx.fillStyle = isHovered ? '#fef3c7' : '#e6edf3';
      ctx.font = '800 10px monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(wedge.shape ? `${wedge.label} ${wedge.screenCount}/${wedge.mapCount}` : `${wedge.screenCount}/${wedge.mapCount}`, tx, ty);

      // Tiny "MAP" cue in outer snap rim when hovered
      if (isHovered) {
        const rimR = (this.screenMaxR + this.outerR) / 2;
        ctx.fillStyle = this.snappedWholeMap ? '#0b0e12' : '#d4a24c';
        ctx.font = '900 9px monospace';
        ctx.fillText('MAP', px + Math.cos(midA) * rimR, py + Math.sin(midA) * rimR);
      }
    }

    ctx.restore();
  }
}
