/**
 * sfx.ts — sound effects, made on the fly with the Web Audio API (no sound files needed).
 * Each sound is a few notes or a burst of noise. Mute is remembered on the phone.
 * Browsers only allow sound after the first tap, so the audio starts on the first tap.
 */
let ctx: AudioContext | null = null;
let muted = (() => { try { return localStorage.getItem('haven1.muted') === '1'; } catch { return false; } })();

export const isMuted = () => muted;
export function setMuted(m: boolean) {
  muted = m;
  try { localStorage.setItem('haven1.muted', m ? '1' : '0'); } catch { /* ignore */ }
}

/** Call from a tap handler so the phone allows sound. */
export function unlockAudio() {
  if (!ctx) {
    try { ctx = new AudioContext(); } catch { ctx = null; }
  }
  if (ctx?.state === 'suspended') ctx.resume().catch(() => undefined);
}

function tone(freq: number, start: number, dur: number, type: OscillatorType = 'sine', vol = 0.15, slideTo?: number) {
  if (!ctx) return;
  const t0 = ctx.currentTime + start;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, t0);
  if (slideTo) osc.frequency.exponentialRampToValueAtTime(slideTo, t0 + dur);
  gain.gain.setValueAtTime(0.0001, t0);
  gain.gain.exponentialRampToValueAtTime(vol, t0 + 0.01);
  gain.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  osc.connect(gain).connect(ctx.destination);
  osc.start(t0);
  osc.stop(t0 + dur + 0.05);
}

function noise(start: number, dur: number, vol = 0.12, fromHz = 3000, toHz = 300) {
  if (!ctx) return;
  const t0 = ctx.currentTime + start;
  const buf = ctx.createBuffer(1, Math.floor(ctx.sampleRate * dur), ctx.sampleRate);
  const data = buf.getChannelData(0);
  for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
  const src = ctx.createBufferSource();
  src.buffer = buf;
  const filter = ctx.createBiquadFilter();
  filter.type = 'bandpass';
  filter.frequency.setValueAtTime(fromHz, t0);
  filter.frequency.exponentialRampToValueAtTime(toHz, t0 + dur);
  const gain = ctx.createGain();
  gain.gain.setValueAtTime(vol, t0);
  gain.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  src.connect(filter).connect(gain).connect(ctx.destination);
  src.start(t0);
}

export type Sfx =
  | 'tap' | 'build' | 'alarm' | 'good' | 'goal' | 'launch' | 'error' | 'fight'
  | 'collect' | 'levelup' | 'craft' | 'equip' | 'overdrive';

export function play(name: Sfx) {
  if (muted || !ctx) return;
  switch (name) {
    case 'tap': tone(660, 0, 0.06, 'triangle', 0.08); break;
    case 'build': tone(392, 0, 0.12, 'square', 0.06); tone(523, 0.1, 0.12, 'square', 0.06); tone(784, 0.2, 0.2, 'triangle', 0.1); noise(0, 0.15, 0.05, 1200, 400); break;
    case 'alarm': for (let i = 0; i < 3; i++) tone(880, i * 0.32, 0.28, 'sawtooth', 0.07, 440); break;
    case 'good': tone(523, 0, 0.12, 'triangle'); tone(659, 0.1, 0.12, 'triangle'); tone(784, 0.2, 0.25, 'triangle'); break;
    case 'goal': [523, 659, 784, 1047].forEach((f, i) => tone(f, i * 0.09, 0.3, 'sine', 0.14)); break;
    case 'launch': noise(0, 1.2, 0.18, 400, 2500); tone(110, 0, 1.0, 'sawtooth', 0.05, 220); break;
    case 'error': tone(196, 0, 0.12, 'square', 0.06); tone(147, 0.1, 0.18, 'square', 0.06); break;
    case 'fight': noise(0, 0.12, 0.1, 4000, 800); tone(1400, 0, 0.08, 'square', 0.04, 500); break;
    case 'collect':
      // Crisp, sparkling double chime for harvesting a glowing room!
      tone(660, 0, 0.09, 'sine', 0.12, 880);
      tone(988, 0.07, 0.14, 'triangle', 0.13, 1318);
      break;
    case 'levelup':
      // Joyful ascending fanfare when tapping a glowing crew member!
      [523, 659, 784, 1047, 1318].forEach((f, i) => tone(f, i * 0.07, 0.22, 'triangle', 0.14));
      break;
    case 'craft':
      tone(440, 0, 0.1, 'triangle', 0.1);
      tone(659, 0.09, 0.12, 'triangle', 0.11);
      tone(880, 0.18, 0.24, 'sine', 0.14);
      break;
    case 'equip':
      tone(480, 0, 0.06, 'triangle', 0.09, 720);
      break;
    case 'overdrive':
      tone(330, 0, 0.15, 'sawtooth', 0.06, 880);
      tone(660, 0.14, 0.2, 'triangle', 0.12, 1175);
      break;
  }
}
