/**
 * StationScene.ts — Real Phaser 4.3 World3D orbital station renderer.
 *
 * One shared World3D + Camera3D renders every room as an actual 120-unit-deep 3D box
 * whose z = 0 front frame aligns pixel-for-pixel with the 2D 240x135 grid at every zoom.
 * Side walls, floors, ceilings, and staggered equipment naturally reveal and occlude as you pan.
 * Crew, boarders, badges, and alerts stay crisp 2D sprites on top, projected with the same camera.
 */
import Phaser from 'phaser';
import {
  COMMAND_POS, GEAR_CATALOG, GRID_COLS, GRID_ROWS, HARVEST_COLLECT_BONUS, RESOURCE_INFO, ROOM_TYPES,
  canBuildAt, crewMaxHp, harvestTarget, roomAt,
} from '../sim';
import type { CrewMember, Room, RoomTypeId, StationState } from '../sim';
import type { StationStore } from '../sync/store';
import { play } from '../ui/sfx';
import {
  FINISHED_3D_ROOMS, ROOM_PALETTES, crewArtIndex, crewBodyScale, drawCrewFallback,
  drawFlatRoomFallback, drawStationHull, ensureRoom3DTextures, makeEarthTexture, makeNebulaTexture, shade,
} from './art';

/** Exact 16:9 room grid dimensions at z = 0. */
export const ROOM_W = 240;
export const ROOM_H = 135;
const ROOM_D = 120;
const FRAME_T = 5;
const CREW_Z = -14;
const GAP = 0;
/** Space on the left for the docked orbital shuttle. */
const SHIP_SPACE = 215;

export const cellX = (col: number) => SHIP_SPACE + col * (ROOM_W + GAP);
export const cellY = (row: number) => row * (ROOM_H + GAP);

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
  flatFallback: Phaser.GameObjects.Graphics;
  hudBar: Phaser.GameObjects.Graphics;
  glow: Phaser.GameObjects.Graphics;
  badge: Phaser.GameObjects.Container;
  badgeBg: Phaser.GameObjects.Graphics;
  badgeText: Phaser.GameObjects.Text;
  breach: Phaser.GameObjects.Container;
  breachBar: Phaser.GameObjects.Graphics;
  mesh3d: Phaser.GameObjects.Mesh3D | null;
  key: string;
  meshKey: string;
  col: number;
  row: number;
  span: number;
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

interface CrewView {
  body: Phaser.GameObjects.Container;
  aura: Phaser.GameObjects.Graphics;
  shadow: Phaser.GameObjects.Ellipse;
  rig: CrewRig | null;
  fallback: Phaser.GameObjects.Graphics;
  gearFx: Phaser.GameObjects.Graphics;
  hpBar: Phaser.GameObjects.Graphics;
  name: Phaser.GameObjects.Text;
  lvlBadge: Phaser.GameObjects.Text;
  /** Logical 2D world position on the room floor (before z = -14 perspective projection). */
  wx: number;
  wy: number;
  targetX: number;
  pauseUntil: number;
  walkPhase: number;
  facing: number;
  roomKey: string;
  artKey: string;
  artIdx: number;
  initialized: boolean;
  path: { x: number; y: number; vertical?: boolean }[];
}

/** Exact anatomical joint pivots (in 192x240 source pixels from feet) for each full-body Nano Banana rig. */
const RIG_PIVOTS: Record<number, { shX: number; shY: number; hipX: number; hipY: number; neckY: number }> = {
  9:  { shX: 25, shY: 160, hipX: 13, hipY: 90,  neckY: 178 },
  10: { shX: 19, shY: 159, hipX: 11, hipY: 98,  neckY: 176 },
  11: { shX: 23, shY: 161, hipX: 13, hipY: 96,  neckY: 179 },
  12: { shX: 19, shY: 164, hipX: 11, hipY: 100, neckY: 181 },
  13: { shX: 28, shY: 161, hipX: 15, hipY: 93,  neckY: 180 },
  14: { shX: 20, shY: 147, hipX: 11, hipY: 88,  neckY: 163 },
};
const DEFAULT_RIG_PIVOT = { shX: 20, shY: 149, hipX: 12, hipY: 87, neckY: 165 };

export class StationScene extends Phaser.Scene {
  private store!: StationStore;
  private hooks!: SceneHooks;
  private dpr = 1;

  private world3d: Phaser.GameObjects.World3D | null = null;
  private camCenterX = 0;
  private camCenterY = 0;
  private camDist = 600;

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

  /** Preload the finished 1280x720 straight-on back walls & all 14 articulated crew rigs. */
  preload() {
    this.load.on('loaderror', () => { /* graceful fallback */ });
    for (const type of FINISHED_3D_ROOMS) {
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
    ensureRoom3DTextures(this);

    // One shared Phaser 4.3 World3D + Camera3D for the entire station (WebGL only; Canvas falls back to flat rooms).
    if (this.renderer.type === Phaser.WEBGL && typeof (this.add as unknown as { world3D?: unknown }).world3D === 'function') {
      const sw = Math.max(1, Math.round(this.scale.width));
      const sh = Math.max(1, Math.round(this.scale.height));
      const w = this.add.world3D(sw * 0.5, sh * 0.5, sw, sh);
      // Leave backgroundAlpha at 0 (transparent) so the space nebula, stars, Earth, and hull show cleanly behind rooms.
      w.setAmbientColor(0xb8bcc4);
      w.setDirectionalLight(-0.45, -0.7, -0.55, 0xffffff, 0.55);
      w.setScrollFactor(0).setDepth(3);
      this.world3d = w;
    }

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
    this.syncWorld3DCamera();

    this.scale.on('resize', () => {
      if (this.world3d) {
        const sw = Math.max(1, Math.round(this.scale.width));
        const sh = Math.max(1, Math.round(this.scale.height));
        this.world3d.resize(sw, sh);
        this.world3d.setPosition(sw * 0.5, sh * 0.5);
      }
      this.fitCamera();
      this.syncWorld3DCamera();
    });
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
    g.fillStyle(0x334155, 1).fillRect(52, -13, SHIP_SPACE - 150, 26);
    g.lineStyle(2, 0x64748b, 0.8).lineBetween(52, -13, SHIP_SPACE - 98, -13).lineBetween(52, 13, SHIP_SPACE - 98, 13);
    g.fillStyle(0x1e293b, 1).fillRect(88, -16, 14, 32);
    g.fillStyle(0x475569, 1).fillTriangle(-52, -22, -90, -56, -8, -22).fillTriangle(-52, 22, -90, 56, -8, 22);
    g.lineStyle(3, 0xf97316, 0.95).lineBetween(-55, -28, -75, -45).lineBetween(-55, 28, -75, 45);
    g.fillStyle(0xcbd5e1, 1).fillRoundedRect(-74, -24, 130, 48, 20);
    g.fillStyle(0x94a3b8, 1).fillRoundedRect(-74, 2, 130, 22, { tl: 0, tr: 0, bl: 20, br: 20 });
    g.lineStyle(2, 0x1e293b, 0.95).strokeRoundedRect(-74, -24, 130, 48, 20);
    g.fillStyle(0xf97316, 1).fillRect(-52, -4, 70, 6);
    g.lineStyle(1.2, 0x334155, 0.85).lineBetween(-44, -24, -44, 24).lineBetween(-4, -24, -4, 24);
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
  // Real 3D Room Boxes in Phaser 4.3 World3D
  // -------------------------------------------------------------------------

  /**
   * Aligns the single World3D camera to match the 2D camera pixel-for-pixel at z = 0
   * across every pan position and zoom level. Camera never rotates; distance = 1.1x visible width.
   */
  private syncWorld3DCamera() {
    const cam = this.cameras.main;
    const sw = Math.max(1, this.scale.width);
    const sh = Math.max(1, this.scale.height);
    const zoom = Math.max(0.05, cam.zoom);
    const visW = sw / zoom;
    const visH = sh / zoom;
    this.camCenterX = cam.scrollX + sw * 0.5;
    this.camCenterY = cam.scrollY + sh * 0.5;
    this.camDist = Math.max(160, visW * 1.1);

    if (!this.world3d) return;
    const fovDeg = 2 * Math.atan((visH * 0.5) / this.camDist) * (180 / Math.PI);
    const far = Math.max(6000, this.camDist + 3000);
    // Keep the World3D texture mapped 1:1 to screen pixels even when the 2D camera zooms.
    this.world3d.setPosition(sw * 0.5, sh * 0.5).setScale(1 / zoom);
    this.world3d.camera.setPosition(this.camCenterX, -this.camCenterY, this.camDist);
    this.world3d.camera.setRotation(0, 0, 0);
    this.world3d.camera.setPerspective(fovDeg, 1, far);
  }

  /**
   * Builds a single real 3D room box inside the shared World3D (back wall, two side walls,
   * floor, ceiling, thin solid 5-unit front frame, and separate multi-depth floor equipment).
   * Merged 2x/3x rooms share one wide box with zero internal walls; Lift shafts open top-to-bottom.
   */
  private buildRoom3DMesh(room: Room, s: StationState, powered: boolean): Phaser.GameObjects.Mesh3D | null {
    const w = this.world3d;
    if (!w) return null;

    const p = ROOM_PALETTES[room.type];
    const span = room.width ?? 1;
    const totalW = ROOM_W * span;
    const x = cellX(room.col);
    const yTop = -cellY(room.row);
    const yBot = -(cellY(room.row) + ROOM_H);
    const t = FRAME_T;
    const x0 = x + t;
    const x1 = x + totalW - t;
    const y1 = yTop - t;
    const y0 = yBot + t;
    const cx = x + totalW * 0.5;
    const cy = (yTop + yBot) * 0.5;
    const iw = totalW - 2 * t;
    const ih = ROOM_H - 2 * t;

    const isLift = room.type === 'lift';
    const liftAbove = isLift && roomAt(s, room.col, room.row - 1)?.type === 'lift';
    const liftBelow = isLift && roomAt(s, room.col, room.row + 1)?.type === 'lift';
    const dimTint = powered ? 0xffffff : 0x626b7a;

    const group = w.addContainer(0, 0, 0);
    const add = (m: Phaser.GameObjects.Mesh3D) => { group.add(m); return m; };

    // Choose flat 1280x720 back-wall art for the 3 Part 1 finished rooms, or procedural panel for others
    const artKey = `room_${room.type}`;
    const backTex = (FINISHED_3D_ROOMS.has(room.type) && this.hasValidTexture(artKey))
      ? artKey
      : `w3d_back_${room.type}`;
    const sideTex = `w3d_side_${room.type}`;
    const floorTex = `w3d_floor_${room.type}`;
    const ceilTex = `w3d_ceil_${room.type}`;

    // 1. Back wall (z = -ROOM_D): one crisp 16:9 bay per width unit so 2x/3x merged rooms never stretch
    const bayW = iw / span;
    for (let i = 0; i < span; i++) {
      const bx = x0 + (i + 0.5) * bayW;
      add(w.addQuad(bx, cy, -ROOM_D, bayW, ih, backTex).setTint(dimTint));
    }

    // 2. Left & right outer side walls (merged rooms have NO walls inside!)
    add(w.addQuad(x0, cy, -ROOM_D * 0.5, ROOM_D, ih, sideTex).setRotation(0, Math.PI / 2, 0).setTint(dimTint));
    add(w.addQuad(x1, cy, -ROOM_D * 0.5, ROOM_D, ih, sideTex).setRotation(0, -Math.PI / 2, 0).setTint(dimTint));

    // 3. Floor & Ceiling (Transit Lift shafts stay open between connected vertical lift cells!)
    if (!liftBelow) {
      add(w.addPlane(cx, y0, -ROOM_D * 0.5, iw, ROOM_D, floorTex).setTextureRepeat(span, 1).setTint(dimTint));
    }
    if (!liftAbove) {
      add(w.addPlane(cx, y1, -ROOM_D * 0.5, iw, ROOM_D, ceilTex).setRotation(Math.PI, 0, 0).setTextureRepeat(span, 1).setTint(dimTint));
    }

    // 4. Thin solid front frame (~5 units thick at z = 1, edge-to-edge corners to prevent z-fighting)
    const frameCol = powered ? p.trim : shade(p.trim, 0.55);
    if (!liftAbove) add(w.addBox(cx, yTop - t * 0.5, 1, totalW, t, 4).setTint(frameCol));
    if (!liftBelow) add(w.addBox(cx, yBot + t * 0.5, 1, totalW, t, 4).setTint(frameCol));
    const pillarTop = liftAbove ? yTop : yTop - t;
    const pillarBot = liftBelow ? yBot : yBot + t;
    const pillarH = pillarTop - pillarBot;
    const pillarCy = (pillarTop + pillarBot) * 0.5;
    add(w.addBox(x + t * 0.5, pillarCy, 1, t, pillarH, 4).setTint(frameCol));
    add(w.addBox(x + totalW - t * 0.5, pillarCy, 1, t, pillarH, 4).setTint(frameCol));

    // 5. Separate multi-depth floor equipment (slides against back wall as camera pans!)
    const boxOnFloor = (px: number, pz: number, bw: number, bh: number, bd: number, tex?: string, tint?: number, unlit = false) => {
      const m = w.addBox(px, y0 + bh * 0.5 + 0.15, pz, bw, bh, bd, tex ?? undefined);
      if (tint !== undefined) m.setTint(tint);
      else if (!powered) m.setTint(dimTint);
      if (unlit && powered) m.setLighting(false);
      return add(m);
    };

    const equipTex = `w3d_equip_${room.type}`;

    for (let i = 0; i < span; i++) {
      const bLeft = x0 + i * bayW;

      if (room.type === 'command') {
        // COMMAND DECK (Part 1 finished): multi-depth bridge consoles, captain's chair & comms racks
        const steel = powered ? 0x26354d : 0x161f2e;
        const metal = powered ? 0x3b4f6e : 0x222d3e;
        const dark = powered ? 0x182336 : 0x0e1420;
        const cyan = powered ? 0x5fd4ff : 0x25485a;

        // Left tall comms/sensor server tower (deep: z = -95)
        boxOnFloor(bLeft + bayW * 0.16, -95, 32, 68, 24, equipTex);
        add(w.addBox(bLeft + bayW * 0.16, y0 + 58, -82.5, 22, 4, 2).setTint(cyan).setLighting(!powered));

        // Main central tactical console desk (mid-depth: z = -72)
        boxOnFloor(bLeft + bayW * 0.50, -72, 78, 26, 26, undefined, steel);
        add(w.addBox(bLeft + bayW * 0.50, y0 + 28, -74, 82, 5, 28).setTint(metal));
        // Raised angled glowing cyan display screen bank (unlit so it pops crisply!)
        add(w.addBox(bLeft + bayW * 0.50, y0 + 44, -82, 62, 24, 5).setTint(dark));
        add(w.addQuad(bLeft + bayW * 0.50, y0 + 44, -79.2, 56, 19, 'w3d_screen_command').setTint(dimTint).setLighting(!powered));
        // Crisp glowing desk control strip
        add(w.addBox(bLeft + bayW * 0.50, y0 + 30.8, -64, 54, 1.5, 6).setTint(cyan).setLighting(!powered));

        // Captain's Command Chair (foreground depth: z = -44 — slides cleanly past console & back wall!)
        boxOnFloor(bLeft + bayW * 0.50, -44, 14, 12, 14, undefined, dark);        // pedestal
        add(w.addBox(bLeft + bayW * 0.50, y0 + 15, -44, 24, 6, 20).setTint(metal)); // seat
        add(w.addBox(bLeft + bayW * 0.50, y0 + 31, -36, 22, 28, 5).setTint(steel)); // backrest
        add(w.addBox(bLeft + bayW * 0.50, y0 + 42, -37, 16, 4, 5).setTint(cyan).setLighting(!powered));
        add(w.addBox(bLeft + bayW * 0.50 - 12, y0 + 22, -44, 4, 10, 18).setTint(dark));
        add(w.addBox(bLeft + bayW * 0.50 + 12, y0 + 22, -44, 4, 10, 18).setTint(dark));

        // Right astrogation pedestal (mid-back depth: z = -82)
        boxOnFloor(bLeft + bayW * 0.84, -82, 34, 46, 26, equipTex);
        add(w.addBox(bLeft + bayW * 0.84, y0 + 48, -82, 36, 4, 28).setTint(dark));
        add(w.addBox(bLeft + bayW * 0.84, y0 + 38, -68.5, 24, 6, 2).setTint(cyan).setLighting(!powered));
      } else if (room.type === 'lifesupport') {
        // LIFE SUPPORT (Part 1 finished): dark-framed O2 glass scrubber cylinders & cleanroom console
        const darkTeal = powered ? 0x2c424a : 0x1b272c;
        const slate = powered ? 0x455f68 : 0x28363b;
        const teal = powered ? 0x2fb8b0 : 0x194e4b;

        // Primary tall glowing O2 scrubber tank (deep-mid: z = -88)
        boxOnFloor(bLeft + bayW * 0.17, -88, 34, 10, 34, undefined, darkTeal);
        add(w.addCylinder(bLeft + bayW * 0.17, y0 + 48, -88, 13, 66, 'w3d_o2_tank', undefined, 18).setTint(dimTint).setLighting(!powered));
        add(w.addCylinder(bLeft + bayW * 0.17, y0 + 84, -88, 15, 8, undefined, undefined, 16).setTint(darkTeal));

        // Secondary foreground O2 bioreactor column (foreground: z = -54 — clear parallax beside main tank, leaving center aisle open!)
        boxOnFloor(bLeft + bayW * 0.31, -54, 22, 8, 22, undefined, darkTeal);
        add(w.addCylinder(bLeft + bayW * 0.31, y0 + 34, -54, 8.5, 44, 'w3d_o2_tank', undefined, 16).setTint(dimTint).setLighting(!powered));
        add(w.addCylinder(bLeft + bayW * 0.31, y0 + 58, -54, 10, 6, undefined, undefined, 16).setTint(slate));

        // Central atmospheric control console (mid: z = -70)
        boxOnFloor(bLeft + bayW * 0.63, -70, 52, 30, 22, undefined, darkTeal);
        add(w.addBox(bLeft + bayW * 0.63, y0 + 32, -70, 56, 4, 24).setTint(slate));
        add(w.addBox(bLeft + bayW * 0.63, y0 + 47, -76, 44, 24, 5).setTint(darkTeal));
        add(w.addQuad(bLeft + bayW * 0.63, y0 + 47, -73.2, 38, 18, 'w3d_screen_lifesupport').setTint(dimTint).setLighting(!powered));

        // Right cleanroom HEPA air-filter cabinet (deep: z = -94)
        boxOnFloor(bLeft + bayW * 0.86, -94, 34, 66, 26, equipTex);
        add(w.addBox(bLeft + bayW * 0.86, y0 + 58, -80.5, 22, 4, 2).setTint(teal).setLighting(!powered));
      } else if (room.type === 'security') {
        // SECURITY POST (Part 1 finished): armored armory locker, tactical radar desk & defense stanchion
        const iron = powered ? 0x1d1f26 : 0x111217;
        const steel = powered ? 0x353844 : 0x20222a;
        const red = powered ? 0xff4a52 : 0x5c1a1e;

        // Left armored weapons locker cabinet (deep: z = -94)
        boxOnFloor(bLeft + bayW * 0.17, -94, 36, 72, 26, equipTex);
        add(w.addBox(bLeft + bayW * 0.17, y0 + 74, -94, 38, 4, 28).setTint(iron));
        add(w.addBox(bLeft + bayW * 0.17, y0 + 62, -80.5, 24, 4, 2).setTint(red).setLighting(!powered));

        // Central tactical defense & surveillance console (mid: z = -72)
        boxOnFloor(bLeft + bayW * 0.51, -72, 74, 28, 26, undefined, iron);
        add(w.addBox(bLeft + bayW * 0.51, y0 + 30, -72, 78, 4, 28).setTint(steel));
        add(w.addBox(bLeft + bayW * 0.51, y0 + 46, -80, 60, 24, 5).setTint(iron));
        add(w.addQuad(bLeft + bayW * 0.51, y0 + 46, -77.2, 54, 18, 'w3d_screen_security').setTint(dimTint).setLighting(!powered));
        add(w.addBox(bLeft + bayW * 0.51, y0 + 32.8, -63, 46, 1.5, 5).setTint(red).setLighting(!powered));

        // Right foreground armored defense/charging pedestal (foreground: z = -48)
        boxOnFloor(bLeft + bayW * 0.83, -48, 28, 42, 24, equipTex);
        add(w.addBox(bLeft + bayW * 0.83, y0 + 44.7, -48, 30, 5, 26).setTint(steel));
        add(w.addCylinder(bLeft + bayW * 0.83, y0 + 51.4, -48, 6, 8, undefined, undefined, 14).setTint(red).setLighting(!powered));
      } else if (room.type === 'lift') {
        // Open vertical Transit Lift shaft with glowing cyan magnetic guide rails
        const railCol = powered ? 0x38bdf8 : 0x1e3a5f;
        add(w.addBox(bLeft + bayW * 0.20, cy, -98, 5, ROOM_H, 5).setTint(railCol).setLighting(!powered));
        add(w.addBox(bLeft + bayW * 0.80, cy, -98, 5, ROOM_H, 5).setTint(railCol).setLighting(!powered));
      } else {
        // Other 9 rooms: crisp high-contrast Part 1 placeholder blocks at 3 staggered depths!
        boxOnFloor(bLeft + bayW * 0.18, -90, 44, 60, 32, equipTex);
        boxOnFloor(bLeft + bayW * 0.51, -96, 68, 26, 24, equipTex);
        boxOnFloor(bLeft + bayW * 0.84, -68, 34, 44, 32, equipTex);
      }
    }

    return group;
  }

  // -------------------------------------------------------------------------
  // Keep 3D rooms & 2D overlays in step with the game state
  // -------------------------------------------------------------------------

  private sync() {
    const s = this.store.state;
    const alive = new Set<number>();
    for (const room of s.rooms) {
      alive.add(room.id);
      let v = this.rooms.get(room.id);
      const span = room.width ?? 1;
      const key = `${room.type}@${room.col},${room.row}x${span}`;
      if (v && v.key !== key) {
        v.box.destroy();
        v.mesh3d?.destroy();
        this.rooms.delete(room.id);
        v = undefined;
      }
      if (!v) {
        v = this.makeRoom(room, key);
        this.rooms.set(room.id, v);
      }
      this.updateRoomStatic(v, room, s);
    }
    for (const [id, v] of this.rooms) {
      if (!alive.has(id)) {
        v.box.destroy();
        v.mesh3d?.destroy();
        this.rooms.delete(id);
      }
    }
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
    const flatFallback = this.add.graphics();
    const hudBar = this.add.graphics();
    const glow = this.add.graphics();

    const badgeBg = this.add.graphics();
    const badgeText = this.add.text(0, 0, '', {
      fontFamily: 'Chakra Petch, system-ui, sans-serif', fontSize: '13px', fontStyle: 'bold', color: '#05070f',
    }).setOrigin(0.5);
    const badge = this.add.container(totalW / 2, 34, [badgeBg, badgeText]).setVisible(false);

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

    const box = this.add.container(cellX(room.col), cellY(room.row), [flatFallback, hudBar, glow, badge]).setDepth(5);
    box.once('destroy', () => breach.destroy());

    return {
      box, flatFallback, hudBar, glow, badge, badgeBg, badgeText,
      breach, breachBar, mesh3d: null, key, meshKey: '', col: room.col, row: room.row, span,
    };
  }

  private isRoomCollectable(room: Room): boolean {
    if (room.type === 'workshop' && room.craft && room.craft.remaining <= 0) return true;
    return !!(ROOM_TYPES[room.type].makes && room.harvestReady);
  }

  private updateRoomStatic(v: RoomView, room: Room, s: StationState) {
    const def = ROOM_TYPES[room.type];
    const pal = ROOM_PALETTES[room.type];
    const span = room.width ?? 1;
    const totalW = ROOM_W * span;
    const isLift = room.type === 'lift';
    const powered = !(def.power > 0 && s.resources.power <= 0);
    const liftAbove = isLift && roomAt(s, room.col, room.row - 1)?.type === 'lift';
    const liftBelow = isLift && roomAt(s, room.col, room.row + 1)?.type === 'lift';

    // Only rebuild this room's 3D meshes when layout/power/lift-connection actually changes!
    const nextMeshKey = `${v.key}|${powered ? 1 : 0}|${liftAbove ? 1 : 0}|${liftBelow ? 1 : 0}`;
    if (this.world3d) {
      v.flatFallback.clear();
      if (v.meshKey !== nextMeshKey) {
        v.mesh3d?.destroy();
        v.mesh3d = this.buildRoom3DMesh(room, s, powered);
        v.meshKey = nextMeshKey;
      }
    } else {
      drawFlatRoomFallback(v.flatFallback, room.type, totalW, ROOM_H, powered);
    }

    // Minimal clean status pips & slim progress bar tucked right into the 5px bottom frame
    const g = v.hudBar;
    g.clear();
    if (!isLift) {
      g.fillStyle(pal.accent, 0.9).fillRect(8, ROOM_H - 4, 20, 2.5);
      for (let i = 0; i < room.level; i++) {
        g.fillStyle(0xfacc15, 0.95).fillCircle(totalW - 11 - i * 9, ROOM_H - 3, 2.1);
      }
    }
    if (def.makes && def.harvestBatch > 0) {
      const pct = Math.min(1, room.harvest / Math.max(1, harvestTarget(room.type, room.level, span)));
      g.fillStyle(0x0b1220, 0.9).fillRect(34, ROOM_H - 4, totalW - 72, 2.5);
      g.fillStyle(room.harvestReady ? def.glowColor : pal.accent, 0.95).fillRect(34, ROOM_H - 4, (totalW - 72) * pct, 2.5);
    } else if (room.type === 'workshop' && room.craft) {
      const pct = Math.min(1, 1 - room.craft.remaining / Math.max(1, room.craft.duration));
      g.fillStyle(0x0b1220, 0.9).fillRect(34, ROOM_H - 4, totalW - 72, 2.5);
      g.fillStyle(0x2dd4bf, 0.95).fillRect(34, ROOM_H - 4, (totalW - 72) * pct, 2.5);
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

  private updateRoomOverlays(timeSec: number) {
    const s = this.store.state;
    drawStationHull(this.hull, s, cellX, cellY, ROOM_W, ROOM_H, timeSec);

    for (const room of s.rooms) {
      const v = this.rooms.get(room.id);
      if (!v) continue;
      const def = ROOM_TYPES[room.type];
      const totalW = ROOM_W * (room.width ?? 1);

      v.glow.clear();
      const collectable = this.isRoomCollectable(room) && !room.breach;
      if (collectable) {
        const pulse = 0.5 + 0.5 * Math.sin(timeSec * 5.0 + room.id);
        v.glow.lineStyle(6, def.glowColor, 0.16 + 0.22 * pulse).strokeRect(1, 1, totalW - 2, ROOM_H - 2);
        v.glow.lineStyle(2.8, def.glowColor, 0.72 + 0.28 * pulse).strokeRect(2, 2, totalW - 4, ROOM_H - 4);
        v.glow.lineStyle(1.1, 0xffffff, 0.4 + 0.45 * pulse).strokeRect(4, 4, totalW - 8, ROOM_H - 8);
        v.badge.setY(32 + Math.sin(timeSec * 4.4 + room.id) * 3);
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
        const fig = this.add.container(totalW * (0.28 + 0.46 * (i / Math.max(1, b.count - 1))), ROOM_H - 10, [g]);
        this.tweens.add({ targets: fig, y: ROOM_H - 15, duration: 240 + i * 40, yoyo: true, repeat: -1, ease: 'Sine.easeInOut' });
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
  // 2D Crew Sprites Standing Upright on the 3D Floor at z = -14
  // -------------------------------------------------------------------------

  private roomFor(c: CrewMember, s: StationState): Room {
    const room = c.roomId !== null ? s.rooms.find((r) => r.id === c.roomId) : undefined;
    return room ?? s.rooms.find((x) => x.type === 'command')!;
  }

  /** Projects a 3D point (wx, wy, z) with the exact same perspective as the World3D camera. */
  private projectTo2D(wx: number, wy: number, wz: number): { x: number; y: number; scale: number } {
    const s = this.camDist / Math.max(40, this.camDist - wz);
    return {
      x: this.camCenterX + (wx - this.camCenterX) * s,
      y: this.camCenterY + (wy - this.camCenterY) * s,
      scale: s,
    };
  }

  /** Finds the best X coordinate to travel vertically between decks (prefers built Transit Lifts). */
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

  /** Computes each crew member's distinct non-overlapping floor spot inside their room. */
  private crewSlotX(c: CrewMember, room: Room, s: StationState): number {
    const mates = s.crew.filter((m) => !m.away && this.roomFor(m, s).id === room.id).sort((a, b) => a.id - b.id);
    const idx = Math.max(0, mates.findIndex((m) => m.id === c.id));
    const count = Math.max(1, mates.length);
    const totalW = ROOM_W * (room.width ?? 1);
    const pad = 38;
    const usable = Math.max(20, totalW - pad * 2);
    if (count === 1) return cellX(room.col) + totalW * 0.36;
    return cellX(room.col) + pad + (usable * (idx + 0.5)) / count;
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
      const floorY = cellY(room.row) + ROOM_H - FRAME_T;
      const slotX = this.crewSlotX(c, room, s);

      if (v.roomKey !== roomKey && this.dragCrew?.id !== c.id) {
        v.roomKey = roomKey;
        if (!v.initialized) {
          v.initialized = true;
          v.wx = slotX;
          v.wy = floorY;
          v.targetX = slotX;
          v.path = [];
        } else {
          // Walk smoothly with magnetic boots along corridors & ride lifts upright between decks
          const sameDeck = Math.abs(v.wy - floorY) < 28;
          if (sameDeck) {
            v.path = [{ x: slotX, y: floorY }];
          } else {
            const shaftX = this.findVerticalShaftX(s, v.wx, slotX);
            v.path = [
              { x: shaftX, y: v.wy },
              { x: shaftX, y: floorY, vertical: true },
              { x: slotX, y: floorY },
            ];
          }
          v.targetX = slotX;
          v.pauseUntil = 0;
        }
      } else if (v.path.length === 0 && this.dragCrew?.id !== c.id) {
        v.targetX = slotX;
        v.wy = floorY;
      }

      v.body.setVisible(!c.away);
      const ko = c.health <= 0;
      v.body.setAlpha(ko ? 0.65 : 1);
      v.lvlBadge.setVisible(c.pendingLevelUps > 0 && !ko);
      const maxHp = crewMaxHp(c);
      v.hpBar.clear();
      if (c.health < maxHp && !ko) {
        const pct = Math.max(0, c.health / maxHp);
        v.hpBar.fillStyle(0x000000, 0.78).fillRect(-13, -72, 26, 4);
        v.hpBar.fillStyle(pct < 0.4 ? 0xff4d4d : 0x4ade80, 1).fillRect(-13, -72, 26 * pct, 4);
      }
    }
    for (const [id, v] of this.crew) if (!alive.has(id)) { v.body.destroy(); this.crew.delete(id); }
  }

  private makeCrew(c: CrewMember, artKey: string, artIdx: number): CrewView {
    const aura = this.add.graphics();
    // Soft grounded shadow under magnetic boots so crew stand out cleanly in both bright and dark rooms
    const shadow = this.add.ellipse(0, -1, 26, 7, 0x02040a, 0.55);
    const fallback = this.add.graphics();
    const bodyScale = crewBodyScale(artIdx);
    const baseScale = 0.275 * bodyScale;
    let rig: CrewRig | null = null;
    if (this.hasValidTexture(artKey)) {
      const p = RIG_PIVOTS[artIdx] ?? DEFAULT_RIG_PIVOT;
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
    const name = this.add.text(0, -76, `${c.name.split(' ')[0]} · Lv${c.level}`, {
      fontFamily: 'system-ui, sans-serif', fontSize: '10px', fontStyle: 'bold', color: '#f8fafc', stroke: '#05070f', strokeThickness: 3,
    }).setOrigin(0.5);
    const lvlBadge = this.add.text(0, -86, '▲ LVL UP!', {
      fontFamily: 'Chakra Petch, system-ui, sans-serif', fontSize: '11px', fontStyle: 'bold', color: '#ffe066',
      stroke: '#05070f', strokeThickness: 4,
    }).setOrigin(0.5).setVisible(c.pendingLevelUps > 0);
    const children: Phaser.GameObjects.GameObject[] = rig
      ? [aura, shadow, rig.root, gearFx, hpBar, name, lvlBadge]
      : [aura, shadow, fallback, gearFx, hpBar, name, lvlBadge];
    const body = this.add.container(0, 0, children).setDepth(10);
    return {
      body, aura, shadow, rig, fallback, gearFx, hpBar, name, lvlBadge,
      wx: 0, wy: 0, targetX: 0, pauseUntil: 0, walkPhase: 0, facing: 1,
      roomKey: '', artKey, artIdx, initialized: false, path: [],
    };
  }

  /** Animates crew standing upright on the 3D floor at z = -14 with magnetic-boot steps & exact camera perspective. */
  private animateCrew(time: number, dt: number) {
    const s = this.store.state;
    const timeSec = time / 1000;
    const showNames = this.cameras.main.zoom >= 0.92 * this.dpr;
    const lerp = Math.min(1, (dt / 1000) * 14);

    for (const c of s.crew) {
      const v = this.crew.get(c.id);
      if (!v || c.away) continue;
      const room = this.roomFor(c, s);
      const inBreach = !!room.breach;
      const fighting = s.boarders?.roomId === room.id;
      const floorY = cellY(room.row) + ROOM_H - FRAME_T;

      v.name.setAlpha(showNames ? 0.95 : 0);

      let walking = false;
      let ridingLift = false;

      if (c.health > 0 && this.dragCrew?.id !== c.id) {
        if (v.path.length > 0) {
          const wp = v.path[0];
          const dx = wp.x - v.wx;
          const dy = wp.y - v.wy;
          const dist = Math.hypot(dx, dy);
          const stepSpeed = (wp.vertical ? 95 : 58) * (dt / 1000);
          if (dist <= stepSpeed + 1.5) {
            v.wx = wp.x;
            v.wy = wp.y;
            v.path.shift();
          } else {
            v.wx += (dx / dist) * stepSpeed;
            v.wy += (dy / dist) * stepSpeed;
            if (wp.vertical) {
              ridingLift = true;
            } else {
              walking = true;
              v.facing = Math.sign(dx) || 1;
              v.walkPhase += (dt / 1000) * 8.5;
            }
          }
        } else {
          v.wy = floorY;
          const dx = v.targetX - v.wx;
          if (Math.abs(dx) > 2) {
            walking = true;
            const speed = 28 * (dt / 1000);
            v.wx += Math.sign(dx) * Math.min(Math.abs(dx), speed);
            v.facing = Math.sign(dx) || 1;
            v.walkPhase += (dt / 1000) * 7.2;
          }
        }
      }

      // Project crew's floor position at z = -14 using the exact same World3D camera!
      // Clamp foot Y above the bottom 5px front frame so the frame never cuts off their boots.
      if (this.dragCrew?.id !== c.id) {
        const proj = this.projectTo2D(v.wx, v.wy, CREW_Z);
        const maxFootY = (v.path.length === 0) ? (floorY - 1) : proj.y;
        v.body.setPosition(proj.x, Math.min(proj.y, maxFootY));
        v.body.setScale(proj.scale);
      }

      // Pulsating golden aura when ready to level up
      v.aura.clear();
      if (c.pendingLevelUps > 0 && c.health > 0) {
        const pulse = 0.5 + 0.5 * Math.sin(timeSec * 5.8 + c.id);
        v.aura.fillStyle(0xffe066, 0.16 + 0.20 * pulse).fillEllipse(0, -32, 36 + pulse * 8, 66 + pulse * 8);
        v.aura.lineStyle(2.2, 0xffe066, 0.72 + 0.28 * pulse).strokeEllipse(0, -32, 32 + pulse * 6, 62 + pulse * 6);
        v.lvlBadge.setY(-84 - pulse * 5);
      }
      if (ridingLift) {
        v.aura.fillStyle(0x38bdf8, 0.22).fillRoundedRect(-22, -74, 44, 78, 6);
        v.aura.lineStyle(2, 0x7fdbff, 0.92).strokeRoundedRect(-22, -74, 44, 78, 6);
      }

      // Compute smooth target joint angles (degrees)
      const restingInCommand = c.roomId === null && room.type === 'command' && !walking && !fighting && c.health > 0;
      let legF = 0, legB = 0, armF = 0, armB = 0, torsoA = 0, headA = 0, bob = 0, rootAngle = 0;

      if (c.health <= 0) {
        rootAngle = 90;
        armF = -20; armB = 20;
      } else if (walking) {
        // Deliberate magnetic-boot walk
        const sw = Math.sin(v.walkPhase);
        legF = sw * 24;
        legB = -sw * 24;
        armF = -sw * 20;
        armB = sw * 18;
        torsoA = 3 + Math.sin(v.walkPhase * 2) * 1.2;
        headA = -2 + Math.sin(v.walkPhase * 2) * 1.6;
        bob = Math.abs(Math.sin(v.walkPhase)) * 2.0;
      } else if (fighting) {
        legF = 10; legB = -12;
        armF = -70 + Math.sin(timeSec * 14 + c.id) * 6;
        armB = -42;
        torsoA = 5; headA = -4;
      } else if (c.pendingLevelUps > 0) {
        const wave = Math.sin(timeSec * 7 + c.id) * 14;
        armF = -132 + wave;
        armB = -132 - wave;
        headA = Math.sin(timeSec * 3.5 + c.id) * 5;
        bob = Math.abs(Math.sin(timeSec * 4.5 + c.id)) * 2.2;
      } else if (restingInCommand) {
        // Gentle zero-G resting drift in Command Deck (few px up/down, <= 8 deg tilt, upright)
        const drift = Math.sin(timeSec * 1.4 + c.id * 1.9);
        bob = 3 + drift * 2.8;
        rootAngle = Math.sin(timeSec * 0.9 + c.id) * 6;
        armF = -10 + drift * 7;
        armB = 8 - drift * 6;
        legF = 6 + drift * 4;
        legB = -4 - drift * 4;
        headA = Math.sin(timeSec * 1.1 + c.id) * 4;
      } else {
        // Working upright on the floor in magnetic boots
        const work = Math.sin(timeSec * 3.8 + c.id * 1.7);
        armF = -26 + work * 15;
        armB = -14 + Math.cos(timeSec * 3.2 + c.id) * 10;
        headA = Math.sin(timeSec * 1.5 + c.id) * 4.5;
        bob = Math.sin(timeSec * 2.2 + c.id) * 0.5;
      }

      if (v.rig) {
        const r = v.rig;
        r.root.setScale(v.facing * r.baseScale, r.baseScale);
        r.root.setAngle(Phaser.Math.Linear(r.root.angle, rootAngle, lerp));
        r.root.setY(-bob);
        r.legFront.angle = Phaser.Math.Linear(r.legFront.angle, legF, lerp);
        r.legBack.angle  = Phaser.Math.Linear(r.legBack.angle,  legB, lerp);
        r.armFront.angle = Phaser.Math.Linear(r.armFront.angle, armF, lerp);
        r.armBack.angle  = Phaser.Math.Linear(r.armBack.angle,  armB, lerp);
        r.torso.angle    = Phaser.Math.Linear(r.torso.angle,    torsoA, lerp);
        r.head.angle     = Phaser.Math.Linear(r.head.angle,     headA, lerp);
      } else {
        v.fallback.setScale(v.facing, 1);
        drawCrewFallback(v.fallback, c, walking ? v.walkPhase : 0, inBreach);
      }

      // Dynamic overlays: glass space helmet during hull breaches + held weapon/tool
      v.gearFx.clear();
      if (inBreach && v.rig) {
        const hy = -51 - bob;
        v.gearFx.fillStyle(0x7fdbff, 0.22).fillCircle(0, hy, 14);
        v.gearFx.lineStyle(1.8, 0xe2e8f0, 0.85).strokeCircle(0, hy, 14);
        v.gearFx.fillStyle(0xffffff, 0.5).fillEllipse(-4, hy - 6, 5.5, 2.5);
      }
      const held = (fighting && c.gear.weapon) ? GEAR_CATALOG[c.gear.weapon.kind]
        : (c.gear.weapon ? GEAR_CATALOG[c.gear.weapon.kind] : (c.gear.tool ? GEAR_CATALOG[c.gear.tool.kind] : null));
      if (held && v.rig && c.health > 0) {
        const rad = Phaser.Math.DegToRad(v.rig.armFront.angle);
        const shX = v.facing * (-v.rig.shX * v.rig.baseScale);
        const shY = -v.rig.shY * v.rig.baseScale - bob;
        const armLen = 15;
        const gx = shX - Math.sin(rad) * armLen * v.facing;
        const gy = shY + Math.cos(rad) * armLen;
        if (held.slot === 'weapon') {
          v.gearFx.fillStyle(0x1e293b, 1).fillRoundedRect(v.facing > 0 ? gx - 2 : gx - 10, gy - 2.5, 12, 5, 2);
          v.gearFx.fillStyle(held.color, 1).fillCircle(gx + v.facing * 9, gy, 2.8);
          v.gearFx.fillStyle(held.color, 0.3).fillCircle(gx + v.facing * 9, gy, 6);
        } else {
          v.gearFx.lineStyle(2.5, 0x94a3b8, 1).lineBetween(gx, gy + 2, gx + v.facing * 7, gy - 6);
          v.gearFx.fillStyle(held.color, 1).fillCircle(gx + v.facing * 7, gy - 6, 2.8);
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
      const d = Math.hypot(view.body.x - wx, view.body.y - 32 - wy);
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
    const clampZoom = (z: number) => Phaser.Math.Clamp(z, 0.12 * this.dpr, 2.5 * this.dpr);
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
    const zoom = Phaser.Math.Clamp(Math.min(w / (x1 - x0), usableH / (y1 - y0)), 0.12 * this.dpr, 1.35 * this.dpr);
    cam.setZoom(zoom);
    cam.centerOn((x0 + x1) / 2, (y0 + y1) / 2 + 12 * this.dpr / zoom);
  }

  focusRoom(roomId: number) {
    const r = this.store.state.rooms.find((x) => x.id === roomId);
    if (r) this.cameras.main.pan(cellX(r.col) + (ROOM_W * (r.width ?? 1)) / 2, cellY(r.row) + ROOM_H / 2 + 65, 300, 'Sine.easeInOut');
  }

  update(time: number, delta: number) {
    this.store.tick(Date.now());
    this.syncWorld3DCamera();
    this.updateRoomOverlays(time / 1000);
    this.animateCrew(time, delta);
    for (const st of this.stars) st.obj.x = (st.obj.x - st.speed * delta * 0.003 + 3000) % 3000;
  }
}
