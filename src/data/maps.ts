import type { MapDef } from './types';

/**
 * Obsidian Rift — Portrait South-vs-North Battlefield (2500 x 3500).
 *
 * Uses an ODD-column 5x7 Overlapping Sector Grid (each sector = 500x500):
 *   - Column 2 (middle of 0..4) is the exact horizontal center!
 *   - Player South HQ sits dead-center in Sector (2, 6).
 *   - Enemy North HQ sits dead-center in Sector (2, 0).
 *   - Central Clash sits dead-center in Sector (2, 3).
 *   - West & East Flanking Corridors run cleanly down Columns 0 and 4.
 */
export const DEFAULT_MAP: MapDef = {
  id: 'obsidian_rift',
  name: 'Obsidian Rift',
  width: 2500,
  height: 3500,
  sectorCols: 5,
  sectorRows: 7,
  playerStart: { x: 1250, y: 3120 },
  enemyStart: { x: 1250, y: 380 },
  obstacles: [
    // South base ramp walls (symmetric around x=1250, leaving wide center ramp)
    { x: 520, y: 2660, w: 460, h: 90, label: 'South-West Bastion' },
    { x: 1520, y: 2660, w: 460, h: 90, label: 'South-East Bastion' },

    // North base ramp walls (symmetric)
    { x: 520, y: 750, w: 460, h: 90, label: 'North-West Bastion' },
    { x: 1520, y: 750, w: 460, h: 90, label: 'North-East Bastion' },

    // Mid-map flanking monoliths separating Center (Col 2) from West (Col 0) & East (Col 4)
    { x: 660, y: 1530, w: 180, h: 440, label: 'West Monolith' },
    { x: 1660, y: 1530, w: 180, h: 440, label: 'East Monolith' },

    // Mid-field tactical cover outcrops
    { x: 1170, y: 1190, w: 160, h: 92 },
    { x: 1170, y: 2218, w: 160, h: 92 },
  ],
  resources: [
    // Player South Main Base (centered around x=1250, y=3120)
    { x: 980, y: 3290, kind: 'minerals', amount: 2200 },
    { x: 1090, y: 3360, kind: 'minerals', amount: 2200 },
    { x: 1250, y: 3385, kind: 'minerals', amount: 2200 },
    { x: 1410, y: 3360, kind: 'minerals', amount: 2200 },
    { x: 1520, y: 3290, kind: 'minerals', amount: 2200 },
    { x: 890, y: 3120, kind: 'gas', amount: 2500 },
    { x: 1610, y: 3120, kind: 'gas', amount: 2500 },

    // Player South-West Natural Expansion
    { x: 310, y: 2380, kind: 'minerals', amount: 2000 },
    { x: 250, y: 2490, kind: 'minerals', amount: 2000 },
    { x: 340, y: 2575, kind: 'minerals', amount: 2000 },
    { x: 210, y: 2300, kind: 'gas', amount: 2200 },

    // Player South-East Natural Expansion
    { x: 2190, y: 2380, kind: 'minerals', amount: 2000 },
    { x: 2250, y: 2490, kind: 'minerals', amount: 2000 },
    { x: 2160, y: 2575, kind: 'minerals', amount: 2000 },
    { x: 2290, y: 2300, kind: 'gas', amount: 2200 },

    // Contested Mid-Map High-Yield Rich Crystal Fields (West & East Flanks!)
    { x: 240, y: 1690, kind: 'minerals', amount: 3500, rich: true },
    { x: 240, y: 1810, kind: 'minerals', amount: 3500, rich: true },
    { x: 340, y: 1750, kind: 'gas', amount: 3000, rich: true },

    { x: 2260, y: 1690, kind: 'minerals', amount: 3500, rich: true },
    { x: 2260, y: 1810, kind: 'minerals', amount: 3500, rich: true },
    { x: 2160, y: 1750, kind: 'gas', amount: 3000, rich: true },

    // Enemy North Main Base (Symmetric around x=1250, y=380)
    { x: 980, y: 210, kind: 'minerals', amount: 2200 },
    { x: 1090, y: 140, kind: 'minerals', amount: 2200 },
    { x: 1250, y: 115, kind: 'minerals', amount: 2200 },
    { x: 1410, y: 140, kind: 'minerals', amount: 2200 },
    { x: 1520, y: 210, kind: 'minerals', amount: 2200 },
    { x: 890, y: 380, kind: 'gas', amount: 2500 },
    { x: 1610, y: 380, kind: 'gas', amount: 2500 },

    // Enemy North-West Expansion
    { x: 310, y: 1120, kind: 'minerals', amount: 2000 },
    { x: 250, y: 1010, kind: 'minerals', amount: 2000 },
    { x: 340, y: 925, kind: 'minerals', amount: 2000 },
    { x: 210, y: 1200, kind: 'gas', amount: 2200 },

    // Enemy North-East Expansion
    { x: 2190, y: 1120, kind: 'minerals', amount: 2000 },
    { x: 2250, y: 1010, kind: 'minerals', amount: 2000 },
    { x: 2160, y: 925, kind: 'minerals', amount: 2000 },
    { x: 2290, y: 1200, kind: 'gas', amount: 2200 },
  ],
};
