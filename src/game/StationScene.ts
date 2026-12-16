/**
 * StationScene.ts — draws the station with Phaser and handles touches on it.
 *
 * Art note: everything here is drawn with simple shapes (placeholder art).
 * Later, real pictures can replace them: load images in preload() and use
 * this.add.image(...) where the room/crew shapes are drawn.
 *
 * This file only DRAWS the station. It never changes the game directly;
 * it asks the store (store.dispatch) or tells the menus (hooks.*) instead.
 */
import Phaser from 'phaser';
import {
  COMMAND_POS, GRID_COLS, GRID_ROWS, ROOM_TYPES, canBuildAt, crewInRoom, roomAt, slotsFor,
} from '../sim';
import type { CrewMember, Room, RoomTypeId, StationState } from '../sim';
import type { StationStore } from '../sync/store';
import { play } from '../ui/sfx';
import { drawRoomInterior, makeEarthTexture, makeNebulaTexture } from './art';

/** Size of one room on screen (in "world" pixels before zoom). */
export const ROOM_W = 170;
export const ROOM_H = 110;
const GAP = 16;
/** Space on the left for the docked ship. */
const SHIP_SPACE = 190;

export const cellX = (col: number) => SHIP_SPACE + col * (ROOM_W + GAP);
export const cellY = (row: number) => row * (ROOM_H + GAP);

/** Things the scene asks the menus (ui.ts) to do. */
export interface SceneHooks {
  openRoom(roomId: number): void;
  buildAt(col: number, row: number): void;
  /** Tapped empty space: close any open menu. */
  tapNothing(): void;
  /** Tapped an escape pod. */
  openPods(): void;
}

interface RoomView {
  box: Phaser.GameObjects.Container;
  bg: Phaser.GameObjects.Graphics;
  label: Phaser.GameObjects.Text;
  icon: Phaser.GameObjects.Text;
  info: Phaser.GameObjects.Text;
  breach: Phaser.GameObjects.Container;
  breachBar: Phaser.GameObjects.Graphics;
  dark: Phaser.GameObjects.Rectangle;
  key: string;
}

interface CrewView {
  body: Phaser.GameObjects.Container;
  name: Phaser.GameObjects.Text;
  targetX: number;
  pauseUntil: number;
  roomKey: string;
  color: number;
}

const darker = (c: number, f: number) => {
  const r = ((c >> 16) & 255) * f, g = ((c >> 8) & 255) * f, b = (c & 255) * f;
  return (Math.round(r) << 16) | (Math.round(g) << 8) | Math.round(b);
};

export class StationScene extends Phaser.Scene {
  private store!: StationStore;
  private hooks!: SceneHooks;
  private dpr = 1;

  private rooms = new Map<number, RoomView>();
  private crew = new Map<number, CrewView>();
  private links!: Phaser.GameObjects.Graphics;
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

  constructor() {
    super('station');
  }

  init(data: { store: StationStore; hooks: SceneHooks; dpr: number }) {
    this.store = data.store;
    this.hooks = data.hooks;
    this.dpr = data.dpr;
  }

  create() {
    this.cameras.main.setBackgroundColor('#05070f');
    this.drawBackdrop();
    this.links = this.add.graphics().setDepth(1);
    this.ship = this.makeShip();
    this.shipAway = this.add.text(70, cellY(COMMAND_POS.row) + ROOM_H / 2, '', {
      fontFamily: 'system-ui, sans-serif', fontSize: '13px', color: '#9fb3d9', align: 'center',
    }).setOrigin(0.5).setDepth(3);

    this.setupInput();
    this.store.onChange(() => this.sync());
    this.sync();
    this.fitCamera();
    this.scale.on('resize', () => this.fitCamera());
  }

  // -------------------------------------------------------------------------
  // Background: stars and what is left of Earth
  // -------------------------------------------------------------------------

  private drawBackdrop() {
    // Stars stay still on screen (scrollFactor 0) with a slow drift.
    const w = 3000, h = 2000;
    makeNebulaTexture(this, 'nebula', 1500, 1000);
    this.add.image(-400, -300, 'nebula').setOrigin(0).setScale(2.4).setScrollFactor(0.04).setDepth(-12);
    for (let i = 0; i < 120; i++) {
      const s = this.add.circle(Math.random() * w, Math.random() * h, Math.random() < 0.9 ? 1.2 : 2.2, 0xffffff, 0.3 + Math.random() * 0.7);
      s.setScrollFactor(0.05).setDepth(-10);
      this.stars.push({ obj: s, speed: 0.5 + Math.random() * 2 });
    }
    // The ruined Earth, glowing orange and red (painted in art.ts).
    makeEarthTexture(this, 'earth', 1024);
    const earth = this.add.image(900, 1350, 'earth').setScale(1.25).setScrollFactor(0.15).setDepth(-5);
    this.tweens.add({ targets: earth, angle: 360, duration: 600_000, repeat: -1 }); // a very slow spin
  }

  /** The docked spaceship, drawn with shapes. */
  private makeShip(): Phaser.GameObjects.Container {
    const y = cellY(COMMAND_POS.row) + ROOM_H / 2;
    const g = this.add.graphics();
    // hull (nose points right, toward the station)
    g.fillStyle(0xb8c2d6, 1).fillRoundedRect(-70, -22, 120, 44, 18);
    g.fillStyle(0x8792a8, 1).fillTriangle(-50, -22, -80, -50, -10, -22).fillTriangle(-50, 22, -80, 50, -10, 22);
    // cockpit window
    g.fillStyle(0x2a3f66, 1).fillRoundedRect(18, -12, 28, 24, 8);
    g.fillStyle(0x7fdbff, 0.6).fillRoundedRect(32, -9, 10, 8, 3);
    // engine glow at the back
    g.fillStyle(0xff8c42, 0.9).fillTriangle(-70, -12, -98, 0, -70, 12);
    // docking tube to the Command Deck
    g.fillStyle(0x5d6b85, 1).fillRect(48, -9, SHIP_SPACE - 150, 18);
    const label = this.add.text(-14, 30, 'SHIP', { fontFamily: 'system-ui, sans-serif', fontSize: '11px', color: '#9fb3d9' }).setOrigin(0.5, 0);
    const flame = this.add.triangle(-84, 0, 0, -9, -26, 0, 0, 9, 0xffd23f, 0.9);
    this.tweens.add({ targets: flame, scaleX: 0.6, alpha: 0.6, duration: 120, yoyo: true, repeat: -1 });
    // Hull panel lines and windows
    g.lineStyle(1, 0x5d6b85, 0.8).lineBetween(-40, -22, -40, 22).lineBetween(0, -22, 0, 22);
    g.fillStyle(0x7fdbff, 0.7).fillCircle(-25, -6, 3).fillCircle(-14, -6, 3).fillCircle(-3 + 12, -6, 3);
    return this.add.container(105, y, [flame, g, label]).setDepth(2);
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
      const key = `${room.type}@${room.col},${room.row}`;
      if (v && v.key !== key) { v.box.destroy(); this.rooms.delete(room.id); v = undefined; }
      if (!v) { v = this.makeRoom(room, key); this.rooms.set(room.id, v); }
      this.updateRoom(v, room, s);
    }
    for (const [id, v] of this.rooms) if (!alive.has(id)) { v.box.destroy(); this.rooms.delete(id); }
    this.drawLinks(s);
    this.syncCrew(s);
    this.drawGhosts();
    this.syncBoarders(s);
    this.syncPods(s);
    // Ship: hidden while flying a mission
    const m = s.mission;
    this.ship.setVisible(!m);
    this.shipAway.setText(m ? `Ship away\n${Math.ceil(m.remaining)}s left` : '');
  }

  private makeRoom(room: Room, key: string): RoomView {
    const def = ROOM_TYPES[room.type];
    const bg = this.add.graphics();
    const props = this.add.graphics();
    drawRoomInterior(props, room.type, ROOM_W, ROOM_H);
    const label = this.add.text(10, 8, def.label, {
      fontFamily: 'system-ui, sans-serif', fontSize: '15px', fontStyle: 'bold', color: '#ffffff',
    });
    const icon = this.add.text(ROOM_W - 8, 6, def.icon, { fontSize: '18px' }).setOrigin(1, 0).setAlpha(0.9);
    const info = this.add.text(10, ROOM_H - 22, '', { fontFamily: 'system-ui, sans-serif', fontSize: '12px', color: '#d6e2ff' });
    const dark = this.add.rectangle(ROOM_W / 2, ROOM_H / 2, ROOM_W, ROOM_H, 0x000000, 0.55).setVisible(false);

    // Hull breach overlay
    const flash = this.add.rectangle(ROOM_W / 2, ROOM_H / 2, ROOM_W, ROOM_H, 0xff2a2a, 0.35);
    this.tweens.add({ targets: flash, alpha: 0.08, duration: 550, yoyo: true, repeat: -1 });
    const crack = this.add.graphics();
    crack.lineStyle(3, 0x000000, 0.9);
    const cx = ROOM_W * 0.62, cy = ROOM_H * 0.45;
    for (let i = 0; i < 7; i++) {
      const a = (i / 7) * Math.PI * 2 + 0.3;
      crack.lineBetween(cx, cy, cx + Math.cos(a) * (14 + (i % 3) * 9), cy + Math.sin(a) * (12 + (i % 2) * 8));
    }
    crack.fillStyle(0x000000, 1).fillCircle(cx, cy, 5);
    const warn = this.add.text(ROOM_W / 2, 30, 'HULL BREACH\ntap to fix', {
      fontFamily: 'system-ui, sans-serif', fontSize: '13px', fontStyle: 'bold', color: '#ffffff', align: 'center',
      stroke: '#000000', strokeThickness: 3,
    }).setOrigin(0.5, 0);
    const breachBar = this.add.graphics();
    // The breach overlay sits above the crew (depth 12) so the warning is always readable.
    const breach = this.add.container(cellX(room.col), cellY(room.row), [flash, crack, warn, breachBar]).setVisible(false).setDepth(12);

    const box = this.add.container(cellX(room.col), cellY(room.row), [bg, props, icon, label, info, dark]).setDepth(5);
    box.once('destroy', () => breach.destroy());
    // Pop-in animation for new rooms
    box.setScale(0.6).setAlpha(0);
    this.tweens.add({ targets: box, scale: 1, alpha: 1, duration: 260, ease: 'Back.Out' });
    return { box, bg, label, icon, info, breach, breachBar, dark, key };
  }

  private updateRoom(v: RoomView, room: Room, s: StationState) {
    const def = ROOM_TYPES[room.type];
    const g = v.bg;
    g.clear();
    g.fillStyle(darker(def.color, 0.55), 1).fillRoundedRect(0, 0, ROOM_W, ROOM_H, 10);
    g.fillStyle(darker(def.color, 0.8), 1).fillRoundedRect(4, 4, ROOM_W - 8, 26, 7);
    g.lineStyle(2, def.color, 1).strokeRoundedRect(0, 0, ROOM_W, ROOM_H, 10);
    // Level stars
    for (let i = 0; i < room.level; i++) g.fillStyle(0xffd23f, 1).fillCircle(ROOM_W - 14 - i * 11, ROOM_H - 12, 4);

    const workers = crewInRoom(s, room.id);
    const slots = slotsFor(room);
    v.info.setText(slots > 0 ? `Crew ${workers.length}/${slots}` : room.type === 'command' ? 'Rest area' : '');
    const needsPower = def.power > 0 && workers.length > 0;
    v.dark.setVisible(needsPower && s.resources.power <= 0 && !room.breach);

    v.breach.setVisible(!!room.breach);
    v.breachBar.clear();
    if (room.breach) {
      const p = 1 - room.breach.hp / room.breach.maxHp;
      v.breachBar.fillStyle(0x000000, 0.6).fillRect(20, ROOM_H - 40, ROOM_W - 40, 8);
      v.breachBar.fillStyle(0x6bd968, 1).fillRect(20, ROOM_H - 40, (ROOM_W - 40) * p, 8);
    }
  }

  /** Struts and tubes joining neighbouring rooms. */
  private drawLinks(s: StationState) {
    const g = this.links;
    g.clear();
    for (const r of s.rooms) {
      // Same-type neighbours get a wide glowing link in the room's colour (they share a +20% bonus).
      const right = roomAt(s, r.col + 1, r.row);
      if (right) {
        const linked = right.type === r.type;
        g.fillStyle(linked ? ROOM_TYPES[r.type].color : 0x4a5670, 1);
        g.fillRect(cellX(r.col) + ROOM_W - 2, cellY(r.row) + (linked ? 10 : ROOM_H / 2 - 12), GAP + 4, linked ? ROOM_H - 20 : 24);
      }
      const below = roomAt(s, r.col, r.row + 1);
      if (below) {
        const linked = below.type === r.type;
        g.fillStyle(linked ? ROOM_TYPES[r.type].color : 0x4a5670, 1);
        g.fillRect(cellX(r.col) + (linked ? 10 : ROOM_W / 2 - 12), cellY(r.row) + ROOM_H - 2, linked ? ROOM_W - 20 : 24, GAP + 4);
      }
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
      const figs: Phaser.GameObjects.Container[] = [];
      const outline = this.add.graphics();
      outline.lineStyle(4, 0xff2a2a, 1).strokeRoundedRect(-2, -2, ROOM_W + 4, ROOM_H + 4, 12);
      this.tweens.add({ targets: outline, alpha: 0.2, duration: 400, yoyo: true, repeat: -1 });
      const label = this.add.text(ROOM_W / 2, -26, b.kind === 'pirates' ? 'PIRATES' : 'ALIENS', {
        fontFamily: 'system-ui, sans-serif', fontSize: '13px', fontStyle: 'bold', color: '#ff6b6b', stroke: '#000000', strokeThickness: 4,
      }).setOrigin(0.5);
      const bar = this.add.graphics();
      for (let i = 0; i < b.count; i++) {
        const g = this.add.graphics();
        if (b.kind === 'pirates') {
          g.fillStyle(0x3a1414, 1).fillRoundedRect(-6, -10, 5, 10, 2).fillRoundedRect(1, -10, 5, 10, 2);
          g.fillStyle(0x9b1d1d, 1).fillRoundedRect(-8, -26, 16, 18, 4);
          g.fillStyle(0x2b2b2b, 1).fillCircle(0, -33, 8);
          g.fillStyle(0xff3030, 1).fillRect(-5, -35, 10, 3); // red visor slit
        } else {
          g.fillStyle(0x3fbf5a, 1).fillEllipse(0, -14, 26, 28);
          g.fillStyle(0x2a8a3e, 1).fillTriangle(-12, -4, -18, 2, -8, 0).fillTriangle(12, -4, 18, 2, 8, 0);
          g.fillStyle(0xffffff, 1).fillCircle(-5, -20, 4).fillCircle(5, -20, 4);
          g.fillStyle(0x000000, 1).fillCircle(-5, -20, 2).fillCircle(5, -20, 2);
        }
        const fig = this.add.container(ROOM_W * (0.3 + 0.45 * (i / Math.max(1, b.count - 1))), ROOM_H - 30, [g]);
        this.tweens.add({ targets: fig, y: ROOM_H - 36, duration: 260 + i * 40, yoyo: true, repeat: -1, ease: 'Sine.easeInOut' });
        figs.push(fig);
      }
      const box = this.add.container(cellX(room.col), cellY(room.row), [outline, ...figs, bar, label]).setDepth(13);
      this.boarderView = { box, bar, figs, key };
    }
    const p = Math.max(0, b.hp / b.maxHp);
    // A zap every time the boarders lose health (someone is fighting them)
    if (this.lastBoarderHp !== null && b.hp < this.lastBoarderHp) {
      play('fight');
      for (const f of this.boarderView.figs) this.tweens.add({ targets: f, x: f.x + 4, duration: 50, yoyo: true });
    }
    this.lastBoarderHp = b.hp;
    this.boarderView.bar.clear();
    this.boarderView.bar.fillStyle(0x000000, 0.7).fillRect(10, -16, ROOM_W - 20, 8);
    this.boarderView.bar.fillStyle(0xff4d4d, 1).fillRect(10, -16, (ROOM_W - 20) * p, 8);
  }

  /** Escape pods floating above the station with a blinking beacon. */
  private syncPods(s: StationState) {
    const alive = new Set(s.pods.map((p) => p.id));
    for (const [id, v] of this.podViews) if (!alive.has(id)) {
      this.tweens.add({ targets: v, alpha: 0, x: v.x + 200, duration: 800, onComplete: () => v.destroy() });
      this.podViews.delete(id);
    }
    const top = Math.min(...s.rooms.map((r) => r.row));
    s.pods.forEach((p, i) => {
      if (this.podViews.has(p.id)) return;
      const g = this.add.graphics();
      g.fillStyle(0xe8eef8, 1).fillEllipse(0, 0, 44, 26);
      g.fillStyle(0xff8c42, 1).fillRect(-22, -3, 44, 6);
      g.fillStyle(0x1d2b4f, 1).fillCircle(10, -2, 6);
      g.fillStyle(0x7fdbff, 0.7).fillCircle(8, -4, 2);
      const beacon = this.add.circle(-6, -14, 4, 0x7fdbff);
      this.tweens.add({ targets: beacon, alpha: 0.1, duration: 400, yoyo: true, repeat: -1 });
      const x = cellX(1 + i * 2) + 40, y = cellY(top) - 70;
      const c = this.add.container(x - 300, y, [g, beacon]).setDepth(3).setAngle(-10);
      this.tweens.add({ targets: c, x, duration: 1500, ease: 'Sine.easeOut' });
      this.tweens.add({ targets: c, y: y - 8, angle: 10, duration: 1800, yoyo: true, repeat: -1, ease: 'Sine.easeInOut' });
      this.podViews.set(p.id, c);
    });
  }

  // -------------------------------------------------------------------------
  // Crew figures
  // -------------------------------------------------------------------------

  private roomRectFor(c: CrewMember, s: StationState) {
    const room = c.roomId !== null ? s.rooms.find((r) => r.id === c.roomId) : undefined;
    const r = room ?? s.rooms.find((x) => x.type === 'command')!;
    return { x: cellX(r.col), y: cellY(r.row), key: `${r.id}` };
  }

  private syncCrew(s: StationState) {
    const alive = new Set<number>();
    for (const c of s.crew) {
      alive.add(c.id);
      let v = this.crew.get(c.id);
      if (!v || v.color !== c.color) {
        v?.body.destroy();
        v = this.makeCrew(c);
        this.crew.set(c.id, v);
      }
      const rect = this.roomRectFor(c, s);
      if (v.roomKey !== rect.key && this.dragCrew?.id !== c.id) {
        v.roomKey = rect.key;
        // Walk in from where they are; pick a spot in the new room
        v.body.setPosition(rect.x + 20 + Math.random() * (ROOM_W - 40), rect.y + ROOM_H - 30);
        v.targetX = rect.x + 20 + Math.random() * (ROOM_W - 40);
      }
      v.body.setVisible(!c.away);
      const ko = c.health <= 0;
      v.body.setAngle(ko ? 90 : 0).setAlpha(ko ? 0.6 : 1);
    }
    for (const [id, v] of this.crew) if (!alive.has(id)) { v.body.destroy(); this.crew.delete(id); }
  }

  private makeCrew(c: CrewMember): CrewView {
    const g = this.add.graphics();
    // legs
    g.fillStyle(darker(c.color, 0.6), 1).fillRoundedRect(-6, -10, 5, 10, 2).fillRoundedRect(1, -10, 5, 10, 2);
    // body
    g.fillStyle(c.color, 1).fillRoundedRect(-8, -26, 16, 18, 5);
    // backpack
    g.fillStyle(darker(c.color, 0.7), 1).fillRoundedRect(-11, -24, 4, 12, 2);
    // helmet + visor
    g.fillStyle(0xe8eef8, 1).fillCircle(0, -33, 8);
    g.fillStyle(0x1d2b4f, 1).fillRoundedRect(-2, -37, 9, 7, 3);
    const name = this.add.text(0, -52, c.name.split(' ')[0], {
      fontFamily: 'system-ui, sans-serif', fontSize: '11px', color: '#ffffff', stroke: '#000000', strokeThickness: 3,
    }).setOrigin(0.5);
    const body = this.add.container(0, 0, [g, name]).setDepth(10);
    return { body, name, targetX: 0, pauseUntil: 0, roomKey: '', color: c.color };
  }

  /** Little wandering walk inside each room. */
  private walkCrew(time: number, dt: number) {
    const s = this.store.state;
    for (const c of s.crew) {
      const v = this.crew.get(c.id);
      if (!v || c.away || c.health <= 0 || this.dragCrew?.id === c.id) continue;
      if (time < v.pauseUntil) continue;
      const dx = v.targetX - v.body.x;
      if (Math.abs(dx) < 2) {
        const rect = this.roomRectFor(c, s);
        v.targetX = rect.x + 18 + Math.random() * (ROOM_W - 36);
        v.pauseUntil = time + 800 + Math.random() * 2500;
        continue;
      }
      const speed = (c.roomId === null ? 14 : 24) * (dt / 1000);
      v.body.x += Math.sign(dx) * Math.min(Math.abs(dx), speed);
      v.body.setScale(Math.sign(dx) || 1, 1);
      v.name.setScale(Math.sign(dx) || 1, 1); // keep the name readable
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
        g.fillStyle(def.color, 0.18).fillRoundedRect(0, 0, ROOM_W, ROOM_H, 10);
        g.lineStyle(2, 0x9fe8ff, 0.9).strokeRoundedRect(0, 0, ROOM_W, ROOM_H, 10);
        const plus = this.add.text(ROOM_W / 2, ROOM_H / 2, '+', { fontFamily: 'system-ui', fontSize: '44px', color: '#9fe8ff' }).setOrigin(0.5);
        const c = this.add.container(cellX(col), cellY(row), [g, plus]).setDepth(4);
        this.tweens.add({ targets: c, alpha: 0.45, duration: 600, yoyo: true, repeat: -1 });
        this.ghosts.push(c);
      }
    }
  }

  // -------------------------------------------------------------------------
  // Touch: tap rooms, drag crew between rooms, drag to pan, pinch to zoom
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
    let bestD = 26;
    for (const [id, view] of this.crew) {
      if (!view.body.visible) continue;
      const d = Math.hypot(view.body.x - wx, view.body.y - 22 - wy);
      if (d < bestD) { bestD = d; best = { id, view }; }
    }
    return best;
  }

  /**
   * Touch handling. We track every finger ourselves from the browser's own
   * pointer events (not Phaser's pointer1/pointer2), so a finger that lifts
   * over a menu, or a touch the phone cancels, can never get "stuck" down.
   * One finger = pan (or drag a crew member, or tap). Two fingers = pinch zoom.
   */
  private setupInput() {
    const cam = this.cameras.main;
    const canvas = this.game.canvas;
    const fingers = new Map<number, { x: number; y: number }>();
    let pinch: { dist: number; zoom: number; mid: { x: number; y: number }; world: { x: number; y: number } } | null = null;
    let tapCancelled = false; // a pinch happened during this touch: don't treat the release as a tap

    /** Converts a browser event position to canvas pixels (canvas is size x dpr). */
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
      this.sync();
    };
    const startPinch = () => {
      dropCrew();
      tapCancelled = true;
      const { dist, mid } = twoFingers();
      const world = cam.getWorldPoint(mid.x, mid.y);
      pinch = { dist, zoom: cam.zoom, mid, world: { x: world.x, y: world.y } };
    };
    /** Forget every finger (app hidden, window lost focus, etc.). */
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
        if (fingers.size > 2) { // 3+ fingers: keep only the newest two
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
      if (this.dragCrew) this.dragCrew.view.body.setDepth(20).setScale(1.25);
    });

    window.addEventListener('pointermove', (e) => {
      if (!fingers.has(e.pointerId)) return;
      const p = toCanvas(e);
      fingers.set(e.pointerId, p);
      if (pinch && fingers.size === 2) {
        const { dist, mid } = twoFingers();
        const z = clampZoom(pinch.zoom * (dist / pinch.dist));
        cam.setZoom(z);
        // Keep the spot that was between the fingers under the fingers (zoom + pan together).
        // Phaser camera: world = scroll + size/2 + (screen - size/2) / zoom.
        const hw = cam.width / 2, hh = cam.height / 2;
        cam.setScroll(pinch.world.x - hw - (mid.x - hw) / z, pinch.world.y - hh - (mid.y - hh) / z);
        return;
      }
      if (!this.downAt || fingers.size !== 1) return;
      const dx = p.x - this.downAt.x, dy = p.y - this.downAt.y;
      if (Math.hypot(dx, dy) > 8 * this.dpr) this.moved = true;
      if (this.dragCrew) {
        const w = cam.getWorldPoint(p.x, p.y);
        this.dragCrew.view.body.setPosition(w.x, w.y + 22);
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
        // One finger still down after a pinch: carry on panning from where it is now.
        const rest = [...fingers.values()][0];
        if (rest) { startPan(rest.x, rest.y); this.moved = true; } else this.downAt = null;
        return;
      }
      if (cancelled) { dropCrew(); this.downAt = null; return; }
      const w = cam.getWorldPoint(p.x, p.y);
      const cell = this.cellAt(w.x, w.y);
      const s = this.store.state;
      if (this.dragCrew) {
        const drag = this.dragCrew;
        this.dragCrew = null;
        drag.view.body.setDepth(10).setScale(1);
        if (this.moved) {
          const room = cell ? roomAt(s, cell.col, cell.row) : undefined;
          if (room) this.store.dispatch({ type: 'assign', crewId: drag.id, roomId: room.type === 'command' ? null : room.id });
          drag.view.roomKey = ''; // snap them into place in their (new or old) room
          this.sync();
          this.downAt = null;
          return;
        }
      }
      if (!this.moved && this.downAt) {
        if (this.buildType && cell && canBuildAt(s, cell.col, cell.row, GRID_COLS, GRID_ROWS)) {
          this.hooks.buildAt(cell.col, cell.row);
        } else {
          const room = cell ? roomAt(s, cell.col, cell.row) : undefined;
          const pod = [...this.podViews.values()].some((v) => Math.hypot(v.x - w.x, v.y - w.y) < 40);
          if (room) this.hooks.openRoom(room.id);
          else if (pod) this.hooks.openPods();
          else this.hooks.tapNothing();
        }
      }
      this.downAt = null;
    };
    window.addEventListener('pointerup', (e) => release(e, false));
    window.addEventListener('pointercancel', (e) => release(e, true));
    canvas.addEventListener('lostpointercapture', (e) => { if (fingers.has(e.pointerId)) release(e, true); });
    window.addEventListener('blur', resetAll);
    document.addEventListener('visibilitychange', resetAll);

    // Mouse wheel zoom (for the browser version).
    canvas.addEventListener('wheel', (e) => {
      e.preventDefault();
      cam.setZoom(clampZoom(cam.zoom * (e.deltaY > 0 ? 0.9 : 1.1)));
    }, { passive: false });
  }

  /** Forgets any fingers still marked as down. Set in setupInput. */
  resetGestures: () => void = () => {};

  /** Zoom and centre so the whole station fits on screen. */
  fitCamera() {
    const s = this.store.state;
    const cam = this.cameras.main;
    // The box around the ship and every room, plus one empty ring for building.
    const x0 = 0, x1 = cellX(Math.max(...s.rooms.map((r) => r.col))) + ROOM_W + 30;
    const y0 = cellY(Math.min(...s.rooms.map((r) => r.row))) - 30;
    const y1 = cellY(Math.max(...s.rooms.map((r) => r.row))) + ROOM_H + 30;
    const w = this.scale.width, h = this.scale.height;
    // Leave room for the menus at the top and bottom of the screen.
    const usableH = h - 230 * this.dpr;
    const zoom = Phaser.Math.Clamp(Math.min(w / (x1 - x0), usableH / (y1 - y0)), 0.35 * this.dpr, 1.4 * this.dpr);
    cam.setZoom(zoom);
    cam.centerOn((x0 + x1) / 2, (y0 + y1) / 2 + 20 * this.dpr / zoom);
  }

  /** Moves the camera to show a room. */
  focusRoom(roomId: number) {
    const r = this.store.state.rooms.find((x) => x.id === roomId);
    if (r) this.cameras.main.pan(cellX(r.col) + ROOM_W / 2, cellY(r.row) + ROOM_H / 2 + 60, 300, 'Sine.easeInOut');
  }

  update(time: number, delta: number) {
    this.store.tick(Date.now());
    this.walkCrew(time, delta);
    for (const st of this.stars) st.obj.x = (st.obj.x - st.speed * delta * 0.003 + 3000) % 3000;
  }
}
