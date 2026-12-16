import type { CommandDeck } from './commandDeck';

interface TutorialStep {
  event: string;
  title: string;
  instruction: string;
  highlightOrb: 'radar' | 'build' | 'orders' | 'train' | 'units' | null;
}

const STEPS: TutorialStep[] = [
  {
    event: 'partial_select',
    title: '1/7 • SPLIT A SQUAD',
    instruction: 'Tap UNITS (right) → drag DOWN on MAR (On Screen) to pick 1–3 Marines.',
    highlightOrb: 'units',
  },
  {
    event: 'draw_path',
    title: '2/7 • DRAW A FLANKING PATH',
    instruction: 'Drag your finger in a curve on the battlefield to draw a route with 2.5s ETA ticks.',
    highlightOrb: null,
  },
  {
    event: 'clear_selection',
    title: '3/7 • CLEAR SELECTION',
    instruction: 'Swipe your thumb DOWN on the UNITS orb (↓CLR) to deselect all units.',
    highlightOrb: 'units',
  },
  {
    event: 'radar_step',
    title: '4/7 • GRID-BY-GRID MAP STEP',
    instruction: 'Swipe UP on the RADAR orb (left) to move one sector North on the 5×7 grid.',
    highlightOrb: 'radar',
  },
  {
    event: 'radar_home',
    title: '5/7 • SNAP BACK TO BASE',
    instruction: 'Swipe FAR DOWN on the RADAR orb to snap straight back to South HQ (C7).',
    highlightOrb: 'radar',
  },
  {
    event: 'build_placed',
    title: '6/7 • THUMB-ZONE AUTO-BUILD',
    instruction: 'Tap BUILD → pick Supply Depot (SUP) → tap AUTO-BUILD above the orbs.',
    highlightOrb: 'build',
  },
  {
    event: 'train_unit',
    title: '7/7 • REMOTE PRODUCTION',
    instruction: 'Tap TRAIN → queue a Marine (MAR) while watching the battlefield!',
    highlightOrb: 'train',
  },
];

/**
 * Live Interactive Gameplay Tutorial Coach.
 * Runs inside an actual playable match, highlights the active orb,
 * and automatically advances as the player performs each real control gesture.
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

    this.stepIdx++;
    if (this.stepIdx >= STEPS.length) {
      this.onToast('TUTORIAL COMPLETE! Crush the North base!');
      this.stop();
      return;
    }
    this.onToast('Nice! Next maneuver →');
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
        <span>LIVE TRAINING • ${step.title}</span>
      </div>
      <div class="tutorial-coach-body">${step.instruction}</div>
      <div class="tutorial-coach-actions">
        <button data-tut="skip">SKIP STEP</button>
        <button data-tut="exit">EXIT TUTORIAL</button>
      </div>
    `;
    this.el.classList.add('visible');

    this.el.querySelector('[data-tut="skip"]')!.addEventListener('click', () => {
      this.stepIdx++;
      if (this.stepIdx >= STEPS.length) {
        this.onToast('Tutorial finished — fight on!');
        this.stop();
      } else {
        this.render();
      }
    });
    this.el.querySelector('[data-tut="exit"]')!.addEventListener('click', () => {
      this.stop();
    });
  }
}
