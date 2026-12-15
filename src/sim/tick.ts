/**
 * tick.ts — time passing on the station.
 *
 * The simulation runs in steps of exactly one second. `advance(state, now)`
 * runs as many one-second steps as needed to catch the station up to `now`.
 * Because it only uses the state itself (including its saved dice), two
 * phones that start from the same state and advance to the same second end
 * up with exactly the same station. That's the trick behind co-op syncing.
 */
import {
  BREACH_CHANCE, BREACH_GRACE_SECONDS, BREACH_HP, BREACH_LEAK, CREW_NEEDS, DATA_PER_FACT, HEAL_RATE,
  MAX_CATCHUP_SECONDS, MISSIONS, POD_CHANCE, RESOURCE_ORDER, ROOM_TYPES, STARVE_DAMAGE, levelMultiplier,
  pilotMultiplier, repairRate, skillMultiplier,
} from './content';
import { chance, pick, randInt } from './rng';
import { addLog, beds, caps, crewById, crewInRoom, makeCrew } from './state';
import type { CrewMember, ResourceId, Resources, Room, StationState } from './types';

/**
 * Runs the station forward to `now` (ms). Changes `s` in place and returns it.
 * If nobody played for a very long time, only the last 8 hours are simulated.
 */
export function advance(s: StationState, now: number): StationState {
  let steps = Math.floor((now - s.lastTick) / 1000);
  if (steps <= 0) return s;
  if (steps > MAX_CATCHUP_SECONDS) {
    s.lastTick += (steps - MAX_CATCHUP_SECONDS) * 1000;
    steps = MAX_CATCHUP_SECONDS;
  }
  for (let i = 0; i < steps; i++) step(s);
  return s;
}

/** One second of game time. */
export function step(s: StationState): void {
  s.lastTick += 1000;
  const t = s.lastTick;
  applyEconomy(s, true);
  applyRepairs(s, t);
  applyHealth(s);
  applyRandomEvents(s, t);
  applyMission(s, t);
  applyResearch(s, t);
}

/**
 * Production and consumption for one second.
 * With clamp=false the totals can go past the storage limits; rates() uses
 * that to show "+0.3/s" style numbers in the top bar.
 */
export function applyEconomy(s: StationState, clamp: boolean): void {
  const r = s.resources;
  const onBoard = s.crew.filter((c) => !c.away);

  // 1. Crew breathe, drink and eat.
  for (const [res, amt] of Object.entries(CREW_NEEDS) as [ResourceId, number][]) {
    r[res] -= amt * onBoard.length;
  }

  // 2. Rooms work.
  const hasPower = r.power > 0;
  for (const room of s.rooms) {
    const def = ROOM_TYPES[room.type];
    if (room.breach) {
      r.oxygen -= BREACH_LEAK; // air escaping through the hole
      continue; // a breached room can't produce until it's sealed
    }
    if (!def.makes) continue;
    const workers = crewInRoom(s, room.id).filter((c) => c.health > 0);
    if (workers.length === 0) continue;
    if (def.power > 0 && !hasPower) continue; // lights out
    // Does the room have the ingredients it needs (e.g. water for hydroponics)?
    const uses = def.uses ?? {};
    const okIngredients = Object.entries(uses).every(([res, amt]) => r[res as ResourceId] >= (amt ?? 0) * workers.length);
    if (!okIngredients) continue;

    r[def.makes] += workerOutput(room, workers);
    for (const [res, amt] of Object.entries(uses)) r[res as ResourceId] -= (amt ?? 0) * workers.length;
    for (const [res, amt] of Object.entries(def.bonus ?? {})) r[res as ResourceId] += (amt ?? 0) * workers.length;
    r.power -= def.power;
  }

  if (clamp) clampResources(s);
}

/** How much a room makes per second with these workers (ignoring power and breaches). */
export function workerOutput(room: Room, workers: CrewMember[]): number {
  const def = ROOM_TYPES[room.type];
  let made = 0;
  for (const w of workers) if (w.health > 0) made += def.rate * skillMultiplier(def.skill ? w.skills[def.skill] : 5);
  return made * levelMultiplier(room.level);
}

/** Keeps every resource between 0 and its storage limit. */
export function clampResources(s: StationState): void {
  const c = caps(s);
  for (const res of RESOURCE_ORDER) {
    const v = s.resources[res];
    s.resources[res] = Math.max(0, Math.min(c[res], Math.round(v * 1000) / 1000));
  }
}

/** Crew in a breached room work on sealing the hole. */
function applyRepairs(s: StationState, t: number): void {
  for (const room of s.rooms) {
    if (!room.breach) continue;
    const workers = crewInRoom(s, room.id).filter((c) => c.health > 0);
    for (const w of workers) room.breach.hp -= repairRate(w.skills.eng);
    if (room.breach.hp <= 0) {
      room.breach = null;
      s.stats.breachesSealed++;
      addLog(s, t, `Crew sealed the hull breach in ${ROOM_TYPES[room.type].label}.`, 'sealed');
    }
  }
}

/** Crew get hurt when oxygen, water or food run out, and slowly heal otherwise. */
function applyHealth(s: StationState): void {
  const r = s.resources;
  const suffering = r.oxygen <= 0 || r.water <= 0 || r.food <= 0;
  for (const c of s.crew) {
    if (c.away) continue;
    c.health = suffering ? Math.max(0, c.health - STARVE_DAMAGE) : Math.min(100, c.health + HEAL_RATE);
    c.health = Math.round(c.health * 100) / 100;
  }
}

/** Micrometeorites and escape pods. */
function applyRandomEvents(s: StationState, t: number): void {
  // Micrometeorite strike
  const age = (t - s.createdAt) / 1000;
  if (age > BREACH_GRACE_SECONDS && chance(s, BREACH_CHANCE)) {
    const targets = s.rooms.filter((r) => r.type !== 'command' && !r.breach);
    if (targets.length > 0) {
      const room = pick(s, targets);
      room.breach = { hp: BREACH_HP, maxHp: BREACH_HP };
      addLog(s, t, `Micrometeorite strike! Hull breach in ${ROOM_TYPES[room.type].label}. Air is leaking!`, 'breach');
    }
  }
  // Escape pod with a survivor (only if there's a free bed and air to breathe)
  if (s.crew.length < beds(s) && s.resources.oxygen > 20 && chance(s, POD_CHANCE)) {
    const c = makeCrew(s);
    s.crew.push(c);
    s.stats.survivorsRescued++;
    addLog(s, t, `An escape pod docked! ${c.name} joins the crew.`, 'pod');
  }
}

/** Counts down the ship mission and brings home the loot. */
function applyMission(s: StationState, t: number): void {
  const m = s.mission;
  if (!m) return;
  m.remaining -= 1;
  if (m.remaining > 0) return;
  const def = MISSIONS[m.kind];
  const pilot = crewById(s, m.crewId);
  const bonus = pilotMultiplier(pilot?.skills.pil ?? 5);
  const got: string[] = [];
  if (def) {
    for (const [res, range] of Object.entries(def.loot) as [ResourceId, [number, number]][]) {
      const amt = Math.round(randInt(s, range[0], range[1]) * bonus);
      s.resources[res] += amt;
      got.push(`${amt} ${res}`);
    }
  }
  clampResources(s);
  if (pilot) pilot.away = false;
  s.mission = null;
  s.stats.missionsFlown++;
  let text = `The ship is back from ${def?.label ?? 'its mission'} with ${got.join(', ') || 'nothing'}.`;
  if (def && s.crew.length < beds(s) && chance(s, def.survivorChance)) {
    const c = makeCrew(s);
    s.crew.push(c);
    s.stats.survivorsRescued++;
    text += ` They rescued ${c.name}!`;
  }
  addLog(s, t, text, 'mission');
}

/** Research data unlocks Station Log facts. */
function applyResearch(s: StationState, t: number): void {
  while (s.resources.data >= DATA_PER_FACT) {
    s.resources.data -= DATA_PER_FACT;
    s.factsUnlocked++;
    addLog(s, t, 'The Research Lab unlocked a new Station Log entry.', 'fact');
  }
}

/** Net change per second of every resource right now (for the top bar). */
export function rates(s: StationState): Resources {
  const copy = structuredClone(s);
  applyEconomy(copy, false);
  const out = {} as Resources;
  for (const res of RESOURCE_ORDER) out[res] = copy.resources[res] - s.resources[res];
  return out;
}
