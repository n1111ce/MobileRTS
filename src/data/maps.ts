import type { MapDef } from './types';

/**
 * Portrait South-vs-North Battlefield (2400 x 3600).
 * Divided into a 4x6 Overlapping Sector Grid for instant thumb-radar navigation.
 * Features:
 * - Safe South (Player) and North (Enemy) main bases
 * - Natural expansions on opposite diagonals
 * - 3 flanking lanes (West Ridge, Central Chokepoint, East Canyon)
 * - High-yield Rich Crystal fields in the contested center-flanks
 */
export const DEFAULT_MAP: MapDef = {
  id: 'obsidian_rift',
  name: 'Obsidian Rift',
  width: 2400,
  height: 3600,
  sectorCols: 4,
  sectorRows: 6,
  playerStart: { x: 1200, y: 3180 },
  enemyStart: { x: 1200, y: 420 },
  obstacles: [
    // South base ramp walls (creating natural defensive choke)
    { x: 480, y: 2740, w: 460, h: 90, label: 'South-West Ridge' },
    { x: 1460, y: 2740, w: 460, h: 90, label: 'South-East Ridge' },

    // North base ramp walls (symmetric)
    { x: 480, y: 770, w: 460, h: 90, label: 'North-West Ridge' },
    { x: 1460, y: 770, w: 460, h: 90, label: 'North-East Ridge' },

    // Mid-map central pillars separating Center from West & East flanking corridors
    { x: 640, y: 1580, w: 180, h: 440, label: 'West Monolith' },
    { x: 1580, y: 1580, w: 180, h: 440, label: 'East Monolith' },

    // Mid-field tactical cover rocks
    { x: 1120, y: 1220, w: 160, h: 95 },
    { x: 1120, y: 2285, w: 160, h: 95 },
  ],
  resources: [
    // Player South Main Base
    { x: 930, y: 3350, kind: 'minerals', amount: 2200 },
    { x: 1040, y: 3420, kind: 'minerals', amount: 2200 },
    { x: 1160, y: 3450, kind: 'minerals', amount: 2200 },
    { x: 1290, y: 3440, kind: 'minerals', amount: 2200 },
    { x: 1410, y: 3390, kind: 'minerals', amount: 2200 },
    { x: 840, y: 3190, kind: 'gas', amount: 2500 },
    { x: 1560, y: 3190, kind: 'gas', amount: 2500 },

    // Player South Natural Expansion (West)
    { x: 320, y: 2450, kind: 'minerals', amount: 2000 },
    { x: 260, y: 2560, kind: 'minerals', amount: 2000 },
    { x: 350, y: 2640, kind: 'minerals', amount: 2000 },
    { x: 220, y: 2370, kind: 'gas', amount: 2200 },

    // Player South-East Expansion
    { x: 2080, y: 2450, kind: 'minerals', amount: 2000 },
    { x: 2140, y: 2560, kind: 'minerals', amount: 2000 },
    { x: 2050, y: 2640, kind: 'minerals', amount: 2000 },
    { x: 2180, y: 2370, kind: 'gas', amount: 2200 },

    // Contested Mid-Map High-Yield Rich Fields (West & East Flanks!)
    { x: 250, y: 1740, kind: 'minerals', amount: 3500, rich: true },
    { x: 250, y: 1860, kind: 'minerals', amount: 3500, rich: true },
    { x: 340, y: 1800, kind: 'gas', amount: 3000, rich: true },

    { x: 2150, y: 1740, kind: 'minerals', amount: 3500, rich: true },
    { x: 2150, y: 1860, kind: 'minerals', amount: 3500, rich: true },
    { x: 2060, y: 1800, kind: 'gas', amount: 3000, rich: true },

    // Enemy North Main Base (Symmetric)
    { x: 930, y: 250, kind: 'minerals', amount: 2200 },
    { x: 1040, y: 180, kind: 'minerals', amount: 2200 },
    { x: 1160, y: 150, kind: 'minerals', amount: 2200 },
    { x: 1290, y: 160, kind: 'minerals', amount: 2200 },
    { x: 1410, y: 210, kind: 'minerals', amount: 2200 },
    { x: 840, y: 410, kind: 'gas', amount: 2500 },
    { x: 1560, y: 410, kind: 'gas', amount: 2500 },

    // Enemy North Expansions
    { x: 320, y: 1150, kind: 'minerals', amount: 2000 },
    { x: 260, y: 1040, kind: 'minerals', amount: 2000 },
    { x: 350, y: 960, kind: 'minerals', amount: 2000 },
    { x: 220, y: 1230, kind: 'gas', amount: 2200 },

    { x: 2080, y: 1150, kind: 'minerals', amount: 2000 },
    { x: 2140, y: 1040, kind: 'minerals', amount: 2000 },
    { x: 2050, y: 960, kind: 'minerals', amount: 2000 },
    { x: 2180, y: 1230, kind: 'gas', amount: 2200 },
  ],
};
