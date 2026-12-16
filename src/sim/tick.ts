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
  ALIEN_GRACE_SECONDS, AWAY_AFTER_SECONDS, AWAY_MIN_HEALTH, BACKUP_LIFE_SUPPORT, BOARDING_WARNING_SECONDS, CALM_AFTER_RETURN_SECONDS, BOARDER_DAMAGE, BOARDER_HP, BOARDER_LOOT, BOARDER_MOVE_SECONDS, BOARDER_THEFT, BOARDING_CHANCE,
  GUARD_BONUS, MAX_SKILL, NEIGHBOR_BONUS, PIRATE_GRACE_SECONDS, SKILL_INFO, TRAIN_SECONDS, fightDamage,
  BREACH_CHANCE, BREACH_GRACE_SECONDS, BREACH_HP, BREACH_LEAK, CREW_NEEDS, DATA_PER_FACT, HEAL_RATE,
  MAX_CATCHUP_SECONDS, MISSIONS, MAX_WAITING_PODS, POD_CHANCE_EARLY, POD_CHANCE_LATE, POD_EARLY_CREW, POD_LOOT, POD_LOOT_CHANCE, POD_STOWAWAY_CHANCE, POD_WAIT_SECONDS, RESOURCE_ORDER, ROOM_TYPES, STARVE_DAMAGE, levelMultiplier,
  TROUBLE_CARGO_LOSS, TROUBLE_DAMAGE, cargoMultiplier, missionDanger, pilotMultiplier, repairRate, skillMultiplier,
} from './content';
import { chance, pick, randInt } from './rng';
import { GOALS } from './goals';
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
  // Steps more than AWAY_AFTER_SECONDS behind "now" happened while nobody was playing: safe mode.
  const awaySteps = Math.max(0, steps - AWAY_AFTER_SECONDS);
  for (let i = 0; i < awaySteps; i++) step(s, false);
  if (awaySteps > 0) {
    // Someone just came back: give them a calm spell before anything bad can happen.
    s.calmUntil = Math.max(s.calmUntil, s.lastTick + CALM_AFTER_RETURN_SECONDS * 1000);
  }
  for (let i = awaySteps; i < steps; i++) step(s, true);
  if (awaySteps > 0) {
    if (awaySteps > 120) addLog(s, s.lastTick, `Welcome back! The station kept working for ${formatAway(awaySteps)} and nothing bad happened.`, 'welcome');
  }
  return s;
}

function formatAway(sec: number): string {
  if (sec < 3600) return `${Math.round(sec / 60)} minutes`;
  const h = Math.floor(sec / 3600), m = Math.round((sec % 3600) / 60);
  return m ? `${h} h ${m} min` : `${h} hours`;
}

/**
 * One second of game time.
 * live = someone has the game open. When false (catching up on time away), rooms keep
 * working but there are no meteorites, no raids, no fights and no serious injuries.
 */
export function step(s: StationState, live = true): void {
  s.lastTick += 1000;
  const t = s.lastTick;
  applyEconomy(s, true, live);
  applyRepairs(s, t);
  applyHealth(s, live);
  if (live && t >= s.calmUntil) applyRandomEvents(s, t);
  if (live) applyPods(s, t);
  applyMission(s, t, live);
  applyResearch(s, t);
  if (live) applyBoarders(s, t);
  applyGoals(s, t);
  applyTraining(s, t);
}

/**
 * Production and consumption for one second.
 * With clamp=false the totals can go past the storage limits; rates() uses
 * that to show "+0.3/s" style numbers in the top bar.
 */
export function applyEconomy(s: StationState, clamp: boolean, live = true): void {
  const r = s.resources;
  const onBoard = s.crew.filter((c) => !c.away);

  // 1. Crew breathe, drink and eat.
  for (const [res, amt] of Object.entries(CREW_NEEDS) as [ResourceId, number][]) {
    r[res] -= amt * onBoard.length;
  }

  // 1b. The Command Deck's backup life support (always on).
  for (const [res, amt] of Object.entries(BACKUP_LIFE_SUPPORT) as [ResourceId, number][]) r[res] += amt;

  // 2. Rooms work.
  const hasPower = r.power > 0;
  for (const room of s.rooms) {
    const def = ROOM_TYPES[room.type];
    if (room.breach) {
      if (live) r.oxygen -= BREACH_LEAK; // air escaping through the hole
      continue; // a breached room can't produce until it's sealed
    }
    if (!def.makes) continue;
    if (s.boarders?.roomId === room.id) continue; // boarders have taken over this room
    const workers = crewInRoom(s, room.id).filter((c) => c.health > 0);
    if (workers.length === 0) continue;
    if (def.power > 0 && !hasPower) continue; // lights out
    // Does the room have the ingredients it needs (e.g. water for hydroponics)?
    const uses = def.uses ?? {};
    const okIngredients = Object.entries(uses).every(([res, amt]) => r[res as ResourceId] >= (amt ?? 0) * workers.length);
    if (!okIngredients) continue;

    r[def.makes] += workerOutput(room, workers, sameTypeNeighbors(s, room));
    for (const [res, amt] of Object.entries(uses)) r[res as ResourceId] -= (amt ?? 0) * workers.length;
    for (const [res, amt] of Object.entries(def.bonus ?? {})) r[res as ResourceId] += (amt ?? 0) * workers.length;
    r.power -= def.power;
  }

  if (clamp) clampResources(s);
}

/** How much a room makes per second with these workers (ignoring power and breaches). */
export function workerOutput(room: Room, workers: CrewMember[], neighbors = 0): number {
  const def = ROOM_TYPES[room.type];
  let made = 0;
  for (const w of workers) if (w.health > 0) made += def.rate * skillMultiplier(def.skill ? w.skills[def.skill] : 5);
  return made * levelMultiplier(room.level) * (1 + NEIGHBOR_BONUS * neighbors);
}

/** How many rooms of the same type touch this room (they work together for a bonus). */
export function sameTypeNeighbors(s: StationState, room: Room): number {
  return s.rooms.filter((r) => r.type === room.type && Math.abs(r.col - room.col) + Math.abs(r.row - room.row) === 1).length;
}

/** Crew slowly get better at the skill their room uses. */
function applyTraining(s: StationState, t: number): void {
  for (const c of s.crew) {
    if (c.away || c.health <= 0 || c.roomId === null) continue;
    const room = s.rooms.find((r) => r.id === c.roomId);
    const skill = room ? ROOM_TYPES[room.type].skill : null;
    if (!room || !skill || room.breach || c.skills[skill] >= MAX_SKILL) continue;
    c.train = (c.train ?? 0) + 1;
    if (c.train >= TRAIN_SECONDS * c.skills[skill]) {
      c.train = 0;
      c.skills[skill]++;
      addLog(s, t, `${c.name} got better at ${SKILL_INFO[skill].label} (now ${c.skills[skill]}).`, 'skill');
    }
  }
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
function applyHealth(s: StationState, live: boolean): void {
  const r = s.resources;
  const suffering = r.oxygen <= 0 || r.water <= 0 || r.food <= 0;
  const floor = live ? 0 : AWAY_MIN_HEALTH;
  for (const c of s.crew) {
    if (c.away) continue;
    c.health = suffering ? Math.max(Math.min(c.health, floor), c.health - STARVE_DAMAGE) : Math.min(100, c.health + HEAL_RATE);
    if (!live && c.health < floor) c.health = Math.min(floor, c.health + HEAL_RATE * 5); // away: patch people up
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
}

/** Escape pods drift by; the player chooses whether to take each one aboard (actions.ts). */
function applyPods(s: StationState, t: number): void {
  for (const p of s.pods) p.remaining -= 1;
  const gone = s.pods.filter((p) => p.remaining <= 0);
  for (const p of gone) addLog(s, t, `The escape pod with ${p.survivor.name} drifted away.`, 'pod-gone');
  s.pods = s.pods.filter((p) => p.remaining > 0);

  const p = s.crew.length < POD_EARLY_CREW ? POD_CHANCE_EARLY : POD_CHANCE_LATE;
  if (s.pods.length >= MAX_WAITING_PODS || !chance(s, p)) return;
  const survivor = makeCrew(s);
  survivor.health = randInt(s, 50, 100);
  const loot: Partial<Resources> = {};
  if (chance(s, POD_LOOT_CHANCE)) {
    const [res, range] = pick(s, Object.entries(POD_LOOT) as [ResourceId, [number, number]][]);
    loot[res] = randInt(s, range[0], range[1]);
  }
  const age = (t - s.createdAt) / 1000;
  const stowaway = age > PIRATE_GRACE_SECONDS && chance(s, POD_STOWAWAY_CHANCE);
  s.pods.push({ id: survivor.id, survivor, loot, stowaway, remaining: POD_WAIT_SECONDS });
  addLog(s, t, `An escape pod is drifting by! ${survivor.name} is inside. Take them aboard?`, 'pod-arrived');
}

/** Counts down the ship mission and brings home the loot (or trouble). */
function applyMission(s: StationState, t: number, live = true): void {
  const m = s.mission;
  if (!m) return;
  m.remaining -= 1;
  if (m.remaining > 0) return;
  const def = MISSIONS[m.kind];
  const team = m.crewIds.map((id) => crewById(s, id)).filter((c): c is CrewMember => !!c);
  const bestPil = Math.max(1, ...team.map((c) => c.skills.pil));
  const trouble = def && live ? chance(s, missionDanger(def.danger, bestPil)) : false; // no trouble while away
  const mult = pilotMultiplier(bestPil) * cargoMultiplier(team.length || 1) * (trouble ? 1 - TROUBLE_CARGO_LOSS : 1);
  const got: string[] = [];
  if (def) {
    for (const [res, range] of Object.entries(def.loot) as [ResourceId, [number, number]][]) {
      const amt = Math.round(randInt(s, range[0], range[1]) * mult);
      s.resources[res] += amt;
      got.push(`${amt} ${res}`);
    }
  }
  clampResources(s);
  for (const c of team) {
    c.away = false;
    if (trouble) c.health = Math.max(0, c.health - TROUBLE_DAMAGE);
  }
  s.mission = null;
  s.stats.missionsFlown++;
  let text = trouble
    ? `Trouble at the ${def?.label ?? 'target'}! The crew got hurt and lost half the cargo, but made it home with ${got.join(', ') || 'nothing'}.`
    : `The ship is back from the ${def?.label ?? 'mission'} with ${got.join(', ') || 'nothing'}.`;
  if (def && s.crew.length < beds(s) && chance(s, def.survivorChance)) {
    const c = makeCrew(s);
    s.crew.push(c);
    s.stats.survivorsRescued++;
    text += ` They rescued ${c.name}!`;
  }
  addLog(s, t, text, trouble ? 'mission-trouble' : 'mission');
}

/** Crew who fight boarders in a room: whoever works there (or rests there, for the Command Deck). */
export function defendersIn(s: StationState, roomId: number): CrewMember[] {
  const room = s.rooms.find((r) => r.id === roomId);
  return s.crew.filter((c) => !c.away && c.health > 0 && (c.roomId === roomId || (room?.type === 'command' && c.roomId === null)));
}

/** Guards in Security Posts. They join every fight. */
export function guards(s: StationState): CrewMember[] {
  const posts = new Set(s.rooms.filter((r) => r.type === 'security' && !r.breach).map((r) => r.id));
  return s.crew.filter((c) => !c.away && c.health > 0 && c.roomId !== null && posts.has(c.roomId));
}

/** Pirates and aliens: arriving, fighting, stealing and moving around. */
function applyBoarders(s: StationState, t: number): void {
  const age = (t - s.createdAt) / 1000;
  if (!s.boarders) {
    if (!s.incoming) {
      // Roll for a raid (not during the calm spell after someone comes back). Sensors spot it first.
      if (t < s.calmUntil || age < PIRATE_GRACE_SECONDS || s.crew.length === 0 || !chance(s, BOARDING_CHANCE)) return;
      const kind = age > ALIEN_GRACE_SECONDS && chance(s, 0.4) ? 'aliens' : 'pirates';
      s.incoming = { kind, at: t + BOARDING_WARNING_SECONDS * 1000 };
      addLog(s, t, `Sensors: a ${kind === 'pirates' ? 'pirate ship' : 'swarm of alien pods'} is closing in! Boarding in ${BOARDING_WARNING_SECONDS} seconds. Get your crew ready.`, 'incoming');
      return;
    }
    if (t < s.incoming.at) return;
    const kind = s.incoming.kind;
    s.incoming = null;
    const room = pick(s, s.rooms);
    const hp = BOARDER_HP[kind].base + BOARDER_HP[kind].perCrew * s.crew.length;
    const count = randInt(s, 2, 4);
    s.boarders = { kind, roomId: room.id, hp, maxHp: hp, count, moveIn: BOARDER_MOVE_SECONDS };
    const who = kind === 'pirates' ? `${count} pirates cut through the hull` : `${count} aliens crawled out of a vent`;
    addLog(s, t, `Intruder alert! ${who} in the ${ROOM_TYPES[room.type].label}! Send crew to fight them.`, 'boarding');
    return;
  }
  const b = s.boarders;
  const room = s.rooms.find((r) => r.id === b.roomId);
  if (!room) { s.boarders = null; return; }
  const fighters = defendersIn(s, room.id);
  const guardList = guards(s).filter((g) => !fighters.includes(g));
  let damage = 0;
  for (const c of fighters) damage += fightDamage(c.skills.eng, c.skills.pil);
  for (const c of guardList) damage += fightDamage(c.skills.eng, c.skills.pil) * GUARD_BONUS;
  b.hp = Math.round((b.hp - damage) * 100) / 100;

  if (b.hp <= 0) {
    const loot = BOARDER_LOOT[b.kind] as Partial<Record<ResourceId, [number, number]>>;
    const got: string[] = [];
    for (const [res, range] of Object.entries(loot) as [ResourceId, [number, number]][]) {
      const amt = randInt(s, range[0], range[1]);
      s.resources[res] += amt;
      got.push(`${amt} ${res}`);
    }
    clampResources(s);
    s.stats.boardersRepelled++;
    addLog(s, t, `The ${b.kind} are beaten! The crew grabbed ${got.join(' and ')} from them.`, 'repelled');
    s.boarders = null;
    return;
  }

  const all = [...fighters, ...guardList];
  if (all.length > 0) {
    // Boarders hit back, spread across everyone fighting.
    const hit = (BOARDER_DAMAGE[b.kind] * b.count) / all.length;
    for (const c of all) c.health = Math.max(0, Math.round((c.health - hit) * 100) / 100);
    b.moveIn = BOARDER_MOVE_SECONDS;
    return;
  }
  // Nobody is fighting: they steal, then move on.
  for (const [res, amt] of Object.entries(BOARDER_THEFT) as [ResourceId, number][]) {
    s.resources[res] = Math.max(0, s.resources[res] - amt * b.count / 2);
  }
  b.moveIn -= 1;
  if (b.moveIn <= 0) {
    const next = s.rooms.filter((r) => Math.abs(r.col - room.col) + Math.abs(r.row - room.row) === 1);
    if (next.length) {
      const to = pick(s, next);
      b.roomId = to.id;
      addLog(s, t, `The ${b.kind} moved into the ${ROOM_TYPES[to.type].label}.`, 'boarding-move');
    }
    b.moveIn = BOARDER_MOVE_SECONDS;
  }
}

/** Checks the current station goal and pays out the reward. */
function applyGoals(s: StationState, t: number): void {
  const g = GOALS[s.goal];
  if (!g || !g.done(s)) return;
  for (const [res, amt] of Object.entries(g.reward) as [ResourceId, number][]) s.resources[res] += amt;
  clampResources(s);
  const reward = Object.entries(g.reward).map(([r, a]) => `${a} ${r}`).join(', ');
  addLog(s, t, `Goal complete: ${g.text}. Reward: ${reward}.`, 'goal');
  s.goal++;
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
