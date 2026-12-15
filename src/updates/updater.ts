/**
 * updater.ts — the in-game "Update now" button (Android app only).
 *
 * 1. Ask GitHub for the newest release of UPDATE_REPO (tagged build-N, with an .apk attached).
 * 2. Compare N with this app's build number.
 * 3. If newer: download the APK and open Android's installer. You tap "Update" there.
 *
 * The Android side is android/app/src/main/java/com/rlg55555/haven1/UpdaterPlugin.java.
 */
import { Capacitor, registerPlugin, type PluginListenerHandle } from '@capacitor/core';

/** The GitHub repository whose Releases hold the APKs. It must be public. */
export const UPDATE_REPO = 'rlg55555/haven-1';

interface UpdaterNative {
  info(): Promise<{ build: number; versionName?: string; canInstall: boolean }>;
  getText(o: { url: string }): Promise<{ status: number; text: string }>;
  downloadAndInstall(o: { url: string }): Promise<void>;
  reopenInstaller(): Promise<void>;
  openInstallSettings(): Promise<void>;
  addListener(event: 'progress', fn: (e: { pct: number; bytes: number }) => void): Promise<PluginListenerHandle>;
}
const Native = registerPlugin<UpdaterNative>('Updater');

export interface LatestBuild { number: number; apkUrl: string; apkBytes: number; notes: string; date: string | null }

/** Reads GitHub's "latest release" answer. Returns null if it isn't one of our builds. */
export function parseRelease(json: unknown): LatestBuild | null {
  const r = json as { tag_name?: unknown; body?: unknown; published_at?: unknown; assets?: unknown };
  if (!r || typeof r !== 'object') return null;
  const m = /^build-(\d+)$/.exec(typeof r.tag_name === 'string' ? r.tag_name : '');
  if (!m) return null;
  const assets = Array.isArray(r.assets) ? (r.assets as { name?: unknown; browser_download_url?: unknown; size?: unknown }[]) : [];
  const apk = assets.find((a) => typeof a.name === 'string' && a.name.endsWith('.apk'));
  if (!apk || typeof apk.browser_download_url !== 'string') return null;
  const body = typeof r.body === 'string' ? r.body : '';
  const changes = /Changes:\s*(.+)/.exec(body)?.[1]?.trim() ?? '';
  return {
    number: parseInt(m[1], 10),
    apkUrl: apk.browser_download_url,
    apkBytes: typeof apk.size === 'number' ? apk.size : 0,
    notes: changes.slice(0, 300),
    date: typeof r.published_at === 'string' ? r.published_at : null,
  };
}

export type UpdatePhase = 'idle' | 'checking' | 'current' | 'available' | 'downloading' | 'installing' | 'error' | 'web';

/** Keeps track of the update check, for the Menu panel. */
export class Updater {
  phase: UpdatePhase = Capacitor.isNativePlatform() ? 'idle' : 'web';
  currentBuild = 0;
  latest: LatestBuild | null = null;
  progress = 0;
  error = '';
  canInstall = true;
  private listeners = new Set<() => void>();

  onChange(fn: () => void) { this.listeners.add(fn); }
  private emit() { for (const fn of this.listeners) fn(); }
  private set(p: Partial<Updater>) { Object.assign(this, p); this.emit(); }

  get native() { return this.phase !== 'web'; }

  /** Looks for a newer build. `quiet` = don't show "checking" (used at startup). */
  async check(quiet = false): Promise<void> {
    if (!this.native) return;
    if (!quiet) this.set({ phase: 'checking', error: '' });
    try {
      const info = await Native.info();
      this.currentBuild = info.build;
      this.canInstall = info.canInstall;
      const res = await Native.getText({ url: `https://api.github.com/repos/${UPDATE_REPO}/releases/latest` });
      if (res.status === 404) throw new Error("The updates page isn't public yet.");
      if (res.status >= 400) throw new Error(`GitHub said ${res.status}. Try again later.`);
      const latest = parseRelease(JSON.parse(res.text));
      if (!latest) throw new Error('No build found on GitHub yet.');
      this.set({ latest, phase: latest.number > this.currentBuild ? 'available' : 'current' });
    } catch (e: any) {
      this.set({ phase: quiet ? 'idle' : 'error', error: e?.message ?? String(e) });
    }
  }

  /** Downloads the newest build and opens Android's installer. */
  async install(): Promise<void> {
    if (!this.latest) return;
    const info = await Native.info();
    if (!info.canInstall) {
      // Android asks once: "Allow Haven-1 to install apps?"
      this.set({ canInstall: false });
      await Native.openInstallSettings();
      return;
    }
    const handle = await Native.addListener('progress', (e) => this.set({ progress: e.pct }));
    this.set({ phase: 'downloading', progress: 0, error: '' });
    try {
      await Native.downloadAndInstall({ url: this.latest.apkUrl });
      this.set({ phase: 'installing' });
    } catch (e: any) {
      this.set({ phase: 'error', error: e?.message ?? String(e) });
    } finally {
      handle.remove();
    }
  }

  async reopenInstaller() {
    try { await Native.reopenInstaller(); } catch (e: any) { this.set({ phase: 'error', error: e?.message ?? String(e) }); }
  }
}
