/**
 * art.ts — Haven-1 orbital exterior hull, live atmospheric overlays for Nano Banana rooms,
 * matching cutaway fallbacks for any room still awaiting generated art, and space backdrops.
 */
import Phaser from 'phaser';
import { GEAR_CATALOG, HAIR_COLORS, ROOM_TYPES, SKIN_TONES, roomAt } from '../sim';
import type { CrewMember, RoomTypeId, StationState } from '../sim';

type G = Phaser.GameObjects.Graphics;

/** Darken or lighten a 0xRRGGBB hex colour by factor `f`. */
export function shade(c: number, f: number): number {
  const r = Math.min(255, Math.max(0, Math.round(((c >> 16) & 255) * f)));
  const g = Math.min(255, Math.max(0, Math.round(((c >> 8) & 255) * f)));
  const b = Math.min(255, Math.max(0, Math.round((c & 255) * f)));
  return (r << 16) | (g << 8) | b;
}

const MALE_FIRST_NAMES = new Set([
  'Bo', 'Dev', 'Eli', 'Gus', 'Ivo', 'Jax', 'Leo', 'Nico', 'Rex', 'Sol', 'Uri', 'Zed',
]);
const FEMALE_FIRST_NAMES = new Set([
  'Ada', 'Cass', 'Hana', 'Kira', 'Mira', 'Oona', 'Tess', 'Vera', 'Yuki',
]);

/**
 * Deterministic 1..12 index mapping each crew member to a rig & portrait:
 * 01..08 = female Nano Banana rigs, 09..12 = male articulated rigs!
 * Matches male names to male sprites and female names to female sprites (unisex alternates cleanly).
 */
export function crewArtIndex(c: Pick<CrewMember, 'id' | 'name'>): number {
  const first = (c.name ?? '').split(' ')[0];
  let isMale = false;
  if (MALE_FIRST_NAMES.has(first)) isMale = true;
  else if (FEMALE_FIRST_NAMES.has(first)) isMale = false;
  else isMale = c.id % 2 === 1;
  if (isMale) return 9 + (Math.max(0, c.id - 1) % 4); // 9..12
  return 1 + (Math.max(0, c.id - 1) % 8);            // 1..8
}

/** Path to a crew member's portrait (for HTML Crew Cards, Roster & Escape Pods). */
export function crewPortraitUrl(c: Pick<CrewMember, 'id' | 'name'>): string {
  const n = String(crewArtIndex(c)).padStart(2, '0');
  return `./art/crew/portrait-crew-${n}.png`;
}

/** Perspective box corners for a 2.5D cutaway room. */
export interface RoomBox3D {
  w: number;
  h: number;
  bx0: number;
  by0: number;
  bx1: number;
  by1: number;
  ox: number;
  oy: number;
}

export function computeRoomBox3D(w: number, h: number, ox: number, oy: number): RoomBox3D {
  const ix = w * 0.11;
  const iy = h * 0.14;
  const px = -ox * 20;
  const py = -oy * 12;
  const bx0 = Phaser.Math.Clamp(ix + px, 6, w * 0.36);
  const bx1 = Phaser.Math.Clamp(w - ix + px, w * 0.64, w - 6);
  const by0 = Phaser.Math.Clamp(iy + py, 6, h * 0.36);
  const by1 = Phaser.Math.Clamp(h - iy + py, h * 0.66, h - 6);
  return { w, h, bx0, by0, bx1, by1, ox, oy };
}

function quad(g: G, x0: number, y0: number, x1: number, y1: number, x2: number, y2: number, x3: number, y3: number, color: number, alpha = 1) {
  g.fillStyle(color, alpha);
  g.beginPath();
  g.moveTo(x0, y0);
  g.lineTo(x1, y1);
  g.lineTo(x2, y2);
  g.lineTo(x3, y3);
  g.closePath();
  g.fillPath();
}

/**
 * Draws the outer orbital space-station hull silhouette hugging all built rooms:
 * heavy dark armored perimeter plates, exterior truss wings, antennas, solar fins,
 * docking collar, and blinking orbital navigation beacons.
 */
export function drawStationHull(
  g: G,
  s: StationState,
  cellX: (c: number) => number,
  cellY: (r: number) => number,
  roomW: number,
  roomH: number,
  timeSec: number,
) {
  g.clear();
  if (s.rooms.length === 0) return;

  const pad = 12;
  const blink = Math.sin(timeSec * 3.2) > 0.25;

  // 1. Exterior hull backing plates around every occupied cell (handles 1x, 2x, 3x merged rooms & lifts!)
  for (const r of s.rooms) {
    const span = r.width ?? 1;
    for (let dx = 0; dx < span; dx++) {
      const col = r.col + dx;
      const x = cellX(col), y = cellY(r.row);
      const hasTop = !!roomAt(s, col, r.row - 1);
      const hasBot = !!roomAt(s, col, r.row + 1);
      const hasLeft = !!roomAt(s, col - 1, r.row);
      const hasRight = !!roomAt(s, col + 1, r.row);

      g.fillStyle(0x0b101d, 1);
      g.fillRoundedRect(
        x - (hasLeft ? 2 : pad),
        y - (hasTop ? 2 : pad),
        roomW + (hasLeft ? 2 : pad) + (hasRight ? 2 : pad),
        roomH + (hasTop ? 2 : pad) + (hasBot ? 2 : pad),
        8,
      );
      g.lineStyle(2, 0x334155, 0.9);
      if (!hasTop) {
        g.lineBetween(x - (hasLeft ? 0 : pad - 3), y - pad + 1, x + roomW + (hasRight ? 0 : pad - 3), y - pad + 1);
        g.fillStyle(0x1e293b, 1).fillRect(x + 18, y - pad - 4, roomW - 36, 5);
      }
      if (!hasBot) {
        g.lineBetween(x - (hasLeft ? 0 : pad - 3), y + roomH + pad - 1, x + roomW + (hasRight ? 0 : pad - 3), y + roomH + pad - 1);
        g.fillStyle(0x162033, 1).fillRect(x + 26, y + roomH + pad - 1, roomW - 52, 5);
      }
      if (!hasLeft) {
        g.lineBetween(x - pad + 1, y - (hasTop ? 0 : pad - 3), x - pad + 1, y + roomH + (hasBot ? 0 : pad - 3));
      }
      if (!hasRight) {
        g.lineBetween(x + roomW + pad - 1, y - (hasTop ? 0 : pad - 3), x + roomW + pad - 1, y + roomH + (hasBot ? 0 : pad - 3));
      }

      if (!hasTop && r.type === 'command') {
        const ax = x + roomW * 0.45;
        g.lineStyle(2.5, 0x64748b, 1).lineBetween(ax, y - pad, ax, y - pad - 38);
        g.lineStyle(2, 0x94a3b8, 0.85).lineBetween(ax - 12, y - pad - 24, ax + 12, y - pad - 24);
        g.fillStyle(blink ? 0x38bdf8 : 0x0c4a6e, 1).fillCircle(ax, y - pad - 40, 3.2);
        if (blink) g.fillStyle(0x38bdf8, 0.25).fillCircle(ax, y - pad - 40, 9);
      }
      if (!hasTop && r.type === 'solar') {
        const sx = x + roomW * 0.5;
        g.lineStyle(3, 0x475569, 1).lineBetween(sx, y - pad, sx, y - pad - 26);
        g.fillStyle(0x1d4ed8, 0.92).fillRect(sx - 56, y - pad - 38, 112, 16);
        g.lineStyle(1, 0x93c5fd, 0.75).strokeRect(sx - 56, y - pad - 38, 112, 16);
        for (let k = -40; k <= 40; k += 16) g.lineBetween(sx + k, y - pad - 38, sx + k, y - pad - 22);
      }
      if (!hasTop && r.type === 'lift') {
        // Lift pulley motor dome on top of a Transit Lift column
        g.fillStyle(0x1e293b, 1).fillRoundedRect(x + roomW * 0.25, y - pad - 14, roomW * 0.5, 14, 5);
        g.fillStyle(0x38bdf8, 0.85).fillRect(x + roomW * 0.35, y - pad - 9, roomW * 0.3, 4);
      }
      if (!hasTop && !hasRight) {
        g.fillStyle(blink ? 0xf43f5e : 0x4c0519, 1).fillCircle(x + roomW + pad - 2, y - pad + 2, 3);
        if (blink) g.fillStyle(0xf43f5e, 0.24).fillCircle(x + roomW + pad - 2, y - pad + 2, 8);
      }
    }
  }
}

/**
 * Draws lightweight, live animated lighting & atmospheric motion on top of a
 * Nano Banana illustrated room (subtle 3D angled side-wall depth bevels,
 * volumetric ceiling glow, rising O2 bubbles, forge flicker, radar sweep, etc.).
 */
export function drawRoomAtmosphereOverlay(
  g: G,
  type: RoomTypeId,
  box: RoomBox3D,
  timeSec: number,
  active: boolean,
  powered: boolean,
  mergeLeft: boolean,
  mergeRight: boolean,
) {
  const { w, h, ox, oy } = box;
  const def = ROOM_TYPES[type];
  const pulse = 0.5 + 0.5 * Math.sin(timeSec * 2.8);

  g.clear();

  // 1. Dynamic 2.5D inner cutaway edge shadows (thickens on the side you're peering toward!)
  const leftBevel = mergeLeft ? 0 : Phaser.Math.Clamp(6 + ox * 9, 2, 16);
  const rightBevel = mergeRight ? 0 : Phaser.Math.Clamp(6 - ox * 9, 2, 16);
  const topBevel = Phaser.Math.Clamp(5 + oy * 6, 2, 12);
  const botBevel = Phaser.Math.Clamp(5 - oy * 6, 2, 12);

  if (leftBevel > 0) quad(g, 0, 0, leftBevel, topBevel, leftBevel, h - botBevel, 0, h, 0x050811, 0.28);
  if (rightBevel > 0) quad(g, w, 0, w - rightBevel, topBevel, w - rightBevel, h - botBevel, w, h, 0x050811, 0.28);
  quad(g, 0, 0, w, 0, w - rightBevel, topBevel, leftBevel, topBevel, 0x04070f, 0.22);
  quad(g, 0, h, w, h, w - rightBevel, h - botBevel, leftBevel, h - botBevel, 0x060a14, 0.18);

  if (!powered) {
    g.fillStyle(0x03060f, 0.58).fillRect(0, 0, w, h);
    return;
  }

  // 2. Subtle animated volumetric light wash & live motion accents per room type
  if (!active) return;

  switch (type) {
    case 'lifesupport': {
      // Rising glowing O2 bubbles inside the glass columns
      for (let col = 0; col < 3; col++) {
        const bx = w * (0.28 + col * 0.14);
        for (let b = 0; b < 3; b++) {
          const p = (timeSec * 0.45 + col * 0.27 + b * 0.33) % 1;
          g.fillStyle(0xbef2ff, 0.65 * (1 - p * 0.5))
            .fillCircle(bx + Math.sin(timeSec * 3.5 + b + col) * 2.5, h * (0.76 - p * 0.44), 1.6);
        }
      }
      break;
    }
    case 'refinery': {
      // Flickering warm furnace firelight wash on the right
      g.fillStyle(0xf97316, 0.08 + 0.07 * Math.sin(timeSec * 10)).fillCircle(w * 0.72, h * 0.62, 46);
      break;
    }
    case 'workshop': {
      // Subtle cyan hologram pulse + occasional welding spark on the right forge
      g.fillStyle(0x2dd4bf, 0.06 + 0.05 * pulse).fillCircle(w * 0.32, h * 0.48, 36);
      if (Math.sin(timeSec * 8.5) > 0.55) {
        const sx = w * 0.76 + Math.sin(timeSec * 23) * 8;
        const sy = h * 0.62 + Math.cos(timeSec * 19) * 6;
        g.fillStyle(0xffe066, 0.9).fillCircle(sx, sy, 2);
      }
      break;
    }
    case 'lab': {
      // Hologram glow pulse in center
      g.fillStyle(0xc084fc, 0.08 + 0.06 * pulse).fillCircle(w * 0.50, h * 0.46, 40);
      break;
    }
    case 'hydro': {
      // Soft magenta grow-light bloom
      g.fillStyle(0xe879f9, 0.07 + 0.04 * pulse).fillRect(w * 0.12, h * 0.16, w * 0.76, h * 0.62);
      break;
    }
    case 'solar': {
      // Warm sunlit shimmer
      g.fillStyle(0xffe066, 0.06 + 0.04 * pulse).fillRect(w * 0.14, h * 0.18, w * 0.72, h * 0.62);
      break;
    }
    default: {
      // Gentle overhead fixture breathing light
      g.fillStyle(def.glowColor, 0.04 + 0.03 * pulse).fillRect(w * 0.2, 6, w * 0.6, 12);
      break;
    }
  }
}

/**
 * Fallback procedural cutaway room renderer (styled to match the dark steel girders,
 * angled side blast doors, and metallic floor grating of the Nano Banana room art!).
 * Used automatically for any room whose `public/art/rooms/<type>.jpg` isn't present yet
 * (currently Solar Array & Hydroponics until Nano Banana quota resets).
 */
export function drawRoomFallbackCutaway(
  g: G,
  type: RoomTypeId,
  level: number,
  box: RoomBox3D,
  mergeLeft: boolean,
  mergeRight: boolean,
  timeSec: number,
  powered: boolean,
  active: boolean,
) {
  const def = ROOM_TYPES[type];
  const { w, h, bx0, by0, bx1, by1 } = box;
  const bw = bx1 - bx0;
  const bh = by1 - by0;
  const dim = powered ? 1 : 0.45;
  const pulse = 0.5 + 0.5 * Math.sin(timeSec * 3.2);
  const x = (f: number) => bx0 + bw * f;
  const y = (f: number) => by0 + bh * f;

  g.clear();

  // 1. Back wall + ceiling + floor + angled side walls matching our inked cutaway palette
  const steelDark = shade(0x1e293b, dim);
  const steelMid = shade(0x2d3a4f, dim);
  g.fillStyle(shade(def.wallColor, 0.95 * dim), 1).fillRect(bx0, by0, bw, bh);
  quad(g, 0, 0, w, 0, bx1, by0, bx0, by0, shade(0x161f30, dim), 1);
  quad(g, 0, h, w, h, bx1, by1, bx0, by1, shade(0x283447, dim), 1);

  // Side walls with riveted blast doors (matching the Nano Banana rooms!)
  if (!mergeLeft) {
    quad(g, 0, 0, bx0, by0, bx0, by1, 0, h, steelMid, 1);
    const dw = Math.max(6, bx0 * 0.58);
    g.fillStyle(steelDark, 1).fillRoundedRect(bx0 * 0.18, h * 0.40, dw, h * 0.48, 3);
    g.lineStyle(1.2, 0x0b0f1a, 0.85).strokeRoundedRect(bx0 * 0.18, h * 0.40, dw, h * 0.48, 3);
    if (powered) g.fillStyle(def.glowColor, 0.85).fillRect(bx0 * 0.24, h * 0.34, dw * 0.75, 2.5);
  }
  if (!mergeRight) {
    quad(g, w, 0, bx1, by0, bx1, by1, w, h, shade(steelMid, 0.86), 1);
    const rw = w - bx1;
    const dw = Math.max(6, rw * 0.58);
    g.fillStyle(steelDark, 1).fillRoundedRect(bx1 + rw * 0.24, h * 0.40, dw, h * 0.48, 3);
    g.lineStyle(1.2, 0x0b0f1a, 0.85).strokeRoundedRect(bx1 + rw * 0.24, h * 0.40, dw, h * 0.48, 3);
    if (powered) g.fillStyle(def.glowColor, 0.85).fillRect(bx1 + rw * 0.28, h * 0.34, dw * 0.75, 2.5);
  }

  // Ceiling truss & glowing overhead light strips
  g.lineStyle(1.5, 0x0b0f1a, 0.65);
  for (const t of [0.22, 0.5, 0.78]) g.lineBetween(w * t, 0, bx0 + bw * t, by0);
  if (powered) {
    const ly = by0 * 0.58;
    g.lineStyle(3, def.glowColor, 0.85).lineBetween(w * 0.18, ly, w * 0.82, ly);
  }

  // Grated metallic floor deck in perspective
  g.lineStyle(1, 0x0b0f1a, 0.5);
  for (let i = 1; i < 8; i++) g.lineBetween((w * i) / 8, h, bx0 + (bw * i) / 8, by1);
  g.lineStyle(1.5, 0x0b0f1a, 0.75).strokeRect(bx0, by0, bw, bh);

  // Room-specific detailed inked cutaway props
  if (type === 'solar') {
    // Tall panoramic sunlit solar window + golden capacitor banks + warm sunbeams!
    g.fillStyle(0x0c1938, 1).fillRoundedRect(x(0.06), y(0.08), bw * 0.56, bh * 0.72, 6);
    g.lineStyle(2, 0x475569, 1).strokeRoundedRect(x(0.06), y(0.08), bw * 0.56, bh * 0.72, 6);
    // Exterior solar wing grid visible through viewport
    for (let r = 0; r < 2; r++) {
      for (let c = 0; c < 3; c++) {
        const px = x(0.09 + c * 0.17), py = y(0.14 + r * 0.31);
        g.fillStyle(0x1d4ed8, 0.95).fillRect(px, py, bw * 0.15, bh * 0.26);
        g.lineStyle(1, 0x93c5fd, 0.7).strokeRect(px, py, bw * 0.15, bh * 0.26);
      }
    }
    // Warm golden sunlight shafts streaming diagonally into room
    if (active) {
      quad(g, x(0.10), y(0.10), x(0.42), y(0.10), x(0.62), y(0.98), x(0.24), y(0.98), 0xffe066, 0.12 + 0.05 * pulse);
    }
    // Heavy steel-and-gold capacitor battery banks on right
    for (let i = 0; i < 2; i++) {
      const cx = x(0.67 + i * 0.15);
      g.fillStyle(0x273244, 1).fillRoundedRect(cx, y(0.14), bw * 0.13, bh * 0.80, 4);
      g.lineStyle(1.5, 0x0b0f1a, 0.8).strokeRoundedRect(cx, y(0.14), bw * 0.13, bh * 0.80, 4);
      const bars = 3 + level;
      for (let b = 0; b < bars; b++) {
        const lit = active && ((Math.floor(timeSec * 2.5) + b + i) % bars) <= b;
        g.fillStyle(lit ? 0xfacc15 : 0x4a3d12, 1).fillRect(cx + 3, y(0.82 - b * 0.12), bw * 0.13 - 6, bh * 0.08);
      }
    }
  } else if (type === 'hydro') {
    // Lush emerald garden bathed in magenta-pink LED grow lights!
    if (active) {
      g.fillStyle(0xe879f9, 0.18 + 0.05 * pulse).fillRect(bx0 + 3, by0 + 3, bw - 6, bh - 6);
    }
    // Hanging magenta grow-light bars
    g.fillStyle(0x334155, 1).fillRect(x(0.08), y(0.06), bw * 0.84, 5);
    g.fillStyle(0xf0abfc, active ? 1 : 0.35).fillRect(x(0.10), y(0.11), bw * 0.80, 3);
    // Two rich hydroponic tray racks packed with leafy greens, vines & bright red tomatoes
    for (let r = 0; r < 2; r++) {
      const ty = y(0.45 + r * 0.36);
      // Metal tray frame + rich soil trough
      g.fillStyle(0x334155, 1).fillRoundedRect(x(0.06), ty, bw * 0.88, bh * 0.14, 3);
      g.fillStyle(0x523722, 1).fillRect(x(0.08), ty + 2, bw * 0.84, bh * 0.06);
      g.lineStyle(1.2, 0x0b0f1a, 0.7).strokeRoundedRect(x(0.06), ty, bw * 0.88, bh * 0.14, 3);
      const plants = 6 + level;
      for (let i = 0; i < plants; i++) {
        const px = x(0.12 + (i / (plants - 1)) * 0.76);
        const sway = active ? Math.sin(timeSec * 1.8 + i + r) * 1.4 : 0;
        g.fillStyle(0x15803d, 1).fillCircle(px + sway, ty - bh * 0.09, 8);
        g.fillStyle(0x22c55e, 1).fillCircle(px - 2 + sway, ty - bh * 0.12, 5.5);
        g.fillStyle(0x4ade80, 1).fillCircle(px + 2 + sway, ty - bh * 0.15, 3.2);
        if ((i + r) % 2 === 0) g.fillStyle(0xef4444, 1).fillCircle(px + 3 + sway, ty - bh * 0.07, 2.6);
        else g.fillStyle(0xfacc15, 1).fillCircle(px - 3 + sway, ty - bh * 0.06, 2.1);
      }
    }
  } else if (type === 'lift') {
    // Sleek futuristic vertical glass Transit Lift shaft with glowing cyan guide rails & floor beacons!
    g.fillStyle(0x0b1526, 1).fillRect(0, 0, w, h);
    // Recessed dark shaft walls + glowing vertical energy rails
    g.fillStyle(0x11223a, 1).fillRect(w * 0.16, 0, w * 0.68, h);
    g.lineStyle(3, 0x334155, 1).lineBetween(w * 0.16, 0, w * 0.16, h).lineBetween(w * 0.84, 0, w * 0.84, h);
    g.lineStyle(2.5, 0x38bdf8, 0.75 + 0.2 * pulse).lineBetween(w * 0.24, 0, w * 0.24, h).lineBetween(w * 0.76, 0, w * 0.76, h);
    // Horizontal safety rungs inside the shaft
    g.lineStyle(1.2, 0x1e3a5f, 0.9);
    for (let gy = 14; gy < h; gy += 18) g.lineBetween(w * 0.26, gy, w * 0.74, gy);
    // Side corridor airlock doors leading onto this deck
    g.fillStyle(0x1e293b, 1).fillRect(4, h * 0.28, w * 0.11, h * 0.66).fillRect(w - w * 0.11 - 4, h * 0.28, w * 0.11, h * 0.66);
    g.fillStyle(0x38bdf8, 0.85).fillRect(6, h * 0.24, w * 0.08, 3).fillRect(w - w * 0.08 - 6, h * 0.24, w * 0.08, 3);
    // Glowing animated glass elevator cab parked smoothly in the center!
    const cabY = h * 0.26 + Math.sin(timeSec * 1.4) * 3;
    g.fillStyle(0x1e3a5f, 0.85).fillRoundedRect(w * 0.26, cabY, w * 0.48, h * 0.64, 6);
    g.fillStyle(0x7fdbff, 0.22).fillRoundedRect(w * 0.30, cabY + 6, w * 0.40, h * 0.48, 4);
    g.lineStyle(2, 0x7fdbff, 0.9).strokeRoundedRect(w * 0.26, cabY, w * 0.48, h * 0.64, 6);
    g.fillStyle(0xffe066, 0.9).fillRect(w * 0.36, cabY + 3, w * 0.28, 3);
  } else {
    // Generic tidy sci-fi fallback for any other missing image
    g.fillStyle(def.color, 0.14).fillRect(bx0 + 6, by0 + 6, bw - 12, bh - 12);
    g.lineStyle(2, def.color, 0.5).strokeRoundedRect(x(0.18), y(0.18), bw * 0.64, bh * 0.64, 6);
  }
}

/** Fallback procedural crew sprite (used only if a Nano Banana PNG failed to load). */
export function drawCrewFallback(g: G, c: CrewMember, walkPhase: number, inBreach: boolean) {
  g.clear();
  const skin = SKIN_TONES[c.look.skin % SKIN_TONES.length];
  const hairCol = HAIR_COLORS[c.look.hairColor % HAIR_COLORS.length];
  const suitBp = c.gear.suit ? GEAR_CATALOG[c.gear.suit.kind] : null;
  const baseSuit = suitBp ? suitBp.color : c.color;
  const stride = Math.sin(walkPhase) * 4;
  const bob = Math.abs(Math.cos(walkPhase)) * 1.5;

  g.fillStyle(shade(baseSuit, 0.6), 1)
    .fillRoundedRect(-5 - stride * 0.5, -12, 4, 11, 2)
    .fillRoundedRect(1 + stride * 0.5, -12, 4, 11, 2);
  g.fillStyle(baseSuit, 1).fillRoundedRect(-7, -30 - bob, 14, 19, 4);
  g.fillStyle(skin, 1).fillCircle(0, -37 - bob, 7.5);
  g.fillStyle(hairCol, 1).fillEllipse(0, -42 - bob, 15, 7);
  if (inBreach) {
    g.fillStyle(0x7fdbff, 0.25).fillCircle(0, -37 - bob, 10.5);
    g.lineStyle(1.5, 0xe2e8f0, 0.85).strokeCircle(0, -37 - bob, 10.5);
  }
}

/** A colourful nebula and star field, painted once into a texture for the background. */
export function makeNebulaTexture(scene: Phaser.Scene, key: string, w: number, h: number) {
  if (scene.textures.exists(key)) return;
  const tex = scene.textures.createCanvas(key, w, h);
  if (!tex) return;
  const ctx = tex.getContext();
  ctx.fillStyle = '#03050c';
  ctx.fillRect(0, 0, w, h);
  const clouds: [number, number, number, string][] = [
    [w * 0.2, h * 0.25, w * 0.35, 'rgba(90, 50, 175, 0.28)'],
    [w * 0.75, h * 0.2, w * 0.3, 'rgba(25, 115, 165, 0.22)'],
    [w * 0.55, h * 0.6, w * 0.4, 'rgba(175, 50, 105, 0.14)'],
    [w * 0.1, h * 0.75, w * 0.3, 'rgba(35, 80, 180, 0.18)'],
  ];
  for (const [cx, cy, r, c] of clouds) {
    const grad = ctx.createRadialGradient(cx, cy, 0, cx, cy, r);
    grad.addColorStop(0, c);
    grad.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);
  }
  const tints = ['#ffffff', '#cfe3ff', '#ffe7c4', '#ffd0d0'];
  for (let i = 0; i < 950; i++) {
    ctx.globalAlpha = 0.2 + Math.random() * 0.8;
    ctx.fillStyle = tints[i % tints.length];
    const s = Math.random() < 0.95 ? 1 : 2;
    ctx.fillRect(Math.random() * w, Math.random() * h, s, s);
  }
  ctx.globalAlpha = 1;
  tex.refresh();
}

/** What's left of Earth: a scorched planet with glowing cracks and a hazy red atmosphere. */
export function makeEarthTexture(scene: Phaser.Scene, key: string, size: number) {
  if (scene.textures.exists(key)) return;
  const tex = scene.textures.createCanvas(key, size, size);
  if (!tex) return;
  const ctx = tex.getContext();
  const c = size / 2, r = size * 0.42;
  const glow = ctx.createRadialGradient(c, c, r * 0.9, c, c, r * 1.18);
  glow.addColorStop(0, 'rgba(255, 110, 50, 0.55)');
  glow.addColorStop(1, 'rgba(255, 60, 20, 0)');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, size, size);
  ctx.save();
  ctx.beginPath(); ctx.arc(c, c, r, 0, Math.PI * 2); ctx.clip();
  const body = ctx.createRadialGradient(c - r * 0.4, c - r * 0.4, r * 0.1, c, c, r);
  body.addColorStop(0, '#8a3a1c'); body.addColorStop(0.6, '#4a160b'); body.addColorStop(1, '#1c0604');
  ctx.fillStyle = body; ctx.fillRect(0, 0, size, size);
  ctx.fillStyle = 'rgba(25, 8, 4, 0.55)';
  for (let i = 0; i < 9; i++) {
    ctx.beginPath();
    ctx.ellipse(c + (Math.random() - 0.5) * r * 1.4, c + (Math.random() - 0.5) * r * 1.4, r * (0.15 + Math.random() * 0.25), r * (0.08 + Math.random() * 0.18), Math.random() * 3, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.strokeStyle = 'rgba(255, 140, 40, 0.7)'; ctx.lineWidth = size * 0.0025;
  for (let i = 0; i < 26; i++) {
    let x = c + (Math.random() - 0.5) * r * 1.6, y = c + (Math.random() - 0.5) * r * 1.6;
    ctx.beginPath(); ctx.moveTo(x, y);
    for (let k = 0; k < 5; k++) { x += (Math.random() - 0.5) * r * 0.2; y += (Math.random() - 0.5) * r * 0.2; ctx.lineTo(x, y); }
    ctx.stroke();
  }
  for (let i = 0; i < 40; i++) {
    ctx.fillStyle = `rgba(255, ${150 + Math.floor(Math.random() * 80)}, 60, ${0.4 + Math.random() * 0.5})`;
    ctx.beginPath(); ctx.arc(c + (Math.random() - 0.5) * r * 1.7, c + (Math.random() - 0.5) * r * 1.7, size * (0.002 + Math.random() * 0.006), 0, Math.PI * 2); ctx.fill();
  }
  const shadeGrad = ctx.createLinearGradient(c - r, c - r, c + r, c + r);
  shadeGrad.addColorStop(0.45, 'rgba(0,0,0,0)'); shadeGrad.addColorStop(1, 'rgba(0,0,0,0.7)');
  ctx.fillStyle = shadeGrad; ctx.fillRect(0, 0, size, size);
  ctx.restore();
  tex.refresh();
}
