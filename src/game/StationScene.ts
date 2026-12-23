/**
 * StationScene.ts — Tight 2.5D cutaway orbital station renderer powered by Nano Banana
 * room illustrations and character sprites, with camera-driven 2.5D parallax shifting,
 * exterior orbital hull armor, Fallout Shelter-style glowing tap interactions, and smooth
 * DOM-pointer touch controls.
 */
import Phaser from 'phaser';
import {
  COMMAND_POS, GEAR_CATALOG, GRID_COLS, GRID_ROWS, HARVEST_COLLECT_BONUS, RESOURCE_INFO, ROOM_TYPES,
  canBuildAt, crewInRoom, crewMaxHp, harvestTarget, roomAt,
} from '../sim';
import type { CrewMember, Room, RoomTypeId, StationState } from '../sim';
import type { StationStore } from '../sync/store';
import { play } from '../ui/sfx';
import {
  computeRoomBox3D, crewArtIndex, crewBodyScale, drawCrewFallback, drawRoomAtmosphereOverlay,
  drawRoomFallbackCutaway, drawStationHull, makeEarthTexture, makeNebulaTexture,
} from './art';
import type { RoomBox3D } from './art';

/** Exact 16:9 room cutaway dimensions (zero-gap tight grid separated by dark steel girders!). */
export const ROOM_W = 240;
export const ROOM_H = 135;
const GAP = 0;
/** Space on the left for the docked orbital shuttle. */
const SHIP_SPACE = 215;

export const cellX = (col: number) => SHIP_SPACE + col * (ROOM_W + GAP);
export const cellY = (row: number) => row * (ROOM_H + GAP);

/** Rooms that currently have generated Nano Banana artwork in public/art/rooms/. */
const ROOM_ART_TYPES: RoomTypeId[] = [
  'command', 'solar', 'lifesupport', 'water', 'hydro', 'salvage', 'workshop',
  'refinery', 'quarters', 'storage', 'lab', 'security',
];

/** Things the scene asks the menus (ui.ts) to do. */
export interface SceneHooks {
  openRoom(roomId: number): void;
  openCrew(crewId: number): void;
  openShip(): void;
  buildAt(col: number, row: number): void;
  tapNothing(): void;
  openPods(): void;
}

interface RoomView {
  box: Phaser.GameObjects.Container;
  artImgs: Phaser.GameObjects.Image[];
  fallback: Phaser.GameObjects.Graphics;
  atmo: Phaser.GameObjects.Graphics;
  girder: Phaser.GameObjects.Graphics;
  glow: Phaser.GameObjects.Graphics;
  badge: Phaser.GameObjects.Container;
  badgeBg: Phaser.GameObjects.Graphics;
  badgeText: Phaser.GameObjects.Text;
  breach: Phaser.GameObjects.Container;
  breachBar: Phaser.GameObjects.Graphics;
  key: string;
  col: number;
  row: number;
  span: number;
  floorY: number;
  box3d: RoomBox3D;
}

interface CrewRig {
  root: Phaser.GameObjects.Container;
  armBack: Phaser.GameObjects.Image;
  legBack: Phaser.GameObjects.Image;
  legFront: Phaser.GameObjects.Image;
  torso: Phaser.GameObjects.Image;
  head: Phaser.GameObjects.Image;
  armFront: Phaser.GameObjects.Image;
  baseScale: number;
  shX: number;
  shY: number;
}

type ZeroGSurface = 'floor' | 'ceiling' | 'leftWall' | 'rightWall' | 'rail';

interface ZeroGAnchor {
  surface: ZeroGSurface;
  /** Relative horizontal fraction inside the recessed room box (0..1) */
  fx: number;
  /** Relative vertical fraction inside the recessed room box (0..1) */
  fy: number;
  /** Rest angle in degrees for rig.root (0=floor upright, 180=ceiling upside-down, ±88=walls, ±16=handrail) */
  angle: number;
}

interface CrewView {
  body: Phaser.GameObjects.Container;
  aura: Phaser.GameObjects.Graphics;
  clampFx: Phaser.GameObjects.Graphics;
  rig: CrewRig | null;
  fallback: Phaser.GameObjects.Graphics;
  gearFx: Phaser.GameObjects.Graphics;
  hpBar: Phaser.GameObjects.Graphics;
  name: Phaser.GameObjects.Text;
  lvlBadge: Phaser.GameObjects.Text;
  anchor: ZeroGAnchor;
  anchored: boolean;
  poseAngle: number;
  visCx: number;
  visCy: number;
  pauseUntil: number;
  floatPhase: number;
  facing: number;
  roomKey: string;
  artKey: string;
  artIdx: number;
  initialized: boolean;
  path: { x: number; y: number; vertical?: boolean }[];
}

/** Exact anatomical joint pivots (in 192x240 source pixels from feet) for each full-body Nano Banana rig. */
const RIG_PIVOTS: Record<number, { shX: number; shY: number; hipX: number; hipY: number; neckY: number }> = {
  9:  { shX: 25, shY: 160, hipX: 13, hipY: 90,  neckY: 178 }, // Stocky Black Chief Engineer
  10: { shX: 19, shY: 159, hipX: 11, hipY: 98,  neckY: 176 }, // Lean East Asian Pilot
  11: { shX: 23, shY: 161, hipX: 13, hipY: 96,  neckY: 179 }, // Muscular Latino Botanist
  12: { shX: 19, shY: 164, hipX: 11, hipY: 100, neckY: 181 }, // Tall Lanky South Asian Scientist
  13: { shX: 28, shY: 161, hipX: 15, hipY: 93,  neckY: 180 }, // Powerhouse Middle Eastern Heavy
  14: { shX: 20, shY: 147, hipX: 11, hipY: 88,  neckY: 163 }, // 11yo Boy Junior Mechanic
};
const DEFAULT_RIG_PIVOT = { shX: 20, shY: 149, hipX: 12, hipY: 87, neckY: 165 };

export class StationScene extends Phaser.Scene {
  private store!: StationStore;
  private hooks!: SceneHooks;
  private dpr = 1;

  private rooms = new Map<number, RoomView>();
  private crew = new Map<number, CrewView>();
  private hull!: Phaser.GameObjects.Graphics;
  private dragHighlight!: Phaser.GameObjects.Graphics;
  private laserFx!: Phaser.GameObjects.Graphics;
  private ghosts: Phaser.GameObjects.Container[] = [];
  private ship!: Phaser.GameObjects.Container;
  private shipAway!: Phaser.GameObjects.Text;
  private stars: { obj: Phaser.GameObjects.Arc; speed: number }[] = [];
  private buildType: RoomTypeId | null = null;
  private lastBoarderHp: number | null = null;
  private podViews = new Map<number, Phaser.GameObjects.Container>();
  private boarderView: { box: Phaser.GameObjects.Container; bar: Phaser.GameObjects.Graphics; figs: Phaser.GameObjects.Container[]; key: string } | null = null;

  // touch handling
  private downAt: { x: number; y: number; scrollX: number; scrollY: number } | null = null;
  private moved = false;
  private dragCrew: { id: number; view: CrewView } | null = null;
  private hoverCell: { col: number; row: number } | null = null;

  constructor() {
    super('station');
  }

  init(data: { store: StationStore; hooks: SceneHooks; dpr: number }) {
    this.store = data.store;
    this.hooks = data.hooks;
    this.dpr = data.dpr;
  }

  /** Load all Nano Banana rooms & transparent crew sprites (missing files fall back gracefully!). */
  preload() {
    // Suppress loud errors for the 2 rooms waiting on Nano Banana's next quota window
    this.load.on('loaderror', () => { /* fallback renderer handles missing art cleanly */ });
    for (const type of ROOM_ART_TYPES) {
      this.load.image(`room_${type}`, `./art/rooms/${type}.jpg`);
    }
    for (let i = 1; i <= 14; i++) {
      const n = String(i).padStart(2, '0');
      this.load.spritesheet(`rig_${n}`, `./art/crew/rig-${n}.png`, { frameWidth: 128, frameHeight: 128 });
    }
  }

  create() {
    this.cameras.main.setBackgroundColor('#03050c');
    this.drawBackdrop();
    this.hull = this.add.graphics().setDepth(2);
    this.dragHighlight = this.add.graphics().setDepth(16);
    this.laserFx = this.add.graphics().setDepth(17);
    this.ship = this.makeShip();
    this.shipAway = this.add.text(92, cellY(COMMAND_POS.row) + ROOM_H / 2, '', {
      fontFamily: 'system-ui, sans-serif', fontSize: '13px', color: '#9fb3d9', align: 'center',
    }).setOrigin(0.5).setDepth(4);

    this.setupInput();
    this.store.onChange(() => this.sync());
    this.sync();
    this.fitCamera();
    this.scale.on('resize', () => this.fitCamera());
  }

  private hasValidTexture(key: string): boolean {
    if (!this.textures.exists(key)) return false;
    const tex = this.textures.get(key);
    return tex.key !== '__MISSING' && tex.getSourceImage() !== null;
  }

  // -------------------------------------------------------------------------
  // Background: deep space nebula, drifting stars, and ruined Earth
  // -------------------------------------------------------------------------

  private drawBackdrop() {
    const w = 3000, h = 2000;
    makeNebulaTexture(this, 'nebula', 1500, 1000);
    this.add.image(-400, -300, 'nebula').setOrigin(0).setScale(2.4).setScrollFactor(0.04).setDepth(-12);
    for (let i = 0; i < 130; i++) {
      const s = this.add.circle(Math.random() * w, Math.random() * h, Math.random() < 0.9 ? 1.2 : 2.1, 0xffffff, 0.3 + Math.random() * 0.7);
      s.setScrollFactor(0.05).setDepth(-10);
      this.stars.push({ obj: s, speed: 0.4 + Math.random() * 1.8 });
    }
    makeEarthTexture(this, 'earth', 1024);
    const earth = this.add.image(1020, 1480, 'earth').setScale(1.3).setScrollFactor(0.14).setDepth(-5);
    this.tweens.add({ targets: earth, angle: 360, duration: 600_000, repeat: -1 });
  }

  /** The docked orbital cargo shuttle (clickable to launch missions!). */
  private makeShip(): Phaser.GameObjects.Container {
    const y = cellY(COMMAND_POS.row) + ROOM_H / 2;
    const g = this.add.graphics();
    // Armored docking umbilical collar connecting flush to the station hull
    g.fillStyle(0x334155, 1).fillRect(52, -13, SHIP_SPACE - 150, 26);
    g.lineStyle(2, 0x64748b, 0.8).lineBetween(52, -13, SHIP_SPACE - 98, -13).lineBetween(52, 13, SHIP_SPACE - 98, 13);
    g.fillStyle(0x1e293b, 1).fillRect(88, -16, 14, 32);
    // Wings with warning stripes
    g.fillStyle(0x475569, 1).fillTriangle(-52, -22, -90, -56, -8, -22).fillTriangle(-52, 22, -90, 56, -8, 22);
    g.lineStyle(3, 0xf97316, 0.95).lineBetween(-55, -28, -75, -45).lineBetween(-55, 28, -75, 45);
    // Main riveted hull
    g.fillStyle(0xcbd5e1, 1).fillRoundedRect(-74, -24, 130, 48, 20);
    g.fillStyle(0x94a3b8, 1).fillRoundedRect(-74, 2, 130, 22, { tl: 0, tr: 0, bl: 20, br: 20 });
    g.lineStyle(2, 0x1e293b, 0.95).strokeRoundedRect(-74, -24, 130, 48, 20);
    g.fillStyle(0xf97316, 1).fillRect(-52, -4, 70, 6);
    g.lineStyle(1.2, 0x334155, 0.85).lineBetween(-44, -24, -44, 24).lineBetween(-4, -24, -4, 24);
    // Cockpit canopy
    g.fillStyle(0x0f172a, 1).fillRoundedRect(18, -14, 32, 28, 10);
    g.fillStyle(0x38bdf8, 0.88).fillRoundedRect(24, -10, 22, 18, 7);
    g.fillStyle(0xffffff, 0.55).fillRoundedRect(32, -8, 10, 5, 2);
    g.fillStyle(0x7fdbff, 0.85).fillCircle(-30, -11, 3).fillCircle(-18, -11, 3).fillCircle(-6, -11, 3);
    g.fillStyle(0x1e293b, 1).fillRoundedRect(-82, -14, 12, 28, 4);
    const label = this.add.text(-12, 34, '🚀 SHIP', {
      fontFamily: 'Chakra Petch, system-ui, sans-serif', fontSize: '11px', fontStyle: 'bold', color: '#7fdbff', stroke: '#05070f', strokeThickness: 3,
    }).setOrigin(0.5, 0);
    const flame = this.add.triangle(-82, 0, 0, -10, -32, 0, 0, 10, 0xffd23f, 0.92);
    this.tweens.add({ targets: flame, scaleX: 0.65, alpha: 0.55, duration: 110, yoyo: true, repeat: -1 });
    return this.add.container(105, y, [flame, g, label]).setDepth(4);
  }

  // -------------------------------------------------------------------------
  // Keep the drawing in step with the game state
  // -------------------------------------------------------------------------

  private sync() {
    const s = this.store.state;
    const alive = new Set<number>();
    for (const room of s.rooms) {
      alive.add(room.id);
      let v = this.rooms.get(room.id);
      const key = `${room.type}@${room.col},${room.row}x${room.width ?? 1}`;
      if (v && v.key !== key) { v.box.destroy(); this.rooms.delete(room.id); v = undefined; }
      if (!v) { v = this.makeRoom(room, key); this.rooms.set(room.id, v); }
      this.updateRoomStatic(v, room, s);
    }
    for (const [id, v] of this.rooms) if (!alive.has(id)) { v.box.destroy(); this.rooms.delete(id); }
    this.syncCrew(s);
    this.drawGhosts();
    this.syncBoarders(s);
    this.syncPods(s);
    const m = s.mission;
    this.ship.setVisible(!m);
    this.shipAway.setText(m ? `🚀 Ship away\n${Math.ceil(m.remaining)}s left` : '');
  }

  private makeRoom(room: Room, key: string): RoomView {
    const span = room.width ?? 1;
    const totalW = ROOM_W * span;
    const texKey = `room_${room.type}`;
    const hasArt = room.type !== 'lift' && this.hasValidTexture(texKey);
    const fallback = this.add.graphics();
    const artImgs: Phaser.GameObjects.Image[] = [];
    if (hasArt) {
      // One seamless 16:9 Nano Banana bay per width unit (alternating flipX on bay 2 for wide panoramic flow!)
      for (let i = 0; i < span; i++) {
        const img = this.add.image(i * ROOM_W + ROOM_W / 2, ROOM_H / 2, texKey)
          .setDisplaySize(ROOM_W * 1.12, ROOM_H * 1.12);
        if (i % 2 === 1) img.setFlipX(true);
        artImgs.push(img);
      }
    }
    const atmo = this.add.graphics();
    const girder = this.add.graphics();
    const glow = this.add.graphics();

    // Sleek floating collectible badge centered across the entire 1x/2x/3x chamber!
    const badgeBg = this.add.graphics();
    const badgeText = this.add.text(0, 0, '', {
      fontFamily: 'Chakra Petch, system-ui, sans-serif', fontSize: '13px', fontStyle: 'bold', color: '#05070f',
    }).setOrigin(0.5);
    const badge = this.add.container(totalW / 2, 38, [badgeBg, badgeText]).setVisible(false);

    // Hull breach overlay covering the whole 1x/2x/3x chamber
    const flash = this.add.rectangle(totalW / 2, ROOM_H / 2, totalW, ROOM_H, 0xff2a2a, 0.34);
    this.tweens.add({ targets: flash, alpha: 0.08, duration: 520, yoyo: true, repeat: -1 });
    const crack = this.add.graphics();
    crack.lineStyle(3, 0x000000, 0.9);
    const cx = totalW * 0.58, cy = ROOM_H * 0.46;
    for (let i = 0; i < 7; i++) {
      const a = (i / 7) * Math.PI * 2 + 0.3;
      crack.lineBetween(cx, cy, cx + Math.cos(a) * (18 + (i % 3) * 10), cy + Math.sin(a) * (14 + (i % 2) * 8));
    }
    crack.fillStyle(0x000000, 1).fillCircle(cx, cy, 6);
    const warn = this.add.text(totalW / 2, 24, '⚠ BREACH\ntap to patch', {
      fontFamily: 'Chakra Petch, system-ui, sans-serif', fontSize: '13px', fontStyle: 'bold', color: '#ffffff', align: 'center',
      stroke: '#000000', strokeThickness: 4,
    }).setOrigin(0.5, 0);
    const breachBar = this.add.graphics();
    const breach = this.add.container(cellX(room.col), cellY(room.row), [flash, crack, warn, breachBar]).setVisible(false).setDepth(13);

    const children: Phaser.GameObjects.GameObject[] = artImgs.length > 0
      ? [...artImgs, atmo, girder, glow, badge]
      : [fallback, atmo, girder, glow, badge];
    const box = this.add.container(cellX(room.col), cellY(room.row), children).setDepth(5);
    box.once('destroy', () => breach.destroy());
    box.setScale(0.82).setAlpha(0);
    this.tweens.add({ targets: box, scale: 1, alpha: 1, duration: 220, ease: 'Back.Out' });

    return {
      box, artImgs, fallback, atmo, girder, glow, badge, badgeBg, badgeText,
      breach, breachBar, key, col: room.col, row: room.row, span,
      floorY: cellY(room.row) + ROOM_H - 18,
      box3d: computeRoomBox3D(totalW, ROOM_H, 0, 0),
    };
  }

  private isRoomCollectable(room: Room): boolean {
    if (room.type === 'workshop' && room.craft && room.craft.remaining <= 0) return true;
    return !!(ROOM_TYPES[room.type].makes && room.harvestReady);
  }

  private updateRoomStatic(v: RoomView, room: Room, s: StationState) {
    const def = ROOM_TYPES[room.type];
    const span = room.width ?? 1;
    const totalW = ROOM_W * span;
    const isLift = room.type === 'lift';
    const liftAbove = isLift && roomAt(s, room.col, room.row - 1)?.type === 'lift';
    const liftBelow = isLift && roomAt(s, room.col, room.row + 1)?.type === 'lift';

    // Heavy dark structural steel cutaway girders spanning the full 1x / 2x / 3x width!
    const g = v.girder;
    g.clear();
    if (!liftAbove) {
      g.fillStyle(0x090d17, 1).fillRect(0, 0, totalW, 5);
      g.lineStyle(1.4, def.color, 0.72).lineBetween(4, 4.5, totalW - 4, 4.5);
    }
    if (!liftBelow) {
      g.fillStyle(0x090d17, 1).fillRect(0, ROOM_H - 6, totalW, 6);
      g.lineStyle(1, 0x334155, 0.65).lineBetween(0, ROOM_H - 6, totalW, ROOM_H - 6);
    }
    // Outer vertical blast bulkheads
    g.fillStyle(0x090d17, 1).fillRect(0, 0, 5, ROOM_H).fillRect(totalW - 5, 0, 5, ROOM_H);
    g.lineStyle(1, 0x334155, 0.65).lineBetween(5, 5, 5, ROOM_H - 6).lineBetween(totalW - 5, 5, totalW - 5, ROOM_H - 6);

    // Sleek open arched steel structural ribs between merged bays (no dividing walls!)
    for (let i = 1; i < span; i++) {
      const rx = i * ROOM_W;
      g.fillStyle(0x090d17, 0.78).fillRect(rx - 3, 5, 6, 18);
      g.lineStyle(1.5, 0x475569, 0.55).lineBetween(rx, 5, rx, 24);
      g.fillStyle(0x090d17, 0.45).fillRect(rx - 2, ROOM_H - 14, 4, 8);
    }

    // Subtle colored theme pip + merged width badge + level stars tucked into bottom girder
    if (!isLift) {
      g.fillStyle(def.color, 0.85).fillRect(8, ROOM_H - 4, 22, 2.5);
      for (let i = 0; i < room.level; i++) {
        g.fillStyle(0xfacc15, 0.95).fillCircle(totalW - 11 - i * 9, ROOM_H - 3.5, 2.3);
      }
    }

    // Ultra-clean slim harvest / craft progress line tucked inside the bottom steel girder!
    if (def.makes && def.harvestBatch > 0) {
      const pct = Math.min(1, room.harvest / Math.max(1, harvestTarget(room.type, room.level, span)));
      g.fillStyle(0x1e293b, 0.9).fillRect(36, ROOM_H - 4, totalW - 76, 2.5);
      g.fillStyle(room.harvestReady ? def.glowColor : def.color, 0.95).fillRect(36, ROOM_H - 4, (totalW - 76) * pct, 2.5);
    } else if (room.type === 'workshop' && room.craft) {
      const pct = Math.min(1, 1 - room.craft.remaining / Math.max(1, room.craft.duration));
      g.fillStyle(0x1e293b, 0.9).fillRect(36, ROOM_H - 4, totalW - 76, 2.5);
      g.fillStyle(0x2dd4bf, 0.95).fillRect(36, ROOM_H - 4, (totalW - 76) * pct, 2.5);
    }

    // Glowing Ready-to-Collect orb badge
    const collectable = this.isRoomCollectable(room);
    v.badge.setVisible(collectable && !room.breach);
    if (collectable) {
      let text = '';
      if (room.type === 'workshop' && room.craft) {
        const bp = GEAR_CATALOG[room.craft.kind];
        text = `${bp?.icon ?? '🛠'} READY`;
      } else if (def.makes) {
        const amt = Math.max(1, Math.round(room.harvest * HARVEST_COLLECT_BONUS));
        text = `${RESOURCE_INFO[def.makes].icon} +${amt}`;
      }
      v.badgeText.setText(text);
      const bw = Math.max(58, v.badgeText.width + 18);
      v.badgeBg.clear();
      v.badgeBg.fillStyle(def.glowColor, 0.96).fillRoundedRect(-bw / 2, -12, bw, 24, 12);
      v.badgeBg.lineStyle(2, 0xffffff, 0.95).strokeRoundedRect(-bw / 2, -12, bw, 24, 12);
    }

    // Breach overlay
    v.breach.setVisible(!!room.breach);
    v.breachBar.clear();
    if (room.breach) {
      const p = 1 - room.breach.hp / room.breach.maxHp;
      v.breachBar.fillStyle(0x000000, 0.7).fillRect(26, ROOM_H - 28, totalW - 52, 7);
      v.breachBar.fillStyle(0x4ade80, 1).fillRect(26, ROOM_H - 28, (totalW - 52) * p, 7);
    }
  }

  private updateRooms3D(timeSec: number) {
    const s = this.store.state;
    const cam = this.cameras.main;
    const camX = cam.scrollX + cam.width * 0.5;
    const camY = cam.scrollY + cam.height * 0.5;

    drawStationHull(this.hull, s, cellX, cellY, ROOM_W, ROOM_H, timeSec);

    for (const room of s.rooms) {
      const v = this.rooms.get(room.id);
      if (!v) continue;
      const def = ROOM_TYPES[room.type];
      const span = room.width ?? 1;
      const totalW = ROOM_W * span;
      const rcx = cellX(room.col) + totalW * 0.5;
      const rcy = cellY(room.row) + ROOM_H * 0.5;
      const ox = Phaser.Math.Clamp((rcx - camX) / 340, -1.25, 1.25);
      const oy = Phaser.Math.Clamp((rcy - camY) / 240, -1.15, 1.15);
      const box = computeRoomBox3D(totalW, ROOM_H, ox, oy);
      v.box3d = box;
      v.floorY = cellY(room.row) + box.by1 - 2;

      const workers = crewInRoom(s, room.id).filter((c) => c.health > 0);
      const powered = !(def.power > 0 && s.resources.power <= 0);
      const active = powered && !room.breach && s.boarders?.roomId !== room.id && (
        workers.length > 0 || room.type === 'command' || room.type === 'quarters' || room.type === 'storage' || room.type === 'lift'
      );

      const hasLeftNeighbor = !!roomAt(s, room.col - 1, room.row);
      const hasRightNeighbor = !!roomAt(s, room.col + span, room.row);

      if (v.artImgs.length > 0) {
        const bw = box.bx1 - box.bx0;
        const bh = box.by1 - box.by0;
        const bayW = bw / span;
        for (let i = 0; i < v.artImgs.length; i++) {
          const img = v.artImgs[i];
          const texW = img.width;
          const texH = img.height;
          const cropW = texW / 1.14;
          const cropH = texH / 1.14;
          const maxShiftX = (texW - cropW) * 0.48;
          const maxShiftY = (texH - cropH) * 0.48;
          const bayOx = Phaser.Math.Clamp(((cellX(room.col + i) + ROOM_W * 0.5) - camX) / 340, -1.25, 1.25);
          const cx = (texW - cropW) * 0.5 + (img.flipX ? -bayOx : bayOx) * maxShiftX;
          const cy = (texH - cropH) * 0.5 + oy * maxShiftY;
          // Fit each bay cleanly inside the recessed 3D back wall aperture with extra depth parallax!
          img.setCrop(cx, cy, cropW, cropH);
          img.setDisplaySize(bayW * 1.14 + 4, bh * 1.14 + 4);
          img.setPosition(box.bx0 + (i + 0.5) * bayW, box.by0 + bh * 0.5);
          img.setAlpha(powered ? 1 : 0.45);
        }
      } else {
        drawRoomFallbackCutaway(v.fallback, room.type, room.level, box, false, false, timeSec, powered, active);
      }

      drawRoomAtmosphereOverlay(v.atmo, room.type, box, timeSec, active, powered, hasLeftNeighbor, hasRightNeighbor, span);

      // Sleek pulsating colored glow border wrapping the full 1x / 2x / 3x chamber!
      v.glow.clear();
      const collectable = this.isRoomCollectable(room) && !room.breach;
      if (collectable) {
        const pulse = 0.5 + 0.5 * Math.sin(timeSec * 5.0 + room.id);
        v.glow.lineStyle(7, def.glowColor, 0.16 + 0.24 * pulse).strokeRect(1, 1, totalW - 2, ROOM_H - 2);
        v.glow.lineStyle(3, def.glowColor, 0.72 + 0.28 * pulse).strokeRect(2, 2, totalW - 4, ROOM_H - 4);
        v.glow.lineStyle(1.2, 0xffffff, 0.4 + 0.45 * pulse).strokeRect(4, 4, totalW - 8, ROOM_H - 8);
        v.badge.setY(34 + Math.sin(timeSec * 4.4 + room.id) * 3.5);
        v.badge.setScale(0.96 + 0.08 * pulse);
      }
    }
  }

  // -------------------------------------------------------------------------
  // Floating particles & juicy feedback on collect / level-up / combat
  // -------------------------------------------------------------------------

  spawnBurst(wx: number, wy: number, text: string, colorHex: number) {
    const css = `#${colorHex.toString(16).padStart(6, '0')}`;
    const txt = this.add.text(wx, wy, text, {
      fontFamily: 'Chakra Petch, system-ui, sans-serif', fontSize: '18px', fontStyle: 'bold', color: css,
      stroke: '#05070f', strokeThickness: 5,
    }).setOrigin(0.5).setDepth(30);
    this.tweens.add({
      targets: txt, y: wy - 56, alpha: 0, scale: 1.25, duration: 950, ease: 'Cubic.Out',
      onComplete: () => txt.destroy(),
    });
    for (let i = 0; i < 10; i++) {
      const a = (i / 10) * Math.PI * 2 + Math.random() * 0.4;
      const dist = 24 + Math.random() * 34;
      const dot = this.add.circle(wx, wy, 2.5 + Math.random() * 2.5, colorHex, 0.95).setDepth(29);
      this.tweens.add({
        targets: dot, x: wx + Math.cos(a) * dist, y: wy + Math.sin(a) * dist - 12, alpha: 0, scale: 0.2,
        duration: 500 + Math.random() * 200, ease: 'Quad.Out', onComplete: () => dot.destroy(),
      });
    }
  }

  // -------------------------------------------------------------------------
  // Boarders (pirates and aliens)
  // -------------------------------------------------------------------------

  private syncBoarders(s: StationState) {
    const b = s.boarders;
    const room = b ? s.rooms.find((r) => r.id === b.roomId) : undefined;
    const key = b && room ? `${b.kind}/${b.count}/${room.id}` : '';
    if (this.boarderView && this.boarderView.key !== key) {
      this.boarderView.box.destroy();
      this.boarderView = null;
    }
    if (!b || !room) { this.lastBoarderHp = null; return; }
    if (!this.boarderView) {
      const totalW = ROOM_W * (room.width ?? 1);
      const figs: Phaser.GameObjects.Container[] = [];
      const outline = this.add.graphics();
      outline.lineStyle(4, 0xff2a2a, 1).strokeRect(1, 1, totalW - 2, ROOM_H - 2);
      this.tweens.add({ targets: outline, alpha: 0.2, duration: 380, yoyo: true, repeat: -1 });
      const label = this.add.text(totalW / 2, -26, b.kind === 'pirates' ? '⚔ PIRATES' : '👾 ALIENS', {
        fontFamily: 'Chakra Petch, system-ui, sans-serif', fontSize: '13px', fontStyle: 'bold', color: '#ff6b6b', stroke: '#000000', strokeThickness: 4,
      }).setOrigin(0.5);
      const bar = this.add.graphics();
      for (let i = 0; i < b.count; i++) {
        const g = this.add.graphics();
        if (b.kind === 'pirates') {
          g.fillStyle(0x2a0f0f, 1).fillRoundedRect(-6, -12, 5, 12, 2).fillRoundedRect(1, -12, 5, 12, 2);
          g.fillStyle(0x991b1b, 1).fillRoundedRect(-9, -32, 18, 21, 4);
          g.fillStyle(0x475569, 1).fillRoundedRect(-8, -30, 16, 8, 2);
          g.fillStyle(0x1f2937, 1).fillCircle(0, -40, 8.5);
          g.fillStyle(0xff2a2a, 1).fillRect(-5, -42, 10, 3.2);
          g.lineStyle(2.5, 0xf97316, 1).lineBetween(-8, -22, -16, -30);
        } else {
          g.fillStyle(0x581c87, 1).fillEllipse(0, -20, 24, 34);
          g.fillStyle(0x7e22ce, 1).fillTriangle(-11, -6, -18, 2, -7, 0).fillTriangle(11, -6, 18, 2, 7, 0);
          g.fillStyle(0x38bdf8, 1).fillCircle(-5, -26, 2.5).fillCircle(5, -26, 2.5).fillCircle(-3, -21, 1.8).fillCircle(3, -21, 1.8);
        }
        const fig = this.add.container(totalW * (0.28 + 0.46 * (i / Math.max(1, b.count - 1))), ROOM_H - 12, [g]);
        this.tweens.add({ targets: fig, y: ROOM_H - 18, duration: 240 + i * 40, yoyo: true, repeat: -1, ease: 'Sine.easeInOut' });
        figs.push(fig);
      }
      const box = this.add.container(cellX(room.col), cellY(room.row), [outline, ...figs, bar, label]).setDepth(14);
      this.boarderView = { box, bar, figs, key };
    }
    const totalW = ROOM_W * (room.width ?? 1);
    const p = Math.max(0, b.hp / b.maxHp);
    if (this.lastBoarderHp !== null && b.hp < this.lastBoarderHp) {
      play('fight');
      this.flashLaser(room);
      for (const f of this.boarderView.figs) this.tweens.add({ targets: f, x: f.x + 5, duration: 55, yoyo: true });
    }
    this.lastBoarderHp = b.hp;
    this.boarderView.bar.clear();
    this.boarderView.bar.fillStyle(0x000000, 0.72).fillRect(14, -14, totalW - 28, 7);
    this.boarderView.bar.fillStyle(0xff4d4d, 1).fillRect(14, -14, (totalW - 28) * p, 7);
  }

  private flashLaser(room: Room) {
    const x0 = cellX(room.col) + 30 + Math.random() * 60;
    const y0 = cellY(room.row) + ROOM_H - 38;
    const x1 = cellX(room.col) + ROOM_W - 35 - Math.random() * 60;
    const y1 = cellY(room.row) + ROOM_H - 38 + (Math.random() - 0.5) * 14;
    this.laserFx.clear();
    this.laserFx.lineStyle(3, 0x38bdf8, 0.95).lineBetween(x0, y0, x1, y1);
    this.laserFx.fillStyle(0xffffff, 1).fillCircle(x1, y1, 5);
    this.time.delayedCall(90, () => this.laserFx.clear());
  }

  /** Escape pods floating above the station with a blinking beacon. */
  private syncPods(s: StationState) {
    const alive = new Set(s.pods.map((p) => p.id));
    for (const [id, v] of this.podViews) if (!alive.has(id)) {
      this.tweens.add({ targets: v, alpha: 0, x: v.x + 220, duration: 800, onComplete: () => v.destroy() });
      this.podViews.delete(id);
    }
    const top = Math.min(...s.rooms.map((r) => r.row));
    s.pods.forEach((p, i) => {
      if (this.podViews.has(p.id)) return;
      const g = this.add.graphics();
      g.fillStyle(0xe2e8f0, 1).fillEllipse(0, 0, 50, 30);
      g.lineStyle(1.5, 0x475569, 0.85).strokeEllipse(0, 0, 50, 30);
      g.fillStyle(0xf97316, 1).fillRect(-24, -3, 48, 6);
      g.fillStyle(0x1e293b, 1).fillCircle(11, -2, 7);
      g.fillStyle(0x7fdbff, 0.88).fillCircle(9, -4, 2.4);
      const beacon = this.add.circle(-6, -16, 4.5, 0x7fdbff);
      this.tweens.add({ targets: beacon, alpha: 0.1, duration: 380, yoyo: true, repeat: -1 });
      const tag = this.add.text(0, 20, '🛟 POD', {
        fontFamily: 'Chakra Petch, system-ui, sans-serif', fontSize: '10px', fontStyle: 'bold', color: '#7fdbff', stroke: '#000', strokeThickness: 3,
      }).setOrigin(0.5);
      const x = cellX(1 + i * 2) + 60, y = cellY(top) - 72;
      const c = this.add.container(x - 320, y, [g, beacon, tag]).setDepth(7).setAngle(-10);
      this.tweens.add({ targets: c, x, duration: 1400, ease: 'Sine.easeOut' });
      this.tweens.add({ targets: c, y: y - 9, angle: 8, duration: 1800, yoyo: true, repeat: -1, ease: 'Sine.easeInOut' });
      this.podViews.set(p.id, c);
    });
  }

  // -------------------------------------------------------------------------
  // Nano Banana Illustrated Crew Characters
  // -------------------------------------------------------------------------

  private roomFor(c: CrewMember, s: StationState): Room {
    const room = c.roomId !== null ? s.rooms.find((r) => r.id === c.roomId) : undefined;
    return room ?? s.rooms.find((x) => x.type === 'command')!;
  }

  /** Finds the best X coordinate to travel vertically between decks (prefers built Transit Lifts!). */
  private findVerticalShaftX(s: StationState, curX: number, destX: number): number {
    const lifts = s.rooms.filter((r) => r.type === 'lift');
    if (lifts.length > 0) {
      let bestX = cellX(lifts[0].col) + ROOM_W * 0.5;
      let bestD = Infinity;
      for (const l of lifts) {
        const lx = cellX(l.col) + ROOM_W * 0.5;
        const d = Math.abs(lx - curX) + Math.abs(lx - destX);
        if (d < bestD) { bestD = d; bestX = lx; }
      }
      return bestX;
    }
    return (curX + destX) * 0.5;
  }

  /** Picks a well-spaced Zero-G anchor station (floor foothold, ceiling foothold, wall brace, or EVA handrail!) inside a room. */
  private pickZeroGAnchor(room: Room, seed: number): ZeroGAnchor {
    const span = room.width ?? 1;
    const bay = Math.abs(seed) % span;
    const bayStart = bay / span;
    const bayW = 1 / span;
    const kind = Math.abs(Math.floor(seed / span)) % 5;
    switch (kind) {
      case 0: // Floor cyan foot-hold (upright)
        return { surface: 'floor', fx: bayStart + bayW * (0.24 + (seed % 3) * 0.26), fy: 1.0, angle: 0 };
      case 1: // Ceiling cyan foot-hold (upside-down zero-G work!)
        return { surface: 'ceiling', fx: bayStart + bayW * (0.30 + (seed % 2) * 0.40), fy: 0.0, angle: 180 };
      case 2: // Overhead/mid yellow EVA handrail (one hand braced, legs floating weightlessly!)
        return { surface: 'rail', fx: bayStart + bayW * (0.32 + (seed % 3) * 0.18), fy: 0.54, angle: (seed % 2 === 0 ? 16 : -16) };
      case 3: // Floor cyan foot-hold (right-side station)
        return { surface: 'floor', fx: bayStart + bayW * 0.76, fy: 1.0, angle: 0 };
      default: // Side bulkhead wall brace (sideways zero-G work!)
        return seed % 2 === 0
          ? { surface: 'leftWall', fx: 0.02, fy: 0.56, angle: 86 }
          : { surface: 'rightWall', fx: 0.98, fy: 0.56, angle: -86 };
    }
  }

  /** Converts a room-relative ZeroGAnchor into live 3D-synchronized world coordinates! */
  private anchorWorldPos(room: Room, rv: RoomView | undefined, a: ZeroGAnchor): { x: number; y: number } {
    const rx = cellX(room.col);
    const ry = cellY(room.row);
    const box = rv ? rv.box3d : computeRoomBox3D(ROOM_W * (room.width ?? 1), ROOM_H, 0, 0);
    const bw = box.bx1 - box.bx0;
    const bh = box.by1 - box.by0;
    if (a.surface === 'floor') {
      return { x: rx + box.bx0 + bw * a.fx, y: ry + box.by1 - 2 };
    }
    if (a.surface === 'ceiling') {
      return { x: rx + box.bx0 + bw * a.fx, y: ry + box.by0 + 2 };
    }
    if (a.surface === 'leftWall') {
      return { x: rx + box.bx0 + 3, y: ry + box.by0 + bh * a.fy };
    }
    if (a.surface === 'rightWall') {
      return { x: rx + box.bx1 - 3, y: ry + box.by0 + bh * a.fy };
    }
    // Hand-braced near overhead yellow EVA rail (feet float softly down in mid-room)
    return { x: rx + box.bx0 + bw * a.fx, y: ry + box.by0 + Math.min(bh - 6, 62) };
  }

  /** Spawns a tiny crisp zero-G push-off air puff at a crew member's boots! */
  private spawnPushOffPuff(wx: number, wy: number) {
    for (let i = 0; i < 4; i++) {
      const a = Math.random() * Math.PI * 2;
      const dot = this.add.circle(wx, wy, 1.8, 0xbae6fd, 0.72).setDepth(9);
      this.tweens.add({
        targets: dot, x: wx + Math.cos(a) * 11, y: wy + Math.sin(a) * 11, alpha: 0, scale: 0.2,
        duration: 280, ease: 'Quad.Out', onComplete: () => dot.destroy(),
      });
    }
  }

  private syncCrew(s: StationState) {
    const alive = new Set<number>();
    for (const c of s.crew) {
      alive.add(c.id);
      let v = this.crew.get(c.id);
      const artIdx = crewArtIndex(c);
      const artKey = `rig_${String(artIdx).padStart(2, '0')}`;
      if (!v || v.artKey !== artKey) {
        v?.body.destroy();
        v = this.makeCrew(c, artKey, artIdx);
        this.crew.set(c.id, v);
      } else {
        v.name.setText(`${c.name.split(' ')[0]} · Lv${c.level}`);
      }
      const room = this.roomFor(c, s);
      const roomKey = `${room.id}`;
      const rv = this.rooms.get(room.id);
      if (v.roomKey !== roomKey && this.dragCrew?.id !== c.id) {
        v.roomKey = roomKey;
        const nextAnchor = this.pickZeroGAnchor(room, c.id * 3 + room.id);
        v.anchor = nextAnchor;
        const dest = this.anchorWorldPos(room, rv, nextAnchor);
        if (!v.initialized) {
          v.initialized = true;
          v.body.setPosition(dest.x, dest.y);
          v.poseAngle = nextAnchor.angle;
          v.anchored = true;
          v.pauseUntil = this.time.now + 2400 + (c.id * 733) % 3600;
          v.path = [];
        } else {
          // Zero-G push-off! Glide horizontally through airlock hatches and float through Transfer Tubes between decks!
          this.spawnPushOffPuff(v.body.x, v.body.y);
          const curMidY = v.body.y;
          const destMidY = cellY(room.row) + ROOM_H * 0.56;
          const sameDeck = Math.abs(curMidY - destMidY) < 62;
          if (sameDeck) {
            v.path = [{ x: dest.x, y: destMidY }, { x: dest.x, y: dest.y }];
          } else {
            const shaftX = this.findVerticalShaftX(s, v.body.x, dest.x);
            v.path = [
              { x: shaftX, y: curMidY },
              { x: shaftX, y: destMidY, vertical: true },
              { x: dest.x, y: destMidY },
              { x: dest.x, y: dest.y },
            ];
          }
          v.anchored = false;
          v.pauseUntil = 0;
        }
      }
      v.body.setVisible(!c.away);
      const ko = c.health <= 0;
      v.body.setAlpha(ko ? 0.6 : 1);
      v.lvlBadge.setVisible(c.pendingLevelUps > 0 && !ko);
      const maxHp = crewMaxHp(c);
      v.hpBar.clear();
      if (c.health < maxHp && !ko) {
        const pct = Math.max(0, c.health / maxHp);
        v.hpBar.fillStyle(0x000000, 0.75).fillRect(v.visCx - 13, v.visCy - 38, 26, 4);
        v.hpBar.fillStyle(pct < 0.4 ? 0xff4d4d : 0x4ade80, 1).fillRect(v.visCx - 13, v.visCy - 38, 26 * pct, 4);
      }
    }
    for (const [id, v] of this.crew) if (!alive.has(id)) { v.body.destroy(); this.crew.delete(id); }
  }

  private makeCrew(c: CrewMember, artKey: string, artIdx: number): CrewView {
    const aura = this.add.graphics();
    const clampFx = this.add.graphics();
    const fallback = this.add.graphics();
    const bodyScale = crewBodyScale(artIdx);
    const baseScale = 0.255 * bodyScale;
    let rig: CrewRig | null = null;
    if (this.hasValidTexture(artKey)) {
      const p = RIG_PIVOTS[artIdx] ?? DEFAULT_RIG_PIVOT;
      // 6-part articulated Nano Banana skeleton with exact per-character anatomical joint pivots!
      const armBack  = this.add.image(p.shX,  -p.shY,   artKey, 2).setOrigin(0.5, 0.25);
      const legBack  = this.add.image(p.hipX, -p.hipY,  artKey, 4).setOrigin(0.5, 0.1875);
      const legFront = this.add.image(-p.hipX,-p.hipY,  artKey, 5).setOrigin(0.5, 0.1875);
      const torso    = this.add.image(0,      -p.hipY,  artKey, 1).setOrigin(0.5, 0.75);
      const head     = this.add.image(0,      -p.neckY, artKey, 0).setOrigin(0.5, 0.75);
      const armFront = this.add.image(-p.shX, -p.shY,   artKey, 3).setOrigin(0.5, 0.25);
      const root = this.add.container(0, 0, [armBack, legBack, legFront, torso, head, armFront]).setScale(baseScale);
      rig = { root, armBack, legBack, legFront, torso, head, armFront, baseScale, shX: p.shX, shY: p.shY };
    } else {
      drawCrewFallback(fallback, c, 0, false);
    }
    const gearFx = this.add.graphics();
    const hpBar = this.add.graphics();
    const name = this.add.text(0, -68, `${c.name.split(' ')[0]} · Lv${c.level}`, {
      fontFamily: 'system-ui, sans-serif', fontSize: '10px', fontStyle: 'bold', color: '#f8fafc', stroke: '#05070f', strokeThickness: 3,
    }).setOrigin(0.5);
    const lvlBadge = this.add.text(0, -78, '▲ LVL UP!', {
      fontFamily: 'Chakra Petch, system-ui, sans-serif', fontSize: '11px', fontStyle: 'bold', color: '#ffe066',
      stroke: '#05070f', strokeThickness: 4,
    }).setOrigin(0.5).setVisible(c.pendingLevelUps > 0);
    const children: Phaser.GameObjects.GameObject[] = rig
      ? [aura, clampFx, rig.root, gearFx, hpBar, name, lvlBadge]
      : [aura, clampFx, fallback, gearFx, hpBar, name, lvlBadge];
    const body = this.add.container(0, 0, children).setDepth(10);
    return {
      body, aura, clampFx, rig, fallback, gearFx, hpBar, name, lvlBadge,
      anchor: { surface: 'floor', fx: 0.5, fy: 1, angle: 0 },
      anchored: true, poseAngle: 0, visCx: 0, visCy: -28,
      pauseUntil: 0, floatPhase: c.id * 1.3, facing: 1, roomKey: '', artKey, artIdx,
      initialized: false, path: [],
    };
  }

  /** Shortest angular interpolation in degrees (handles 180°/-180° ceiling flips cleanly!). */
  private lerpAngleDeg(from: number, to: number, t: number): number {
    let diff = ((to - from + 540) % 360) - 180;
    return from + diff * t;
  }

  /**
   * Authentic Zero-G Space Station crew animation:
   * - Braced in cyan ISS foot-holds (floor upright, ceiling upside-down, or sideways on walls!)
   * - One-hand braced on yellow EVA handrails with weightlessly drifting legs
   * - Streamlined Superman push-off & zero-G float gliding across rooms and through Zero-G Transfer Tubes!
   */
  private animateCrew(time: number, dt: number) {
    const s = this.store.state;
    const timeSec = time / 1000;
    const showNames = this.cameras.main.zoom >= 0.92 * this.dpr;
    const lerp = Math.min(1, (dt / 1000) * 11);
    const rotLerp = Math.min(1, (dt / 1000) * 8);

    for (const c of s.crew) {
      const v = this.crew.get(c.id);
      if (!v || c.away) continue;
      const room = this.roomFor(c, s);
      const rv = this.rooms.get(room.id);
      const inBreach = !!room.breach;
      const fighting = s.boarders?.roomId === room.id;
      const anchorPos = this.anchorWorldPos(room, rv, v.anchor);
      const bScale = crewBodyScale(v.artIdx);

      v.floatPhase += (dt / 1000) * 2.4;
      v.name.setAlpha(showNames ? 0.95 : 0);

      let gliding = false;
      let verticalTube = false;
      let targetPoseAngle = v.anchor.angle;

      if (c.health <= 0) {
        // Knocked out in zero-G: gently tumbles weightlessly in mid-room
        v.anchored = false;
        targetPoseAngle = (v.poseAngle + (dt / 1000) * 18) % 360;
      } else if (this.dragCrew?.id !== c.id) {
        if (v.path.length > 0) {
          // Long-range zero-G glide between rooms or through a vertical Transfer Tube!
          v.anchored = false;
          const wp = v.path[0];
          const dx = wp.x - v.body.x;
          const dy = wp.y - v.body.y;
          const dist = Math.hypot(dx, dy);
          const speed = (wp.vertical ? 112 : 84) * (dt / 1000);
          if (dist <= speed + 2) {
            v.body.setPosition(wp.x, wp.y);
            v.path.shift();
            if (v.path.length === 0) {
              v.anchored = true;
              v.pauseUntil = time + 3200 + Math.random() * 4200;
            }
          } else {
            v.body.x += (dx / dist) * speed;
            v.body.y += (dy / dist) * speed;
            if (wp.vertical) {
              verticalTube = true;
              targetPoseAngle = dy > 0 ? 168 : 12; // Head-first down or upright up the transfer tube!
            } else {
              gliding = true;
              v.facing = Math.sign(dx) || v.facing;
              // Streamlined horizontal Superman float along travel vector!
              targetPoseAngle = v.facing > 0 ? 74 : -74;
            }
          }
        } else if (!v.anchored) {
          // Short-range zero-G push-off & float to a new foot-hold or handrail inside the room!
          const dx = anchorPos.x - v.body.x;
          const dy = anchorPos.y - v.body.y;
          const dist = Math.hypot(dx, dy);
          const speed = 44 * (dt / 1000);
          if (dist <= speed + 2) {
            v.body.setPosition(anchorPos.x, anchorPos.y);
            v.anchored = true;
            v.pauseUntil = time + 3500 + Math.random() * 5200;
          } else {
            gliding = true;
            const nextX = v.body.x + (dx / dist) * speed;
            const nextY = v.body.y + (dy / dist) * speed;
            // Keep gliding crew comfortably inside the recessed 3D chamber bounds until snapping onto their hold!
            const minX = cellX(room.col) + (rv ? rv.box3d.bx0 : 20) + 10;
            const maxX = cellX(room.col) + (rv ? rv.box3d.bx1 : ROOM_W * (room.width ?? 1) - 20) - 10;
            const minY = cellY(room.row) + (rv ? rv.box3d.by0 : 18) + 6;
            const maxY = cellY(room.row) + (rv ? rv.box3d.by1 : ROOM_H - 18) - 4;
            v.body.x = dist > 18 ? Phaser.Math.Clamp(nextX, minX, maxX) : nextX;
            v.body.y = dist > 18 ? Phaser.Math.Clamp(nextY, minY, maxY) : nextY;
            if (Math.abs(dx) > 4) v.facing = Math.sign(dx);
            // Smooth zero-G dive angle toward the next hold!
            const rawDeg = Phaser.Math.RadToDeg(Math.atan2(dx, -dy));
            targetPoseAngle = rawDeg;
          }
        } else {
          // Locked cleanly onto the live 3D-projected foot-hold / handrail!
          const sway = v.anchor.surface === 'rail' ? Math.sin(v.floatPhase * 0.9) * 2.5 : 0;
          v.body.setPosition(anchorPos.x + sway, anchorPos.y + (v.anchor.surface === 'rail' ? Math.cos(v.floatPhase * 0.8) * 2.5 : 0));
          targetPoseAngle = v.anchor.angle + Math.sin(v.floatPhase * 0.7) * (v.anchor.surface === 'rail' ? 6 : 1.5);
          if (time >= v.pauseUntil && !fighting) {
            // Push off and float to a different zero-G hold (floor <-> ceiling <-> rail <-> wall)!
            this.spawnPushOffPuff(v.body.x, v.body.y);
            const nextSeed = Math.floor(Math.random() * 100) + c.id;
            v.anchor = this.pickZeroGAnchor(room, nextSeed);
            v.anchored = false;
          }
        }
      }

      v.poseAngle = this.lerpAngleDeg(v.poseAngle, targetPoseAngle, rotLerp);
      const poseRad = Phaser.Math.DegToRad(v.poseAngle);
      // Visual center of mass & head position in container space (works for upright, upside-down, wall, and floating poses!)
      const centerDist = 27 * bScale;
      const headDist = 47 * bScale;
      v.visCx = Math.sin(poseRad) * centerDist;
      v.visCy = -Math.cos(poseRad) * centerDist;
      const headX = Math.sin(poseRad) * headDist;
      const headY = -Math.cos(poseRad) * headDist;

      // Always keep nameplate & level-up badge upright and unobstructed!
      const labelAbove = v.anchor.surface !== 'ceiling';
      v.name.setPosition(v.visCx, v.visCy + (labelAbove ? -34 * bScale : 34 * bScale));
      v.lvlBadge.setPosition(v.visCx, v.visCy + (labelAbove ? -44 * bScale : 44 * bScale));

      // Glowing aura (level-up celebration OR Zero-G vertical transfer tube rings!)
      v.aura.clear();
      if (c.pendingLevelUps > 0 && c.health > 0) {
        const pulse = 0.5 + 0.5 * Math.sin(timeSec * 5.8 + c.id);
        v.aura.fillStyle(0xffe066, 0.16 + 0.20 * pulse).fillCircle(v.visCx, v.visCy, 26 + pulse * 5);
        v.aura.lineStyle(2.2, 0xffe066, 0.72 + 0.28 * pulse).strokeCircle(v.visCx, v.visCy, 23 + pulse * 4);
      }
      if (verticalTube) {
        // Sleek glowing cyan magnetic zero-G transfer guide rings around floating crew!
        const pulse = 0.5 + 0.5 * Math.sin(timeSec * 9);
        v.aura.lineStyle(2.2, 0x38bdf8, 0.7 + 0.3 * pulse).strokeEllipse(v.visCx, v.visCy - 14, 34, 10);
        v.aura.lineStyle(2.2, 0x7fdbff, 0.6 + 0.3 * pulse).strokeEllipse(v.visCx, v.visCy + 14, 34, 10);
      }

      // Zero-G Foot-Hold Lock Clamp / EVA Handrail Grip indicator (NO fake gravity shadow!)
      v.clampFx.clear();
      if (v.anchored && c.health > 0 && this.dragCrew?.id !== c.id) {
        if (v.anchor.surface === 'rail') {
          // Glowing yellow hand-grip marker near overhead handrail
          v.clampFx.fillStyle(0xfacc15, 0.85).fillCircle(headX + v.facing * 8, headY - 8, 3.2);
          v.clampFx.lineStyle(1.4, 0xffffff, 0.75).strokeCircle(headX + v.facing * 8, headY - 8, 5.2);
        } else {
          // Glowing cyan ISS magnetic foot-restraint lock clamp gripping their boots!
          const perpX = Math.cos(poseRad) * 9;
          const perpY = Math.sin(poseRad) * 9;
          v.clampFx.lineStyle(3.2, 0x38bdf8, 0.95).lineBetween(-perpX, -perpY, perpX, perpY);
          v.clampFx.fillStyle(0x7fdbff, 0.95).fillCircle(-perpX, -perpY, 2.2).fillCircle(perpX, perpY, 2.2);
        }
      }

      // Compute articulated zero-G joint angles (degrees) for arms, legs, torso, and head!
      let legF = 0, legB = 0, armF = 0, armB = 0, torsoA = 0, headA = 0;
      const drift = Math.sin(v.floatPhase);
      if (c.health <= 0) {
        armF = -35 + drift * 10; armB = 35 - drift * 10;
        legF = 14 + drift * 8; legB = -14 - drift * 8;
      } else if (verticalTube) {
        // Reaching hand-over-hand along the vertical Zero-G transfer rail
        const reach = Math.sin(timeSec * 8 + c.id);
        armF = -145 + reach * 22;
        armB = -145 - reach * 22;
        legF = 10 + reach * 8;
        legB = -10 - reach * 8;
        headA = -10;
      } else if (gliding) {
        // Streamlined zero-G Superman glide: arms reaching forward to catch the next handrail, legs trailing & kicking softly!
        const kick = Math.sin(timeSec * 5.2 + c.id);
        armF = -138 + kick * 10;
        armB = -112 - kick * 10;
        legF = 14 + kick * 14;
        legB = -8 - kick * 12;
        torsoA = 6;
        headA = -18;
      } else if (fighting) {
        // Braced in footholds firing weapon!
        legF = 10; legB = -12;
        armF = -72 + Math.sin(timeSec * 14 + c.id) * 6;
        armB = -44;
        torsoA = 4; headA = -4;
      } else if (c.pendingLevelUps > 0) {
        const wave = Math.sin(timeSec * 7 + c.id) * 14;
        armF = -134 + wave;
        armB = -134 - wave;
        headA = Math.sin(timeSec * 3.5 + c.id) * 5;
      } else if (v.anchor.surface === 'rail') {
        // One arm braced overhead on the yellow EVA handrail, free arm working, legs floating weightlessly!
        const work = Math.sin(timeSec * 3.6 + c.id * 1.7);
        armB = -152 + drift * 4;
        armF = -32 + work * 18;
        legF = 18 + drift * 10;
        legB = -6 + Math.cos(v.floatPhase * 0.9) * 9;
        torsoA = drift * 5;
        headA = Math.sin(timeSec * 1.6 + c.id) * 6;
      } else {
        // Feet locked into floor/ceiling/wall cyan foot-hold! Upper body gently sways in zero-G while working!
        const work = Math.sin(timeSec * 3.8 + c.id * 1.7);
        armF = -30 + work * 18;
        armB = -18 + Math.cos(timeSec * 3.1 + c.id) * 12;
        legF = 5 + drift * 2;
        legB = -5 - drift * 2;
        torsoA = drift * 4.5;
        headA = Math.sin(timeSec * 1.5 + c.id) * 5.5;
      }

      if (v.rig) {
        const r = v.rig;
        r.root.setScale(v.facing * r.baseScale, r.baseScale);
        r.root.setAngle(v.poseAngle);
        r.root.setY(0);
        r.legFront.angle = Phaser.Math.Linear(r.legFront.angle, legF, lerp);
        r.legBack.angle  = Phaser.Math.Linear(r.legBack.angle,  legB, lerp);
        r.armFront.angle = Phaser.Math.Linear(r.armFront.angle, armF, lerp);
        r.armBack.angle  = Phaser.Math.Linear(r.armBack.angle,  armB, lerp);
        r.torso.angle    = Phaser.Math.Linear(r.torso.angle,    torsoA, lerp);
        r.head.angle     = Phaser.Math.Linear(r.head.angle,     headA, lerp);
      } else {
        v.fallback.setScale(v.facing, 1).setAngle(v.poseAngle);
        drawCrewFallback(v.fallback, c, gliding ? v.floatPhase * 3 : 0, inBreach);
      }

      // Dynamic overlays: glass space helmet during hull breaches (tracks rotated zero-G head!) + held gear
      v.gearFx.clear();
      if (inBreach && v.rig) {
        v.gearFx.fillStyle(0x7fdbff, 0.24).fillCircle(headX, headY, 13 * bScale);
        v.gearFx.lineStyle(1.8, 0xe2e8f0, 0.88).strokeCircle(headX, headY, 13 * bScale);
        v.gearFx.fillStyle(0xffffff, 0.5).fillEllipse(headX - 3.5, headY - 5, 5, 2.2);
      }
      const held = (fighting && c.gear.weapon) ? GEAR_CATALOG[c.gear.weapon.kind]
        : (c.gear.weapon ? GEAR_CATALOG[c.gear.weapon.kind] : (c.gear.tool ? GEAR_CATALOG[c.gear.tool.kind] : null));
      if (held && v.rig && !gliding && !verticalTube) {
        const armLocalRad = Phaser.Math.DegToRad(v.rig.armFront.angle);
        const lx = v.facing * (-v.rig.shX * v.rig.baseScale - Math.sin(armLocalRad) * 14 * bScale);
        const ly = -v.rig.shY * v.rig.baseScale + Math.cos(armLocalRad) * 14 * bScale;
        const gx = lx * Math.cos(poseRad) - ly * Math.sin(poseRad);
        const gy = lx * Math.sin(poseRad) + ly * Math.cos(poseRad);
        if (held.slot === 'weapon') {
          v.gearFx.fillStyle(0x1e293b, 1).fillCircle(gx, gy, 4);
          v.gearFx.fillStyle(held.color, 1).fillCircle(gx + v.facing * 5 * Math.cos(poseRad), gy + v.facing * 5 * Math.sin(poseRad), 2.8);
          v.gearFx.fillStyle(held.color, 0.3).fillCircle(gx + v.facing * 5 * Math.cos(poseRad), gy + v.facing * 5 * Math.sin(poseRad), 6);
        } else {
          v.gearFx.fillStyle(held.color, 1).fillCircle(gx, gy, 3.0);
          v.gearFx.lineStyle(1.8, 0xe2e8f0, 0.9).strokeCircle(gx, gy, 4.4);
        }
      }
    }
  }

  // -------------------------------------------------------------------------
  // Build mode: glowing "+" spots where a room can go
  // -------------------------------------------------------------------------

  setBuildMode(type: RoomTypeId | null) {
    this.buildType = type;
    this.drawGhosts();
  }

  private drawGhosts() {
    for (const gh of this.ghosts) gh.destroy();
    this.ghosts = [];
    if (!this.buildType) return;
    const s = this.store.state;
    const def = ROOM_TYPES[this.buildType];
    for (let col = 0; col < GRID_COLS; col++) {
      for (let row = 0; row < GRID_ROWS; row++) {
        if (!canBuildAt(s, col, row, GRID_COLS, GRID_ROWS)) continue;
        const g = this.add.graphics();
        g.fillStyle(def.color, 0.22).fillRect(2, 2, ROOM_W - 4, ROOM_H - 4);
        g.lineStyle(2.5, def.glowColor, 0.95).strokeRect(2, 2, ROOM_W - 4, ROOM_H - 4);
        const plus = this.add.text(ROOM_W / 2, ROOM_H / 2, '+', {
          fontFamily: 'Chakra Petch, system-ui, sans-serif', fontSize: '46px', color: '#ffffff',
        }).setOrigin(0.5);
        const c = this.add.container(cellX(col), cellY(row), [g, plus]).setDepth(6);
        this.tweens.add({ targets: c, alpha: 0.42, duration: 580, yoyo: true, repeat: -1 });
        this.ghosts.push(c);
      }
    }
  }

  // -------------------------------------------------------------------------
  // Touch: tap rooms/crew/ship/pods, drag crew between rooms, pan & pinch zoom
  // -------------------------------------------------------------------------

  private cellAt(wx: number, wy: number): { col: number; row: number } | null {
    for (let col = 0; col < GRID_COLS; col++) {
      for (let row = 0; row < GRID_ROWS; row++) {
        const x = cellX(col), y = cellY(row);
        if (wx >= x && wx <= x + ROOM_W && wy >= y && wy <= y + ROOM_H) return { col, row };
      }
    }
    return null;
  }

  private crewAt(wx: number, wy: number): { id: number; view: CrewView } | null {
    let best: { id: number; view: CrewView } | null = null;
    let bestD = 32;
    for (const [id, view] of this.crew) {
      if (!view.body.visible) continue;
      const d = Math.hypot(view.body.x + view.visCx - wx, view.body.y + view.visCy - wy);
      if (d < bestD) { bestD = d; best = { id, view }; }
    }
    return best;
  }

  private shipHit(wx: number, wy: number): boolean {
    const sx = 100, sy = cellY(COMMAND_POS.row) + ROOM_H / 2;
    return Math.abs(wx - sx) < 92 && Math.abs(wy - sy) < 62;
  }

  private drawDragHover() {
    this.dragHighlight.clear();
    if (!this.dragCrew || !this.hoverCell) return;
    const r = roomAt(this.store.state, this.hoverCell.col, this.hoverCell.row);
    if (!r) return;
    const totalW = ROOM_W * (r.width ?? 1);
    this.dragHighlight.lineStyle(4, 0x4ade80, 0.95).strokeRect(cellX(r.col) + 1, cellY(r.row) + 1, totalW - 2, ROOM_H - 2);
  }

  private setupInput() {
    const cam = this.cameras.main;
    const canvas = this.game.canvas;
    const fingers = new Map<number, { x: number; y: number }>();
    let pinch: { dist: number; zoom: number; mid: { x: number; y: number }; world: { x: number; y: number } } | null = null;
    let tapCancelled = false;

    const toCanvas = (e: PointerEvent) => {
      const r = canvas.getBoundingClientRect();
      return { x: (e.clientX - r.left) * (canvas.width / Math.max(1, r.width)), y: (e.clientY - r.top) * (canvas.height / Math.max(1, r.height)) };
    };
    const twoFingers = () => {
      const [a, b] = [...fingers.values()];
      return { dist: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)), mid: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 } };
    };
    const clampZoom = (z: number) => Phaser.Math.Clamp(z, 0.35 * this.dpr, 2.5 * this.dpr);
    const startPan = (x: number, y: number) => {
      this.downAt = { x, y, scrollX: cam.scrollX, scrollY: cam.scrollY };
    };
    const dropCrew = () => {
      if (!this.dragCrew) return;
      this.dragCrew.view.body.setDepth(10).setScale(1);
      this.dragCrew.view.roomKey = '';
      this.dragCrew = null;
      this.hoverCell = null;
      this.dragHighlight.clear();
      this.sync();
    };
    const startPinch = () => {
      dropCrew();
      tapCancelled = true;
      const { dist, mid } = twoFingers();
      const world = cam.getWorldPoint(mid.x, mid.y);
      pinch = { dist, zoom: cam.zoom, mid, world: { x: world.x, y: world.y } };
    };
    const resetAll = () => {
      fingers.clear();
      pinch = null;
      dropCrew();
      this.downAt = null;
      this.moved = false;
    };
    this.resetGestures = resetAll;

    canvas.addEventListener('pointerdown', (e) => {
      const p = toCanvas(e);
      fingers.set(e.pointerId, p);
      try { canvas.setPointerCapture(e.pointerId); } catch { /* old WebViews */ }
      if (fingers.size >= 2) {
        if (fingers.size > 2) {
          const ids = [...fingers.keys()];
          for (const id of ids.slice(0, ids.length - 2)) fingers.delete(id);
        }
        startPinch();
        return;
      }
      tapCancelled = false;
      startPan(p.x, p.y);
      this.moved = false;
      const w = cam.getWorldPoint(p.x, p.y);
      this.dragCrew = this.buildType ? null : this.crewAt(w.x, w.y);
      if (this.dragCrew) this.dragCrew.view.body.setDepth(20).setScale(1.22);
    });

    window.addEventListener('pointermove', (e) => {
      if (!fingers.has(e.pointerId)) return;
      const p = toCanvas(e);
      fingers.set(e.pointerId, p);
      if (pinch && fingers.size === 2) {
        const { dist, mid } = twoFingers();
        const z = clampZoom(pinch.zoom * (dist / pinch.dist));
        cam.setZoom(z);
        const hw = cam.width / 2, hh = cam.height / 2;
        cam.setScroll(pinch.world.x - hw - (mid.x - hw) / z, pinch.world.y - hh - (mid.y - hh) / z);
        return;
      }
      if (!this.downAt || fingers.size !== 1) return;
      const dx = p.x - this.downAt.x, dy = p.y - this.downAt.y;
      if (Math.hypot(dx, dy) > 8 * this.dpr) this.moved = true;
      if (this.dragCrew) {
        const w = cam.getWorldPoint(p.x, p.y);
        this.dragCrew.view.body.setPosition(w.x, w.y + 30);
        this.hoverCell = this.cellAt(w.x, w.y);
        this.drawDragHover();
      } else if (this.moved) {
        cam.setScroll(this.downAt.scrollX - dx / cam.zoom, this.downAt.scrollY - dy / cam.zoom);
      }
    });

    const release = (e: PointerEvent, cancelled: boolean) => {
      if (!fingers.has(e.pointerId)) return;
      const p = fingers.get(e.pointerId)!;
      fingers.delete(e.pointerId);
      if (pinch || tapCancelled) {
        pinch = null;
        const rest = [...fingers.values()][0];
        if (rest) { startPan(rest.x, rest.y); this.moved = true; } else this.downAt = null;
        return;
      }
      if (cancelled) { dropCrew(); this.downAt = null; return; }
      const w = cam.getWorldPoint(p.x, p.y);
      const cell = this.cellAt(w.x, w.y);
      const s = this.store.state;
      let tappedCrewId: number | null = null;
      if (this.dragCrew) {
        const drag = this.dragCrew;
        this.dragCrew = null;
        this.hoverCell = null;
        this.dragHighlight.clear();
        drag.view.body.setDepth(10).setScale(1);
        if (this.moved) {
          const room = cell ? roomAt(s, cell.col, cell.row) : undefined;
          if (room) this.store.dispatch({ type: 'assign', crewId: drag.id, roomId: room.type === 'command' ? null : room.id });
          drag.view.roomKey = '';
          this.sync();
          this.downAt = null;
          return;
        }
        tappedCrewId = drag.id;
      }
      if (!this.moved && this.downAt) {
        if (this.buildType && cell && canBuildAt(s, cell.col, cell.row, GRID_COLS, GRID_ROWS)) {
          this.hooks.buildAt(cell.col, cell.row);
        } else {
          this.handleDirectTap(w.x, w.y, cell, tappedCrewId);
        }
      }
      this.downAt = null;
    };
    window.addEventListener('pointerup', (e) => release(e, false));
    window.addEventListener('pointercancel', (e) => release(e, true));
    canvas.addEventListener('lostpointercapture', (e) => { if (fingers.has(e.pointerId)) release(e, true); });
    window.addEventListener('blur', resetAll);
    document.addEventListener('visibilitychange', resetAll);

    canvas.addEventListener('wheel', (e) => {
      e.preventDefault();
      cam.setZoom(clampZoom(cam.zoom * (e.deltaY > 0 ? 0.9 : 1.1)));
    }, { passive: false });
  }

  private handleDirectTap(wx: number, wy: number, cell: { col: number; row: number } | null, tappedCrewId: number | null) {
    const s = this.store.state;

    if (tappedCrewId !== null) {
      const c = s.crew.find((x) => x.id === tappedCrewId);
      if (c && c.pendingLevelUps > 0) {
        const targetLevel = c.level + c.pendingLevelUps;
        if (this.store.dispatch({ type: 'levelUpCrew', crewId: c.id })) {
          play('levelup');
          const cv = this.crew.get(c.id);
          this.spawnBurst(cv ? cv.body.x : wx, (cv ? cv.body.y : wy) - 46, `★ LVL ${targetLevel}!`, 0xffe066);
        }
        return;
      }
    }

    const room = cell ? roomAt(s, cell.col, cell.row) : undefined;

    if (room && !room.breach && this.isRoomCollectable(room)) {
      const def = ROOM_TYPES[room.type];
      const badgeLabel = room.type === 'workshop' && room.craft
        ? `${GEAR_CATALOG[room.craft.kind]?.icon ?? '🛠'} CRAFTED!`
        : def.makes
          ? `+${Math.max(1, Math.round(room.harvest * HARVEST_COLLECT_BONUS))} ${RESOURCE_INFO[def.makes].icon}`
          : 'COLLECTED!';
      if (this.store.dispatch({ type: 'collectRoom', roomId: room.id })) {
        play(room.type === 'workshop' ? 'craft' : 'collect');
        this.spawnBurst(cellX(room.col) + (ROOM_W * (room.width ?? 1)) / 2, cellY(room.row) + 40, badgeLabel, def.glowColor);
        return;
      }
    }

    if (tappedCrewId !== null) {
      play('tap');
      this.hooks.openCrew(tappedCrewId);
      return;
    }

    if (this.shipHit(wx, wy)) {
      play('tap');
      this.hooks.openShip();
      return;
    }

    if (room) {
      play('tap');
      this.hooks.openRoom(room.id);
      return;
    }

    const pod = [...this.podViews.values()].some((v) => Math.hypot(v.x - wx, v.y - wy) < 46);
    if (pod) {
      play('tap');
      this.hooks.openPods();
      return;
    }

    this.hooks.tapNothing();
  }

  resetGestures: () => void = () => {};

  fitCamera() {
    const s = this.store.state;
    const cam = this.cameras.main;
    const maxColEnd = Math.max(...s.rooms.map((r) => r.col + (r.width ?? 1)));
    const x0 = 0, x1 = cellX(maxColEnd) + 40;
    const y0 = cellY(Math.min(...s.rooms.map((r) => r.row))) - 46;
    const y1 = cellY(Math.max(...s.rooms.map((r) => r.row))) + ROOM_H + 40;
    const w = this.scale.width, h = this.scale.height;
    const usableH = h - 200 * this.dpr;
    const zoom = Phaser.Math.Clamp(Math.min(w / (x1 - x0), usableH / (y1 - y0)), 0.35 * this.dpr, 1.35 * this.dpr);
    cam.setZoom(zoom);
    cam.centerOn((x0 + x1) / 2, (y0 + y1) / 2 + 12 * this.dpr / zoom);
  }

  focusRoom(roomId: number) {
    const r = this.store.state.rooms.find((x) => x.id === roomId);
    if (r) this.cameras.main.pan(cellX(r.col) + (ROOM_W * (r.width ?? 1)) / 2, cellY(r.row) + ROOM_H / 2 + 65, 300, 'Sine.easeInOut');
  }

  update(time: number, delta: number) {
    this.store.tick(Date.now());
    this.updateRooms3D(time / 1000);
    this.animateCrew(time, delta);
    for (const st of this.stars) st.obj.x = (st.obj.x - st.speed * delta * 0.003 + 3000) % 3000;
  }
}
