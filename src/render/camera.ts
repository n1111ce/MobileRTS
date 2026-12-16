import type { MapDef } from '../data/types';
import { clamp, lerp, type Vec2 } from '../sim/vec';

/**
 * Portrait RTS Camera with Odd-Column Overlapping Sector Grid Navigation (5x7).
 *
 * Key ergonomic guarantees:
 * 1. Because sectorCols (5) is odd, Column 2 is dead-center—your South HQ,
 *    the central lane, and Enemy North HQ can always be centered cleanly.
 * 2. Accounts for the bottom 5-orb thumb dock (~175px) via a vertical visual
 *    safe-center offset, so centering on your base or army puts them right in
 *    the unobstructed middle of the screen instead of under your thumbs.
 * 3. Viewport width covers ~1.45x one sector width, giving ~22% overlap into
 *    adjacent sectors on every side.
 */
export class Camera {
  x: number;
  y: number;
  targetX: number;
  targetY: number;
  zoom = 1;
  targetZoom = 1;
  viewportW = 400;
  viewportH = 800;

  // Screen-space vertical offset so world focus sits cleanly above the bottom 5-orb dock
  private readonly safeCenterOffsetY = -58;

  readonly map: MapDef;

  constructor(map: MapDef) {
    this.map = map;
    this.x = map.playerStart.x;
    this.y = map.playerStart.y;
    this.targetX = this.x;
    this.targetY = this.y;
  }

  resize(cssWidth: number, cssHeight: number): void {
    this.viewportW = Math.max(1, cssWidth);
    this.viewportH = Math.max(1, cssHeight);
    const sectorW = this.map.width / this.map.sectorCols;
    const desiredWorldWidth = sectorW * 1.46;
    const baseZoom = this.viewportW / desiredWorldWidth;
    this.targetZoom = clamp(baseZoom, 0.35, 1.4);
    if (this.zoom === 1) {
      this.zoom = this.targetZoom;
    }
    this.clampTargets();
  }

  getScreenCenterY(): number {
    return this.viewportH / 2 + this.safeCenterOffsetY;
  }

  getVisibleWorldRect(): { left: number; top: number; width: number; height: number } {
    const w = this.viewportW / this.zoom;
    const h = this.viewportH / this.zoom;
    const centerScreenY = this.getScreenCenterY();
    return {
      left: this.x - w / 2,
      top: this.y - centerScreenY / this.zoom,
      width: w,
      height: h,
    };
  }

  jumpToWorld(wx: number, wy: number): void {
    this.targetX = wx;
    this.targetY = wy;
    this.clampTargets();
  }

  jumpToSector(col: number, row: number): void {
    const sectorW = this.map.width / this.map.sectorCols;
    const sectorH = this.map.height / this.map.sectorRows;
    const cx = (col + 0.5) * sectorW;
    const cy = (row + 0.5) * sectorH;
    this.jumpToWorld(cx, cy);
  }

  panByVelocity(nx: number, ny: number, dt: number): void {
    const speed = 980 / Math.max(0.45, this.zoom);
    this.targetX += nx * speed * dt;
    this.targetY += ny * speed * dt;
    this.clampTargets();
  }

  private clampTargets(): void {
    // Allow centering cleanly on edge sectors (including South HQ at y=3120 and North HQ at y=380)
    const padX = 160;
    const padY = 180;
    this.targetX = clamp(this.targetX, padX, this.map.width - padX);
    this.targetY = clamp(this.targetY, padY, this.map.height - padY);
  }

  update(dt: number): void {
    const t = 1 - Math.exp(-11 * dt);
    this.x = lerp(this.x, this.targetX, t);
    this.y = lerp(this.y, this.targetY, t);
    this.zoom = lerp(this.zoom, this.targetZoom, t);
  }

  screenToWorld(sx: number, sy: number): Vec2 {
    return {
      x: (sx - this.viewportW / 2) / this.zoom + this.x,
      y: (sy - this.getScreenCenterY()) / this.zoom + this.y,
    };
  }

  worldToScreen(wx: number, wy: number): Vec2 {
    return {
      x: (wx - this.x) * this.zoom + this.viewportW / 2,
      y: (wy - this.y) * this.zoom + this.getScreenCenterY(),
    };
  }
}
