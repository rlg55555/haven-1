/**
 * main.ts — starts the game.
 *
 *   sim/      the rules (what happens each second, what players can do)
 *   sync/     saving and co-op sharing (store.ts is the one source of truth)
 *   game/     drawing the station with Phaser
 *   ui/       menus and buttons (plain HTML)
 *   content/  editable text files: space facts and quiz questions
 */
import Phaser from 'phaser';
import { StationScene } from './game/StationScene';
import { StationStore } from './sync/store';
import { GameUI } from './ui/ui';
import { SAVE_MARKER } from './ui/reporter';
import { Updater } from './updates/updater';

const store = new StationStore();
const updater = new Updater();
// Draw at the phone's real pixel density (capped at 2 so older phones stay smooth).
const dpr = Math.min(2, window.devicePixelRatio || 1);

let ui: GameUI | null = null;
const hooks = {
  openRoom: (id: number) => ui?.openRoom(id),
  openCrew: (id: number) => ui?.openCrew(id),
  openShip: () => ui?.openShip(),
  buildAt: (c: number, r: number) => ui?.buildAt(c, r),
  tapNothing: () => ui?.tapNothing(),
  openPods: () => ui?.openPods(),
};

const game = new Phaser.Game({
  type: Phaser.AUTO,
  parent: 'game',
  width: window.innerWidth * dpr,
  height: window.innerHeight * dpr,
  backgroundColor: '#05070f',
  scale: { mode: Phaser.Scale.NONE, zoom: 1 / dpr },
  render: { antialias: true },
  banner: false,
});

game.events.once('ready', () => {
  game.scene.add('station', StationScene, true, { store, hooks, dpr });
  const scene = game.scene.getScene('station') as StationScene;
  ui = new GameUI(store, scene, updater);
  ui.bindSelects();
  store.start().catch(() => undefined);
  document.getElementById('loading')?.remove();
  // Quietly look for a newer build at startup; the Menu button turns red if there is one.
  updater.check(true).then(() => {
    if (updater.phase === 'available') ui?.toast(`Update ready: build ${updater.latest?.number}. Open Menu to install it.`, 'good');
  });
});

window.addEventListener('resize', () => {
  game.scale.resize(window.innerWidth * dpr, window.innerHeight * dpr);
});

// Handy for debugging in the browser console: haven.store.state
(window as any).haven = {
  store,
  game,
  /** Testing: haven.replay(text of a problem report's details file) loads that station and camera. */
  replay(details: string) {
    const i = details.indexOf(SAVE_MARKER);
    store.replay(i >= 0 ? details.slice(i + SAVE_MARKER.length) : details);
    const m = /Camera: zoom ([\d.]+), scroll (-?\d+),(-?\d+)/.exec(details);
    const cam = (game.scene.getScene('station') as StationScene).cameras.main;
    if (m) { cam.setZoom(Number(m[1])); cam.setScroll(Number(m[2]), Number(m[3])); }
  },
};

// Save when the app goes to the background.
document.addEventListener('visibilitychange', () => store.tick(Date.now()));
