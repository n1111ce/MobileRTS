import { FACTIONS } from '../data/factions';
import type {
  BuildingDef,
  BuildingRole,
  FactionId,
  MapDef,
  UnitDef,
  UnitRole,
  UpgradeDef,
  UpgradeEffectType,
} from '../data/types';
import { FogOfWar } from './fog';
import { NavGrid } from './navGrid';
import { SpatialHashGrid } from './spatialHash';
import type {
  BuildingEntity,
  OrderType,
  PlayerState,
  Projectile,
  ResourceNode,
  SimState,
  TeamId,
  UnitEntity,
  VisualEffect,
} from './state';
import { clamp, dist, distSq, resamplePath, simplifyPath, type Vec2 } from './vec';

export class GameSimulation {
  readonly state: SimState;
  readonly nav: NavGrid;
  readonly fog: FogOfWar;

  private nextId = 1;
  private readonly unitDefs = new Map<string, UnitDef>();
  private readonly buildingDefs = new Map<string, BuildingDef>();
  private readonly upgradeDefs = new Map<string, UpgradeDef>();

  private readonly unitGrid = new SpatialHashGrid<UnitEntity>(120);
  private readonly buildingGrid = new SpatialHashGrid<BuildingEntity>(160);
  private readonly queryUnitsBuf: UnitEntity[] = [];
  private readonly queryBuildingsBuf: BuildingEntity[] = [];

  constructor(map: MapDef, playerFaction: FactionId, enemyFaction: FactionId) {
    for (const f of Object.values(FACTIONS)) {
      for (const u of f.units) this.unitDefs.set(u.id, u);
      for (const b of f.buildings) this.buildingDefs.set(b.id, b);
      for (const up of f.upgrades) this.upgradeDefs.set(up.id, up);
    }

    this.nav = new NavGrid(map);
    this.fog = new FogOfWar(map);

    const resources: ResourceNode[] = map.resources.map((r) => ({
      id: this.allocId(),
      x: r.x,
      y: r.y,
      kind: r.kind,
      amount: r.amount,
      maxAmount: r.amount,
      rich: Boolean(r.rich),
      extractorBuildingId: null,
    }));

    const p0: PlayerState = {
      team: 0,
      faction: playerFaction,
      minerals: 280,
      gas: 50,
      supplyUsed: 0,
      supplyCap: 15,
      rallyPoint: { x: map.playerStart.x, y: map.playerStart.y - 260 },
      autoAssignGroup: 0,
      upgradeLevels: {},
      unitsKilled: 0,
      unitsLost: 0,
    };

    const p1: PlayerState = {
      team: 1,
      faction: enemyFaction,
      minerals: 280,
      gas: 50,
      supplyUsed: 0,
      supplyCap: 15,
      rallyPoint: { x: map.enemyStart.x, y: map.enemyStart.y + 260 },
      autoAssignGroup: 0,
      upgradeLevels: {},
      unitsKilled: 0,
      unitsLost: 0,
    };

    this.state = {
      tick: 0,
      elapsedTime: 0,
      map,
      players: [p0, p1],
      units: [],
      buildings: [],
      resources,
      projectiles: [],
      effects: [],
      winner: null,
      lastBattlePos: null,
      lastBattleTime: -999,
    };

    this.spawnInitialBases();
    this.nav.rebuildBuildingFootprints(this.state.buildings);
    this.updateFogOfWar();
    this.recomputeSupply();
  }

  getBuildingGridTiles(def: BuildingDef): number {
    if (def.role === 'hq') return 3; // 3x3 (120x120)
    return 2; // 2x2 (80x80) for Barracks, Factory, Supply, Tech, Turret, Extractor
  }

  updateFogOfWar(): void {
    this.fog.beginVisionPass();
    for (let i = 0; i < this.state.buildings.length; i++) {
      const b = this.state.buildings[i];
      if (b.team !== 0 || b.hp <= 0) continue;
      const def = this.getBuildingDef(b.defId);
      this.fog.revealCircle(b.x, b.y, def.sightRange);
    }
    for (let i = 0; i < this.state.units.length; i++) {
      const u = this.state.units[i];
      if (u.team !== 0 || u.hp <= 0) continue;
      const def = this.getUnitDef(u.defId);
      this.fog.revealCircle(u.x, u.y, def.sightRange);
    }
  }

  private allocId(): number {
    return this.nextId++;
  }

  getUnitDef(id: string): UnitDef {
    const def = this.unitDefs.get(id);
    if (!def) throw new Error(`Unknown UnitDef: ${id}`);
    return def;
  }

  getBuildingDef(id: string): BuildingDef {
    const def = this.buildingDefs.get(id);
    if (!def) throw new Error(`Unknown BuildingDef: ${id}`);
    return def;
  }

  getUpgradeDef(id: string): UpgradeDef {
    const def = this.upgradeDefs.get(id);
    if (!def) throw new Error(`Unknown UpgradeDef: ${id}`);
    return def;
  }

  getFactionBuildings(team: TeamId): BuildingDef[] {
    return FACTIONS[this.state.players[team].faction].buildings;
  }

  getFactionUnits(team: TeamId): UnitDef[] {
    return FACTIONS[this.state.players[team].faction].units;
  }

  getFactionUpgrades(team: TeamId): UpgradeDef[] {
    return FACTIONS[this.state.players[team].faction].upgrades;
  }

  hasCompletedBuilding(team: TeamId, role: BuildingRole): boolean {
    for (const b of this.state.buildings) {
      if (b.team === team && b.buildProgress >= 1 && this.getBuildingDef(b.defId).role === role) {
        return true;
      }
    }
    return false;
  }

  getUpgradeBonus(team: TeamId, effectType: UpgradeEffectType): number {
    const player = this.state.players[team];
    const upgrades = FACTIONS[player.faction].upgrades;
    let total = 0;
    for (const u of upgrades) {
      if (u.effectType === effectType) {
        const lvl = player.upgradeLevels[u.id] ?? 0;
        total += lvl * u.effectValue;
      }
    }
    return total;
  }

  getUpgradeCost(team: TeamId, upgradeId: string): { minerals: number; gas: number; level: number } {
    const def = this.getUpgradeDef(upgradeId);
    const level = this.state.players[team].upgradeLevels[upgradeId] ?? 0;
    return {
      minerals: def.baseCostMinerals + level * def.costStepMinerals,
      gas: def.baseCostGas + level * def.costStepGas,
      level,
    };
  }

  private spawnInitialBases(): void {
    const starts: [TeamId, Vec2][] = [
      [0, this.state.map.playerStart],
      [1, this.state.map.enemyStart],
    ];

    for (const [team, start] of starts) {
      const f = FACTIONS[this.state.players[team].faction];
      const hqDef = f.buildings.find((b) => b.role === 'hq')!;
      const raxDef = f.buildings.find((b) => b.role === 'barracks')!;
      const workerDef = f.units.find((u) => u.role === 'worker')!;
      const starterUnit = f.units.find((u) => u.trainedAt === 'barracks' && !u.requiresBuilding)!;

      // HQ
      this.spawnBuildingImmediate(team, hqDef, start.x, start.y);

      // Starter Barracks so action starts fast!
      const dirY = team === 0 ? -1 : 1;
      this.spawnBuildingImmediate(team, raxDef, start.x - 130, start.y + dirY * 105);

      // 6 Workers already mining
      for (let i = 0; i < 6; i++) {
        const angle = (i / 6) * Math.PI * 2;
        const u = this.spawnUnit(
          team,
          workerDef.id,
          start.x + Math.cos(angle) * 78,
          start.y + Math.sin(angle) * 78
        );
        u.order = 'gather';
      }

      // 4 starter combat units at the rally line
      for (let i = 0; i < 4; i++) {
        const ox = (i - 1.5) * 32;
        const u = this.spawnUnit(team, starterUnit.id, start.x + ox, start.y + dirY * 185);
        if (team === 0) {
          u.controlGroup = 1;
          u.selected = true;
        }
      }
    }
  }

  private spawnBuildingImmediate(
    team: TeamId,
    def: BuildingDef,
    x: number,
    y: number
  ): BuildingEntity {
    const gridTiles = this.getBuildingGridTiles(def);
    const snapped = this.nav.snapToBuildGrid(x, y, gridTiles);
    const b: BuildingEntity = {
      id: this.allocId(),
      team,
      defId: def.id,
      x: snapped.x,
      y: snapped.y,
      radius: def.radius,
      gridTiles,
      hp: def.maxHp,
      maxHp: def.maxHp,
      shield: def.maxShield,
      maxShield: def.maxShield,
      lastDamagedTime: -999,
      buildProgress: 1,
      buildTime: def.buildTime,
      attackCooldown: 0,
      queue: [],
      researchQueue: [],
    };
    this.state.buildings.push(b);
    return b;
  }

  spawnUnit(team: TeamId, unitDefId: string, x: number, y: number): UnitEntity {
    const def = this.getUnitDef(unitDefId);
    const shieldMult = 1 + this.getUpgradeBonus(team, 'shieldBonus');
    const maxShield = Math.round(def.maxShield * shieldMult);
    const u: UnitEntity = {
      id: this.allocId(),
      team,
      defId: def.id,
      role: def.role,
      x,
      y,
      vx: 0,
      vy: 0,
      angle: team === 0 ? -Math.PI / 2 : Math.PI / 2,
      radius: def.radius,
      hp: def.maxHp,
      maxHp: def.maxHp,
      shield: maxShield,
      maxShield,
      lastDamagedTime: -999,
      attackCooldown: 0,
      order: def.role === 'worker' ? 'gather' : 'idle',
      waypoints: [],
      targetEntityId: null,
      controlGroup: 0,
      selected: false,
      carryMinerals: 0,
      harvestTargetId: null,
      harvestState: 'to_node',
      supportTargetId: null,
    };
    this.nav.resolveObstacles(u, u.radius);
    this.state.units.push(u);
    this.addEffect('spawn', u.x, u.y, u.radius * 1.8, FACTIONS[this.state.players[team].faction].glowColor, 0.35);
    return u;
  }

  private addEffect(
    kind: VisualEffect['kind'],
    x: number,
    y: number,
    radius: number,
    color: string,
    duration: number,
    x2?: number,
    y2?: number
  ): void {
    if (this.state.effects.length > 220) {
      this.state.effects.shift();
    }
    this.state.effects.push({
      id: this.allocId(),
      kind,
      x,
      y,
      x2,
      y2,
      radius,
      color,
      age: 0,
      duration,
    });
  }

  findSnapGasNode(x: number, y: number, maxRange = 200): ResourceNode | null {
    let best: ResourceNode | null = null;
    let bestD = maxRange * maxRange;
    for (const r of this.state.resources) {
      if (r.kind !== 'gas' || r.amount <= 0 || r.extractorBuildingId !== null) continue;
      const d = distSq({ x, y }, r);
      if (d < bestD) {
        bestD = d;
        best = r;
      }
    }
    return best;
  }

  canPlaceBuilding(
    team: TeamId,
    buildingDefId: string,
    x: number,
    y: number
  ): { ok: boolean; reason?: string; snapX: number; snapY: number; gridTiles: number; gasNode?: ResourceNode } {
    const def = this.getBuildingDef(buildingDefId);
    const gridTiles = this.getBuildingGridTiles(def);
    const player = this.state.players[team];

    if (def.mustPlaceNearResource) {
      const node = this.findSnapGasNode(x, y, 220);
      if (!node) {
        return { ok: false, reason: 'Place on a Gas Geyser', snapX: x, snapY: y, gridTiles };
      }
      if (player.minerals < def.costMinerals || player.gas < def.costGas) {
        return { ok: false, reason: 'Not enough resources', snapX: node.x, snapY: node.y, gridTiles };
      }
      return { ok: true, snapX: node.x, snapY: node.y, gridTiles, gasNode: node };
    }

    const snapped = this.nav.snapToBuildGrid(x, y, gridTiles);
    const sx = snapped.x;
    const sy = snapped.y;

    if (player.minerals < def.costMinerals || player.gas < def.costGas) {
      return { ok: false, reason: 'Not enough resources', snapX: sx, snapY: sy, gridTiles };
    }
    if (def.requiresBuilding && !this.hasCompletedBuilding(team, def.requiresBuilding)) {
      return { ok: false, reason: `Requires ${def.requiresBuilding}`, snapX: sx, snapY: sy, gridTiles };
    }

    // Check every StarCraft grid cell inside this building's footprint
    const cs = this.nav.cellSize;
    const startCol = Math.round((sx - (gridTiles * cs) / 2) / cs);
    const startRow = Math.round((sy - (gridTiles * cs) / 2) / cs);
    for (let r = startRow; r < startRow + gridTiles; r++) {
      for (let c = startCol; c < startCol + gridTiles; c++) {
        if (this.nav.isBuildCellBlocked(c, r)) {
          return { ok: false, reason: 'Grid tile blocked', snapX: sx, snapY: sy, gridTiles };
        }
      }
    }

    // Keep mineral/gas patches unobstructed
    const half = (gridTiles * cs) / 2;
    for (const r of this.state.resources) {
      if (r.amount <= 0) continue;
      if (Math.abs(r.x - sx) < half + 22 && Math.abs(r.y - sy) < half + 22) {
        return { ok: false, reason: 'Too close to resource', snapX: sx, snapY: sy, gridTiles };
      }
    }

    return { ok: true, snapX: sx, snapY: sy, gridTiles };
  }

  placeBuilding(team: TeamId, buildingDefId: string, x: number, y: number): BuildingEntity | null {
    const check = this.canPlaceBuilding(team, buildingDefId, x, y);
    if (!check.ok) return null;

    const def = this.getBuildingDef(buildingDefId);
    const player = this.state.players[team];
    player.minerals -= def.costMinerals;
    player.gas -= def.costGas;

    const b: BuildingEntity = {
      id: this.allocId(),
      team,
      defId: def.id,
      x: check.snapX,
      y: check.snapY,
      radius: def.radius,
      gridTiles: check.gridTiles,
      hp: Math.max(20, def.maxHp * 0.15),
      maxHp: def.maxHp,
      shield: 0,
      maxShield: def.maxShield,
      lastDamagedTime: -999,
      buildProgress: 0.05,
      buildTime: def.buildTime,
      attackCooldown: 0,
      queue: [],
      researchQueue: [],
      resourceNodeId: check.gasNode?.id,
    };
    if (check.gasNode) {
      check.gasNode.extractorBuildingId = b.id;
    }
    this.state.buildings.push(b);
    this.nav.rebuildBuildingFootprints(this.state.buildings);
    this.addEffect('ping', b.x, b.y, b.radius * 1.4, FACTIONS[player.faction].glowColor, 0.5);
    return b;
  }

  canTrainUnit(team: TeamId, unitDefId: string): { ok: boolean; reason?: string } {
    const def = this.getUnitDef(unitDefId);
    const player = this.state.players[team];
    if (player.minerals < def.costMinerals || player.gas < def.costGas) {
      return { ok: false, reason: 'Low resources' };
    }
    if (player.supplyUsed + def.supplyCost > player.supplyCap) {
      return { ok: false, reason: 'Supply cap' };
    }
    if (!this.hasCompletedBuilding(team, def.trainedAt)) {
      return { ok: false, reason: `Need ${def.trainedAt}` };
    }
    if (def.requiresBuilding && !this.hasCompletedBuilding(team, def.requiresBuilding)) {
      return { ok: false, reason: `Need ${def.requiresBuilding}` };
    }
    return { ok: true };
  }

  trainUnit(team: TeamId, unitDefId: string): boolean {
    const check = this.canTrainUnit(team, unitDefId);
    if (!check.ok) return false;

    const def = this.getUnitDef(unitDefId);
    const player = this.state.players[team];

    // Pick least-busy completed production building
    let bestBuilding: BuildingEntity | null = null;
    for (const b of this.state.buildings) {
      if (b.team !== team || b.buildProgress < 1) continue;
      if (this.getBuildingDef(b.defId).role !== def.trainedAt) continue;
      if (!bestBuilding || b.queue.length < bestBuilding.queue.length) {
        bestBuilding = b;
      }
    }
    if (!bestBuilding || bestBuilding.queue.length >= 6) return false;

    player.minerals -= def.costMinerals;
    player.gas -= def.costGas;
    bestBuilding.queue.push({
      unitDefId: def.id,
      remaining: def.buildTime,
      totalTime: def.buildTime,
      autoGroup: player.autoAssignGroup,
    });
    this.recomputeSupply();
    return true;
  }

  canStartResearch(team: TeamId, upgradeId: string): { ok: boolean; reason?: string } {
    const def = this.getUpgradeDef(upgradeId);
    const player = this.state.players[team];
    const cost = this.getUpgradeCost(team, upgradeId);

    if (cost.level >= def.maxLevel) return { ok: false, reason: 'Maxed' };
    if (player.minerals < cost.minerals || player.gas < cost.gas) {
      return { ok: false, reason: 'Low resources' };
    }
    if (!this.hasCompletedBuilding(team, def.requiresBuilding)) {
      return { ok: false, reason: `Need ${def.requiresBuilding}` };
    }
    // Check not already researching
    for (const b of this.state.buildings) {
      if (b.team === team && b.researchQueue.some((r) => r.upgradeId === upgradeId)) {
        return { ok: false, reason: 'Researching' };
      }
    }
    return { ok: true };
  }

  startResearch(team: TeamId, upgradeId: string): boolean {
    const check = this.canStartResearch(team, upgradeId);
    if (!check.ok) return false;

    const def = this.getUpgradeDef(upgradeId);
    const player = this.state.players[team];
    const cost = this.getUpgradeCost(team, upgradeId);

    let lab: BuildingEntity | null = null;
    for (const b of this.state.buildings) {
      if (b.team !== team || b.buildProgress < 1) continue;
      if (this.getBuildingDef(b.defId).role !== def.requiresBuilding) continue;
      if (!lab || b.researchQueue.length < lab.researchQueue.length) {
        lab = b;
      }
    }
    if (!lab) return false;

    player.minerals -= cost.minerals;
    player.gas -= cost.gas;
    lab.researchQueue.push({
      upgradeId: def.id,
      remaining: def.researchTime,
      totalTime: def.researchTime,
    });
    return true;
  }

  getSelectedUnits(team: TeamId): UnitEntity[] {
    return this.state.units.filter((u) => u.team === team && u.selected);
  }

  selectByFilter(
    team: TeamId,
    filter: 'all' | 'combat' | 'g1' | 'g2' | 'g3' | UnitRole,
    mode: 'replace' | 'add' | 'remove' = 'replace'
  ): number {
    let count = 0;
    for (const u of this.state.units) {
      if (u.team !== team) continue;
      let match = false;
      if (filter === 'all') match = true;
      else if (filter === 'combat') match = u.role !== 'worker';
      else if (filter === 'g1') match = u.controlGroup === 1;
      else if (filter === 'g2') match = u.controlGroup === 2;
      else if (filter === 'g3') match = u.controlGroup === 3;
      else match = u.role === filter;

      if (mode === 'replace') u.selected = match;
      else if (mode === 'add' && match) u.selected = true;
      else if (mode === 'remove' && match) u.selected = false;

      if (u.selected) count++;
    }
    return count;
  }

  clearSelection(team: TeamId): void {
    for (const u of this.state.units) {
      if (u.team === team) u.selected = false;
    }
  }

  getSelectedCentroid(team: TeamId): Vec2 | null {
    let sx = 0;
    let sy = 0;
    let count = 0;
    for (const u of this.state.units) {
      if (u.team === team && u.selected && u.hp > 0) {
        sx += u.x;
        sy += u.y;
        count++;
      }
    }
    if (count === 0) return null;
    return { x: sx / count, y: sy / count };
  }

  /**
   * Sends selected workers back to harvest minerals (optionally targeting a specific patch,
   * otherwise spreading smartly across the least-crowded patches near HQ).
   */
  issueGatherOrderToSelected(team: TeamId, preferredNodeId: number | null = null): number {
    let count = 0;
    for (const u of this.state.units) {
      if (u.team !== team || !u.selected || u.role !== 'worker') continue;
      u.order = 'gather';
      u.waypoints = [];
      u.targetEntityId = null;
      u.harvestTargetId = preferredNodeId;
      u.harvestState = u.carryMinerals > 0 ? 'returning' : 'to_node';
      count++;
    }
    if (count > 0 && preferredNodeId !== null) {
      const node = this.state.resources.find((r) => r.id === preferredNodeId);
      if (node) {
        this.addEffect('ping', node.x, node.y, 28, '#58a6ff', 0.45);
      }
    }
    return count;
  }

  selectUnitsByDef(
    team: TeamId,
    defId: string,
    count: number,
    visibleRect?: { left: number; top: number; width: number; height: number },
    focusPoint?: Vec2,
    mode: 'replace' | 'add' | 'remove' = 'replace'
  ): number {
    if (mode === 'replace') {
      this.clearSelection(team);
    }
    const candidates = this.state.units.filter((u) => {
      if (u.team !== team || u.hp <= 0) return false;
      if (defId === '__combat__') {
        if (u.role === 'worker') return false;
      } else if (defId === '__g1__') {
        if (u.controlGroup !== 1) return false;
      } else if (defId === '__g2__') {
        if (u.controlGroup !== 2) return false;
      } else if (defId === '__g3__') {
        if (u.controlGroup !== 3) return false;
      } else if (u.defId !== defId) {
        return false;
      }

      if (visibleRect) {
        if (
          u.x < visibleRect.left ||
          u.x > visibleRect.left + visibleRect.width ||
          u.y < visibleRect.top ||
          u.y > visibleRect.top + visibleRect.height
        ) {
          return false;
        }
      }
      return true;
    });

    if (focusPoint) {
      candidates.sort((a, b) => distSq(a, focusPoint) - distSq(b, focusPoint));
    }

    const n = Math.min(candidates.length, Math.max(1, Math.round(count)));
    for (let i = 0; i < n; i++) {
      candidates[i].selected = mode !== 'remove';
    }
    return n;
  }

  assignSelectedToGroup(team: TeamId, group: 1 | 2 | 3): number {
    let count = 0;
    for (const u of this.state.units) {
      if (u.team === team && u.selected) {
        u.controlGroup = group;
        count++;
      }
    }
    return count;
  }

  setRallyPoint(team: TeamId, x: number, y: number): void {
    this.state.players[team].rallyPoint = {
      x: clamp(x, 60, this.state.map.width - 60),
      y: clamp(y, 60, this.state.map.height - 60),
    };
    this.addEffect('ping', x, y, 36, '#38bdf8', 0.65);
  }

  issuePathOrderToSelected(
    team: TeamId,
    order: OrderType,
    rawPoints: Vec2[],
    focusTargetId: number | null = null
  ): number {
    const selected = this.getSelectedUnits(team);
    if (selected.length === 0) return 0;

    let waypoints: Vec2[] = [];
    if (rawPoints.length === 1) {
      waypoints = [
        {
          x: clamp(rawPoints[0].x, 40, this.state.map.width - 40),
          y: clamp(rawPoints[0].y, 40, this.state.map.height - 40),
        },
      ];
    } else if (rawPoints.length > 1) {
      const simplified = simplifyPath(rawPoints, 28);
      waypoints = resamplePath(simplified, 130).map((p) => ({
        x: clamp(p.x, 40, this.state.map.width - 40),
        y: clamp(p.y, 40, this.state.map.height - 40),
      }));
    }

    this.issueOrderToUnits(selected, order, waypoints, focusTargetId);

    if (waypoints.length > 0) {
      const end = waypoints[waypoints.length - 1];
      const pingColor =
        order === 'attack_move' ? '#f43f5e' : order === 'retreat' ? '#fbbf24' : '#34d399';
      this.addEffect('ping', end.x, end.y, 34, pingColor, 0.55);
    }
    return selected.length;
  }

  issueOrderToUnits(
    units: UnitEntity[],
    order: OrderType,
    waypoints: Vec2[],
    focusTargetId: number | null = null
  ): void {
    const count = units.length;
    for (let i = 0; i < count; i++) {
      const u = units[i];
      u.order = order;
      u.targetEntityId = focusTargetId;
      if (order === 'hold') {
        u.waypoints = [];
        continue;
      }
      if (waypoints.length === 0) {
        u.waypoints = [];
        continue;
      }
      // Subtle formation offset on final destination so large squads fan out instead of stacking
      const spreadAngle = (i / Math.max(1, count)) * Math.PI * 2;
      const spreadDist = count > 1 ? Math.min(85, 16 + Math.sqrt(i) * 14) : 0;
      const copied = waypoints.map((wp, idx) => {
        if (idx === waypoints.length - 1 && spreadDist > 0) {
          return {
            x: clamp(wp.x + Math.cos(spreadAngle) * spreadDist, 40, this.state.map.width - 40),
            y: clamp(wp.y + Math.sin(spreadAngle) * spreadDist, 40, this.state.map.height - 40),
          };
        }
        return { x: wp.x, y: wp.y };
      });
      u.waypoints = copied;
    }
  }

  getSelectedMinSpeed(team: TeamId): number {
    const speedMult = 1 + this.getUpgradeBonus(team, 'moveSpeed');
    let minSpeed = Infinity;
    for (const u of this.state.units) {
      if (u.team === team && u.selected) {
        const s = this.getUnitDef(u.defId).speed * speedMult;
        if (s < minSpeed) minSpeed = s;
      }
    }
    return minSpeed === Infinity ? 110 : minSpeed;
  }

  private recomputeSupply(): void {
    const used: [number, number] = [0, 0];
    const cap: [number, number] = [0, 0];

    for (const u of this.state.units) {
      used[u.team] += this.getUnitDef(u.defId).supplyCost;
    }
    for (const b of this.state.buildings) {
      const def = this.getBuildingDef(b.defId);
      if (b.buildProgress >= 1) {
        cap[b.team] += def.supplyProvided;
      }
      for (const q of b.queue) {
        used[b.team] += this.getUnitDef(q.unitDefId).supplyCost;
      }
    }

    this.state.players[0].supplyUsed = used[0];
    this.state.players[0].supplyCap = Math.min(200, Math.max(10, cap[0]));
    this.state.players[1].supplyUsed = used[1];
    this.state.players[1].supplyCap = Math.min(200, Math.max(10, cap[1]));
  }

  step(dt: number): void {
    if (this.state.winner !== null) {
      this.updateEffects(dt);
      return;
    }

    this.state.tick++;
    this.state.elapsedTime += dt;

    // 1. Rebuild spatial hashes
    this.unitGrid.clear();
    for (let i = 0; i < this.state.units.length; i++) {
      this.unitGrid.insert(this.state.units[i]);
    }
    this.buildingGrid.clear();
    for (let i = 0; i < this.state.buildings.length; i++) {
      this.buildingGrid.insert(this.state.buildings[i]);
    }

    // 2. Update buildings
    this.updateBuildings(dt);

    // 3. Update units
    this.updateUnits(dt);

    // 4. Update projectiles
    this.updateProjectiles(dt);

    // 5. Cleanup dead entities
    this.cleanupDead();

    // 6. Update visual effects & Fog of War
    this.updateEffects(dt);
    if (this.state.tick % 3 === 0) {
      this.updateFogOfWar();
    }

    // 7. Recompute supply & check win condition
    this.recomputeSupply();
    this.checkWinCondition();
  }

  private updateBuildings(dt: number): void {
    const now = this.state.elapsedTime;
    for (const b of this.state.buildings) {
      const def = this.getBuildingDef(b.defId);

      // Construction progress
      if (b.buildProgress < 1) {
        const delta = dt / Math.max(1, b.buildTime);
        b.buildProgress = Math.min(1, b.buildProgress + delta);
        b.hp = Math.min(b.maxHp, b.hp + def.maxHp * 0.85 * delta);
        if (b.buildProgress >= 1) {
          b.shield = b.maxShield;
          this.addEffect('spawn', b.x, b.y, b.radius * 1.4, FACTIONS[this.state.players[b.team].faction].glowColor, 0.45);
        }
        continue;
      }

      // Passive HP / Shield regen
      if (def.hpRegen > 0 && b.hp < b.maxHp) {
        b.hp = Math.min(b.maxHp, b.hp + def.hpRegen * dt);
      }
      if (b.maxShield > 0 && b.shield < b.maxShield && now - b.lastDamagedTime > 4) {
        b.shield = Math.min(b.maxShield, b.shield + def.shieldRegen * dt);
      }

      // Passive Gas extraction from completed Extractors
      if (def.role === 'extractor' && b.resourceNodeId !== undefined) {
        const node = this.state.resources.find((r) => r.id === b.resourceNodeId);
        if (node && node.amount > 0) {
          const harvestMult = 1 + this.getUpgradeBonus(b.team, 'harvestSpeed');
          const rate = (node.rich ? 11.5 : 8.5) * harvestMult;
          const taken = Math.min(node.amount, rate * dt);
          node.amount -= taken;
          this.state.players[b.team].gas += taken;
        }
      }

      // Production queue
      if (b.queue.length > 0) {
        const item = b.queue[0];
        item.remaining -= dt;
        if (item.remaining <= 0) {
          b.queue.shift();
          const uDef = this.getUnitDef(item.unitDefId);
          const count = uDef.spawnCount ?? 1;
          const rally = this.state.players[b.team].rallyPoint;
          const spawnDir = b.team === 0 ? -1 : 1;

          for (let i = 0; i < count; i++) {
            const offsetX = (i - (count - 1) / 2) * 24 + (Math.random() - 0.5) * 10;
            const spawned = this.spawnUnit(
              b.team,
              uDef.id,
              b.x + offsetX,
              b.y + spawnDir * (b.radius + uDef.radius + 10)
            );
            if (uDef.role !== 'worker') {
              spawned.controlGroup = item.autoGroup;
              spawned.order = 'attack_move';
              spawned.waypoints = [
                {
                  x: rally.x + (Math.random() - 0.5) * 60,
                  y: rally.y + (Math.random() - 0.5) * 60,
                },
              ];
            }
          }
        }
      }

      // Research queue
      if (b.researchQueue.length > 0) {
        const rItem = b.researchQueue[0];
        rItem.remaining -= dt;
        if (rItem.remaining <= 0) {
          b.researchQueue.shift();
          const player = this.state.players[b.team];
          player.upgradeLevels[rItem.upgradeId] =
            (player.upgradeLevels[rItem.upgradeId] ?? 0) + 1;
          this.applyUpgradeToExistingUnits(b.team);
          this.addEffect('shield', b.x, b.y, b.radius * 2.2, '#38bdf8', 0.7);
        }
      }

      // Defense Turret combat
      if (def.attackRange && def.attackDamage && def.attackCooldown) {
        b.attackCooldown = Math.max(0, b.attackCooldown - dt);
        if (b.attackCooldown <= 0) {
          const target = this.findNearestEnemyUnit(b.team, b.x, b.y, def.attackRange);
          if (target) {
            b.attackCooldown = def.attackCooldown;
            this.state.projectiles.push({
              id: this.allocId(),
              team: b.team,
              x: b.x,
              y: b.y,
              startX: b.x,
              startY: b.y,
              targetX: target.x,
              targetY: target.y,
              targetEntityId: target.id,
              speed: 580,
              damage: def.attackDamage,
              bonusVsArmored: 0,
              splashRadius: 0,
              color: def.projectileColor ?? '#fbbf24',
              radius: 4,
            });
          }
        }
      }
    }
  }

  private applyUpgradeToExistingUnits(team: TeamId): void {
    const shieldMult = 1 + this.getUpgradeBonus(team, 'shieldBonus');
    for (const u of this.state.units) {
      if (u.team !== team) continue;
      const def = this.getUnitDef(u.defId);
      if (def.maxShield > 0) {
        const newMax = Math.round(def.maxShield * shieldMult);
        const diff = newMax - u.maxShield;
        u.maxShield = newMax;
        if (diff > 0) u.shield = Math.min(newMax, u.shield + diff);
      }
    }
  }

  private updateUnits(dt: number): void {
    const now = this.state.elapsedTime;
    const speedMult: [number, number] = [
      1 + this.getUpgradeBonus(0, 'moveSpeed'),
      1 + this.getUpgradeBonus(1, 'moveSpeed'),
    ];
    const atkSpeedMult: [number, number] = [
      1 + this.getUpgradeBonus(0, 'attackSpeed'),
      1 + this.getUpgradeBonus(1, 'attackSpeed'),
    ];
    const dmgMult: [number, number] = [
      1 + this.getUpgradeBonus(0, 'weaponDamage'),
      1 + this.getUpgradeBonus(1, 'weaponDamage'),
    ];
    const rangeMult: [number, number] = [
      1 + this.getUpgradeBonus(0, 'siegeRange'),
      1 + this.getUpgradeBonus(1, 'siegeRange'),
    ];
    const shieldMult: [number, number] = [
      1 + this.getUpgradeBonus(0, 'shieldBonus'),
      1 + this.getUpgradeBonus(1, 'shieldBonus'),
    ];

    for (let i = 0; i < this.state.units.length; i++) {
      const u = this.state.units[i];
      if (u.hp <= 0) continue;

      const def = this.getUnitDef(u.defId);
      u.attackCooldown = Math.max(0, u.attackCooldown - dt);
      u.supportTargetId = null;

      // Passive HP & Shield regen
      if (def.hpRegen > 0 && u.hp < u.maxHp) {
        u.hp = Math.min(u.maxHp, u.hp + def.hpRegen * dt);
      }
      if (u.maxShield > 0 && u.shield < u.maxShield && now - u.lastDamagedTime > 3.5) {
        u.shield = Math.min(u.maxShield, u.shield + def.shieldRegen * shieldMult[u.team] * dt);
      }

      // Worker harvesting behavior
      if (def.role === 'worker' && (u.order === 'gather' || u.order === 'idle')) {
        this.updateWorker(u, def, dt);
        continue;
      }

      // Support healing / shield recharging (Medivac / Shield Sentinel)
      if ((def.healPerSec || def.shieldRechargePerSec) && def.supportRange) {
        this.updateSupportAbility(u, def, dt);
      }

      const effectiveSpeed = def.speed * speedMult[u.team];
      const effectiveRange =
        def.role === 'siege' || def.role === 'ranged'
          ? def.attackRange * rangeMult[u.team]
          : def.attackRange;

      // Target acquisition & combat
      let engaged = false;
      if (def.attackDamage > 0 && u.order !== 'retreat' && u.order !== 'move') {
        const aggroRange =
          u.order === 'hold' ? effectiveRange : Math.max(effectiveRange + 40, def.sightRange);

        const target = this.resolveCombatTarget(u, aggroRange);
        if (target) {
          const d = dist(u, target) - target.radius - u.radius;
          if (d <= effectiveRange) {
            engaged = true;
            u.angle = Math.atan2(target.y - u.y, target.x - u.x);
            if (u.attackCooldown <= 0) {
              u.attackCooldown = def.attackCooldown / atkSpeedMult[u.team];
              this.fireUnitWeapon(u, def, target, dmgMult[u.team]);
            }
          } else if (u.order !== 'hold') {
            // Chase enemy smoothly
            engaged = true;
            this.steerUnitToward(u, target.x, target.y, effectiveSpeed, dt);
          }
        }
      }

      // Waypoint navigation (flanking paths, attack-move, retreat)
      if (!engaged && u.waypoints.length > 0) {
        const wp = u.waypoints[0];
        const dToWp = dist(u, wp);
        const turnRadius = u.waypoints.length > 1 ? 58 : Math.max(24, u.radius + 12);

        if (dToWp <= turnRadius) {
          u.waypoints.shift();
          if (u.waypoints.length === 0) {
            // Flankers/movers immediately become alert combat-ready on arrival!
            if (u.order === 'move' || u.order === 'retreat') {
              u.order = 'attack_move';
            }
          }
        } else {
          this.steerUnitToward(u, wp.x, wp.y, effectiveSpeed, dt);
        }
      } else if (!engaged) {
        // Gentle idle separation so armies don't overlap
        this.applySeparationOnly(u, effectiveSpeed * 0.45, dt);
      }
    }
  }

  private pickBalancedMineralNode(team: TeamId, hq: BuildingEntity, excludeWorkerId: number): ResourceNode | null {
    // Count how many friendly workers are already assigned to each mineral patch
    const counts = new Map<number, number>();
    for (const other of this.state.units) {
      if (other.team === team && other.role === 'worker' && other.id !== excludeWorkerId && other.harvestTargetId !== null) {
        counts.set(other.harvestTargetId, (counts.get(other.harvestTargetId) ?? 0) + 1);
      }
    }

    let best: ResourceNode | null = null;
    let bestScore = Infinity;
    for (const r of this.state.resources) {
      if (r.kind !== 'minerals' || r.amount <= 0) continue;
      const assigned = counts.get(r.id) ?? 0;
      const d = dist(hq, r);
      // Strongly prefer empty (0) or single-worker (1) patches near HQ before doubling/tripling up
      const score = d + assigned * 340 + (assigned >= 2 ? 420 : 0);
      if (score < bestScore) {
        bestScore = score;
        best = r;
      }
    }
    return best;
  }

  private updateWorker(u: UnitEntity, def: UnitDef, dt: number): void {
    const harvestMult = 1 + this.getUpgradeBonus(u.team, 'harvestSpeed');
    const capacity = def.harvestCapacity ?? 10;
    const rate = (def.harvestRate ?? 14) * harvestMult;

    // Find nearest HQ
    let hq: BuildingEntity | null = null;
    let bestHqD = Infinity;
    for (const b of this.state.buildings) {
      if (b.team === u.team && b.buildProgress >= 1 && this.getBuildingDef(b.defId).role === 'hq') {
        const d = distSq(u, b);
        if (d < bestHqD) {
          bestHqD = d;
          hq = b;
        }
      }
    }
    if (!hq) return;

    if (u.carryMinerals >= capacity) {
      u.harvestState = 'returning';
    }

    if (u.harvestState === 'returning') {
      const d = dist(u, hq) - hq.radius - u.radius;
      if (d <= 22) {
        this.state.players[u.team].minerals += u.carryMinerals;
        u.carryMinerals = 0;
        u.harvestState = 'to_node';
      } else {
        this.steerUnitToward(u, hq.x, hq.y, def.speed, dt);
      }
      return;
    }

    // Find assigned mineral node or pick the best load-balanced patch
    let node =
      u.harvestTargetId !== null
        ? this.state.resources.find((r) => r.id === u.harvestTargetId && r.amount > 0) ?? null
        : null;

    if (!node) {
      node = this.pickBalancedMineralNode(u.team, hq, u.id);
      u.harvestTargetId = node ? node.id : null;
    }

    if (!node) return;

    // Subtle deterministic slot offset around the crystal so 2 workers mine side-by-side cleanly
    const slotAngle = Math.atan2(hq.y - node.y, hq.x - node.x) + ((u.id % 3) - 1) * 0.42;
    const mineX = node.x + Math.cos(slotAngle) * (20 + u.radius * 0.8);
    const mineY = node.y + Math.sin(slotAngle) * (20 + u.radius * 0.8);

    const dToSlot = dist(u, { x: mineX, y: mineY });
    if (dToSlot <= 16 || dist(u, node) <= 24 + u.radius) {
      u.harvestState = 'mining';
      u.angle = Math.atan2(node.y - u.y, node.x - u.x);
      const richMult = node.rich ? 1.45 : 1;
      const mined = Math.min(node.amount, capacity - u.carryMinerals, rate * richMult * dt);
      node.amount -= mined;
      u.carryMinerals += mined;
    } else {
      u.harvestState = 'to_node';
      this.steerUnitToward(u, mineX, mineY, def.speed, dt);
    }
  }

  private updateSupportAbility(u: UnitEntity, def: UnitDef, dt: number): void {
    const range = def.supportRange ?? 170;
    const buf = this.queryUnitsBuf;
    buf.length = 0;
    this.unitGrid.queryRadius(u.x, u.y, range, buf);

    let bestAlly: UnitEntity | null = null;
    let lowestRatio = 0.99;

    for (let i = 0; i < buf.length; i++) {
      const ally = buf[i];
      if (ally.team !== u.team || ally.id === u.id || ally.hp <= 0) continue;
      if (def.healPerSec && ally.hp < ally.maxHp) {
        const ratio = ally.hp / ally.maxHp;
        if (ratio < lowestRatio) {
          lowestRatio = ratio;
          bestAlly = ally;
        }
      } else if (def.shieldRechargePerSec && ally.maxShield > 0 && ally.shield < ally.maxShield) {
        const ratio = ally.shield / ally.maxShield;
        if (ratio < lowestRatio) {
          lowestRatio = ratio;
          bestAlly = ally;
        }
      }
    }

    if (bestAlly) {
      u.supportTargetId = bestAlly.id;
      if (def.healPerSec && bestAlly.hp < bestAlly.maxHp) {
        bestAlly.hp = Math.min(bestAlly.maxHp, bestAlly.hp + def.healPerSec * dt);
      }
      if (def.shieldRechargePerSec && bestAlly.maxShield > 0) {
        bestAlly.shield = Math.min(
          bestAlly.maxShield,
          bestAlly.shield + def.shieldRechargePerSec * dt
        );
      }
    }
  }

  private resolveCombatTarget(
    u: UnitEntity,
    aggroRange: number
  ): { id: number; x: number; y: number; radius: number; isBuilding: boolean } | null {
    // Check explicit focus target first
    if (u.targetEntityId !== null) {
      const tu = this.state.units.find((e) => e.id === u.targetEntityId && e.hp > 0);
      if (tu && tu.team !== u.team && dist(u, tu) <= aggroRange + 140) {
        return { id: tu.id, x: tu.x, y: tu.y, radius: tu.radius, isBuilding: false };
      }
      const tb = this.state.buildings.find((e) => e.id === u.targetEntityId && e.hp > 0);
      if (tb && tb.team !== u.team && dist(u, tb) <= aggroRange + 140) {
        return { id: tb.id, x: tb.x, y: tb.y, radius: tb.radius, isBuilding: true };
      }
      u.targetEntityId = null;
    }

    // Prioritize enemy units in aggro range
    const enemyUnit = this.findNearestEnemyUnit(u.team, u.x, u.y, aggroRange);
    if (enemyUnit) {
      return {
        id: enemyUnit.id,
        x: enemyUnit.x,
        y: enemyUnit.y,
        radius: enemyUnit.radius,
        isBuilding: false,
      };
    }

    // Otherwise attack enemy buildings in aggro range
    const buf = this.queryBuildingsBuf;
    buf.length = 0;
    this.buildingGrid.queryRadius(u.x, u.y, aggroRange, buf);
    let bestB: BuildingEntity | null = null;
    let bestD = Infinity;
    for (let i = 0; i < buf.length; i++) {
      const b = buf[i];
      if (b.team === u.team || b.hp <= 0) continue;
      const d = distSq(u, b);
      if (d < bestD) {
        bestD = d;
        bestB = b;
      }
    }
    if (bestB) {
      return {
        id: bestB.id,
        x: bestB.x,
        y: bestB.y,
        radius: bestB.radius,
        isBuilding: true,
      };
    }
    return null;
  }

  private findNearestEnemyUnit(
    team: TeamId,
    x: number,
    y: number,
    range: number
  ): UnitEntity | null {
    const buf = this.queryUnitsBuf;
    buf.length = 0;
    this.unitGrid.queryRadius(x, y, range, buf);
    let best: UnitEntity | null = null;
    let bestD = Infinity;
    for (let i = 0; i < buf.length; i++) {
      const e = buf[i];
      if (e.team === team || e.hp <= 0) continue;
      const d = distSq({ x, y }, e);
      if (d < bestD) {
        bestD = d;
        best = e;
      }
    }
    return best;
  }

  private fireUnitWeapon(
    u: UnitEntity,
    def: UnitDef,
    target: { id: number; x: number; y: number; radius: number; isBuilding: boolean },
    dmgMult: number
  ): void {
    const damage = def.attackDamage * dmgMult;
    const bonus = def.bonusVsArmored * dmgMult;

    this.state.lastBattlePos = { x: target.x, y: target.y };
    this.state.lastBattleTime = this.state.elapsedTime;

    if (def.isSuicideSplash) {
      // Baneling detonation!
      this.applySplashDamage(u.team, u.x, u.y, def.splashRadius, damage, bonus);
      this.addEffect('explosion', u.x, u.y, def.splashRadius, def.projectileColor, 0.45);
      u.hp = 0;
      return;
    }

    if (def.projectileSpeed <= 0) {
      // Instant melee / cleave
      if (def.splashRadius > 0) {
        this.applySplashDamage(u.team, target.x, target.y, def.splashRadius, damage, bonus);
        this.addEffect('explosion', target.x, target.y, def.splashRadius * 0.85, def.projectileColor, 0.25);
      } else {
        this.applyDirectDamage(target.id, target.isBuilding, damage, bonus, u.team);
        this.addEffect('beam', u.x, u.y, 2, def.projectileColor, 0.14, target.x, target.y);
      }
      return;
    }

    this.state.projectiles.push({
      id: this.allocId(),
      team: u.team,
      x: u.x,
      y: u.y,
      startX: u.x,
      startY: u.y,
      targetX: target.x,
      targetY: target.y,
      targetEntityId: target.id,
      speed: def.projectileSpeed,
      damage,
      bonusVsArmored: bonus,
      splashRadius: def.splashRadius,
      color: def.projectileColor,
      radius: def.splashRadius > 0 ? 5 : 3,
    });
  }

  private steerUnitToward(
    u: UnitEntity,
    tx: number,
    ty: number,
    speed: number,
    dt: number
  ): void {
    const flow = this.nav.getDirection(u.x, u.y, tx, ty, this.state.tick);
    let sx = flow.x;
    let sy = flow.y;

    // Local separation via SpatialHashGrid
    const sep = this.computeSeparation(u);
    sx += sep.x * 1.35;
    sy += sep.y * 1.35;

    const len = Math.hypot(sx, sy);
    if (len > 1e-3) {
      sx /= len;
      sy /= len;
    }

    u.vx = sx * speed;
    u.vy = sy * speed;
    u.x += u.vx * dt;
    u.y += u.vy * dt;
    u.angle = Math.atan2(sy, sx);

    this.nav.resolveObstacles(u, u.radius);
  }

  private applySeparationOnly(u: UnitEntity, maxSpeed: number, dt: number): void {
    const sep = this.computeSeparation(u);
    const len = Math.hypot(sep.x, sep.y);
    if (len > 0.05) {
      const mag = Math.min(1, len);
      u.x += (sep.x / len) * maxSpeed * mag * dt;
      u.y += (sep.y / len) * maxSpeed * mag * dt;
      this.nav.resolveObstacles(u, u.radius);
    }
  }

  private computeSeparation(u: UnitEntity): Vec2 {
    const buf = this.queryUnitsBuf;
    buf.length = 0;
    this.unitGrid.queryRadius(u.x, u.y, u.radius * 2.4 + 12, buf);

    let rx = 0;
    let ry = 0;
    for (let i = 0; i < buf.length; i++) {
      const other = buf[i];
      if (other.id === u.id || other.hp <= 0) continue;
      const dx = u.x - other.x;
      const dy = u.y - other.y;
      const minD = u.radius + other.radius + 3;
      const dSq = dx * dx + dy * dy;
      if (dSq < minD * minD) {
        if (dSq > 1e-4) {
          const d = Math.sqrt(dSq);
          const weight = (minD - d) / minD;
          rx += (dx / d) * weight;
          ry += (dy / d) * weight;
        } else {
          // Deterministic tie-breaker if two units spawn on exact same pixel
          const ang = (u.id * 2.39996) % (Math.PI * 2);
          rx += Math.cos(ang);
          ry += Math.sin(ang);
        }
      }
    }

    // Soft push away from buildings
    const bBuf = this.queryBuildingsBuf;
    bBuf.length = 0;
    this.buildingGrid.queryRadius(u.x, u.y, u.radius + 54, bBuf);
    for (let i = 0; i < bBuf.length; i++) {
      const b = bBuf[i];
      const dx = u.x - b.x;
      const dy = u.y - b.y;
      const minD = u.radius + b.radius + 4;
      const dSq = dx * dx + dy * dy;
      if (dSq < minD * minD && dSq > 1e-4) {
        const d = Math.sqrt(dSq);
        const weight = ((minD - d) / minD) * 2.2;
        rx += (dx / d) * weight;
        ry += (dy / d) * weight;
      }
    }

    return { x: rx, y: ry };
  }

  private updateProjectiles(dt: number): void {
    const remaining: Projectile[] = [];
    for (let i = 0; i < this.state.projectiles.length; i++) {
      const p = this.state.projectiles[i];
      // Track moving unit if alive
      if (p.targetEntityId !== null) {
        const tu = this.state.units.find((e) => e.id === p.targetEntityId && e.hp > 0);
        if (tu) {
          p.targetX = tu.x;
          p.targetY = tu.y;
        }
      }

      const dx = p.targetX - p.x;
      const dy = p.targetY - p.y;
      const d = Math.hypot(dx, dy);
      const step = p.speed * dt;

      if (d <= step + 6) {
        // Impact!
        if (p.splashRadius > 0) {
          this.applySplashDamage(p.team, p.targetX, p.targetY, p.splashRadius, p.damage, p.bonusVsArmored);
          this.addEffect('explosion', p.targetX, p.targetY, p.splashRadius, p.color, 0.36);
        } else if (p.targetEntityId !== null) {
          const hitUnit = this.state.units.find((e) => e.id === p.targetEntityId && e.hp > 0);
          if (hitUnit) {
            this.damageUnit(hitUnit, p.damage, p.bonusVsArmored, p.team);
          } else {
            const hitB = this.state.buildings.find((e) => e.id === p.targetEntityId && e.hp > 0);
            if (hitB) this.damageBuilding(hitB, p.damage, p.team);
          }
          this.addEffect('hit', p.targetX, p.targetY, 12, p.color, 0.18);
        }
      } else {
        p.x += (dx / d) * step;
        p.y += (dy / d) * step;
        remaining.push(p);
      }
    }
    this.state.projectiles = remaining;
  }

  private applyDirectDamage(
    targetId: number,
    isBuilding: boolean,
    damage: number,
    bonusVsArmored: number,
    attackerTeam: TeamId
  ): void {
    if (isBuilding) {
      const b = this.state.buildings.find((e) => e.id === targetId && e.hp > 0);
      if (b) this.damageBuilding(b, damage, attackerTeam);
    } else {
      const u = this.state.units.find((e) => e.id === targetId && e.hp > 0);
      if (u) this.damageUnit(u, damage, bonusVsArmored, attackerTeam);
    }
  }

  private applySplashDamage(
    attackerTeam: TeamId,
    x: number,
    y: number,
    radius: number,
    damage: number,
    bonusVsArmored: number
  ): void {
    const buf = this.queryUnitsBuf;
    buf.length = 0;
    this.unitGrid.queryRadius(x, y, radius, buf);
    for (let i = 0; i < buf.length; i++) {
      const u = buf[i];
      if (u.team === attackerTeam || u.hp <= 0) continue;
      const d = dist({ x, y }, u);
      const falloff = clamp(1 - (d / (radius + u.radius)) * 0.55, 0.35, 1);
      this.damageUnit(u, damage * falloff, bonusVsArmored * falloff, attackerTeam);
    }

    const bBuf = this.queryBuildingsBuf;
    bBuf.length = 0;
    this.buildingGrid.queryRadius(x, y, radius, bBuf);
    for (let i = 0; i < bBuf.length; i++) {
      const b = bBuf[i];
      if (b.team === attackerTeam || b.hp <= 0) continue;
      this.damageBuilding(b, damage * 0.75, attackerTeam);
    }
  }

  private damageUnit(
    u: UnitEntity,
    rawDamage: number,
    bonusVsArmored: number,
    attackerTeam: TeamId
  ): void {
    const def = this.getUnitDef(u.defId);
    const armor = def.armor + this.getUpgradeBonus(u.team, 'armorBonus');
    const totalRaw = rawDamage + (def.isArmored ? bonusVsArmored : 0);
    let dmg = Math.max(1, totalRaw - armor);
    u.lastDamagedTime = this.state.elapsedTime;

    if (u.shield > 0) {
      const absorbed = Math.min(u.shield, dmg);
      u.shield -= absorbed;
      dmg -= absorbed;
    }
    if (dmg > 0) {
      u.hp -= dmg;
    }

    if (u.hp <= 0) {
      this.state.players[attackerTeam].unitsKilled++;
      this.state.players[u.team].unitsLost++;
      this.addEffect('explosion', u.x, u.y, u.radius * 2.1, FACTIONS[this.state.players[u.team].faction].primaryColor, 0.35);
    }
  }

  private damageBuilding(b: BuildingEntity, rawDamage: number, _attackerTeam: TeamId): void {
    const def = this.getBuildingDef(b.defId);
    let dmg = Math.max(1, rawDamage - def.armor);
    b.lastDamagedTime = this.state.elapsedTime;

    if (b.shield > 0) {
      const absorbed = Math.min(b.shield, dmg);
      b.shield -= absorbed;
      dmg -= absorbed;
    }
    if (dmg > 0) {
      b.hp -= dmg;
    }

    if (b.hp <= 0) {
      if (b.resourceNodeId !== undefined) {
        const node = this.state.resources.find((r) => r.id === b.resourceNodeId);
        if (node) node.extractorBuildingId = null;
      }
      this.addEffect('explosion', b.x, b.y, b.radius * 2.2, '#f97316', 0.65);
    }
  }

  private cleanupDead(): void {
    this.state.units = this.state.units.filter((u) => u.hp > 0);
    const prevBuildings = this.state.buildings.length;
    this.state.buildings = this.state.buildings.filter((b) => b.hp > 0);
    if (this.state.buildings.length !== prevBuildings) {
      this.nav.rebuildBuildingFootprints(this.state.buildings);
    }
  }

  private updateEffects(dt: number): void {
    const alive: VisualEffect[] = [];
    for (let i = 0; i < this.state.effects.length; i++) {
      const e = this.state.effects[i];
      e.age += dt;
      if (e.age < e.duration) {
        alive.push(e);
      }
    }
    this.state.effects = alive;
  }

  private checkWinCondition(): void {
    let p0Buildings = 0;
    let p1Buildings = 0;
    for (const b of this.state.buildings) {
      if (b.team === 0) p0Buildings++;
      else p1Buildings++;
    }
    if (p1Buildings === 0) this.state.winner = 0;
    else if (p0Buildings === 0) this.state.winner = 1;
  }
}
