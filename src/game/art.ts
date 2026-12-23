/**
 * art.ts — Haven-1 high-contrast 3D room palettes, procedural World3D wall/floor/ceiling
 * textures, exterior orbital hull, flat Canvas fallback, crew portrait mapping, and space backdrops.
 */
import Phaser from 'phaser';
import { GEAR_CATALOG, HAIR_COLORS, SKIN_TONES, roomAt } from '../sim';
import type { CrewMember, RoomTypeId, StationState } from '../sim';

type G = Phaser.GameObjects.Graphics;

/** Darken or lighten a 0xRRGGBB hex colour by factor `f`. */
export function shade(c: number, f: number): number {
  const r = Math.min(255, Math.max(0, Math.round(((c >> 16) & 255) * f)));
  const g = Math.min(255, Math.max(0, Math.round(((c >> 8) & 255) * f)));
  const b = Math.min(255, Math.max(0, Math.round((c & 255) * f)));
  return (r << 16) | (g << 8) | b;
}

const hex = (c: number) => `#${(c & 0xffffff).toString(16).padStart(6, '0')}`;
const shHex = (c: number, f: number) => hex(shade(c, f));

/**
 * High-contrast 12-room palette matching GRAPHICS-PROMPT.md item 13 & 14:
 * - Bright rooms with light panels: Life Support, Water Recycler, Lab, Hydroponics, Quarters, Workshop.
 * - Dark rooms: Command Deck, Security Post, Refinery, Salvage Bay, Storage, Solar Array.
 * Back wall is lightest, side walls darker (~0.72x), ceiling darkest (~0.42x), floor clearly distinct.
 */
export interface RoomPalette3D {
  wall: number;
  floor: number;
  trim: number;
  accent: number;
  bright: boolean;
}

export const ROOM_PALETTES: Record<RoomTypeId, RoomPalette3D> = {
  command:     { wall: 0x3a4f6b, floor: 0x25324a, trim: 0x182236, accent: 0x5fd4ff, bright: false },
  lifesupport: { wall: 0xe4ecec, floor: 0x9fb2b8, trim: 0x3c5058, accent: 0x2fb8b0, bright: true },
  security:    { wall: 0x3a3c46, floor: 0x1f2026, trim: 0x121318, accent: 0xff4a52, bright: false },
  water:       { wall: 0xbcd4e4, floor: 0x5f7f96, trim: 0x2a4256, accent: 0x38a0f0, bright: true },
  lab:         { wall: 0xdcd8e8, floor: 0x8a84a4, trim: 0x3b3654, accent: 0x9a7cf0, bright: true },
  hydro:       { wall: 0xe2ebdc, floor: 0x7f967a, trim: 0x33472f, accent: 0x58c858, bright: true },
  quarters:    { wall: 0xd9c7a6, floor: 0x8c6a48, trim: 0x4a3626, accent: 0xffc873, bright: true },
  workshop:    { wall: 0xe6d9c8, floor: 0x937c66, trim: 0x47382c, accent: 0xe8742c, bright: true },
  refinery:    { wall: 0x4a3a32, floor: 0x2b2422, trim: 0x1a1514, accent: 0xff8a3c, bright: false },
  salvage:     { wall: 0x4b5058, floor: 0x2c3036, trim: 0x181b1f, accent: 0xffb347, bright: false },
  storage:     { wall: 0x59604a, floor: 0x34382c, trim: 0x1e2119, accent: 0xd6e06a, bright: false },
  solar:       { wall: 0x4a4436, floor: 0x2d2920, trim: 0x1a1712, accent: 0xffd84a, bright: false },
  lift:        { wall: 0x243044, floor: 0x162030, trim: 0x0f1724, accent: 0x38bdf8, bright: false },
};

/** Rooms that currently have finished Part 1 straight-on 1280x720 back-wall art in public/art/rooms/. */
export const FINISHED_3D_ROOMS: ReadonlySet<RoomTypeId> = new Set<RoomTypeId>([
  'command', 'lifesupport', 'security',
]);

/**
 * Deterministic 1..14 index mapping each crew member to a full-body Nano Banana rig & portrait:
 * 01..08 = female Nano Banana rigs, 09..14 = 6 unique male Nano Banana rigs (diverse ages, builds & ethnicities).
 */
const MALE_NAME_LIST = ['Bo', 'Dev', 'Eli', 'Gus', 'Ivo', 'Jax', 'Leo', 'Nico', 'Rex', 'Sol', 'Uri', 'Zed'];
const FEMALE_NAME_LIST = ['Ada', 'Cass', 'Hana', 'Kira', 'Mira', 'Oona', 'Tess', 'Vera', 'Yuki'];

export function crewArtIndex(c: Pick<CrewMember, 'id' | 'name'>): number {
  const first = (c.name ?? '').split(' ')[0];
  const mIdx = MALE_NAME_LIST.indexOf(first);
  const fIdx = FEMALE_NAME_LIST.indexOf(first);
  if (mIdx >= 0) return 9 + ((mIdx + c.id) % 6); // 9..14
  if (fIdx >= 0) return 1 + ((fIdx + c.id) % 8); // 1..8
  return c.id % 2 === 1 ? (9 + (c.id % 6)) : (1 + (c.id % 8));
}

/** Per-character body height/build multiplier so crew visibly vary in stature. */
export function crewBodyScale(artIdx: number): number {
  switch (artIdx) {
    case 9:  return 1.03; // Older stocky Chief Engineer
    case 10: return 1.00; // Lean athletic Pilot
    case 11: return 1.01; // Muscular Botanist
    case 12: return 1.05; // Tall lanky Research Scientist
    case 13: return 1.07; // Broad powerhouse Security Chief
    case 14: return 0.86; // 11-year-old Boy Junior Mechanic
    default: return 0.97; // Female crew rigs
  }
}

/** Path to a crew member's portrait (for HTML Crew Cards, Roster & Escape Pods). */
export function crewPortraitUrl(c: Pick<CrewMember, 'id' | 'name'>): string {
  const n = String(crewArtIndex(c)).padStart(2, '0');
  return `./art/crew/portrait-crew-${n}.png`;
}

/** Creates a procedural canvas texture once (shared across all rooms of the same type for minimal draw calls). */
function makeCanvasTex(scene: Phaser.Scene, key: string, w: number, h: number, draw: (g: CanvasRenderingContext2D, w: number, h: number) => void) {
  if (scene.textures.exists(key)) return;
  const tex = scene.textures.createCanvas(key, w, h);
  if (!tex) return;
  const ctx = tex.getContext();
  draw(ctx, w, h);
  tex.refresh();
}

/**
 * Generates shared crisp, high-contrast World3D textures for every room type:
 * - Side wall (`w3d_side_<type>`): darker than back wall, crisp panel ribs & recessed airlock door with accent light.
 * - Floor (`w3d_floor_<type>`): clearly distinct deck color with sharp tile grid lines.
 * - Ceiling (`w3d_ceil_<type>`): darkest surface with structural ribs & bright white recessed LED panels.
 * - Placeholder flat back wall (`w3d_back_<type>`): clean straight-on paneled wall for non-finished rooms in Part 1.
 * - Equipment housing (`w3d_equip_<type>`): crisp high-contrast cabinet/console plating with accent trim.
 */
export function ensureRoom3DTextures(scene: Phaser.Scene) {
  const types = Object.keys(ROOM_PALETTES) as RoomTypeId[];
  for (const type of types) {
    const p = ROOM_PALETTES[type];

    // 1. Placeholder straight-on flat back wall (used for non-Part-1 rooms & fallback if image fails)
    makeCanvasTex(scene, `w3d_back_${type}`, 512, 256, (g, w, h) => {
      if (type === 'lift') {
        g.fillStyle = shHex(p.wall, 0.85);
        g.fillRect(0, 0, w, h);
        // Vertical lift track rails & safety rungs
        g.fillStyle = shHex(p.trim, 0.9);
        g.fillRect(w * 0.14, 0, w * 0.72, h);
        g.strokeStyle = shHex(p.wall, 1.25);
        g.lineWidth = 4;
        for (let y = 24; y < h; y += 36) {
          g.beginPath(); g.moveTo(w * 0.24, y); g.lineTo(w * 0.76, y); g.stroke();
        }
        g.fillStyle = hex(p.accent);
        g.fillRect(w * 0.21, 0, 8, h);
        g.fillRect(w * 0.79 - 8, 0, 8, h);
        g.fillStyle = '#ffffff';
        g.fillRect(w * 0.21 + 2, 0, 3, h);
        g.fillRect(w * 0.79 - 5, 0, 3, h);
        return;
      }
      // Main bright/dark back wall surface + darker lower dado band
      g.fillStyle = hex(p.wall);
      g.fillRect(0, 0, w, h);
      g.fillStyle = shHex(p.wall, 0.80);
      g.fillRect(0, Math.round(h * 0.67), w, h);
      // Clean vertical structural bulkhead panel seams (4 bays)
      g.strokeStyle = shHex(p.wall, 0.58);
      g.lineWidth = 3;
      const bay = w / 4;
      for (let i = 0; i < 4; i++) {
        g.strokeRect(i * bay + 1.5, 1.5, bay - 3, Math.round(h * 0.67) - 3);
      }
      // Horizontal accent stripe
      g.fillStyle = hex(p.accent);
      g.fillRect(0, Math.round(h * 0.65), w, 6);
      // Recessed upper viewport / technical panel frame
      g.fillStyle = hex(p.trim);
      g.fillRect(Math.round(w * 0.34), Math.round(h * 0.14), Math.round(w * 0.32), Math.round(h * 0.34));
      g.fillStyle = '#091126';
      g.fillRect(Math.round(w * 0.355), Math.round(h * 0.17), Math.round(w * 0.29), Math.round(h * 0.28));
      g.fillStyle = '#dbeafe';
      for (let s = 0; s < 18; s++) {
        g.fillRect(Math.round(w * 0.365) + (s * 41) % Math.round(w * 0.27), Math.round(h * 0.19) + (s * 23) % Math.round(h * 0.24), 2, 2);
      }
      // Two bright crisp wall indicator strips
      g.fillStyle = '#ffffff';
      g.fillRect(Math.round(w * 0.08), Math.round(h * 0.14), Math.round(w * 0.14), 5);
      g.fillRect(Math.round(w * 0.78), Math.round(h * 0.14), Math.round(w * 0.14), 5);
    });

    // 2. Side wall: visibly darker (~0.70x) than back wall so room depth pops immediately!
    makeCanvasTex(scene, `w3d_side_${type}`, 256, 256, (g, w, h) => {
      g.fillStyle = shHex(p.wall, 0.70);
      g.fillRect(0, 0, w, h);
      // Lower dado band matching back wall height
      g.fillStyle = shHex(p.wall, 0.56);
      g.fillRect(0, Math.round(h * 0.67), w, h);
      // Vertical structural bulkhead bays
      g.strokeStyle = shHex(p.wall, 0.40);
      g.lineWidth = 4;
      g.strokeRect(2, 2, 82, h - 4);
      g.strokeRect(172, 2, 82, h - 4);
      // Horizontal accent stripe
      g.fillStyle = shHex(p.accent, 0.85);
      g.fillRect(0, Math.round(h * 0.65), w, 5);
      // Recessed corridor bulkhead door in the center of the side wall
      g.fillStyle = hex(p.trim);
      g.fillRect(82, Math.round(h * 0.24), 92, Math.round(h * 0.76));
      g.fillStyle = shHex(p.trim, 1.55);
      g.fillRect(92, Math.round(h * 0.30), 72, Math.round(h * 0.70));
      // Center seam on double sliding airlock door
      g.strokeStyle = hex(p.trim);
      g.lineWidth = 3;
      g.beginPath(); g.moveTo(128, Math.round(h * 0.30)); g.lineTo(128, h); g.stroke();
      // Crisp glowing accent bar above door
      g.fillStyle = hex(p.accent);
      g.fillRect(94, Math.round(h * 0.26), 68, 5);
    });

    // 3. Floor: distinct deck material & crisp tile grid lines
    makeCanvasTex(scene, `w3d_floor_${type}`, 512, 256, (g, w, h) => {
      g.fillStyle = hex(p.floor);
      g.fillRect(0, 0, w, h);
      // Subtle alternating deck plate tone for crisp industrial texture
      g.fillStyle = shHex(p.floor, 0.92);
      for (let r = 0; r < 4; r++) {
        for (let c = 0; c < 8; c++) {
          if ((r + c) % 2 === 0) g.fillRect(c * 64, r * 64, 64, 64);
        }
      }
      g.strokeStyle = shHex(p.floor, 0.62);
      g.lineWidth = 3;
      for (let c = 0; c < 8; c++) {
        for (let r = 0; r < 4; r++) {
          g.strokeRect(c * 64 + 1.5, r * 64 + 1.5, 61, 61);
        }
      }
      // Subtle safety trim line near front corridor edge
      g.fillStyle = shHex(p.accent, 0.55);
      g.fillRect(0, h - 10, w, 4);
    });

    // 4. Ceiling: darkest surface (~0.40x) with sharp structural ribs and bright white recessed LED light bars
    makeCanvasTex(scene, `w3d_ceil_${type}`, 512, 256, (g, w, h) => {
      g.fillStyle = shHex(p.wall, 0.40);
      g.fillRect(0, 0, w, h);
      g.strokeStyle = shHex(p.wall, 0.22);
      g.lineWidth = 5;
      for (let c = 0; c < 4; c++) {
        g.strokeRect(c * 128 + 2.5, 2.5, 123, h - 5);
      }
      // Recessed light housings + bright white overhead panels
      for (const lx of [56, 296]) {
        g.fillStyle = hex(p.trim);
        g.fillRect(lx - 6, 102, 172, 42);
        g.fillStyle = '#ffffff';
        g.fillRect(lx, 108, 160, 30);
        g.fillStyle = hex(p.accent);
        g.fillRect(lx, 106, 160, 3);
      }
    });

    // 5. Contrasting equipment unit texture (stands out cleanly against both light and dark walls!)
    makeCanvasTex(scene, `w3d_equip_${type}`, 128, 128, (g, w, h) => {
      const bodyCol = p.bright ? shHex(p.trim, 1.35) : shHex(p.trim, 1.95);
      g.fillStyle = bodyCol;
      g.fillRect(0, 0, w, h);
      // Crisp beveled inset face
      g.fillStyle = p.bright ? shHex(p.trim, 1.1) : shHex(p.trim, 1.45);
      g.fillRect(10, 12, w - 20, h - 24);
      // Louver vent slits
      g.fillStyle = hex(p.trim);
      for (let vy = 22; vy <= 58; vy += 9) g.fillRect(20, vy, w - 40, 4);
      // Accent frame border & status lamp
      g.strokeStyle = hex(p.accent);
      g.lineWidth = 5;
      g.strokeRect(3, 3, w - 6, h - 6);
      g.fillStyle = hex(p.accent);
      g.fillRect(20, h - 28, 28, 8);
      g.fillStyle = '#ffffff';
      g.fillRect(56, h - 28, 12, 8);
    });
  }

  // Shared emissive display screen textures for the 3 Part 1 finished rooms (used with setLighting(false))
  makeCanvasTex(scene, 'w3d_screen_command', 256, 128, (g, w, h) => {
    g.fillStyle = '#071c2e';
    g.fillRect(0, 0, w, h);
    g.strokeStyle = '#5fd4ff';
    g.lineWidth = 4;
    g.strokeRect(3, 3, w - 6, h - 6);
    // Crisp orbital trajectory arcs + radar rings
    g.strokeStyle = '#38bdf8';
    g.lineWidth = 2.5;
    g.beginPath(); g.arc(w * 0.34, h * 0.52, 34, 0, Math.PI * 2); g.stroke();
    g.beginPath(); g.arc(w * 0.34, h * 0.52, 18, 0, Math.PI * 2); g.stroke();
    g.fillStyle = '#7fdbff';
    g.beginPath(); g.arc(w * 0.34, h * 0.52, 5, 0, Math.PI * 2); g.fill();
    // Clean telemetry bars on right
    for (let i = 0; i < 4; i++) {
      g.fillStyle = i === 1 ? '#ffe066' : '#5fd4ff';
      g.fillRect(w * 0.56, 22 + i * 23, (0.20 + (i % 3) * 0.08) * w, 11);
    }
  });

  makeCanvasTex(scene, 'w3d_screen_lifesupport', 256, 128, (g, w, h) => {
    g.fillStyle = '#072a2e';
    g.fillRect(0, 0, w, h);
    g.strokeStyle = '#2fb8b0';
    g.lineWidth = 4;
    g.strokeRect(3, 3, w - 6, h - 6);
    // Clean waveform & O2 level columns
    g.strokeStyle = '#5eead4';
    g.lineWidth = 3;
    g.beginPath();
    for (let x = 14; x < w * 0.58; x += 6) {
      const y = h * 0.5 + Math.sin(x * 0.09) * 20;
      if (x === 14) g.moveTo(x, y); else g.lineTo(x, y);
    }
    g.stroke();
    for (let i = 0; i < 3; i++) {
      g.fillStyle = '#99f6e4';
      const bh = 38 + i * 16;
      g.fillRect(w * 0.64 + i * 24, h - 18 - bh, 15, bh);
    }
  });

  makeCanvasTex(scene, 'w3d_screen_security', 256, 128, (g, w, h) => {
    g.fillStyle = '#26090c';
    g.fillRect(0, 0, w, h);
    g.strokeStyle = '#ff4a52';
    g.lineWidth = 4;
    g.strokeRect(3, 3, w - 6, h - 6);
    // Tactical perimeter crosshair & alert sectors
    g.strokeStyle = '#ff6b6b';
    g.lineWidth = 2.5;
    g.beginPath(); g.arc(w * 0.32, h * 0.5, 32, 0, Math.PI * 2); g.stroke();
    g.beginPath(); g.moveTo(w * 0.32 - 38, h * 0.5); g.lineTo(w * 0.32 + 38, h * 0.5); g.stroke();
    g.beginPath(); g.moveTo(w * 0.32, h * 0.5 - 38); g.lineTo(w * 0.32, h * 0.5 + 38); g.stroke();
    g.fillStyle = '#ff4a52';
    g.fillRect(w * 0.56, 22, w * 0.34, 16);
    g.fillStyle = '#facc15';
    g.fillRect(w * 0.56, 52, w * 0.24, 14);
    g.fillStyle = '#ef4444';
    g.fillRect(w * 0.56, 80, w * 0.30, 14);
  });

  // Crisp glowing O2 fluid column texture for Life Support cylinders
  makeCanvasTex(scene, 'w3d_o2_tank', 128, 256, (g, w, h) => {
    const grad = g.createLinearGradient(0, 0, w, 0);
    grad.addColorStop(0, '#0f766e');
    grad.addColorStop(0.35, '#2dd4bf');
    grad.addColorStop(0.55, '#ccfbf1');
    grad.addColorStop(0.85, '#14b8a6');
    grad.addColorStop(1, '#0f766e');
    g.fillStyle = grad;
    g.fillRect(0, 0, w, h);
    g.fillStyle = 'rgba(255,255,255,0.65)';
    for (let i = 0; i < 14; i++) {
      g.beginPath();
      g.arc(16 + (i * 37) % (w - 32), 20 + (i * 43) % (h - 40), 3 + (i % 3) * 2, 0, Math.PI * 2);
      g.fill();
    }
    // Horizontal containment rings
    g.fillStyle = '#263840';
    g.fillRect(0, 0, w, 18);
    g.fillRect(0, h - 18, w, 18);
    g.fillRect(0, Math.round(h * 0.5) - 4, w, 8);
  });
}

/**
 * Draws the outer orbital space-station hull silhouette hugging all built rooms:
 * heavy dark armored perimeter plates, antennas, solar fins, lift domes, and blinking beacons.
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
 * Simple flat room fallback used ONLY when WebGL is unavailable (Canvas renderer).
 */
export function drawFlatRoomFallback(g: G, type: RoomTypeId, w: number, h: number, powered: boolean) {
  const p = ROOM_PALETTES[type];
  const dim = powered ? 1 : 0.45;
  g.clear();
  g.fillStyle(shade(p.wall, dim), 1).fillRect(0, 0, w, h);
  g.fillStyle(shade(p.floor, dim), 1).fillRect(5, h - 22, w - 10, 17);
  g.fillStyle(shade(p.accent, dim), 1).fillRect(5, h * 0.64, w - 10, 4);
  g.lineStyle(5, shade(p.trim, dim), 1).strokeRect(2.5, 2.5, w - 5, h - 5);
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
