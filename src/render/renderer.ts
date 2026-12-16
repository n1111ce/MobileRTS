import { FACTIONS } from '../data/factions';
import type { BuildingDef, UnitDef } from '../data/types';
import type { GameSimulation } from '../sim/engine';
import type { BuildingEntity, OrderType, UnitEntity } from '../sim/state';
import { computePathLength, samplePathAtInterval, type Vec2 } from '../sim/vec';
import type { Camera } from './camera';

export interface RenderOverlayState {
  drawingPath: Vec2[] | null;
  drawingOrder: OrderType;
  placingBuildingDefId: string | null;
  placementWorldPos: Vec2 | null;
}

interface CraterDecal {
  x: number;
  y: number;
  r: number;
  shade: number;
}

export class GameRenderer {
  private craters: CraterDecal[] | null = null;
  private fogCanvas: HTMLCanvasElement | null = null;
  private fogImgData: ImageData | null = null;

  private ensureTerrainDecals(width: number, height: number): CraterDecal[] {
    if (this.craters) return this.craters;
    const out: CraterDecal[] = [];
    let seed = 42197;
    const rand = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 4294967296;
    };
    for (let i = 0; i < 42; i++) {
      out.push({
        x: 120 + rand() * (width - 240),
        y: 120 + rand() * (height - 240),
        r: 28 + rand() * 88,
        shade: 0.08 + rand() * 0.14,
      });
    }
    this.craters = out;
    return out;
  }

  private drawFogOfWar(ctx: CanvasRenderingContext2D, sim: GameSimulation): void {
    const fog = sim.fog;
    if (
      !this.fogCanvas ||
      this.fogCanvas.width !== fog.cols ||
      this.fogCanvas.height !== fog.rows
    ) {
      this.fogCanvas = document.createElement('canvas');
      this.fogCanvas.width = fog.cols;
      this.fogCanvas.height = fog.rows;
      const fctx = this.fogCanvas.getContext('2d')!;
      this.fogImgData = fctx.createImageData(fog.cols, fog.rows);
    }

    const fctx = this.fogCanvas.getContext('2d')!;
    const data = this.fogImgData!.data;
    const cells = fog.cells;

    for (let i = 0; i < cells.length; i++) {
      const state = cells[i];
      const p = i * 4;
      data[p] = 7;
      data[p + 1] = 10;
      data[p + 2] = 14;
      // 0 = unexplored dark, 1 = explored dimmed shroud, 2 = active clear vision
      data[p + 3] = state === 2 ? 0 : state === 1 ? 142 : 242;
    }

    fctx.putImageData(this.fogImgData!, 0, 0);
    ctx.save();
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(this.fogCanvas, 0, 0, fog.cols * fog.cellSize, fog.rows * fog.cellSize);
    ctx.restore();
  }

  render(
    ctx: CanvasRenderingContext2D,
    sim: GameSimulation,
    camera: Camera,
    overlay: RenderOverlayState
  ): void {
    const w = camera.viewportW;
    const h = camera.viewportH;

    ctx.fillStyle = '#090b0e';
    ctx.fillRect(0, 0, w, h);

    ctx.save();
    ctx.translate(w / 2, camera.getScreenCenterY());
    ctx.scale(camera.zoom, camera.zoom);
    ctx.translate(-camera.x, -camera.y);

    const view = camera.getVisibleWorldRect();
    const pad = 140;
    const visLeft = view.left - pad;
    const visRight = view.left + view.width + pad;
    const visTop = view.top - pad;
    const visBottom = view.top + view.height + pad;

    // 2. Planetary Surface, Craters, Landing Pads, Sector Grid & Fortified Ridges
    this.drawTerrain(ctx, sim, visLeft, visRight, visTop, visBottom);

    // 3. Resources (Mineral Clusters & Gas Geysers)
    this.drawResources(ctx, sim, visLeft, visRight, visTop, visBottom);

    // 4. Rally Point Marker
    this.drawRallyPoint(ctx, sim);

    // 5. Active Waypoint Paths for Selected Units
    this.drawSelectedUnitPaths(ctx, sim);

    // 6. Buildings (Enemy buildings only visible once explored!)
    for (let i = 0; i < sim.state.buildings.length; i++) {
      const b = sim.state.buildings[i];
      if (b.x < visLeft || b.x > visRight || b.y < visTop || b.y > visBottom) continue;
      if (b.team === 1 && !sim.fog.isExplored(b.x, b.y)) continue;
      this.drawBuilding(ctx, sim, b);
    }

    // 7. Support Beams
    this.drawSupportBeams(ctx, sim);

    // 8. Units (Enemy units hidden in Fog of War!)
    for (let i = 0; i < sim.state.units.length; i++) {
      const u = sim.state.units[i];
      if (u.x < visLeft || u.x > visRight || u.y < visTop || u.y > visBottom) continue;
      if (u.team === 1 && !sim.fog.isVisible(u.x, u.y)) continue;
      this.drawUnit(ctx, sim, u);
    }

    // 9. Projectiles (Enemy projectiles hidden in Fog of War)
    this.drawProjectiles(ctx, sim, visLeft, visRight, visTop, visBottom);

    // 10. Visual Effects
    this.drawEffects(ctx, sim);

    // 11. 3-State Fog of War Layer
    this.drawFogOfWar(ctx, sim);

    // 12. StarCraft Tile-Grid Building Placement Ghost
    if (overlay.placingBuildingDefId && overlay.placementWorldPos) {
      this.drawPlacementGhost(ctx, sim, overlay.placingBuildingDefId, overlay.placementWorldPos);
    }

    // 13. Live Finger-Drawn Flanking Path + ETA Ticks (above fog so you can draw routes into fog!)
    if (overlay.drawingPath && overlay.drawingPath.length > 1) {
      this.drawTacticalPathPreview(ctx, sim, overlay.drawingPath, overlay.drawingOrder);
    }

    ctx.restore();
  }

  private drawTerrain(
    ctx: CanvasRenderingContext2D,
    sim: GameSimulation,
    visLeft: number,
    visRight: number,
    visTop: number,
    visBottom: number
  ): void {
    const { width, height, sectorCols, sectorRows, obstacles, playerStart, enemyStart } =
      sim.state.map;

    // Oxidized basalt & volcanic regolith surface gradient (tactical military earth-tones)
    const grad = ctx.createLinearGradient(0, 0, 0, height);
    grad.addColorStop(0, '#1a1516'); // North volcanic ash tint
    grad.addColorStop(0.5, '#16191d'); // Midfield iron basalt
    grad.addColorStop(1, '#14191e'); // South slate plateau
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, width, height);

    // Subtle geological craters
    const craters = this.ensureTerrainDecals(width, height);
    for (let i = 0; i < craters.length; i++) {
      const c = craters[i];
      if (c.x + c.r < visLeft || c.x - c.r > visRight || c.y + c.r < visTop || c.y - c.r > visBottom) {
        continue;
      }
      ctx.fillStyle = `rgba(0, 0, 0, ${c.shade})`;
      ctx.beginPath();
      ctx.arc(c.x, c.y, c.r, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = 'rgba(212, 162, 76, 0.045)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(c.x, c.y, c.r * 0.94, Math.PI * 0.9, Math.PI * 1.9);
      ctx.stroke();
    }

    // Industrial landing pads under South & North HQs
    for (const [start, tint] of [
      [playerStart, 'rgba(78, 143, 217, 0.14)'],
      [enemyStart, 'rgba(224, 82, 82, 0.14)'],
    ] as const) {
      ctx.save();
      ctx.translate(start.x, start.y);
      ctx.fillStyle = '#1c2128';
      ctx.strokeStyle = tint;
      ctx.lineWidth = 3;
      this.drawPolygon(ctx, 8, 130);
      ctx.fill();
      ctx.stroke();
      ctx.strokeStyle = 'rgba(212, 162, 76, 0.16)';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(0, 0, 96, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    // Fine tactical coordinate mesh (125px)
    ctx.strokeStyle = 'rgba(203, 213, 225, 0.035)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let x = 0; x <= width; x += 125) {
      ctx.moveTo(x, 0);
      ctx.lineTo(x, height);
    }
    for (let y = 0; y <= height; y += 125) {
      ctx.moveTo(0, y);
      ctx.lineTo(width, y);
    }
    ctx.stroke();

    // 5x7 Sector Grid Dividers + Sector Coordinate Watermarks (A1..E7)
    const secW = width / sectorCols;
    const secH = height / sectorRows;
    ctx.strokeStyle = 'rgba(212, 162, 76, 0.12)';
    ctx.lineWidth = 1.5;
    ctx.setLineDash([10, 14]);
    ctx.beginPath();
    for (let c = 1; c < sectorCols; c++) {
      ctx.moveTo(c * secW, 0);
      ctx.lineTo(c * secW, height);
    }
    for (let r = 1; r < sectorRows; r++) {
      ctx.moveTo(0, r * secH);
      ctx.lineTo(width, r * secH);
    }
    ctx.stroke();
    ctx.setLineDash([]);

    const colLetters = ['A', 'B', 'C', 'D', 'E', 'F', 'G'];
    ctx.fillStyle = 'rgba(212, 162, 76, 0.12)';
    ctx.font = '700 16px monospace';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    for (let r = 0; r < sectorRows; r++) {
      for (let c = 0; c < sectorCols; c++) {
        const sx = c * secW + 14;
        const sy = r * secH + 12;
        if (sx < visLeft - 80 || sx > visRight || sy < visTop - 40 || sy > visBottom) continue;
        ctx.fillText(`${colLetters[c]}${r + 1}`, sx, sy);
      }
    }

    // Perimeter fortified border
    ctx.strokeStyle = 'rgba(212, 162, 76, 0.45)';
    ctx.lineWidth = 4;
    ctx.strokeRect(2, 2, width - 4, height - 4);

    // Fortified Basalt Monoliths & Bastion Ridges (extruded 3D look)
    for (const o of obstacles) {
      // Cast shadow
      ctx.fillStyle = 'rgba(0, 0, 0, 0.55)';
      ctx.beginPath();
      ctx.roundRect(o.x + 8, o.y + 10, o.w, o.h, 8);
      ctx.fill();

      // Lower cliff wall
      ctx.fillStyle = '#22272f';
      ctx.strokeStyle = '#3c4450';
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.roundRect(o.x, o.y, o.w, o.h, 8);
      ctx.fill();
      ctx.stroke();

      // Upper armored plateau
      ctx.fillStyle = '#2c333d';
      ctx.beginPath();
      ctx.roundRect(o.x + 7, o.y + 6, o.w - 14, o.h - 14, 5);
      ctx.fill();

      // Subtle top rim specular & amber tactical stripe
      ctx.strokeStyle = 'rgba(212, 162, 76, 0.32)';
      ctx.lineWidth = 1.5;
      ctx.strokeRect(o.x + 12, o.y + 11, o.w - 24, o.h - 24);
    }
  }

  private drawResources(
    ctx: CanvasRenderingContext2D,
    sim: GameSimulation,
    visLeft: number,
    visRight: number,
    visTop: number,
    visBottom: number
  ): void {
    const t = sim.state.elapsedTime;
    for (const r of sim.state.resources) {
      if (r.amount <= 0) continue;
      if (r.x < visLeft || r.x > visRight || r.y < visTop || r.y > visBottom) continue;

      const ratio = Math.max(0.25, r.amount / r.maxAmount);
      const scale = 0.68 + ratio * 0.42;

      if (r.kind === 'minerals') {
        const baseColor = r.rich ? '#e09f3e' : '#3a9fd9';
        const hiColor = r.rich ? '#fef3c7' : '#d0f0fd';
        ctx.save();
        ctx.translate(r.x, r.y);
        ctx.scale(scale, scale);

        // Ground mineral vein glow
        ctx.fillStyle = r.rich ? 'rgba(224, 159, 62, 0.16)' : 'rgba(58, 159, 217, 0.14)';
        ctx.beginPath();
        ctx.arc(0, 0, 26, 0, Math.PI * 2);
        ctx.fill();

        const shards = [
          [-11, 5, -5, -16, 4, 6],
          [0, 9, 10, -13, 15, 7],
          [-15, 7, -12, -7, -4, 9],
        ];
        for (const [x1, y1, x2, y2, x3, y3] of shards) {
          ctx.fillStyle = baseColor;
          ctx.beginPath();
          ctx.moveTo(x1, y1);
          ctx.lineTo(x2, y2);
          ctx.lineTo(x3, y3);
          ctx.closePath();
          ctx.fill();
          ctx.strokeStyle = hiColor;
          ctx.lineWidth = 1.3;
          ctx.stroke();
        }
        ctx.restore();
      } else {
        // Vespene-style Plasma Gas Geyser
        ctx.save();
        ctx.translate(r.x, r.y);
        const pulse = 1 + Math.sin(t * 3 + r.id) * 0.08;
        ctx.fillStyle = r.rich ? 'rgba(79, 209, 139, 0.24)' : 'rgba(46, 173, 107, 0.18)';
        ctx.beginPath();
        ctx.arc(0, 0, 27 * pulse, 0, Math.PI * 2);
        ctx.fill();

        ctx.fillStyle = '#0e2920';
        ctx.strokeStyle = '#4fd18b';
        ctx.lineWidth = 2.5;
        ctx.beginPath();
        ctx.arc(0, 0, 18, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();

        ctx.fillStyle = '#9ae6b4';
        ctx.beginPath();
        ctx.arc(0, 0, 7.5 * pulse, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }
    }
  }

  private drawRallyPoint(ctx: CanvasRenderingContext2D, sim: GameSimulation): void {
    const rp = sim.state.players[0].rallyPoint;
    const t = sim.state.elapsedTime;
    ctx.save();
    ctx.translate(rp.x, rp.y);
    ctx.strokeStyle = 'rgba(212, 162, 76, 0.75)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(0, 0, 14 + Math.sin(t * 4) * 3, 0, Math.PI * 2);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(0, 10);
    ctx.lineTo(0, -14);
    ctx.lineTo(13, -8);
    ctx.lineTo(0, -2);
    ctx.fillStyle = '#d4a24c';
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }

  private drawSelectedUnitPaths(ctx: CanvasRenderingContext2D, sim: GameSimulation): void {
    ctx.save();
    ctx.lineWidth = 2;
    ctx.setLineDash([6, 8]);
    let drawnCount = 0;
    for (const u of sim.state.units) {
      if (u.team !== 0 || !u.selected || u.waypoints.length === 0) continue;
      if (drawnCount > 24) break;
      drawnCount++;
      ctx.strokeStyle =
        u.order === 'attack_move'
          ? 'rgba(224, 82, 82, 0.52)'
          : u.order === 'retreat'
          ? 'rgba(212, 162, 76, 0.52)'
          : 'rgba(79, 209, 139, 0.52)';
      ctx.beginPath();
      ctx.moveTo(u.x, u.y);
      for (const wp of u.waypoints) {
        ctx.lineTo(wp.x, wp.y);
      }
      ctx.stroke();
    }
    ctx.setLineDash([]);
    ctx.restore();
  }

  private drawBuilding(ctx: CanvasRenderingContext2D, sim: GameSimulation, b: BuildingEntity): void {
    const def: BuildingDef = sim.getBuildingDef(b.defId);
    const faction = FACTIONS[sim.state.players[b.team].faction];
    const teamColor = b.team === 0 ? faction.primaryColor : '#d94848';
    const accent = b.team === 0 ? faction.secondaryColor : '#f59e0b';
    const t = sim.state.elapsedTime;

    ctx.save();
    ctx.translate(b.x, b.y);
    ctx.globalAlpha = b.buildProgress < 1 ? 0.55 + b.buildProgress * 0.45 : 1;

    // Ground contact shadow
    ctx.fillStyle = 'rgba(0, 0, 0, 0.55)';
    ctx.beginPath();
    ctx.arc(4, 6, b.radius + 4, 0, Math.PI * 2);
    ctx.fill();

    // Base chassis
    ctx.fillStyle = '#181c22';
    ctx.strokeStyle = teamColor;
    ctx.lineWidth = 3;

    if (def.role === 'hq') {
      // Multi-tiered Armored Command Citadel
      this.drawPolygon(ctx, 8, b.radius);
      ctx.fill();
      ctx.stroke();

      // Inner armored deck
      ctx.fillStyle = '#242a33';
      this.drawPolygon(ctx, 8, b.radius * 0.72);
      ctx.fill();

      // Rotating tactical radar sweep inside HQ
      ctx.save();
      ctx.rotate(t * 1.4);
      ctx.strokeStyle = accent;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(-b.radius * 0.45, 0);
      ctx.lineTo(b.radius * 0.45, 0);
      ctx.stroke();
      ctx.restore();
    } else if (def.role === 'factory') {
      this.drawPolygon(ctx, 8, b.radius);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#262d37';
      ctx.fillRect(-b.radius * 0.55, -b.radius * 0.4, b.radius * 1.1, b.radius * 0.8);
      ctx.strokeStyle = accent;
      ctx.lineWidth = 1.5;
      ctx.strokeRect(-b.radius * 0.55, -b.radius * 0.4, b.radius * 1.1, b.radius * 0.8);
    } else if (def.role === 'turret' || def.role === 'extractor') {
      ctx.beginPath();
      ctx.arc(0, 0, b.radius, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = accent;
      ctx.beginPath();
      ctx.arc(0, 0, b.radius * 0.36, 0, Math.PI * 2);
      ctx.fill();
    } else {
      // Chamfered military bay
      ctx.beginPath();
      ctx.roundRect(-b.radius * 0.88, -b.radius * 0.88, b.radius * 1.76, b.radius * 1.76, 6);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#232932';
      ctx.fillRect(-b.radius * 0.58, -b.radius * 0.58, b.radius * 1.16, b.radius * 1.16);
    }

    // Crisp tactical stencil code
    ctx.fillStyle = '#eef2f6';
    ctx.font = '700 11px monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(def.shortName, 0, 0);

    // Build / Production / Research progress arc
    if (b.buildProgress < 1) {
      ctx.strokeStyle = '#58a6ff';
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.arc(0, 0, b.radius + 6, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * b.buildProgress);
      ctx.stroke();
    } else if (b.queue.length > 0) {
      const q = b.queue[0];
      const pct = 1 - q.remaining / Math.max(0.1, q.totalTime);
      ctx.strokeStyle = '#4fd18b';
      ctx.lineWidth = 3.5;
      ctx.beginPath();
      ctx.arc(0, 0, b.radius + 5, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * pct);
      ctx.stroke();
    } else if (b.researchQueue.length > 0) {
      const rq = b.researchQueue[0];
      const pct = 1 - rq.remaining / Math.max(0.1, rq.totalTime);
      ctx.strokeStyle = '#d4a24c';
      ctx.lineWidth = 3.5;
      ctx.beginPath();
      ctx.arc(0, 0, b.radius + 5, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * pct);
      ctx.stroke();
    }

    ctx.restore();

    if (b.hp < b.maxHp || b.shield < b.maxShield || b.buildProgress < 1) {
      this.drawHealthBar(
        ctx,
        b.x,
        b.y - b.radius - 12,
        b.radius * 1.8,
        b.hp,
        b.maxHp,
        b.shield,
        b.maxShield
      );
    }
  }

  private drawUnit(ctx: CanvasRenderingContext2D, sim: GameSimulation, u: UnitEntity): void {
    const def: UnitDef = sim.getUnitDef(u.defId);
    const faction = FACTIONS[sim.state.players[u.team].faction];
    const teamColor = u.team === 0 ? faction.primaryColor : '#d94848';
    const accent = u.team === 0 ? faction.secondaryColor : '#fbbf24';

    ctx.save();
    ctx.translate(u.x, u.y);

    // Subtle ground drop shadow
    ctx.fillStyle = 'rgba(0, 0, 0, 0.42)';
    ctx.beginPath();
    ctx.arc(2, 3, u.radius, 0, Math.PI * 2);
    ctx.fill();

    // Selection tactical bracket ring
    if (u.selected && u.team === 0) {
      ctx.strokeStyle = '#4fd18b';
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      ctx.arc(0, 0, u.radius + 5, 0, Math.PI * 2);
      ctx.stroke();
    }

    ctx.rotate(u.angle);

    // Unit chassis
    ctx.fillStyle = teamColor;
    ctx.strokeStyle = '#0d1015';
    ctx.lineWidth = 1.6;

    switch (def.shape) {
      case 'tank':
      case 'immortal': {
        ctx.beginPath();
        ctx.roundRect(-u.radius, -u.radius * 0.8, u.radius * 2, u.radius * 1.6, 3);
        ctx.fill();
        ctx.stroke();
        // Armored treads
        ctx.fillStyle = '#1f242c';
        ctx.fillRect(-u.radius * 0.9, -u.radius * 0.85, u.radius * 1.8, 3.5);
        ctx.fillRect(-u.radius * 0.9, u.radius * 0.52, u.radius * 1.8, 3.5);
        // Cannon barrel & turret cap
        ctx.fillStyle = accent;
        ctx.fillRect(0, -2.8, u.radius + 9, 5.6);
        ctx.beginPath();
        ctx.arc(0, 0, u.radius * 0.46, 0, Math.PI * 2);
        ctx.fill();
        break;
      }
      case 'colossus':
      case 'ultra': {
        this.drawPolygon(ctx, 6, u.radius);
        ctx.fill();
        ctx.stroke();
        ctx.strokeStyle = accent;
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.moveTo(u.radius * 0.4, -u.radius * 0.7);
        ctx.lineTo(u.radius * 1.28, -u.radius * 0.32);
        ctx.moveTo(u.radius * 0.4, u.radius * 0.7);
        ctx.lineTo(u.radius * 1.28, u.radius * 0.32);
        ctx.stroke();
        break;
      }
      case 'zergling':
      case 'scout': {
        ctx.beginPath();
        ctx.moveTo(u.radius * 1.3, 0);
        ctx.lineTo(-u.radius, -u.radius * 0.85);
        ctx.lineTo(-u.radius * 0.4, 0);
        ctx.lineTo(-u.radius, u.radius * 0.85);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
        break;
      }
      case 'baneling': {
        ctx.fillStyle = '#a6e22e';
        ctx.beginPath();
        ctx.arc(0, 0, u.radius, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = '#f7fee7';
        ctx.lineWidth = 1.8;
        ctx.stroke();
        break;
      }
      case 'support':
      case 'sentinel': {
        ctx.beginPath();
        ctx.arc(0, 0, u.radius, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        ctx.strokeStyle = '#4fd18b';
        ctx.lineWidth = 2.4;
        ctx.beginPath();
        ctx.moveTo(-5, 0);
        ctx.lineTo(5, 0);
        ctx.moveTo(0, -5);
        ctx.lineTo(0, 5);
        ctx.stroke();
        break;
      }
      case 'worker': {
        ctx.beginPath();
        ctx.roundRect(-u.radius * 0.85, -u.radius * 0.85, u.radius * 1.7, u.radius * 1.7, 3);
        ctx.fill();
        ctx.stroke();
        if (u.carryMinerals > 1) {
          ctx.fillStyle = '#58a6ff';
          ctx.beginPath();
          ctx.arc(u.radius * 0.7, 0, 4.5, 0, Math.PI * 2);
          ctx.fill();
        }
        break;
      }
      default: {
        ctx.beginPath();
        ctx.arc(0, 0, u.radius, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = accent;
        ctx.beginPath();
        ctx.arc(u.radius * 0.52, 0, u.radius * 0.34, 0, Math.PI * 2);
        ctx.fill();
        break;
      }
    }

    ctx.restore();

    if (u.team === 0 && u.controlGroup > 0) {
      ctx.fillStyle = '#11151b';
      ctx.beginPath();
      ctx.arc(u.x + u.radius * 0.8, u.y - u.radius * 0.8, 6.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#d4a24c';
      ctx.font = 'bold 9px monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(String(u.controlGroup), u.x + u.radius * 0.8, u.y - u.radius * 0.8);
    }

    if (u.selected || u.hp < u.maxHp || u.shield < u.maxShield) {
      this.drawHealthBar(
        ctx,
        u.x,
        u.y - u.radius - 8,
        Math.max(20, u.radius * 2.1),
        u.hp,
        u.maxHp,
        u.shield,
        u.maxShield
      );
    }
  }

  private drawSupportBeams(ctx: CanvasRenderingContext2D, sim: GameSimulation): void {
    for (const u of sim.state.units) {
      if (u.supportTargetId === null) continue;
      const target = sim.state.units.find((e) => e.id === u.supportTargetId);
      if (!target) continue;
      const def = sim.getUnitDef(u.defId);
      ctx.save();
      ctx.strokeStyle = def.healPerSec ? 'rgba(79, 209, 139, 0.85)' : 'rgba(61, 214, 208, 0.85)';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(u.x, u.y);
      ctx.lineTo(target.x, target.y);
      ctx.stroke();
      ctx.restore();
    }
  }

  private drawProjectiles(
    ctx: CanvasRenderingContext2D,
    sim: GameSimulation,
    visLeft: number,
    visRight: number,
    visTop: number,
    visBottom: number
  ): void {
    for (const p of sim.state.projectiles) {
      if (p.x < visLeft || p.x > visRight || p.y < visTop || p.y > visBottom) continue;
      if (p.team === 1 && !sim.fog.isVisible(p.x, p.y)) continue;
      ctx.fillStyle = p.color;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.radius, 0, Math.PI * 2);
      ctx.fill();

      const dx = p.targetX - p.x;
      const dy = p.targetY - p.y;
      const d = Math.hypot(dx, dy) || 1;
      ctx.strokeStyle = p.color;
      ctx.lineWidth = Math.max(1.8, p.radius * 0.7);
      ctx.beginPath();
      ctx.moveTo(p.x, p.y);
      ctx.lineTo(p.x - (dx / d) * 14, p.y - (dy / d) * 14);
      ctx.stroke();
    }
  }

  private drawEffects(ctx: CanvasRenderingContext2D, sim: GameSimulation): void {
    for (const e of sim.state.effects) {
      const t = e.age / Math.max(0.01, e.duration);
      const alpha = 1 - t;
      ctx.save();
      ctx.globalAlpha = alpha;

      if (e.kind === 'beam' && e.x2 !== undefined && e.y2 !== undefined) {
        ctx.strokeStyle = e.color;
        ctx.lineWidth = 3 * alpha;
        ctx.beginPath();
        ctx.moveTo(e.x, e.y);
        ctx.lineTo(e.x2, e.y2);
        ctx.stroke();
      } else if (e.kind === 'explosion') {
        ctx.fillStyle = e.color;
        ctx.globalAlpha = alpha * 0.45;
        ctx.beginPath();
        ctx.arc(e.x, e.y, e.radius * (0.4 + t * 0.75), 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = '#fef3c7';
        ctx.globalAlpha = alpha * 0.8;
        ctx.lineWidth = 2;
        ctx.stroke();
      } else {
        ctx.strokeStyle = e.color;
        ctx.lineWidth = 2.5;
        ctx.beginPath();
        ctx.arc(e.x, e.y, e.radius * (0.45 + t * 0.7), 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.restore();
    }
  }

  private drawPlacementGhost(
    ctx: CanvasRenderingContext2D,
    sim: GameSimulation,
    defId: string,
    pos: Vec2
  ): void {
    const def = sim.getBuildingDef(defId);
    const check = sim.canPlaceBuilding(0, defId, pos.x, pos.y);
    const cs = sim.nav.cellSize;
    const tiles = check.gridTiles;
    const footSize = tiles * cs;

    ctx.save();

    // Draw surrounding StarCraft tactical build grid (7x7 tile neighborhood)
    if (!def.mustPlaceNearResource) {
      const centerCol = Math.floor(check.snapX / cs);
      const centerRow = Math.floor(check.snapY / cs);
      for (let dr = -3; dr <= 3; dr++) {
        for (let dc = -3; dc <= 3; dc++) {
          const c = centerCol + dc;
          const r = centerRow + dr;
          if (c < 0 || r < 0 || c >= sim.nav.cols || r >= sim.nav.rows) continue;
          const blocked = sim.nav.isBuildCellBlocked(c, r);
          ctx.fillStyle = blocked ? 'rgba(224, 82, 82, 0.14)' : 'rgba(79, 209, 139, 0.07)';
          ctx.strokeStyle = blocked ? 'rgba(224, 82, 82, 0.35)' : 'rgba(79, 209, 139, 0.22)';
          ctx.lineWidth = 1;
          ctx.fillRect(c * cs, r * cs, cs, cs);
          ctx.strokeRect(c * cs, r * cs, cs, cs);
        }
      }
    }

    ctx.translate(check.snapX, check.snapY);

    if (def.attackRange) {
      ctx.strokeStyle = 'rgba(212, 162, 76, 0.42)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(0, 0, def.attackRange, 0, Math.PI * 2);
      ctx.stroke();
    }

    // Highlight exact snapped StarCraft footprint tile-by-tile
    const color = check.ok ? '#4fd18b' : '#e05252';
    ctx.fillStyle = check.ok ? 'rgba(79, 209, 139, 0.32)' : 'rgba(224, 82, 82, 0.32)';
    ctx.strokeStyle = color;
    ctx.lineWidth = 2.5;
    ctx.fillRect(-footSize / 2, -footSize / 2, footSize, footSize);
    ctx.strokeRect(-footSize / 2, -footSize / 2, footSize, footSize);

    ctx.fillStyle = '#f8fafc';
    ctx.font = 'bold 12px monospace';
    ctx.textAlign = 'center';
    ctx.fillText(check.ok ? `${def.name} (${tiles}×${tiles})` : check.reason ?? 'Invalid', 0, -footSize / 2 - 10);
    ctx.restore();
  }

  private drawTacticalPathPreview(
    ctx: CanvasRenderingContext2D,
    sim: GameSimulation,
    points: Vec2[],
    order: OrderType
  ): void {
    const color =
      order === 'attack_move' ? '#e05252' : order === 'retreat' ? '#d4a24c' : '#4fd18b';
    const minSpeed = sim.getSelectedMinSpeed(0);
    const totalLen = computePathLength(points);
    const etaSec = totalLen / Math.max(20, minSpeed);

    ctx.save();
    ctx.strokeStyle = color;
    ctx.lineWidth = 4.5;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.globalAlpha = 0.88;
    ctx.beginPath();
    ctx.moveTo(points[0].x, points[0].y);
    for (let i = 1; i < points.length; i++) {
      ctx.lineTo(points[i].x, points[i].y);
    }
    ctx.stroke();

    // Time-tick markers every 2.5s
    const tickSpacing = minSpeed * 2.5;
    const ticks = samplePathAtInterval(points, tickSpacing);
    ctx.fillStyle = '#fef3c7';
    for (const pt of ticks) {
      ctx.beginPath();
      ctx.arc(pt.x, pt.y, 4.5, 0, Math.PI * 2);
      ctx.fill();
    }

    const end = points[points.length - 1];
    const prev = points[Math.max(0, points.length - 2)];
    const ang = Math.atan2(end.y - prev.y, end.x - prev.x);

    ctx.save();
    ctx.translate(end.x, end.y);
    ctx.rotate(ang);
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(14, 0);
    ctx.lineTo(-10, -9);
    ctx.lineTo(-6, 0);
    ctx.lineTo(-10, 9);
    ctx.closePath();
    ctx.fill();
    ctx.restore();

    const label = `${order === 'attack_move' ? 'ATK' : 'FLANK'} ${etaSec.toFixed(1)}s`;
    ctx.globalAlpha = 1;
    ctx.fillStyle = 'rgba(14, 17, 22, 0.94)';
    ctx.strokeStyle = color;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.roundRect(end.x - 48, end.y - 44, 96, 26, 4);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#f8fafc';
    ctx.font = 'bold 12px monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, end.x, end.y - 31);

    ctx.restore();
  }

  private drawHealthBar(
    ctx: CanvasRenderingContext2D,
    cx: number,
    cy: number,
    width: number,
    hp: number,
    maxHp: number,
    shield: number,
    maxShield: number
  ): void {
    const h = 4;
    const left = cx - width / 2;
    ctx.fillStyle = 'rgba(9, 11, 14, 0.9)';
    ctx.fillRect(left - 1, cy - 1, width + 2, maxShield > 0 ? h * 2 + 2 : h + 2);

    const hpRatio = Math.max(0, Math.min(1, hp / Math.max(1, maxHp)));
    ctx.fillStyle = hpRatio > 0.5 ? '#4fd18b' : hpRatio > 0.25 ? '#d4a24c' : '#e05252';
    ctx.fillRect(left, cy, width * hpRatio, h);

    if (maxShield > 0) {
      const shRatio = Math.max(0, Math.min(1, shield / Math.max(1, maxShield)));
      ctx.fillStyle = '#3dd6d0';
      ctx.fillRect(left, cy + h, width * shRatio, h - 1);
    }
  }

  private drawPolygon(ctx: CanvasRenderingContext2D, sides: number, radius: number): void {
    ctx.beginPath();
    for (let i = 0; i < sides; i++) {
      const a = (i / sides) * Math.PI * 2 + Math.PI / sides;
      const x = Math.cos(a) * radius;
      const y = Math.sin(a) * radius;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.closePath();
  }
}
