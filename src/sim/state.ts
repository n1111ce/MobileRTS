import type { FactionId, MapDef, UnitRole } from '../data/types';
import type { Vec2 } from './vec';

export type TeamId = 0 | 1; // 0 = Player (South), 1 = Enemy AI (North)

export type OrderType = 'idle' | 'move' | 'attack_move' | 'hold' | 'retreat' | 'gather';

export interface UnitEntity {
  id: number;
  team: TeamId;
  defId: string;
  role: UnitRole;
  x: number;
  y: number;
  vx: number;
  vy: number;
  angle: number;
  radius: number;
  hp: number;
  maxHp: number;
  shield: number;
  maxShield: number;
  lastDamagedTime: number;
  attackCooldown: number;
  order: OrderType;
  waypoints: Vec2[];
  targetEntityId: number | null;
  controlGroup: number; // 0 = none, 1..3 = G1..G3
  selected: boolean;
  // Worker fields
  carryMinerals: number;
  harvestTargetId: number | null;
  harvestState: 'to_node' | 'mining' | 'returning';
  // Support beam visual target
  supportTargetId: number | null;
}

export interface ProductionItem {
  unitDefId: string;
  remaining: number;
  totalTime: number;
  autoGroup: number;
}

export interface ResearchItem {
  upgradeId: string;
  remaining: number;
  totalTime: number;
}

export interface BuildingEntity {
  id: number;
  team: TeamId;
  defId: string;
  x: number;
  y: number;
  radius: number;
  gridTiles: number; // StarCraft tile footprint (e.g., 3 = 3x3, 2 = 2x2)
  hp: number;
  maxHp: number;
  shield: number;
  maxShield: number;
  lastDamagedTime: number;
  buildProgress: number; // 0..1 (1 = complete)
  buildTime: number;
  attackCooldown: number;
  queue: ProductionItem[];
  researchQueue: ResearchItem[];
  resourceNodeId?: number;
}

export interface ResourceNode {
  id: number;
  x: number;
  y: number;
  kind: 'minerals' | 'gas';
  amount: number;
  maxAmount: number;
  rich: boolean;
  extractorBuildingId: number | null;
}

export interface Projectile {
  id: number;
  team: TeamId;
  x: number;
  y: number;
  startX: number;
  startY: number;
  targetX: number;
  targetY: number;
  targetEntityId: number | null;
  speed: number;
  damage: number;
  bonusVsArmored: number;
  splashRadius: number;
  color: string;
  radius: number;
}

export interface VisualEffect {
  id: number;
  kind: 'explosion' | 'hit' | 'beam' | 'heal' | 'shield' | 'ping' | 'spawn';
  x: number;
  y: number;
  x2?: number;
  y2?: number;
  radius: number;
  color: string;
  age: number;
  duration: number;
}

export interface PlayerState {
  team: TeamId;
  faction: FactionId;
  minerals: number;
  gas: number;
  supplyUsed: number;
  supplyCap: number;
  rallyPoint: Vec2;
  autoAssignGroup: number; // 0 = none, 1..3
  upgradeLevels: Record<string, number>;
  unitsKilled: number;
  unitsLost: number;
}

export interface SimState {
  tick: number;
  elapsedTime: number;
  map: MapDef;
  players: [PlayerState, PlayerState];
  units: UnitEntity[];
  buildings: BuildingEntity[];
  resources: ResourceNode[];
  projectiles: Projectile[];
  effects: VisualEffect[];
  winner: TeamId | null;
  lastBattlePos: Vec2 | null;
  lastBattleTime: number;
}
