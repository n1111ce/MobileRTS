import type { GameSimulation } from '../sim/engine';
import type { CommandDeck } from './commandDeck';
import { haptics } from './haptics';

interface TutorialStep {
  event?: string;
  check?: (sim: GameSimulation) => boolean;
  title: string;
  instruction: string;
  highlightOrb: 'radar' | 'build' | 'orders' | 'train' | 'units' | null;
}

const STEPS: TutorialStep[] = [
  {
    event: 'partial_select',
    title: '1/11 • PRESS & DRAG THE UNIT FAN',
    instruction:
      'Press UNITS (right) and drag straight into MAR without lifting → pause 150ms until it locks, then slide IN/OUT for 1–3 Marines and release!',
    highlightOrb: 'units',
  },
  {
    event: 'draw_path',
    title: '2/11 • DRAW A FLANKING PATH',
    instruction:
      'Drag your finger in a curve on the battlefield to draw a flanking course with 2.5s ETA dots!',
    highlightOrb: null,
  },
  {
    event: 'clear_selection',
    title: '3/11 • CLEAR VIA TOWER ORB (✕)',
    instruction:
      'Press UNITS and drag straight DOWN onto the (✕) CLEAR orb underneath until it lights up, then release!',
    highlightOrb: 'units',
  },
  {
    event: 'radar_step',
    title: '4/11 • GRID-BY-GRID MAP STEP',
    instruction:
      'Press RADAR (left) and drag UP to step one sector North and inspect the Fog of War.',
    highlightOrb: 'radar',
  },
  {
    event: 'radar_home',
    title: '5/11 • RETURN HOME VIA BASE ORB',
    instruction:
      'Press RADAR and drag DOWN onto the (⌂) BASE orb underneath until it highlights, then release to snap back to South HQ (C7)!',
    highlightOrb: 'radar',
  },
  {
    check: (sim) =>
      sim.state.buildings.some((b) => b.team === 0 && sim.getBuildingDef(b.defId).role === 'supply'),
    title: '6/11 • GRID BUILD & WALL-OFF',
    instruction:
      'Tap BUILD → pick Supply Depot (SUP) → tap green StarCraft grid tiles (or AUTO-BUILD) to raise Supply!',
    highlightOrb: 'build',
  },
  {
    check: (sim) =>
      sim.state.buildings.some(
        (b) => b.team === 0 && sim.getBuildingDef(b.defId).role === 'extractor'
      ),
    title: '7/11 • HARVEST PLASMA GAS',
    instruction:
      'Tap BUILD → pick Refinery (REF) → tap a green Gas Geyser (or AUTO-BUILD) for automatic Gas income!',
    highlightOrb: 'build',
  },
  {
    check: (sim) =>
      sim.state.buildings.some((b) => b.team === 0 && sim.getBuildingDef(b.defId).role === 'tech'),
    title: '8/11 • BUILD A TECH LAB',
    instruction:
      'Tap BUILD → place a Tech Lab (TECH) to unlock heavy units & weapon/armor upgrades.',
    highlightOrb: 'build',
  },
  {
    event: 'research_started',
    check: (sim) =>
      sim.state.buildings.some((b) => b.team === 0 && b.researchQueue.length > 0) ||
      Object.values(sim.state.players[0].upgradeLevels).some((lvl) => lvl > 0),
    title: '9/11 • UPGRADE YOUR ARMY',
    instruction:
      'Once Tech Lab finishes, tap TRAIN → switch to TECH tab → start Weapons (ATK+) or Armor (ARM+)!',
    highlightOrb: 'train',
  },
  {
    check: (sim) =>
      sim.state.units.filter((u) => u.team === 0 && u.role !== 'worker').length >= 8,
    title: '10/11 • BUILD AN ASSAULT FORCE',
    instruction:
      'Tap TRAIN → UNITS tab and train Marines/Marauders until you have at least 8 combat units!',
    highlightOrb: 'train',
  },
  {
    check: (sim) => sim.state.winner === 0,
    title: '11/11 • DESTROY THE NORTH BASE!',
    instruction:
      'Select ALL combat units (UNITS → ALL), push North through the Fog of War to C1, and wipe out the enemy!',
    highlightOrb: 'units',
  },
];

/**
 * Full-Match Interactive Gameplay Tutorial Coach.
 * Runs against a passive non-attacking training AI so the player can read
 * comfortably, master every orb gesture, tech up, build an army, and win!
 */
export class InteractiveTutorial {
  active = false;
  private stepIdx = 0;
  private el: HTMLElement;
  private deck: CommandDeck;
  private onToast: (msg: string) => void;

  constructor(container: HTMLElement, deck: CommandDeck, onToast: (msg: string) => void) {
    this.deck = deck;
    this.onToast = onToast;
    this.el = document.createElement('div');
    this.el.className = 'tutorial-coach';
    container.appendChild(this.el);
  }

  start(): void {
    this.active = true;
    this.stepIdx = 0;
    this.render();
  }

  stop(): void {
    this.active = false;
    this.el.classList.remove('visible');
    this.deck.setHighlightedOrb(null);
  }

  notify(event: string): void {
    if (!this.active) return;
    const step = STEPS[this.stepIdx];
    if (!step || step.event !== event) return;
    this.advance();
  }

  checkState(sim: GameSimulation): void {
    if (!this.active) return;
    const step = STEPS[this.stepIdx];
    if (!step || !step.check) return;
    if (step.check(sim)) {
      this.advance();
    }
  }

  private advance(): void {
    haptics.confirm();
    this.stepIdx++;
    if (this.stepIdx >= STEPS.length) {
      this.onToast('MISSION ACCOMPLISHED — TUTORIAL COMPLETE!');
      this.stop();
      return;
    }
    this.onToast('Objective complete! Next step →');
    this.render();
  }

  private render(): void {
    const step = STEPS[this.stepIdx];
    if (!step) {
      this.stop();
      return;
    }

    this.deck.setHighlightedOrb(step.highlightOrb);
    this.el.innerHTML = `
      <div class="tutorial-coach-hdr">
        <span>TRAINING • ${step.title}</span>
      </div>
      <div class="tutorial-coach-body">${step.instruction}</div>
      <div class="tutorial-coach-actions">
        <button data-tut="skip">SKIP STEP</button>
        <button data-tut="exit">EXIT</button>
      </div>
    `;
    this.el.classList.add('visible');

    this.el.querySelector('[data-tut="skip"]')!.addEventListener('click', () => {
      this.advance();
    });
    this.el.querySelector('[data-tut="exit"]')!.addEventListener('click', () => {
      this.stop();
    });
  }
}
