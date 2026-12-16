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

export class GameRenderer {
  render(
    ctx: CanvasRenderingContext2D,
    sim: GameSimulation,
    camera: Camera,
    overlay: RenderOverlayState
  ): void {
    const w = camera.viewportW;
    const h = camera.viewportH;

    // 1. Background
    ctx.fillStyle = '#070b14';
    ctx.fillRect(0, 0, w, h);

    ctx.save();
    ctx.translate(w / 2, h / 2);
    ctx.scale(camera.zoom, camera.zoom);
    ctx.translate(-camera.x, -camera.y);

    const view = camera.getVisibleWorldRect();
    const pad = 120;
    const visLeft = view.left - pad;
    const visRight = view.left + view.width + pad;
    const visTop = view.top - pad;
    const visBottom = view.top + view.height + pad;

    // 2. Battlefield Terrain & Subtle Sector Grid
    this.drawTerrain(ctx, sim);

    // 3. Resources (Mineral Clusters & Gas Geysers)
    this.drawResources(ctx, sim, visLeft, visRight, visTop, visBottom);

    // 4. Rally Point Marker
    this.drawRallyPoint(ctx, sim);

    // 5. Active Waypoint Paths for Selected Units
    this.drawSelectedUnitPaths(ctx, sim);

    // 6. Buildings
    for (let i = 0; i < sim.state.buildings.length; i++) {
      const b = sim.state.buildings[i];
      if (b.x < visLeft || b.x > visRight || b.y < visTop || b.y > visBottom) continue;
      this.drawBuilding(ctx, sim, b);
    }

    // 7. Support Beams (Medivac / Shield Sentinel)
    this.drawSupportBeams(ctx, sim);

    // 8. Units
    for (let i = 0; i < sim.state.units.length; i++) {
      const u = sim.state.units[i];
      if (u.x < visLeft || u.x > visRight || u.y < visTop || u.y > visBottom) continue;
      this.drawUnit(ctx, sim, u);
    }

    // 9. Projectiles
    this.drawProjectiles(ctx, sim, visLeft, visRight, visTop, visBottom);

    // 10. Visual Effects
    this.drawEffects(ctx, sim);

    // 11. Building Placement Ghost
    if (overlay.placingBuildingDefId && overlay.placementWorldPos) {
      this.drawPlacementGhost(ctx, sim, overlay.placingBuildingDefId, overlay.placementWorldPos);
    }

    // 12. Live Finger-Drawn Flanking Path + ETA Ticks
    if (overlay.drawingPath && overlay.drawingPath.length > 1) {
      this.drawTacticalPathPreview(ctx, sim, overlay.drawingPath, overlay.drawingOrder);
    }

    ctx.restore();
  }

  private drawTerrain(ctx: CanvasRenderingContext2D, sim: GameSimulation): void {
    const { width, height, sectorCols, sectorRows, obstacles } = sim.state.map;

    // Main map plate
    const grad = ctx.createLinearGradient(0, 0, 0, height);
    grad.addColorStop(0, '#120d1d'); // North Enemy Zone tint
    grad.addColorStop(0.5, '#0c1322'); // Contested Midfield
    grad.addColorStop(1, '#0a1626'); // South Player Zone tint
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, width, height);

    // Subtle tactical grid (120px)
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.05)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let x = 0; x <= width; x += 120) {
      ctx.moveTo(x, 0);
      ctx.lineTo(x, height);
    }
    for (let y = 0; y <= height; y += 120) {
      ctx.moveTo(0, y);
      ctx.lineTo(width, y);
    }
    ctx.stroke();

    // Sector grid dividers (matching the 4x6 Radar!)
    const secW = width / sectorCols;
    const secH = height / sectorRows;
    ctx.strokeStyle = 'rgba(56, 189, 248, 0.11)';
    ctx.lineWidth = 2;
    ctx.setLineDash([12, 16]);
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

    // Map border
    ctx.strokeStyle = 'rgba(56, 189, 248, 0.35)';
    ctx.lineWidth = 4;
    ctx.strokeRect(2, 2, width - 4, height - 4);

    // Obstacles / Ridges
    for (const o of obstacles) {
      ctx.fillStyle = '#182235';
      ctx.strokeStyle = '#334155';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.roundRect(o.x, o.y, o.w, o.h, 14);
      ctx.fill();
      ctx.stroke();

      // Inner bevel highlight
      ctx.fillStyle = '#1e293b';
      ctx.beginPath();
      ctx.roundRect(o.x + 8, o.y + 8, o.w - 16, o.h - 16, 8);
      ctx.fill();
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
      const scale = 0.65 + ratio * 0.45;

      if (r.kind === 'minerals') {
        const baseColor = r.rich ? '#f59e0b' : '#38bdf8';
        const hiColor = r.rich ? '#fef08a' : '#bae6fd';
        ctx.save();
        ctx.translate(r.x, r.y);
        ctx.scale(scale, scale);

        // Glow
        ctx.fillStyle = r.rich ? 'rgba(245, 158, 11, 0.16)' : 'rgba(56, 189, 248, 0.14)';
        ctx.beginPath();
        ctx.arc(0, 0, 26, 0, Math.PI * 2);
        ctx.fill();

        // Crystal shards
        const shards = [
          [-10, 4, -4, -15, 4, 5],
          [0, 8, 9, -12, 14, 7],
          [-14, 7, -11, -6, -4, 9],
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
          ctx.lineWidth = 1.4;
          ctx.stroke();
        }
        ctx.restore();
      } else {
        // Gas Geyser
        ctx.save();
        ctx.translate(r.x, r.y);
        const pulse = 1 + Math.sin(t * 3 + r.id) * 0.08;
        ctx.fillStyle = r.rich ? 'rgba(16, 185, 129, 0.25)' : 'rgba(34, 197, 94, 0.2)';
        ctx.beginPath();
        ctx.arc(0, 0, 26 * pulse, 0, Math.PI * 2);
        ctx.fill();

        ctx.fillStyle = '#064e3b';
        ctx.strokeStyle = '#34d399';
        ctx.lineWidth = 2.5;
        ctx.beginPath();
        ctx.arc(0, 0, 18, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();

        ctx.fillStyle = '#6ee7b7';
        ctx.beginPath();
        ctx.arc(0, 0, 8 * pulse, 0, Math.PI * 2);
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
    ctx.strokeStyle = 'rgba(56, 189, 248, 0.65)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(0, 0, 14 + Math.sin(t * 4) * 3, 0, Math.PI * 2);
    ctx.stroke();
    // Flag icon
    ctx.beginPath();
    ctx.moveTo(0, 10);
    ctx.lineTo(0, -14);
    ctx.lineTo(13, -8);
    ctx.lineTo(0, -2);
    ctx.fillStyle = '#38bdf8';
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
      if (drawnCount > 24) break; // keep large army selection clean visually
      drawnCount++;
      ctx.strokeStyle =
        u.order === 'attack_move'
          ? 'rgba(244, 63, 94, 0.45)'
          : u.order === 'retreat'
          ? 'rgba(251, 191, 36, 0.45)'
          : 'rgba(52, 211, 153, 0.45)';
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
    const teamColor = b.team === 0 ? faction.primaryColor : '#ef4444';
    const accent = b.team === 0 ? faction.secondaryColor : '#fca5a5';

    ctx.save();
    ctx.translate(b.x, b.y);
    ctx.globalAlpha = b.buildProgress < 1 ? 0.55 + b.buildProgress * 0.45 : 1;

    // Ground shadow
    ctx.fillStyle = 'rgba(0,0,0,0.45)';
    ctx.beginPath();
    ctx.arc(3, 5, b.radius + 3, 0, Math.PI * 2);
    ctx.fill();

    // Base chassis (octagon for HQ/Factory, rounded square for Barracks/Tech, circle for Extractor/Turret)
    ctx.fillStyle = '#0f172a';
    ctx.strokeStyle = teamColor;
    ctx.lineWidth = 3;

    if (def.role === 'hq' || def.role === 'factory') {
      this.drawPolygon(ctx, 8, b.radius);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = teamColor;
      ctx.globalAlpha *= 0.35;
      this.drawPolygon(ctx, 8, b.radius * 0.65);
      ctx.fill();
      ctx.globalAlpha = 1;
    } else if (def.role === 'turret' || def.role === 'extractor') {
      ctx.beginPath();
      ctx.arc(0, 0, b.radius, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = accent;
      ctx.beginPath();
      ctx.arc(0, 0, b.radius * 0.38, 0, Math.PI * 2);
      ctx.fill();
    } else {
      ctx.beginPath();
      ctx.roundRect(-b.radius * 0.88, -b.radius * 0.88, b.radius * 1.76, b.radius * 1.76, 8);
      ctx.fill();
      ctx.stroke();
    }

    // Short label inside building
    ctx.fillStyle = '#f8fafc';
    ctx.font = 'bold 11px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(def.shortName, 0, 0);

    // Build / Production progress ring
    if (b.buildProgress < 1) {
      ctx.strokeStyle = '#38bdf8';
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.arc(0, 0, b.radius + 6, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * b.buildProgress);
      ctx.stroke();
    } else if (b.queue.length > 0) {
      const q = b.queue[0];
      const pct = 1 - q.remaining / Math.max(0.1, q.totalTime);
      ctx.strokeStyle = '#34d399';
      ctx.lineWidth = 3.5;
      ctx.beginPath();
      ctx.arc(0, 0, b.radius + 5, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * pct);
      ctx.stroke();
    } else if (b.researchQueue.length > 0) {
      const rq = b.researchQueue[0];
      const pct = 1 - rq.remaining / Math.max(0.1, rq.totalTime);
      ctx.strokeStyle = '#fbbf24';
      ctx.lineWidth = 3.5;
      ctx.beginPath();
      ctx.arc(0, 0, b.radius + 5, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * pct);
      ctx.stroke();
    }

    ctx.restore();

    // Health & Shield bar
    if (b.hp < b.maxHp || b.shield < b.maxShield || b.buildProgress < 1) {
      this.drawHealthBar(ctx, b.x, b.y - b.radius - 12, b.radius * 1.8, b.hp, b.maxHp, b.shield, b.maxShield);
    }
  }

  private drawUnit(ctx: CanvasRenderingContext2D, sim: GameSimulation, u: UnitEntity): void {
    const def: UnitDef = sim.getUnitDef(u.defId);
    const faction = FACTIONS[sim.state.players[u.team].faction];
    const teamColor = u.team === 0 ? faction.primaryColor : '#ef4444';
    const accent = u.team === 0 ? faction.secondaryColor : '#fca5a5';

    ctx.save();
    ctx.translate(u.x, u.y);

    // Selection ring
    if (u.selected && u.team === 0) {
      ctx.strokeStyle = '#34d399';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(0, 0, u.radius + 5, 0, Math.PI * 2);
      ctx.stroke();
    }

    ctx.rotate(u.angle);

    // Unit silhouette by shape
    ctx.fillStyle = teamColor;
    ctx.strokeStyle = '#0f172a';
    ctx.lineWidth = 1.6;

    switch (def.shape) {
      case 'tank':
      case 'immortal': {
        // Heavy armored hull + turret barrel
        ctx.beginPath();
        ctx.roundRect(-u.radius, -u.radius * 0.78, u.radius * 2, u.radius * 1.56, 4);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = accent;
        ctx.fillRect(0, -3, u.radius + 8, 6);
        ctx.beginPath();
        ctx.arc(0, 0, u.radius * 0.45, 0, Math.PI * 2);
        ctx.fill();
        break;
      }
      case 'colossus':
      case 'ultra': {
        // Massive Tier-3 juggernaut
        this.drawPolygon(ctx, 6, u.radius);
        ctx.fill();
        ctx.stroke();
        ctx.strokeStyle = accent;
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.moveTo(u.radius * 0.4, -u.radius * 0.7);
        ctx.lineTo(u.radius * 1.25, -u.radius * 0.35);
        ctx.moveTo(u.radius * 0.4, u.radius * 0.7);
        ctx.lineTo(u.radius * 1.25, u.radius * 0.35);
        ctx.stroke();
        break;
      }
      case 'zergling':
      case 'scout': {
        // Fast chevron / arrowhead raider
        ctx.beginPath();
        ctx.moveTo(u.radius * 1.25, 0);
        ctx.lineTo(-u.radius, -u.radius * 0.85);
        ctx.lineTo(-u.radius * 0.45, 0);
        ctx.lineTo(-u.radius, u.radius * 0.85);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
        break;
      }
      case 'baneling': {
        // Glowing acid orb
        ctx.fillStyle = '#84cc16';
        ctx.beginPath();
        ctx.arc(0, 0, u.radius, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = '#ecfccb';
        ctx.lineWidth = 2;
        ctx.stroke();
        break;
      }
      case 'support':
      case 'sentinel': {
        // Hovering support craft with cross / ring
        ctx.beginPath();
        ctx.arc(0, 0, u.radius, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        ctx.strokeStyle = '#34d399';
        ctx.lineWidth = 2.5;
        ctx.beginPath();
        ctx.moveTo(-5, 0);
        ctx.lineTo(5, 0);
        ctx.moveTo(0, -5);
        ctx.lineTo(0, 5);
        ctx.stroke();
        break;
      }
      case 'worker': {
        // Compact worker + glowing mineral crystal if carrying
        ctx.beginPath();
        ctx.roundRect(-u.radius * 0.85, -u.radius * 0.85, u.radius * 1.7, u.radius * 1.7, 4);
        ctx.fill();
        ctx.stroke();
        if (u.carryMinerals > 1) {
          ctx.fillStyle = '#38bdf8';
          ctx.beginPath();
          ctx.arc(u.radius * 0.7, 0, 4.5, 0, Math.PI * 2);
          ctx.fill();
        }
        break;
      }
      default: {
        // Infantry / Trooper / Zealot / Stalker / Roach / Hydra
        ctx.beginPath();
        ctx.arc(0, 0, u.radius, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        // Forward weapon/visor indicator
        ctx.fillStyle = accent;
        ctx.beginPath();
        ctx.arc(u.radius * 0.55, 0, u.radius * 0.36, 0, Math.PI * 2);
        ctx.fill();
        break;
      }
    }

    ctx.restore();

    // Control group badge (G1/G2/G3)
    if (u.team === 0 && u.controlGroup > 0) {
      ctx.fillStyle = '#0f172a';
      ctx.beginPath();
      ctx.arc(u.x + u.radius * 0.8, u.y - u.radius * 0.8, 6.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#fbbf24';
      ctx.font = 'bold 9px sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(String(u.controlGroup), u.x + u.radius * 0.8, u.y - u.radius * 0.8);
    }

    // Health & shield bar when damaged or selected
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
      ctx.strokeStyle = def.healPerSec ? 'rgba(52, 211, 153, 0.85)' : 'rgba(34, 211, 238, 0.85)';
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
      ctx.fillStyle = p.color;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.radius, 0, Math.PI * 2);
      ctx.fill();

      // Short tracer tail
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
        ctx.strokeStyle = '#ffffff';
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
    const color = check.ok ? '#34d399' : '#f43f5e';

    ctx.save();
    ctx.translate(check.snapX, check.snapY);

    if (def.attackRange) {
      ctx.strokeStyle = 'rgba(251, 191, 36, 0.35)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(0, 0, def.attackRange, 0, Math.PI * 2);
      ctx.stroke();
    }

    ctx.fillStyle = check.ok ? 'rgba(52, 211, 153, 0.25)' : 'rgba(244, 63, 94, 0.25)';
    ctx.strokeStyle = color;
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(0, 0, def.radius, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 12px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(check.ok ? def.name : check.reason ?? 'Invalid', 0, -def.radius - 12);
    ctx.restore();
  }

  private drawTacticalPathPreview(
    ctx: CanvasRenderingContext2D,
    sim: GameSimulation,
    points: Vec2[],
    order: OrderType
  ): void {
    const color =
      order === 'attack_move' ? '#fb7185' : order === 'retreat' ? '#fbbf24' : '#34d399';
    const minSpeed = sim.getSelectedMinSpeed(0);
    const totalLen = computePathLength(points);
    const etaSec = totalLen / Math.max(20, minSpeed);

    ctx.save();
    // Outer glow curve
    ctx.strokeStyle = color;
    ctx.lineWidth = 5;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.globalAlpha = 0.85;
    ctx.beginPath();
    ctx.moveTo(points[0].x, points[0].y);
    for (let i = 1; i < points.length; i++) {
      ctx.lineTo(points[i].x, points[i].y);
    }
    ctx.stroke();

    // Time-tick dots every 2.5 seconds along the drawn course!
    const tickSpacing = minSpeed * 2.5;
    const ticks = samplePathAtInterval(points, tickSpacing);
    ctx.fillStyle = '#ffffff';
    for (const pt of ticks) {
      ctx.beginPath();
      ctx.arc(pt.x, pt.y, 4.5, 0, Math.PI * 2);
      ctx.fill();
    }

    // Arrowhead + ETA pill at destination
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

    // Floating ETA badge for timing flanks!
    const label = `${order === 'attack_move' ? 'ATK' : 'FLANK'} ${etaSec.toFixed(1)}s`;
    ctx.globalAlpha = 1;
    ctx.fillStyle = 'rgba(15, 23, 42, 0.92)';
    ctx.strokeStyle = color;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.roundRect(end.x - 46, end.y - 44, 92, 26, 8);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#f8fafc';
    ctx.font = 'bold 12px sans-serif';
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
    ctx.fillStyle = 'rgba(2, 6, 23, 0.85)';
    ctx.fillRect(left - 1, cy - 1, width + 2, maxShield > 0 ? h * 2 + 2 : h + 2);

    const hpRatio = Math.max(0, Math.min(1, hp / Math.max(1, maxHp)));
    ctx.fillStyle = hpRatio > 0.5 ? '#22c55e' : hpRatio > 0.25 ? '#eab308' : '#ef4444';
    ctx.fillRect(left, cy, width * hpRatio, h);

    if (maxShield > 0) {
      const shRatio = Math.max(0, Math.min(1, shield / Math.max(1, maxShield)));
      ctx.fillStyle = '#38bdf8';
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
