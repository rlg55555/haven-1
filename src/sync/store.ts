/**
 * store.ts — the ONE place the game keeps the current station.
 *
 * The screen reads `store.state` and calls `store.dispatch(action)` to change it.
 * The store decides where the station lives:
 *   - solo:  saved on this phone (localStorage)
 *   - co-op: shared through Firebase (cloud.ts), with a copy on this phone too
 *
 * The UI never needs to care which one is active.
 */
import { advance, applyAction, migrate, newStation } from '../sim';
import type { Action, LogEntry, StationState } from '../sim';
import {
  cloudAvailable, cloudStationExists, commitCloudAction, createCloudStation, normalizeCode, watchCloudStation,
} from './cloud';

const SAVE_KEY = 'haven1.save';
const SESSION_KEY = 'haven1.session';

export type Session = { mode: 'solo' } | { mode: 'coop'; code: string };
export type SyncStatus = 'solo' | 'connecting' | 'online' | 'offline' | 'error';

type Listener = () => void;

function readStorage(key: string): string | null {
  try { return localStorage.getItem(key); } catch { return null; }
}
function writeStorage(key: string, value: string): void {
  try { localStorage.setItem(key, value); } catch { /* storage may be blocked; the game still runs */ }
}

export class StationStore {
  state: StationState;
  session: Session = { mode: 'solo' };
  syncStatus: SyncStatus = 'solo';
  syncMessage = '';

  private listeners = new Set<Listener>();
  private logListeners = new Set<(e: LogEntry) => void>();
  private toastListeners = new Set<(msg: string) => void>();
  private unwatch: (() => void) | null = null;
  private lastSaved = 0;
  private lastCheckpoint = 0;
  private remoteLastTick = 0;
  /** Log entries already announced, so pop-ups don't repeat after a sync. */
  private seenLog = new Set<string>();

  constructor() {
    const saved = readStorage(SAVE_KEY);
    let s: StationState | null = null;
    if (saved) {
      try { s = migrate(JSON.parse(saved)); } catch { s = null; }
    }
    this.state = s ?? newStation(Date.now(), (Math.random() * 2 ** 31) | 0);
    for (const e of this.state.log) if (e.tag !== 'rescue') this.seenLog.add(logKey(e)); // show a rescue note once
    try {
      const sess = JSON.parse(readStorage(SESSION_KEY) ?? 'null');
      if (sess?.mode === 'coop' && typeof sess.code === 'string') this.session = sess;
    } catch { /* ignore */ }
  }

  /** Call once at startup. Reconnects to co-op if this phone was in a shared station. */
  async start(): Promise<void> {
    this.tick(Date.now());
    if (this.session.mode === 'coop') await this.joinCoop(this.session.code).catch(() => undefined);
  }

  // ---- reading -----------------------------------------------------------

  onChange(fn: Listener): () => void { this.listeners.add(fn); return () => this.listeners.delete(fn); }
  /** Runs once for each NEW log entry (from this phone or the other player). */
  onLog(fn: (e: LogEntry) => void): void { this.logListeners.add(fn); }
  /** Short messages for the player ("Not enough scrap"). */
  onToast(fn: (msg: string) => void): void { this.toastListeners.add(fn); }
  toast(msg: string): void { for (const fn of this.toastListeners) fn(msg); }

  private emit(): void {
    for (const e of this.state.log) {
      const k = logKey(e);
      if (!this.seenLog.has(k)) {
        this.seenLog.add(k);
        for (const fn of this.logListeners) fn(e);
      }
    }
    for (const fn of this.listeners) fn();
  }

  // ---- time --------------------------------------------------------------

  /** Called a few times per second by the game loop. */
  tick(now: number): void {
    const before = this.state.lastTick;
    advance(this.state, now);
    if (this.state.lastTick !== before) this.emit();
    if (now - this.lastSaved > 5000) this.saveLocal(now);
    // In co-op, write a "checkpoint" every ~20s so the shared copy stays "attended" (see AWAY_AFTER_SECONDS in content.ts).
    if (this.session.mode === 'coop' && this.syncStatus === 'online' && now - this.remoteLastTick > 20_000 && now - this.lastCheckpoint > 15_000) {
      this.lastCheckpoint = now;
      const code = this.session.code;
      commitCloudAction(code, { type: 'checkpoint' }).catch(() => undefined);
    }
  }

  private saveLocal(now: number): void {
    this.lastSaved = now;
    writeStorage(SAVE_KEY, JSON.stringify(this.state));
  }

  // ---- changing things ---------------------------------------------------

  /**
   * Do a player action. Returns true if it worked.
   * Shows the result right away on this phone, then (in co-op) confirms it with the shared copy.
   */
  dispatch(action: Action): boolean {
    advance(this.state, Date.now());
    const result = applyAction(this.state, action);
    if (!result.ok) {
      this.toast(result.error);
      return false;
    }
    this.state = result.state;
    this.saveLocal(Date.now());
    this.emit();
    if (this.session.mode === 'coop') {
      const code = this.session.code;
      commitCloudAction(code, action)
        .then((r) => { if (!r.ok) this.toast(`Your partner got there first: ${r.error}`); })
        .catch((e) => { this.setSync('offline', String(e?.message ?? e)); this.toast('Could not reach the shared station. Check your internet.'); });
    }
    return true;
  }

  /**
   * Testing only: loads the save data from a problem report (see src/ui/reporter.ts),
   * with the clock set to "now" so nothing is skipped ahead.
   */
  replay(saveJson: string): void {
    this.leaveCoop();
    const s = migrate(JSON.parse(saveJson));
    s.lastTick = Date.now();
    this.state = s;
    this.seenLog = new Set(this.state.log.map(logKey));
    this.saveLocal(Date.now());
    this.emit();
  }

  /** Throws away this phone's solo station and starts over. */
  newSoloGame(): void {
    this.leaveCoop();
    this.state = newStation(Date.now(), (Math.random() * 2 ** 31) | 0);
    this.seenLog = new Set(this.state.log.map(logKey));
    this.saveLocal(Date.now());
    this.emit();
  }

  // ---- co-op -------------------------------------------------------------

  get coopAvailable(): boolean { return cloudAvailable(); }

  private setSync(status: SyncStatus, message = ''): void {
    this.syncStatus = status;
    this.syncMessage = message;
    for (const fn of this.listeners) fn();
  }

  /** Shares THIS phone's current station and returns the join code for the other player. */
  async hostCoop(): Promise<string> {
    this.setSync('connecting');
    try {
      const code = await createCloudStation(this.state);
      await this.joinCoop(code);
      return code;
    } catch (e: any) {
      this.setSync('error', e?.message ?? String(e));
      throw e;
    }
  }

  /** Joins a shared station by its 6-letter code. */
  async joinCoop(rawCode: string): Promise<void> {
    const code = normalizeCode(rawCode);
    if (code.length !== 6) throw new Error('Join codes have 6 letters and numbers.');
    this.unwatch?.();
    this.setSync('connecting');
    try {
      if (!(await cloudStationExists(code))) throw new Error(`No station has the code ${code}.`);
      this.session = { mode: 'coop', code };
      writeStorage(SESSION_KEY, JSON.stringify(this.session));
      this.unwatch = await watchCloudStation(
        code,
        (remote) => {
          this.remoteLastTick = remote.lastTick;
          this.state = advance(remote, Date.now());
          if (this.syncStatus !== 'online') this.setSync('online');
          this.emit();
        },
        (e) => this.setSync('error', e.message),
      );
    } catch (e: any) {
      this.setSync('error', e?.message ?? String(e));
      throw e;
    }
  }

  /** Stops sharing. This phone keeps a solo copy of the station as it is now. */
  leaveCoop(): void {
    this.unwatch?.();
    this.unwatch = null;
    this.session = { mode: 'solo' };
    writeStorage(SESSION_KEY, JSON.stringify(this.session));
    this.setSync('solo');
  }
}

const logKey = (e: LogEntry) => `${e.t}|${e.text}`;
