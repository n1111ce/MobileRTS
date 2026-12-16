import type { UnitShape } from '../data/types';

function drawHex(ctx: CanvasRenderingContext2D, r: number): void {
  ctx.beginPath();
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2 + Math.PI / 6;
    const x = Math.cos(a) * r;
    const y = Math.sin(a) * r;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.closePath();
}

/**
 * Shared top-down sci-fi unit silhouette renderer used by the UNITS orb
 * and the Split Left/Right Unit Selection Menu.
 */
export function drawUnitGlyph(
  ctx: CanvasRenderingContext2D,
  shape: UnitShape,
  cx: number,
  cy: number,
  radius: number,
  primaryColor: string,
  secondaryColor: string,
  angle = -Math.PI / 2
): void {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(angle);

  ctx.fillStyle = primaryColor;
  ctx.strokeStyle = '#0b0e12';
  ctx.lineWidth = Math.max(1.2, radius * 0.14);

  switch (shape) {
    case 'tank':
    case 'immortal': {
      ctx.beginPath();
      ctx.roundRect(-radius, -radius * 0.78, radius * 2, radius * 1.56, 3);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#1f242c';
      ctx.fillRect(-radius * 0.9, -radius * 0.85, radius * 1.8, radius * 0.24);
      ctx.fillRect(-radius * 0.9, radius * 0.6, radius * 1.8, radius * 0.24);
      ctx.fillStyle = secondaryColor;
      ctx.fillRect(0, -radius * 0.22, radius * 1.45, radius * 0.44);
      ctx.beginPath();
      ctx.arc(0, 0, radius * 0.45, 0, Math.PI * 2);
      ctx.fill();
      break;
    }
    case 'colossus':
    case 'ultra': {
      drawHex(ctx, radius);
      ctx.fill();
      ctx.stroke();
      ctx.strokeStyle = secondaryColor;
      ctx.lineWidth = Math.max(2, radius * 0.22);
      ctx.beginPath();
      ctx.moveTo(radius * 0.35, -radius * 0.7);
      ctx.lineTo(radius * 1.25, -radius * 0.3);
      ctx.moveTo(radius * 0.35, radius * 0.7);
      ctx.lineTo(radius * 1.25, radius * 0.3);
      ctx.stroke();
      break;
    }
    case 'zergling':
    case 'scout': {
      ctx.beginPath();
      ctx.moveTo(radius * 1.3, 0);
      ctx.lineTo(-radius, -radius * 0.85);
      ctx.lineTo(-radius * 0.38, 0);
      ctx.lineTo(-radius, radius * 0.85);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      break;
    }
    case 'baneling': {
      ctx.fillStyle = '#a6e22e';
      ctx.beginPath();
      ctx.arc(0, 0, radius, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#f7fee7';
      ctx.stroke();
      break;
    }
    case 'support':
    case 'sentinel': {
      ctx.beginPath();
      ctx.arc(0, 0, radius, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.strokeStyle = '#4fd18b';
      ctx.lineWidth = Math.max(2, radius * 0.22);
      ctx.beginPath();
      ctx.moveTo(-radius * 0.45, 0);
      ctx.lineTo(radius * 0.45, 0);
      ctx.moveTo(0, -radius * 0.45);
      ctx.lineTo(0, radius * 0.45);
      ctx.stroke();
      break;
    }
    case 'worker': {
      ctx.beginPath();
      ctx.roundRect(-radius * 0.85, -radius * 0.85, radius * 1.7, radius * 1.7, 3);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#58a6ff';
      ctx.beginPath();
      ctx.arc(radius * 0.65, 0, radius * 0.34, 0, Math.PI * 2);
      ctx.fill();
      break;
    }
    default: {
      ctx.beginPath();
      ctx.arc(0, 0, radius, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = secondaryColor;
      ctx.beginPath();
      ctx.arc(radius * 0.5, 0, radius * 0.34, 0, Math.PI * 2);
      ctx.fill();
      break;
    }
  }

  ctx.restore();
}
