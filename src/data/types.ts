export type FactionId = 'terran' | 'swarm' | 'aetheris';

export type UnitRole =
  | 'worker'
  | 'frontline'
  | 'ranged'
  | 'raider'
  | 'siege'
  | 'support';

export type UnitShape =
  | 'worker'
  | 'trooper'
  | 'heavy'
  | 'scout'
  | 'tank'
  | 'support'
  | 'zergling'
  | 'roach'
  | 'hydra'
  | 'baneling'
  | 'ultra'
  | 'zealot'
  | 'stalker'
  | 'immortal'
  | 'colossus'
  | 'sentinel';

export type BuildingRole =
  | 'hq'
  | 'extractor'
  | 'supply'
  | 'barracks'
  | 'factory'
  | 'tech'
  | 'turret';

export interface UnitDef {
  id: string;
  name: string;
  shortName: string;
  faction: FactionId;
  role: UnitRole;
  shape: UnitShape;
  tier: 1 | 2 | 3;
  trainedAt: BuildingRole;
  requiresBuilding?: BuildingRole;
  costMinerals: number;
  costGas: number;
  supplyCost: number;
  buildTime: number; // seconds
  spawnCount?: number; // e.g., 2 for Zerglings
  radius: number;
  maxHp: number;
  maxShield: number;
  shieldRegen: number; // per sec after out of combat
  hpRegen: number; // per sec
  armor: number;
  isArmored: boolean;
  speed: number; // world units / sec
  sightRange: number;
  attackRange: number;
  attackDamage: number;
  bonusVsArmored: number;
  attackCooldown: number; // seconds
  projectileSpeed: number; // 0 = instant melee/beam
  projectileColor: string;
  splashRadius: number;
  isSuicideSplash?: boolean;
  healPerSec?: number;
  shieldRechargePerSec?: number;
  supportRange?: number;
  harvestCapacity?: number;
  harvestRate?: number; // per sec
}

export interface BuildingDef {
  id: string;
  name: string;
  shortName: string;
  faction: FactionId;
  role: BuildingRole;
  costMinerals: number;
  costGas: number;
  buildTime: number;
  supplyProvided: number;
  radius: number;
  maxHp: number;
  maxShield: number;
  shieldRegen: number;
  hpRegen: number;
  armor: number;
  sightRange: number;
  attackRange?: number;
  attackDamage?: number;
  attackCooldown?: number;
  projectileColor?: string;
  requiresBuilding?: BuildingRole;
  mustPlaceNearResource?: boolean;
  trainsRoles?: UnitRole[];
  hotkeySlot: number; // fixed CS-style slot 0..5
}

export type UpgradeEffectType =
  | 'weaponDamage'
  | 'armorBonus'
  | 'shieldBonus'
  | 'moveSpeed'
  | 'attackSpeed'
  | 'harvestSpeed'
  | 'siegeRange';

export interface UpgradeDef {
  id: string;
  name: string;
  shortName: string;
  faction: FactionId;
  description: string;
  maxLevel: number;
  baseCostMinerals: number;
  baseCostGas: number;
  costStepMinerals: number;
  costStepGas: number;
  researchTime: number;
  requiresBuilding: BuildingRole;
  effectType: UpgradeEffectType;
  effectValue: number; // flat or multiplier per level
}

export interface FactionDef {
  id: FactionId;
  name: string;
  tagline: string;
  primaryColor: string;
  secondaryColor: string;
  glowColor: string;
  units: UnitDef[];
  buildings: BuildingDef[];
  upgrades: UpgradeDef[];
}

export interface RectObstacle {
  x: number;
  y: number;
  w: number;
  h: number;
  label?: string;
}

export interface MapResourceSpawn {
  x: number;
  y: number;
  kind: 'minerals' | 'gas';
  amount: number;
  rich?: boolean;
}

export interface MapDef {
  id: string;
  name: string;
  width: number;
  height: number;
  sectorCols: number;
  sectorRows: number;
  playerStart: { x: number; y: number };
  enemyStart: { x: number; y: number };
  obstacles: RectObstacle[];
  resources: MapResourceSpawn[];
}
