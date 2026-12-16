/**
 * art.ts — the station's look, drawn in code (no image files needed).
 *
 * Every room type gets its own interior: solar panels, plant rows, water tanks and so on.
 * All of it is original artwork made from shapes, so it is free to use.
 * To swap in real pictures later: load an image in StationScene and draw it instead of calling
 * drawRoomInterior() for that room type.
 */
import Phaser from 'phaser';
import type { RoomTypeId } from '../sim';

type G = Phaser.GameObjects.Graphics;

/** Top of the drawable interior (below the name band) and the floor line. */
const TOP = 32;

/** A small round window looking out at space. */
function porthole(g: G, x: number, y: number, r: number) {
  g.fillStyle(0x8892a6, 1).fillCircle(x, y, r + 3);
  g.fillStyle(0x060a18, 1).fillCircle(x, y, r);
  g.fillStyle(0xffffff, 0.9).fillCircle(x - r * 0.4, y - r * 0.2, 1).fillCircle(x + r * 0.3, y + r * 0.35, 0.8);
  g.fillStyle(0x7fdbff, 0.25).fillCircle(x - r * 0.35, y - r * 0.35, r * 0.35);
}

function pipe(g: G, x1: number, y1: number, x2: number, y2: number, color = 0x6b7891) {
  g.lineStyle(4, color, 1).lineBetween(x1, y1, x2, y2);
  g.lineStyle(1, 0xffffff, 0.25).lineBetween(x1, y1 - 1, x2, y2 - 1);
}

function crate(g: G, x: number, y: number, w: number, h: number, color: number) {
  g.fillStyle(color, 1).fillRect(x, y, w, h);
  g.lineStyle(1.5, 0x000000, 0.35).strokeRect(x, y, w, h).lineBetween(x, y, x + w, y + h).lineBetween(x + w, y, x, y + h);
}

function screen(g: G, x: number, y: number, w: number, h: number, color = 0x4cc9f0) {
  g.fillStyle(0x1b2133, 1).fillRoundedRect(x - 2, y - 2, w + 4, h + 4, 3);
  g.fillStyle(color, 0.85).fillRect(x, y, w, h);
  g.lineStyle(1, 0xffffff, 0.5);
  for (let i = 1; i < 3; i++) g.lineBetween(x + 2, y + (h * i) / 3, x + w - 2 - i * 3, y + (h * i) / 3);
}

/** Draws the inside of a room (behind the crew). w, h = room size. */
export function drawRoomInterior(g: G, type: RoomTypeId, w: number, h: number) {
  const floor = h - 28;
  // Back wall panels and rivets, the same for every room
  g.fillStyle(0xffffff, 0.04);
  for (let x = 6; x < w - 6; x += 32) g.fillRect(x, TOP, 30, floor - TOP);
  g.fillStyle(0xffffff, 0.18);
  for (let x = 10; x < w - 6; x += 32) { g.fillCircle(x, TOP + 4, 1.2); g.fillCircle(x, floor - 4, 1.2); }
  // Floor grating
  g.fillStyle(0x2a3142, 1).fillRect(4, floor, w - 8, 6);
  g.fillStyle(0x000000, 0.3);
  for (let x = 6; x < w - 6; x += 6) g.fillRect(x, floor + 1, 2, 4);

  switch (type) {
    case 'command': {
      // Big viewport window and two consoles
      g.fillStyle(0x8892a6, 1).fillRoundedRect(w * 0.18 - 3, TOP + 2, w * 0.64 + 6, 34, 10);
      g.fillStyle(0x050a1a, 1).fillRoundedRect(w * 0.18, TOP + 5, w * 0.64, 28, 8);
      g.fillStyle(0xff6a2a, 0.8).fillCircle(w * 0.62, TOP + 34, 16); // burning Earth peeking in
      g.fillStyle(0xffffff, 1).fillCircle(w * 0.3, TOP + 12, 1).fillCircle(w * 0.45, TOP + 20, 1).fillCircle(w * 0.72, TOP + 11, 1);
      screen(g, 14, floor - 22, 26, 14, 0x80ed99);
      screen(g, w - 42, floor - 22, 26, 14, 0x4cc9f0);
      g.fillStyle(0x3a4257, 1).fillRect(10, floor - 8, 36, 8).fillRect(w - 46, floor - 8, 36, 8);
      break;
    }
    case 'solar': {
      // Wall of solar cells and a battery
      for (let r = 0; r < 2; r++) for (let c = 0; c < 4; c++) {
        const x = 12 + c * 26, y = TOP + 4 + r * 20;
        g.fillStyle(0x1d3d8f, 1).fillRect(x, y, 23, 17);
        g.lineStyle(1, 0x7fa8ff, 0.7).strokeRect(x, y, 23, 17).lineBetween(x + 11.5, y, x + 11.5, y + 17).lineBetween(x, y + 8.5, x + 23, y + 8.5);
      }
      g.fillStyle(0x3a4257, 1).fillRoundedRect(w - 34, TOP + 10, 22, 36, 4);
      g.fillStyle(0xffd23f, 1).fillRect(w - 30, TOP + 26, 14, 16);
      g.fillStyle(0xffd23f, 0.5).fillRect(w - 30, TOP + 16, 14, 8);
      break;
    }
    case 'lifesupport': {
      // Oxygen tanks with bubbles, and a fan
      for (let i = 0; i < 3; i++) {
        const x = 14 + i * 26;
        g.fillStyle(0xb8e7f5, 1).fillRoundedRect(x, TOP + 6, 18, 44, 9);
        g.fillStyle(0x4cc9f0, 0.9).fillRoundedRect(x + 3, TOP + 22, 12, 25, 6);
        g.fillStyle(0xffffff, 0.8).fillCircle(x + 8, TOP + 30, 2).fillCircle(x + 11, TOP + 38, 1.5);
      }
      pipe(g, 14, TOP + 4, w - 20, TOP + 4);
      g.fillStyle(0x3a4257, 1).fillCircle(w - 30, TOP + 30, 15);
      g.fillStyle(0x9fb3d9, 1);
      for (let i = 0; i < 4; i++) {
        const a = (i / 4) * Math.PI * 2;
        g.fillTriangle(w - 30, TOP + 30, w - 30 + Math.cos(a) * 13, TOP + 30 + Math.sin(a) * 13, w - 30 + Math.cos(a + 0.6) * 13, TOP + 30 + Math.sin(a + 0.6) * 13);
      }
      break;
    }
    case 'water': {
      // Big water tank with a level gauge and filters
      g.fillStyle(0x8892a6, 1).fillRoundedRect(12, TOP + 2, 54, 50, 12);
      g.fillStyle(0x0b1a3a, 1).fillRoundedRect(16, TOP + 6, 46, 42, 9);
      g.fillStyle(0x3d8bfd, 0.9).fillRoundedRect(16, TOP + 20, 46, 28, 9);
      g.fillStyle(0xffffff, 0.35).fillRect(20, TOP + 22, 38, 2);
      for (let i = 0; i < 3; i++) g.fillStyle(0x6b7891, 1).fillRoundedRect(80 + i * 16, TOP + 18, 11, 30, 4);
      pipe(g, 66, TOP + 14, w - 14, TOP + 14, 0x3d8bfd);
      break;
    }
    case 'hydro': {
      // Grow lights and rows of plants
      g.fillStyle(0xff4fd8, 0.18).fillRect(8, TOP + 2, w - 16, 52);
      g.fillStyle(0xff9be8, 1).fillRect(12, TOP + 2, w - 24, 3);
      for (let r = 0; r < 2; r++) {
        const y = TOP + 22 + r * 24;
        g.fillStyle(0x6b4a2a, 1).fillRect(12, y, w - 24, 6);
        for (let x = 18; x < w - 18; x += 14) {
          g.fillStyle(0x2e9e3a, 1).fillCircle(x, y - 5, 6);
          g.fillStyle(0x6bd968, 1).fillCircle(x - 2, y - 7, 3.5);
          if ((x + r * 7) % 28 === 4) g.fillStyle(0xff6b6b, 1).fillCircle(x + 3, y - 4, 2.5); // tomatoes!
        }
      }
      break;
    }
    case 'salvage': {
      // Outer hatch, a robot arm and a pile of space junk
      g.fillStyle(0x8892a6, 1).fillRoundedRect(w - 50, TOP + 2, 40, 46, 6);
      g.fillStyle(0x23293a, 1).fillRoundedRect(w - 46, TOP + 6, 32, 38, 4);
      g.lineStyle(3, 0xffd23f, 1);
      for (let i = 0; i < 4; i++) g.lineBetween(w - 46 + i * 9, TOP + 44, w - 40 + i * 9, TOP + 6);
      g.lineStyle(6, 0xff8c42, 1).lineBetween(20, TOP + 4, 46, TOP + 22).lineBetween(46, TOP + 22, 64, TOP + 12);
      g.fillStyle(0x3a4257, 1).fillCircle(46, TOP + 22, 5).fillCircle(20, TOP + 4, 5);
      crate(g, 16, floor - 20, 22, 20, 0x7a6a4a);
      g.fillStyle(0x9fa8b8, 1).fillTriangle(44, floor, 62, floor - 18, 76, floor).fillCircle(58, floor - 8, 6);
      break;
    }
    case 'refinery': {
      // Hydrogen and oxygen tanks with a glowing furnace
      g.fillStyle(0xe8eef8, 1).fillRoundedRect(12, TOP + 4, 26, 48, 12);
      g.fillStyle(0x7fdbff, 1).fillRoundedRect(44, TOP + 4, 26, 48, 12);
      g.fillStyle(0x23293a, 1);
      for (const [x, lbl] of [[25, 'H'], [57, 'O']] as [number, string][]) { g.fillCircle(x, TOP + 20, 7); void lbl; }
      g.fillStyle(0x3a4257, 1).fillRoundedRect(w - 56, TOP + 10, 44, 42, 6);
      g.fillStyle(0xff8c42, 1).fillRoundedRect(w - 48, TOP + 22, 28, 22, 4);
      g.fillStyle(0xffd23f, 1).fillTriangle(w - 42, TOP + 44, w - 34, TOP + 26, w - 26, TOP + 44);
      pipe(g, 38, TOP + 10, w - 56, TOP + 16);
      break;
    }
    case 'quarters': {
      // Bunk beds and a little porthole
      for (let i = 0; i < 2; i++) {
        const x = 12 + i * 58;
        g.fillStyle(0x4a3a5a, 1).fillRect(x, TOP + 4, 4, 52).fillRect(x + 48, TOP + 4, 4, 52);
        for (const y of [TOP + 18, TOP + 44]) {
          g.fillStyle(0x6b4a8a, 1).fillRect(x, y, 52, 7);
          g.fillStyle(0xe8eef8, 1).fillRoundedRect(x + 4, y - 5, 12, 6, 3);
          g.fillStyle(0xb388ff, 1).fillRect(x + 18, y - 3, 30, 4);
        }
      }
      porthole(g, w - 22, TOP + 22, 10);
      break;
    }
    case 'storage': {
      // Stacked crates and barrels
      crate(g, 12, floor - 24, 28, 24, 0x8a6d3a);
      crate(g, 42, floor - 24, 28, 24, 0x6d7a3a);
      crate(g, 26, floor - 46, 28, 22, 0x8a6d3a);
      for (let i = 0; i < 3; i++) {
        g.fillStyle(0x3d6b8a, 1).fillRoundedRect(84 + i * 18, floor - 30, 15, 30, 4);
        g.fillStyle(0x000000, 0.25).fillRect(84 + i * 18, floor - 20, 15, 2).fillRect(84 + i * 18, floor - 10, 15, 2);
      }
      break;
    }
    case 'lab': {
      // Screens, a microscope and coloured test tubes
      screen(g, 12, TOP + 6, 34, 22, 0xc792ea);
      screen(g, 52, TOP + 6, 34, 22, 0x4cc9f0);
      g.fillStyle(0xe8eef8, 1).fillRect(12, TOP + 40, 80, 4);
      const tubes = [0xff6b6b, 0x80ed99, 0xffd166, 0x4cc9f0];
      tubes.forEach((c, i) => {
        g.fillStyle(0xe8eef8, 0.6).fillRoundedRect(16 + i * 10, TOP + 26, 6, 14, 3);
        g.fillStyle(c, 1).fillRoundedRect(16 + i * 10, TOP + 33, 6, 7, 3);
      });
      g.fillStyle(0x3a4257, 1).fillRect(w - 40, TOP + 40, 20, 4).fillRect(w - 33, TOP + 14, 6, 26);
      g.fillStyle(0x9fb3d9, 1).fillRect(w - 38, TOP + 10, 12, 8);
      break;
    }
    case 'security': {
      // Shield emblem, weapon rack and a warning stripe
      g.fillStyle(0xff4d4d, 1);
      g.fillTriangle(w / 2 - 16, TOP + 6, w / 2 + 16, TOP + 6, w / 2, TOP + 44);
      g.fillStyle(0x8a1e2e, 1).fillTriangle(w / 2 - 10, TOP + 10, w / 2 + 10, TOP + 10, w / 2, TOP + 34);
      g.fillStyle(0x3a4257, 1).fillRect(12, TOP + 8, 30, 4).fillRect(12, TOP + 26, 30, 4);
      g.fillStyle(0x9fb3d9, 1);
      for (let i = 0; i < 3; i++) g.fillRect(16 + i * 9, TOP + 4, 3, 30);
      for (let x = 8; x < w - 8; x += 12) g.fillStyle(x % 24 === 8 ? 0xffd23f : 0x23293a, 1).fillRect(x, floor - 5, 12, 5);
      break;
    }
  }
}

/** A colourful nebula and star field, painted once into a texture for the background. */
export function makeNebulaTexture(scene: Phaser.Scene, key: string, w: number, h: number) {
  if (scene.textures.exists(key)) return;
  const tex = scene.textures.createCanvas(key, w, h);
  if (!tex) return;
  const ctx = tex.getContext();
  ctx.fillStyle = '#04060f';
  ctx.fillRect(0, 0, w, h);
  const clouds: [number, number, number, string][] = [
    [w * 0.2, h * 0.25, w * 0.35, 'rgba(110, 60, 200, 0.35)'],
    [w * 0.75, h * 0.2, w * 0.3, 'rgba(30, 140, 190, 0.28)'],
    [w * 0.55, h * 0.6, w * 0.4, 'rgba(200, 60, 120, 0.18)'],
    [w * 0.1, h * 0.75, w * 0.3, 'rgba(40, 90, 200, 0.22)'],
  ];
  for (const [x, y, r, c] of clouds) {
    const grad = ctx.createRadialGradient(x, y, 0, x, y, r);
    grad.addColorStop(0, c);
    grad.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);
  }
  const tints = ['#ffffff', '#cfe3ff', '#ffe7c4', '#ffd0d0'];
  for (let i = 0; i < 900; i++) {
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
  // Atmosphere glow
  const glow = ctx.createRadialGradient(c, c, r * 0.9, c, c, r * 1.18);
  glow.addColorStop(0, 'rgba(255, 110, 50, 0.55)');
  glow.addColorStop(1, 'rgba(255, 60, 20, 0)');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, size, size);
  // Planet body, lit from the top left
  ctx.save();
  ctx.beginPath(); ctx.arc(c, c, r, 0, Math.PI * 2); ctx.clip();
  const body = ctx.createRadialGradient(c - r * 0.4, c - r * 0.4, r * 0.1, c, c, r);
  body.addColorStop(0, '#8a3a1c'); body.addColorStop(0.6, '#4a160b'); body.addColorStop(1, '#1c0604');
  ctx.fillStyle = body; ctx.fillRect(0, 0, size, size);
  // Old continents, burnt dark
  ctx.fillStyle = 'rgba(25, 8, 4, 0.55)';
  for (let i = 0; i < 9; i++) {
    ctx.beginPath();
    ctx.ellipse(c + (Math.random() - 0.5) * r * 1.4, c + (Math.random() - 0.5) * r * 1.4, r * (0.15 + Math.random() * 0.25), r * (0.08 + Math.random() * 0.18), Math.random() * 3, 0, Math.PI * 2);
    ctx.fill();
  }
  // Glowing lava cracks and fires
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
  // Night side shadow
  const shade = ctx.createLinearGradient(c - r, c - r, c + r, c + r);
  shade.addColorStop(0.45, 'rgba(0,0,0,0)'); shade.addColorStop(1, 'rgba(0,0,0,0.7)');
  ctx.fillStyle = shade; ctx.fillRect(0, 0, size, size);
  ctx.restore();
  tex.refresh();
}
