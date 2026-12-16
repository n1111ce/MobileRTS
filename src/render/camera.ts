import type { MapDef } from '../data/types';
import { clamp, lerp, type Vec2 } from '../sim/vec';

/**
 * Portrait RTS Camera with Overlapping Sector Grid Navigation.
 *
 * The map (e.g. 2400x3600) is divided into sectorCols x sectorRows (4x6).
 * Default zoom sizes the viewport to ~1.4x a sector's width so jumping to any
 * sector smoothly centers on it while overlapping ~20% into neighboring
 * up/down/left/right sectors—never blocky, never cutting fights on borders.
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

  readonly map: MapDef;

  constructor(map: MapDef) {
    this.map = map;
    this.x = map.playerStart.x;
    this.y = map.playerStart.y - 120;
    this.targetX = this.x;
    this.targetY = this.y;
  }

  resize(cssWidth: number, cssHeight: number): void {
    this.viewportW = Math.max(1, cssWidth);
    this.viewportH = Math.max(1, cssHeight);
    // Size default zoom so viewport width shows ~1.42 sector widths (giving ~21% overlap each side)
    const sectorW = this.map.width / this.map.sectorCols;
    const desiredWorldWidth = sectorW * 1.42;
    const baseZoom = this.viewportW / desiredWorldWidth;
    this.targetZoom = clamp(baseZoom, 0.35, 1.4);
    if (this.zoom === 1) {
      this.zoom = this.targetZoom;
    }
    this.clampTargets();
  }

  getVisibleWorldRect(): { left: number; top: number; width: number; height: number } {
    const w = this.viewportW / this.zoom;
    const h = this.viewportH / this.zoom;
    return {
      left: this.x - w / 2,
      top: this.y - h / 2,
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
    const halfW = this.viewportW / (2 * this.targetZoom);
    const halfH = this.viewportH / (2 * this.targetZoom);
    const minX = Math.min(this.map.width / 2, halfW * 0.72);
    const maxX = Math.max(this.map.width / 2, this.map.width - halfW * 0.72);
    const minY = Math.min(this.map.height / 2, halfH * 0.65);
    const maxY = Math.max(this.map.height / 2, this.map.height - halfH * 0.65);
    this.targetX = clamp(this.targetX, minX, maxX);
    this.targetY = clamp(this.targetY, minY, maxY);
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
      y: (sy - this.viewportH / 2) / this.zoom + this.y,
    };
  }

  worldToScreen(wx: number, wy: number): Vec2 {
    return {
      x: (wx - this.x) * this.zoom + this.viewportW / 2,
      y: (wy - this.y) * this.zoom + this.viewportH / 2,
    };
  }
}
