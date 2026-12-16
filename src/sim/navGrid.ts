import type { MapDef, RectObstacle } from '../data/types';
import { clamp, type Vec2 } from './vec';

interface CachedField {
  targetIdx: number;
  dirX: Float32Array;
  dirY: Float32Array;
  lastUsedTick: number;
}

/**
 * Grid-based Flow-Field Navigator + Exact Obstacle Resolution.
 *
 * Instead of running A* per unit, all units heading toward a destination
 * share a single cached flow field (O(cells) computed once and reused).
 * Combined with exact circle-vs-AABB resolution, units glide smoothly
 * around ridges and chokepoints even with 200+ units moving at once.
 */
export class NavGrid {
  readonly cellSize = 40;
  readonly cols: number;
  readonly rows: number;
  readonly width: number;
  readonly height: number;
  readonly staticBlocked: Uint8Array;
  readonly blocked: Uint8Array;
  readonly obstacles: RectObstacle[];

  private readonly cache = new Map<number, CachedField>();
  private readonly maxCacheEntries = 28;
  private readonly distBuf: Int32Array;
  private readonly queueBuf: Int32Array;

  constructor(map: MapDef) {
    this.width = map.width;
    this.height = map.height;
    this.cols = Math.ceil(map.width / this.cellSize);
    this.rows = Math.ceil(map.height / this.cellSize);
    this.obstacles = map.obstacles;
    const total = this.cols * this.rows;
    this.staticBlocked = new Uint8Array(total);
    this.blocked = new Uint8Array(total);
    this.distBuf = new Int32Array(total);
    this.queueBuf = new Int32Array(total);

    this.bakeStaticObstacles();
  }

  private bakeStaticObstacles(): void {
    const pad = 10;
    for (let r = 0; r < this.rows; r++) {
      const cy = (r + 0.5) * this.cellSize;
      for (let c = 0; c < this.cols; c++) {
        const cx = (c + 0.5) * this.cellSize;
        for (let i = 0; i < this.obstacles.length; i++) {
          const o = this.obstacles[i];
          if (
            cx >= o.x - pad &&
            cx <= o.x + o.w + pad &&
            cy >= o.y - pad &&
            cy <= o.y + o.h + pad
          ) {
            this.staticBlocked[r * this.cols + c] = 1;
            this.blocked[r * this.cols + c] = 1;
            break;
          }
        }
      }
    }
  }

  /**
   * Re-bakes dynamic building footprints onto the walkability grid and clears
   * cached flow fields so wall-offs immediately redirect units around structures.
   */
  rebuildBuildingFootprints(
    buildings: ReadonlyArray<{ x: number; y: number; gridTiles: number }>
  ): void {
    this.blocked.set(this.staticBlocked);
    for (let i = 0; i < buildings.length; i++) {
      const b = buildings[i];
      const half = (b.gridTiles * this.cellSize) / 2;
      const minC = clamp(Math.floor((b.x - half + 2) / this.cellSize), 0, this.cols - 1);
      const maxC = clamp(Math.floor((b.x + half - 2) / this.cellSize), 0, this.cols - 1);
      const minR = clamp(Math.floor((b.y - half + 2) / this.cellSize), 0, this.rows - 1);
      const maxR = clamp(Math.floor((b.y + half - 2) / this.cellSize), 0, this.rows - 1);
      for (let r = minR; r <= maxR; r++) {
        for (let c = minC; c <= maxC; c++) {
          this.blocked[r * this.cols + c] = 1;
        }
      }
    }
    this.cache.clear();
  }

  snapToBuildGrid(x: number, y: number, gridTiles: number): Vec2 {
    const cs = this.cellSize;
    const half = (gridTiles * cs) / 2;
    const snappedLeft = Math.round((x - half) / cs) * cs;
    const snappedTop = Math.round((y - half) / cs) * cs;
    return {
      x: clamp(snappedLeft + half, half + cs, this.width - half - cs),
      y: clamp(snappedTop + half, half + cs, this.height - half - cs),
    };
  }

  isBuildCellBlocked(col: number, row: number): boolean {
    if (col < 1 || row < 1 || col >= this.cols - 1 || row >= this.rows - 1) return true;
    return this.blocked[row * this.cols + col] === 1;
  }

  worldToCell(x: number, y: number): { c: number; r: number; idx: number } {
    const c = clamp(Math.floor(x / this.cellSize), 0, this.cols - 1);
    const r = clamp(Math.floor(y / this.cellSize), 0, this.rows - 1);
    return { c, r, idx: r * this.cols + c };
  }

  isPointBlocked(x: number, y: number, radius = 0): boolean {
    if (x < radius || y < radius || x > this.width - radius || y > this.height - radius) {
      return true;
    }
    for (let i = 0; i < this.obstacles.length; i++) {
      const o = this.obstacles[i];
      const closestX = clamp(x, o.x, o.x + o.w);
      const closestY = clamp(y, o.y, o.y + o.h);
      const dx = x - closestX;
      const dy = y - closestY;
      if (dx * dx + dy * dy < radius * radius) {
        return true;
      }
    }
    return false;
  }

  /**
   * Push a circular unit cleanly out of any static obstacle or map boundary.
   */
  resolveObstacles(pos: Vec2, radius: number): void {
    pos.x = clamp(pos.x, radius + 4, this.width - radius - 4);
    pos.y = clamp(pos.y, radius + 4, this.height - radius - 4);

    for (let i = 0; i < this.obstacles.length; i++) {
      const o = this.obstacles[i];
      const closestX = clamp(pos.x, o.x, o.x + o.w);
      const closestY = clamp(pos.y, o.y, o.y + o.h);
      const dx = pos.x - closestX;
      const dy = pos.y - closestY;
      const dSq = dx * dx + dy * dy;

      if (dSq < radius * radius) {
        if (dSq > 1e-6) {
          const d = Math.sqrt(dSq);
          const push = radius - d;
          pos.x += (dx / d) * push;
          pos.y += (dy / d) * push;
        } else {
          // Center is inside AABB — push out along shallowest axis
          const left = pos.x - o.x;
          const right = o.x + o.w - pos.x;
          const top = pos.y - o.y;
          const bottom = o.y + o.h - pos.y;
          const minPen = Math.min(left, right, top, bottom);
          if (minPen === left) pos.x = o.x - radius;
          else if (minPen === right) pos.x = o.x + o.w + radius;
          else if (minPen === top) pos.y = o.y - radius;
          else pos.y = o.y + o.h + radius;
        }
      }
    }
  }

  /**
   * Nearest walkable cell if target is inside an obstacle.
   */
  private findNearestOpenCell(c0: number, r0: number): number {
    const startIdx = r0 * this.cols + c0;
    if (!this.blocked[startIdx]) return startIdx;
    for (let rad = 1; rad <= 8; rad++) {
      for (let dr = -rad; dr <= rad; dr++) {
        for (let dc = -rad; dc <= rad; dc++) {
          const nc = c0 + dc;
          const nr = r0 + dr;
          if (nc < 0 || nr < 0 || nc >= this.cols || nr >= this.rows) continue;
          const idx = nr * this.cols + nc;
          if (!this.blocked[idx]) return idx;
        }
      }
    }
    return startIdx;
  }

  private getOrBuildField(targetX: number, targetY: number, tick: number): CachedField {
    const { c, r } = this.worldToCell(targetX, targetY);
    const targetIdx = this.findNearestOpenCell(c, r);

    const existing = this.cache.get(targetIdx);
    if (existing) {
      existing.lastUsedTick = tick;
      return existing;
    }

    // Evict oldest if cache is full
    if (this.cache.size >= this.maxCacheEntries) {
      let oldestKey = -1;
      let oldestTick = Infinity;
      for (const [k, v] of this.cache) {
        if (v.lastUsedTick < oldestTick) {
          oldestTick = v.lastUsedTick;
          oldestKey = k;
        }
      }
      if (oldestKey !== -1) this.cache.delete(oldestKey);
    }

    const total = this.cols * this.rows;
    const dist = this.distBuf;
    const queue = this.queueBuf;
    dist.fill(-1);

    let head = 0;
    let tail = 0;
    dist[targetIdx] = 0;
    queue[tail++] = targetIdx;

    // 4-neighbor BFS for clean distance field without corner clipping
    while (head < tail) {
      const curr = queue[head++];
      const cc = curr % this.cols;
      const cr = (curr - cc) / this.cols;
      const nextDist = dist[curr] + 1;

      if (cc > 0) {
        const n = curr - 1;
        if (!this.blocked[n] && dist[n] === -1) {
          dist[n] = nextDist;
          queue[tail++] = n;
        }
      }
      if (cc + 1 < this.cols) {
        const n = curr + 1;
        if (!this.blocked[n] && dist[n] === -1) {
          dist[n] = nextDist;
          queue[tail++] = n;
        }
      }
      if (cr > 0) {
        const n = curr - this.cols;
        if (!this.blocked[n] && dist[n] === -1) {
          dist[n] = nextDist;
          queue[tail++] = n;
        }
      }
      if (cr + 1 < this.rows) {
        const n = curr + this.cols;
        if (!this.blocked[n] && dist[n] === -1) {
          dist[n] = nextDist;
          queue[tail++] = n;
        }
      }
    }

    // Convert distance field into smooth 8-direction flow vectors
    const dirX = new Float32Array(total);
    const dirY = new Float32Array(total);

    for (let rr = 0; rr < this.rows; rr++) {
      for (let cc = 0; cc < this.cols; cc++) {
        const idx = rr * this.cols + cc;
        const d0 = dist[idx];
        if (d0 <= 0) continue;

        let bestD = d0;
        let bx = 0;
        let by = 0;

        for (let dr = -1; dr <= 1; dr++) {
          for (let dc = -1; dc <= 1; dc++) {
            if (dc === 0 && dr === 0) continue;
            const nc = cc + dc;
            const nr = rr + dr;
            if (nc < 0 || nr < 0 || nc >= this.cols || nr >= this.rows) continue;
            // Prevent diagonal corner cutting across blocked cells
            if (dc !== 0 && dr !== 0) {
              if (this.blocked[rr * this.cols + nc] || this.blocked[nr * this.cols + cc]) {
                continue;
              }
            }
            const nd = dist[nr * this.cols + nc];
            if (nd !== -1 && nd < bestD) {
              bestD = nd;
              bx = dc;
              by = dr;
            }
          }
        }

        const len = Math.hypot(bx, by);
        if (len > 0) {
          dirX[idx] = bx / len;
          dirY[idx] = by / len;
        }
      }
    }

    const field: CachedField = { targetIdx, dirX, dirY, lastUsedTick: tick };
    this.cache.set(targetIdx, field);
    return field;
  }

  /**
   * Returns a normalized steering direction from (x, y) toward (targetX, targetY)
   * using the cached flow field, seamlessly blending to direct vector when close.
   */
  getDirection(x: number, y: number, targetX: number, targetY: number, tick: number): Vec2 {
    const dx = targetX - x;
    const dy = targetY - y;
    const d = Math.hypot(dx, dy);
    if (d < 1e-3) return { x: 0, y: 0 };

    // If very close and unobstructed, steer directly to exact sub-cell coordinates
    if (d < this.cellSize * 1.4) {
      return { x: dx / d, y: dy / d };
    }

    const field = this.getOrBuildField(targetX, targetY, tick);
    const { idx } = this.worldToCell(x, y);
    const fx = field.dirX[idx];
    const fy = field.dirY[idx];
    if (fx !== 0 || fy !== 0) {
      return { x: fx, y: fy };
    }
    return { x: dx / d, y: dy / d };
  }
}
