/**
 * reporter.ts — the "Report a problem" button in the Menu.
 *
 * 1. When the Menu opens, we quietly take a picture of the screen as it was just before
 *    (the station plus the buttons and panels on top), and copy the save data and camera.
 * 2. "Report a problem" shows that picture. You draw on it with a finger to circle the
 *    problem, and type (or talk, with the keyboard's 🎤) what went wrong.
 * 3. "Send report" opens Android's normal share menu with the picture and a details file.
 *    Pick the Claude app (or email, Drive, etc.).
 *
 * The details file ends with the save data, so a fix can be tested on the exact station
 * that had the problem: in the browser version, run  haven.replay(<the details text>)  in
 * the console.
 *
 * The Android side is shareReport() in android/app/src/main/java/com/rlg55555/haven1/UpdaterPlugin.java.
 */
import { Capacitor, registerPlugin } from '@capacitor/core';
import { domToCanvas } from 'modern-screenshot';
import type Phaser from 'phaser';
import type { StationStore } from '../sync/store';

interface ReportNative {
  shareReport(o: { image: string; details: string; text: string }): Promise<void>;
  info(): Promise<{ build: number; versionName?: string }>;
}
const Native = registerPlugin<ReportNative>('Updater');

/** Everything we grab when the Menu opens. */
interface Capture {
  image: HTMLCanvasElement | null;
  at: Date;
  save: string;
  camera: string;
  screen: string;
  before: string;
}

/** Biggest side of the saved picture, in pixels (keeps the file small enough to share). */
const MAX_SIDE = 1400;
/** Marker line in the details file. Everything after it is the save data. */
export const SAVE_MARKER = '----- SAVE DATA (for testing a fix) -----';

export class Reporter {
  private last: Capture | null = null;
  private capturing: Promise<void> | null = null;
  private strokes: { x: number; y: number }[][] = [];

  constructor(
    private store: StationStore,
    private game: Phaser.Game,
    private camera: () => Phaser.Cameras.Scene2D.Camera,
    private toast: (msg: string) => void,
  ) {}

  /**
   * Takes the picture + save data. Call BEFORE the Menu is drawn.
   * `before` is a few words about what was open (e.g. "Room panel: Solar Array").
   */
  capture(before: string): Promise<void> {
    const cam = this.camera();
    const s = this.store.state;
    const trimmed = { ...s, log: s.log.slice(-40) }; // the full log isn't needed to reproduce a problem
    const base: Capture = {
      image: null,
      at: new Date(),
      save: JSON.stringify(trimmed),
      camera: `zoom ${cam.zoom.toFixed(3)}, scroll ${cam.scrollX.toFixed(0)},${cam.scrollY.toFixed(0)}`,
      screen: `${window.innerWidth}x${window.innerHeight} @${window.devicePixelRatio}x`,
      before,
    };
    this.last = base;
    const job = this.grabScreen()
      .then((img) => { if (this.last === base) base.image = img; })
      .catch(() => undefined);
    // Never hold the Menu up for long, even if the picture is slow.
    this.capturing = Promise.race([job, new Promise<void>((r) => setTimeout(r, 1000))]);
    return this.capturing;
  }

  /** Station picture (from Phaser) with the buttons and panels (from the page) laid on top. */
  private async grabScreen(): Promise<HTMLCanvasElement> {
    const gameCanvas = this.game.canvas;
    const t0 = performance.now();
    const station = await new Promise<HTMLImageElement | null>((resolve) => {
      // Phaser takes the picture right after its next frame is drawn.
      this.game.renderer.snapshot((img) => resolve(img instanceof HTMLImageElement ? img : null), 'image/jpeg', 0.9);
    });
    const w = window.innerWidth, h = window.innerHeight;
    const scale = Math.min(window.devicePixelRatio || 1, MAX_SIDE / Math.max(w, h));
    const out = document.createElement('canvas');
    out.width = Math.round(w * scale);
    out.height = Math.round(h * scale);
    const g = out.getContext('2d')!;
    g.fillStyle = '#05070f';
    g.fillRect(0, 0, out.width, out.height);
    if (station) g.drawImage(station, 0, 0, out.width, out.height);
    const t1 = performance.now();
    try {
      const ui = await domToCanvas(document.body, {
        width: w, height: h, scale, backgroundColor: null, font: false, timeout: 1200,
        style: { background: 'transparent' }, // let the station show through
        filter: (el) => el !== gameCanvas && !(el instanceof HTMLElement && el.id === 'reporter'),
      });
      g.drawImage(ui, 0, 0, out.width, out.height);
      console.info(`report picture: station ${Math.round(t1 - t0)}ms, panels ${Math.round(performance.now() - t1)}ms`);
    } catch { /* station picture alone is still useful */ }
    return out;
  }

  // ---------------------------------------------------------------------------
  // The report screen
  // ---------------------------------------------------------------------------

  async open(): Promise<void> {
    if (this.capturing) await this.capturing;
    const cap = this.last;
    this.strokes = [];
    document.getElementById('reporter')?.remove();
    const el = document.createElement('div');
    el.id = 'reporter';
    el.innerHTML = `
      <div class="rep-head"><b>🐞 Report a problem</b><button class="rep-x" data-r="close" aria-label="Close">✕</button></div>
      <p class="muted rep-tip">${cap?.image ? 'Draw a circle around the problem with your finger.' : 'No picture this time, but you can still tell us what happened.'}</p>
      ${cap?.image ? `<div class="rep-pic"><canvas id="rep-canvas"></canvas></div>
      <div class="rep-tools"><button class="btn small" data-r="undo">↶ Undo</button><button class="btn small" data-r="clear">Clear drawing</button></div>` : ''}
      <textarea id="rep-text" rows="3" placeholder="What went wrong? What did you expect to happen? (Tap the 🎤 on the keyboard to talk instead of typing.)"></textarea>
      <button class="btn primary rep-send" data-r="send">Send report</button>
      <p class="muted rep-note">Your phone will ask where to send it. Pick the Claude app.</p>`;
    document.body.appendChild(el);
    el.addEventListener('click', (e) => {
      const b = (e.target as HTMLElement).closest<HTMLElement>('[data-r]');
      if (!b) return;
      if (b.dataset.r === 'close') el.remove();
      if (b.dataset.r === 'undo') { this.strokes.pop(); this.redraw(); }
      if (b.dataset.r === 'clear') { this.strokes = []; this.redraw(); }
      if (b.dataset.r === 'send') this.send(b as HTMLButtonElement).catch(() => undefined);
    });
    if (cap?.image) this.setupDrawing(cap.image);
  }

  private setupDrawing(img: HTMLCanvasElement) {
    const c = document.getElementById('rep-canvas') as HTMLCanvasElement;
    c.width = img.width;
    c.height = img.height;
    this.redraw();
    const toImg = (e: PointerEvent) => {
      const r = c.getBoundingClientRect();
      return { x: (e.clientX - r.left) * (c.width / r.width), y: (e.clientY - r.top) * (c.height / r.height) };
    };
    let drawing = false;
    c.addEventListener('pointerdown', (e) => {
      drawing = true;
      try { c.setPointerCapture(e.pointerId); } catch { /* ignore */ }
      this.strokes.push([toImg(e)]);
      this.redraw();
    });
    c.addEventListener('pointermove', (e) => {
      if (!drawing) return;
      this.strokes[this.strokes.length - 1].push(toImg(e));
      this.redraw();
    });
    const stop = () => { drawing = false; };
    c.addEventListener('pointerup', stop);
    c.addEventListener('pointercancel', stop);
  }

  /** Draws the picture with the finger lines on top (thick red with a dark edge, easy to see). */
  private redraw(target?: HTMLCanvasElement) {
    const c = target ?? (document.getElementById('rep-canvas') as HTMLCanvasElement | null);
    const img = this.last?.image;
    if (!c || !img) return;
    const g = c.getContext('2d')!;
    g.drawImage(img, 0, 0, c.width, c.height);
    const lw = Math.max(4, c.width / 90);
    g.lineCap = 'round';
    g.lineJoin = 'round';
    for (const [color, width] of [['#000000aa', lw * 1.6], ['#ff3b30', lw]] as const) {
      g.strokeStyle = color;
      g.lineWidth = width;
      for (const st of this.strokes) {
        g.beginPath();
        g.moveTo(st[0].x, st[0].y);
        if (st.length === 1) g.lineTo(st[0].x + 0.1, st[0].y);
        for (const p of st.slice(1)) g.lineTo(p.x, p.y);
        g.stroke();
      }
    }
  }

  // ---------------------------------------------------------------------------
  // Sending
  // ---------------------------------------------------------------------------

  private async send(btn: HTMLButtonElement) {
    const cap = this.last;
    const words = (document.getElementById('rep-text') as HTMLTextAreaElement).value.trim();
    if (!cap) return;
    btn.disabled = true;
    btn.textContent = 'Getting it ready…';
    try {
      const build = await this.buildName();
      const stamp = cap.at.toLocaleString();
      const s = this.store.state;
      const summary = [
        `Haven-1 problem report (${build})`,
        `What went wrong: ${words || '(no words, see the picture)'}`,
        `When: ${stamp}`,
      ].join('\n');
      const details = [
        summary,
        `Station: ${s.name} · ${s.crew.length} crew · ${s.rooms.length} rooms · goal ${s.goal + 1}`,
        `Open before the Menu: ${cap.before}`,
        `Camera: ${cap.camera}`,
        `Screen: ${cap.screen}`,
        `Co-op: ${this.store.session.mode === 'coop' ? `on (${this.store.session.code})` : 'off'}`,
        `Device: ${navigator.userAgent}`,
        '',
        SAVE_MARKER,
        cap.save,
      ].join('\n');
      let image = '';
      if (cap.image) {
        const pic = document.createElement('canvas');
        pic.width = cap.image.width;
        pic.height = cap.image.height;
        this.redraw(pic);
        image = pic.toDataURL('image/jpeg', 0.85);
      }
      if (Capacitor.isNativePlatform()) {
        await Native.shareReport({ image: image.replace(/^data:image\/jpeg;base64,/, ''), details, text: summary });
      } else {
        await this.webShare(image, details, summary);
      }
      document.getElementById('reporter')?.remove();
      this.toast('Thanks! Report ready to send.');
    } catch (e) {
      const msg = String((e as Error)?.message ?? e);
      // Closing the share menu without picking an app isn't an error.
      if (!/cancel|abort/i.test(msg)) this.toast(`Couldn't send the report: ${msg}`);
      btn.disabled = false;
      btn.textContent = 'Send report';
    }
  }

  private async buildName(): Promise<string> {
    if (!Capacitor.isNativePlatform()) return 'browser version';
    try { return `build ${(await Native.info()).build}`; } catch { return 'build ?'; }
  }

  /** Browser version: use the browser's share menu if it has one, otherwise download the files. */
  private async webShare(image: string, details: string, summary: string) {
    const files: File[] = [new File([details], 'haven-1-report.txt', { type: 'text/plain' })];
    if (image) files.unshift(new File([await (await fetch(image)).blob()], 'haven-1-report.jpg', { type: 'image/jpeg' }));
    if (navigator.canShare?.({ files })) {
      await navigator.share({ files, text: summary, title: 'Haven-1 problem report' });
      return;
    }
    for (const f of files) {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(f);
      a.download = f.name;
      a.click();
    }
  }
}
