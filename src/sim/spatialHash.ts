export interface SpatialItem {
  id: number;
  x: number;
  y: number;
  radius: number;
}

/**
 * O(1) Spatial Hash Grid for large-army neighbor queries, targeting,
 * separation forces, and AoE splash damage without O(N^2) loops.
 */
export class SpatialHashGrid<T extends SpatialItem> {
  private readonly cellSize: number;
  private readonly invCellSize: number;
  private readonly buckets = new Map<number, T[]>();

  constructor(cellSize = 120) {
    this.cellSize = cellSize;
    this.invCellSize = 1 / cellSize;
  }

  private key(cx: number, cy: number): number {
    // Supports coordinates well beyond 100,000 world units cleanly
    return ((cx + 32768) << 16) ^ (cy + 32768);
  }

  clear(): void {
    this.buckets.clear();
  }

  insert(item: T): void {
    const cx = Math.floor(item.x * this.invCellSize);
    const cy = Math.floor(item.y * this.invCellSize);
    const k = this.key(cx, cy);
    let bucket = this.buckets.get(k);
    if (!bucket) {
      bucket = [];
      this.buckets.set(k, bucket);
    }
    bucket.push(item);
  }

  queryRadius(x: number, y: number, radius: number, out: T[] = []): T[] {
    const r = radius + this.cellSize * 0.25;
    const minCx = Math.floor((x - r) * this.invCellSize);
    const maxCx = Math.floor((x + r) * this.invCellSize);
    const minCy = Math.floor((y - r) * this.invCellSize);
    const maxCy = Math.floor((y + r) * this.invCellSize);

    for (let cy = minCy; cy <= maxCy; cy++) {
      for (let cx = minCx; cx <= maxCx; cx++) {
        const bucket = this.buckets.get(this.key(cx, cy));
        if (!bucket) continue;
        for (let i = 0; i < bucket.length; i++) {
          const item = bucket[i];
          const dx = item.x - x;
          const dy = item.y - y;
          const maxD = radius + item.radius;
          if (dx * dx + dy * dy <= maxD * maxD) {
            out.push(item);
          }
        }
      }
    }
    return out;
  }
}
