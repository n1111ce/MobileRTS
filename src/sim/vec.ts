export interface Vec2 {
  x: number;
  y: number;
}

export function distSq(a: Vec2, b: Vec2): number {
  const dx = a.x - b.x;
  const dy = a.y - b.y;
  return dx * dx + dy * dy;
}

export function dist(a: Vec2, b: Vec2): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

export function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function pointToSegmentDistSq(p: Vec2, a: Vec2, b: Vec2): number {
  const abx = b.x - a.x;
  const aby = b.y - a.y;
  const lenSq = abx * abx + aby * aby;
  if (lenSq < 1e-6) return distSq(p, a);
  const t = clamp(((p.x - a.x) * abx + (p.y - a.y) * aby) / lenSq, 0, 1);
  const projX = a.x + t * abx;
  const projY = a.y + t * aby;
  const dx = p.x - projX;
  const dy = p.y - projY;
  return dx * dx + dy * dy;
}

/**
 * Ramer-Douglas-Peucker simplification for finger-drawn tactical paths.
 */
export function simplifyPath(points: Vec2[], epsilon: number): Vec2[] {
  if (points.length <= 2) return points.slice();
  const epsSq = epsilon * epsilon;
  let maxD = 0;
  let index = 0;
  const end = points.length - 1;
  for (let i = 1; i < end; i++) {
    const d = pointToSegmentDistSq(points[i], points[0], points[end]);
    if (d > maxD) {
      maxD = d;
      index = i;
    }
  }
  if (maxD > epsSq) {
    const left = simplifyPath(points.slice(0, index + 1), epsilon);
    const right = simplifyPath(points.slice(index), epsilon);
    return left.slice(0, -1).concat(right);
  }
  return [points[0], points[end]];
}

/**
 * Resample a polyline to evenly spaced waypoints so units turn smoothly
 * without stalling on dense touch points.
 */
export function resamplePath(points: Vec2[], spacing: number): Vec2[] {
  if (points.length <= 1) return points.slice();
  const out: Vec2[] = [points[0]];
  let accum = 0;
  for (let i = 1; i < points.length; i++) {
    let prev = points[i - 1];
    const curr = points[i];
    let segLen = dist(prev, curr);
    while (accum + segLen >= spacing && segLen > 1e-3) {
      const need = spacing - accum;
      const t = need / segLen;
      const nx = prev.x + (curr.x - prev.x) * t;
      const ny = prev.y + (curr.y - prev.y) * t;
      const pt = { x: nx, y: ny };
      out.push(pt);
      prev = pt;
      segLen = dist(prev, curr);
      accum = 0;
    }
    accum += segLen;
  }
  const last = points[points.length - 1];
  if (dist(out[out.length - 1], last) > spacing * 0.25) {
    out.push(last);
  } else {
    out[out.length - 1] = last;
  }
  return out;
}

export function computePathLength(points: Vec2[]): number {
  let total = 0;
  for (let i = 1; i < points.length; i++) {
    total += dist(points[i - 1], points[i]);
  }
  return total;
}

/**
 * Sample points along a polyline at fixed distance intervals (used for ETA time ticks).
 */
export function samplePathAtInterval(points: Vec2[], interval: number): Vec2[] {
  if (points.length < 2 || interval <= 1) return [];
  const ticks: Vec2[] = [];
  let nextDist = interval;
  let traveled = 0;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1];
    const b = points[i];
    const segLen = dist(a, b);
    if (segLen < 1e-3) continue;
    while (traveled + segLen >= nextDist) {
      const t = (nextDist - traveled) / segLen;
      ticks.push({
        x: a.x + (b.x - a.x) * t,
        y: a.y + (b.y - a.y) * t,
      });
      nextDist += interval;
    }
    traveled += segLen;
  }
  return ticks;
}
