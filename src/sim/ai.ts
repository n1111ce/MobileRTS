import type { BuildingRole } from '../data/types';
import type { GameSimulation } from './engine';
import { dist, type Vec2 } from './vec';

/**
 * Macro + Tactical AI Commander (Team 1, North).
 * Builds economy, tech tree, mixed army compositions, defends its base,
 * and launches escalating center & flanking waves South.
 */
export class AiCommander {
  private decisionTimer = 1.5;
  private waveTimer = 24;
  private waveCount = 0;
  readonly passiveTutorialMode: boolean;

  constructor(passiveTutorialMode = false) {
    this.passiveTutorialMode = passiveTutorialMode;
  }

  update(sim: GameSimulation, dt: number): void {
    if (sim.state.winner !== null) return;

    this.decisionTimer -= dt;
    this.waveTimer -= dt;

    if (this.decisionTimer <= 0) {
      this.decisionTimer = this.passiveTutorialMode ? 4.5 : 1.4;
      if (this.passiveTutorialMode) {
        // Gentle training outpost: never attacks South, only defends North base lightly
        this.checkBaseDefense(sim);
      } else {
        this.runMacro(sim);
        this.checkBaseDefense(sim);
      }
    }

    if (!this.passiveTutorialMode && this.waveTimer <= 0) {
      this.waveCount++;
      this.waveTimer = Math.max(18, 28 - this.waveCount * 1.2);
      this.launchAttackWave(sim);
    }
  }

  private runMacro(sim: GameSimulation): void {
    const team = 1;
    const player = sim.state.players[team];
    const buildings = sim.getFactionBuildings(team);
    const units = sim.getFactionUnits(team);
    const upgrades = sim.getFactionUpgrades(team);

    const myBuildings = sim.state.buildings.filter((b) => b.team === team);
    const hq = myBuildings.find((b) => sim.getBuildingDef(b.defId).role === 'hq');
    if (!hq) return;

    const countRole = (role: BuildingRole) =>
      myBuildings.filter((b) => sim.getBuildingDef(b.defId).role === role).length;

    // 1. Supply management
    if (player.supplyCap - player.supplyUsed <= 4 && player.supplyCap < 180) {
      const supDef = buildings.find((b) => b.role === 'supply');
      if (supDef && player.minerals >= supDef.costMinerals) {
        this.tryPlaceNear(sim, supDef.id, hq.x, hq.y + 110, 260);
      }
    }

    // 2. Gas extractors (up to 2 in main base)
    if (countRole('extractor') < 2) {
      const extDef = buildings.find((b) => b.role === 'extractor');
      if (extDef && player.minerals >= extDef.costMinerals) {
        const geyser = sim.state.resources.find(
          (r) =>
            r.kind === 'gas' &&
            r.amount > 0 &&
            r.extractorBuildingId === null &&
            dist(r, hq) < 520
        );
        if (geyser) {
          sim.placeBuilding(team, extDef.id, geyser.x, geyser.y);
        }
      }
    }

    // 3. Tech progression: Barracks (2) -> Tech Lab -> Factory (2) -> Turrets
    if (countRole('barracks') < 2 && player.minerals >= 150) {
      const raxDef = buildings.find((b) => b.role === 'barracks');
      if (raxDef) this.tryPlaceNear(sim, raxDef.id, hq.x + 140, hq.y + 130, 260);
    }

    if (countRole('tech') < 1 && sim.hasCompletedBuilding(team, 'barracks')) {
      const techDef = buildings.find((b) => b.role === 'tech');
      if (techDef && player.minerals >= techDef.costMinerals && player.gas >= techDef.costGas) {
        this.tryPlaceNear(sim, techDef.id, hq.x - 160, hq.y + 160, 280);
      }
    }

    if (countRole('factory') < 2 && sim.hasCompletedBuilding(team, 'barracks')) {
      const facDef = buildings.find((b) => b.role === 'factory');
      if (facDef && player.minerals >= facDef.costMinerals && player.gas >= facDef.costGas) {
        this.tryPlaceNear(sim, facDef.id, hq.x + 160, hq.y + 200, 320);
      }
    }

    if (countRole('turret') < 2 && sim.state.elapsedTime > 45) {
      const turDef = buildings.find((b) => b.role === 'turret');
      if (turDef && player.minerals >= turDef.costMinerals && player.gas >= turDef.costGas) {
        this.tryPlaceNear(sim, turDef.id, hq.x + (countRole('turret') === 0 ? -120 : 120), hq.y + 290, 160);
      }
    }

    // 4. Worker saturation (up to 12)
    const workerDef = units.find((u) => u.role === 'worker');
    const workerCount = sim.state.units.filter((u) => u.team === team && u.role === 'worker').length;
    if (workerDef && workerCount < 12 && sim.canTrainUnit(team, workerDef.id).ok) {
      sim.trainUnit(team, workerDef.id);
    }

    // 5. Research upgrades when resources allow
    if (sim.state.elapsedTime > 35 && player.minerals >= 140 && player.gas >= 80) {
      for (const up of upgrades) {
        if (sim.canStartResearch(team, up.id).ok) {
          sim.startResearch(team, up.id);
          break;
        }
      }
    }

    // 6. Train mixed combat army
    const combatUnits = units.filter((u) => u.role !== 'worker');
    // Shuffle preference slightly by tier as game progresses
    const preferred = combatUnits.filter((u) => sim.canTrainUnit(team, u.id).ok);
    if (preferred.length > 0) {
      // Bias slightly toward higher-tier unlocked units
      const pick =
        preferred[Math.floor(Math.random() * Math.random() * preferred.length)] ??
        preferred[preferred.length - 1];
      sim.trainUnit(team, pick.id);
    }
  }

  private tryPlaceNear(
    sim: GameSimulation,
    defId: string,
    cx: number,
    cy: number,
    spread: number
  ): void {
    for (let attempt = 0; attempt < 14; attempt++) {
      const ang = Math.random() * Math.PI * 2;
      const r = 70 + Math.random() * spread;
      const x = cx + Math.cos(ang) * r;
      const y = cy + Math.sin(ang) * r;
      if (sim.placeBuilding(1, defId, x, y)) return;
    }
  }

  private checkBaseDefense(sim: GameSimulation): void {
    const hq = sim.state.buildings.find(
      (b) => b.team === 1 && sim.getBuildingDef(b.defId).role === 'hq'
    );
    if (!hq) return;

    const intruder = sim.state.units.find(
      (u) => u.team === 0 && dist(u, hq) < 620
    );
    if (!intruder) return;

    const defenders = sim.state.units.filter(
      (u) => u.team === 1 && u.role !== 'worker' && dist(u, hq) < 950
    );
    if (defenders.length > 0) {
      sim.issueOrderToUnits(defenders, 'attack_move', [{ x: intruder.x, y: intruder.y }]);
    }
  }

  private launchAttackWave(sim: GameSimulation): void {
    const combat = sim.state.units.filter(
      (u) => u.team === 1 && u.role !== 'worker' && u.waypoints.length === 0
    );
    const minWaveSize = Math.min(18, 4 + this.waveCount * 2);
    if (combat.length < minWaveSize) return;

    const target = sim.state.map.playerStart;
    // Alternate between Center push, West flank, and East flank!
    const lane = this.waveCount % 3;
    let route: Vec2[];
    if (lane === 1) {
      route = [
        { x: 340, y: 1200 },
        { x: 340, y: 2200 },
        { x: target.x, y: target.y },
      ];
    } else if (lane === 2) {
      route = [
        { x: 2060, y: 1200 },
        { x: 2060, y: 2200 },
        { x: target.x, y: target.y },
      ];
    } else {
      route = [
        { x: 1200, y: 1800 },
        { x: target.x, y: target.y },
      ];
    }

    sim.issueOrderToUnits(combat, 'attack_move', route);
  }
}
