import type { MapDef } from '../data/types';
import { clamp } from './vec';

export type FogState = 0 | 1 | 2; // 0 = Unexplored, 1 = Explored Shroud, 2 = Active Vision

/**
 * 3-State RTS Fog of War (Unexplored / Explored Shroud / Live Vision).
 * Operates on a 40px tile grid matching NavGrid for O(1) visibility queries
 * on both the main battlefield renderer and the 5x7 Tactical Radar.
 */
export class FogOfWar {
  readonly cellSize = 40;
  readonly cols: number;
  readonly rows: number;
  readonly cells: Uint8Array;

  constructor(map: MapDef) {
    this.cols = Math.ceil(map.width / this.cellSize);
    this.rows = Math.ceil(map.height / this.cellSize);
    this.cells = new Uint8Array(this.cols * this.rows);
  }

  beginVisionPass(): void {
    for (let i = 0; i < this.cells.length; i++) {
      if (this.cells[i] === 2) {
        this.cells[i] = 1;
      }
    }
  }

  revealCircle(wx: number, wy: number, radius: number): void {
    const cs = this.cellSize;
    const minC = clamp(Math.floor((wx - radius) / cs), 0, this.cols - 1);
    const maxC = clamp(Math.floor((wx + radius) / cs), 0, this.cols - 1);
    const minR = clamp(Math.floor((wy - radius) / cs), 0, this.rows - 1);
    const maxR = clamp(Math.floor((wy + radius) / cs), 0, this.rows - 1);
    const rSq = radius * radius;

    for (let r = minR; r <= maxR; r++) {
      const cy = (r + 0.5) * cs;
      const dy = cy - wy;
      const dySq = dy * dy;
      const rowOff = r * this.cols;
      for (let c = minC; c <= maxC; c++) {
        const cx = (c + 0.5) * cs;
        const dx = cx - wx;
        if (dx * dx + dySq <= rSq) {
          this.cells[rowOff + c] = 2;
        }
      }
    }
  }

  getVisibilityAt(wx: number, wy: number): FogState {
    const c = clamp(Math.floor(wx / this.cellSize), 0, this.cols - 1);
    const r = clamp(Math.floor(wy / this.cellSize), 0, this.rows - 1);
    return this.cells[r * this.cols + c] as FogState;
  }

  isVisible(wx: number, wy: number): boolean {
    return this.getVisibilityAt(wx, wy) === 2;
  }

  isExplored(wx: number, wy: number): boolean {
    return this.getVisibilityAt(wx, wy) >= 1;
  }
}
