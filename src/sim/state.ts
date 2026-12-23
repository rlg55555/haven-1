/**
 * state.ts — creating a new station, loading old saves, and small helpers
 * that answer questions about a station ("how many beds?", "what's at this spot?",
 * "how strong is this crew member with their gear?").
 *
 * Nothing in here changes the station except newStation(), migrate(),
 * addLog(), makeCrew(), makeGear(), and grantXp().
 */
import {
  ACC_STYLE_COUNT, BASE_CAPS, BASE_RUSH_RISK, COMMAND_BEDS, COMMAND_POS, FACE_STYLE_COUNT, FIRST_NAMES,
  GEAR_CATALOG, HAIR_COLORS, INJURED_WORK, HAIR_STYLE_COUNT, LAST_NAMES, MAX_CREW_LEVEL, PART_ORDER, QUARTERS_BEDS,
  RESOURCE_ORDER, ROOM_TYPES, SKIN_TONES, STORAGE_PER_LEVEL, SUIT_COLORS, fightDamage, harvestTarget,
  repairRate, workerSlots, xpForNextLevel, type GearBlueprint,
} from './content';
import { pick, randInt } from './rng';
import type {
  CrewLook, CrewMember, GearItem, LogEntry, Resources, Room, RoomTypeId, SkillId, StationState,
} from './types';

/** Quiet time given to stations from before the injury rules (version 5). */
const UPGRADE_CALM_SECONDS = 600;

/** Current save format version. */
export const SAVE_VERSION = 5;

/** A fresh station, ready to play. `now` is the current time in ms. */
export function newStation(now: number, seed: number, name = 'Haven-1'): StationState {
  const t = Math.floor(now / 1000) * 1000;
  const s: StationState = {
    v: SAVE_VERSION,
    name,
    createdAt: t,
    lastTick: t,
    seed: seed | 0,
    resources: { power: 60, oxygen: 80, water: 80, food: 80, scrap: 60, fuel: 20, data: 0 },
    parts: { chips: 2, cells: 1, alloys: 0 },
    inventory: [],
    morale: 78,
    rooms: [],
    crew: [],
    mission: null,
    boarders: null,
    incoming: null,
    calmUntil: 0,
    pods: [],
    shortages: [],
    memorial: [],
    goal: 0,
    log: [],
    factsUnlocked: 1,
    lastQuizAt: 0,
    nextRoomId: 1,
    nextCrewId: 1,
    nextGearId: 1,
    stats: {
      breachesSealed: 0,
      missionsFlown: 0,
      survivorsRescued: 0,
      quizzesCorrect: 0,
      boardersRepelled: 0,
      harvestsCollected: 0,
      itemsCrafted: 0,
      crewLevelUps: 0,
    },
  };
  // Starter layout: Command Deck next to the ship, with four rooms in a row.
  const { col, row } = COMMAND_POS;
  addRoom(s, 'command', col, row);
  const solar = addRoom(s, 'solar', col + 1, row);
  const life = addRoom(s, 'lifesupport', col + 2, row);
  const water = addRoom(s, 'water', col + 1, row + 1);
  const hydro = addRoom(s, 'hydro', col + 2, row + 1);

  // Give starter rooms a light 25% head start so the opening minutes feel calm and unhurried.
  for (const r of [solar, life, water, hydro]) {
    r.harvest = Math.round(harvestTarget(r.type, r.level) * 0.25 * 100) / 100;
  }

  // Four starting crew, one in each working room.
  for (const room of [solar, life, water, hydro]) {
    const c = makeCrew(s);
    c.roomId = room.id;
    // Make sure each starter is decent at their job, so the station starts out balanced.
    const skill = ROOM_TYPES[room.type].skill;
    if (skill) c.skills[skill] = Math.max(c.skills[skill], 5);
    s.crew.push(c);
  }
  // Starter locker gear so players can try equipping right away.
  s.inventory.push(makeGear(s, 'wrench'), makeGear(s, 'baton'));

  addLog(s, t, 'The bombs fell. Earth is gone. Haven-1 is all that is left. Keep everyone alive.', 'start');
  return s;
}

/** Adds a room at a spot (no checks; actions.ts does the checking). */
export function addRoom(s: StationState, type: RoomTypeId, col: number, row: number, width: 1 | 2 | 3 = 1): Room {
  const room: Room = {
    id: s.nextRoomId++,
    type,
    col,
    row,
    width,
    level: 1,
    breach: null,
    harvest: 0,
    harvestReady: false,
    rushRisk: BASE_RUSH_RISK,
    craft: null,
  };
  s.rooms.push(room);
  return room;
}

/** Creates a new gear item with a unique id. */
export function makeGear(s: StationState, kind: string): GearItem {
  return { id: s.nextGearId++, kind };
}

/** Generates a random distinct look for a crew member. */
export function makeLook(s: StationState): CrewLook {
  return {
    skin: randInt(s, 0, SKIN_TONES.length - 1),
    hair: randInt(s, 0, HAIR_STYLE_COUNT - 1),
    hairColor: randInt(s, 0, HAIR_COLORS.length - 1),
    face: randInt(s, 0, FACE_STYLE_COUNT - 1),
    acc: randInt(s, 0, ACC_STYLE_COUNT - 1),
  };
}

/** Deterministic fallback look when migrating an old save without rolling the RNG. */
function fallbackLook(id: number): CrewLook {
  return {
    skin: id % SKIN_TONES.length,
    hair: (id * 3) % HAIR_STYLE_COUNT,
    hairColor: (id * 5) % HAIR_COLORS.length,
    face: id % FACE_STYLE_COUNT,
    acc: (id * 2) % ACC_STYLE_COUNT,
  };
}

/** Makes a new random crew member (not yet added to the station). */
export function makeCrew(s: StationState): CrewMember {
  const skills = { eng: randInt(s, 1, 6), sci: randInt(s, 1, 6), pil: randInt(s, 1, 6) };
  // Give everyone one strong skill so each crew member has a "job".
  const best = pick(s, ['eng', 'sci', 'pil'] as const);
  skills[best] = randInt(s, 6, 9);
  return {
    id: s.nextCrewId++,
    name: `${pick(s, FIRST_NAMES)} ${pick(s, LAST_NAMES)}`,
    skills,
    health: 100,
    critical: null,
    treatLeft: 0,
    treating: null,
    injury: 0,
    hurtBy: '',
    roomId: null,
    away: false,
    train: 0,
    color: pick(s, SUIT_COLORS),
    level: 1,
    xp: 0,
    pendingLevelUps: 0,
    look: makeLook(s),
    gear: { tool: null, weapon: null, suit: null },
  };
}

/** Gives XP to a crew member. When they cross the threshold, they light up ready for tap-to-level-up! */
export function grantXp(c: CrewMember, amount: number): boolean {
  if (amount <= 0) return false;
  const effectiveLevel = c.level + c.pendingLevelUps;
  if (effectiveLevel >= MAX_CREW_LEVEL) return false;
  c.xp = Math.round((c.xp + amount) * 100) / 100;
  let gained = false;
  while (c.level + c.pendingLevelUps < MAX_CREW_LEVEL) {
    const need = xpForNextLevel(c.level + c.pendingLevelUps);
    if (c.xp < need) break;
    c.xp = Math.round((c.xp - need) * 100) / 100;
    c.pendingLevelUps++;
    gained = true;
  }
  return gained;
}

/** Adds a line to the station's event log (keeps the newest 40). */
export function addLog(s: StationState, t: number, text: string, tag = 'info'): void {
  const entry: LogEntry = { t, text, tag };
  s.log.push(entry);
  if (s.log.length > 40) s.log.splice(0, s.log.length - 40);
}

/** Upgrades an old or partial save to the current format. Never throws on missing fields. */
export function migrate(raw: unknown): StationState {
  const s = raw as StationState;
  if (!s || typeof s !== 'object' || !Array.isArray(s.rooms)) throw new Error('Not a station save');
  // Fill anything missing with defaults (helps when new fields are added later).
  const base = newStation(s.createdAt || Date.now(), s.seed || 1);
  for (const k of Object.keys(base) as (keyof StationState)[]) {
    if (s[k] === undefined || (s[k] === null && base[k] !== null)) (s as any)[k] = (base as any)[k];
  }
  for (const r of RESOURCE_ORDER) if (typeof s.resources[r] !== 'number') s.resources[r] = 0;
  if (!s.parts || typeof s.parts !== 'object') s.parts = { chips: 2, cells: 1, alloys: 0 };
  for (const p of PART_ORDER) if (typeof s.parts[p] !== 'number') s.parts[p] = 0;
  if (!Array.isArray(s.inventory)) s.inventory = [];
  if (typeof s.morale !== 'number') s.morale = 78;
  if (typeof s.nextGearId !== 'number') s.nextGearId = 1;
  s.stats = { ...base.stats, ...s.stats };
  if (s.boarders === undefined) s.boarders = null;
  if (s.incoming === undefined) s.incoming = null;
  if (!Array.isArray(s.pods)) s.pods = [];
  if (typeof s.calmUntil !== 'number') s.calmUntil = 0;

  // Version 1 let raids happen while nobody was playing. One-time rescue for those stations.
  if ((s.v ?? 1) < 2) {
    s.boarders = null;
    for (const c of s.crew) c.health = 100;
    const c = caps(s);
    for (const r of ['oxygen', 'water', 'food', 'power'] as const) s.resources[r] = Math.max(s.resources[r], c[r] * 0.6);
    addLog(s, s.lastTick, 'Rescue crews patched everyone up and restocked the station. Raids no longer happen while nobody is playing.', 'rescue');
  }

  // Version 3 & 4: harvests, crafting, crew levels, looks, gear, and merged room width.
  for (const room of s.rooms) {
    if (room.width !== 1 && room.width !== 2 && room.width !== 3) room.width = 1;
    if (typeof room.harvest !== 'number') room.harvest = 0;
    if (typeof room.harvestReady !== 'boolean') room.harvestReady = false;
    if (typeof room.rushRisk !== 'number') room.rushRisk = BASE_RUSH_RISK;
    if (room.craft === undefined) room.craft = null;
  }
  for (const c of s.crew) {
    if (typeof c.train !== 'number') c.train = 0;
    if (typeof c.level !== 'number' || c.level < 1) c.level = 1;
    if (typeof c.xp !== 'number') c.xp = 0;
    if (typeof c.pendingLevelUps !== 'number') c.pendingLevelUps = 0;
    if (!c.look || typeof c.look !== 'object') c.look = fallbackLook(c.id);
    if (!c.gear || typeof c.gear !== 'object') c.gear = { tool: null, weapon: null, suit: null };
    if (c.gear.tool === undefined) c.gear.tool = null;
    if (c.gear.weapon === undefined) c.gear.weapon = null;
    if (c.gear.suit === undefined) c.gear.suit = null;
  }
  for (const pod of s.pods) {
    if (!pod.survivor.look) pod.survivor.look = fallbackLook(pod.survivor.id);
    if (!pod.survivor.gear) pod.survivor.gear = { tool: null, weapon: null, suit: null };
    if (typeof pod.survivor.level !== 'number') pod.survivor.level = 1;
    if (typeof pod.survivor.xp !== 'number') pod.survivor.xp = 0;
    if (typeof pod.survivor.pendingLevelUps !== 'number') pod.survivor.pendingLevelUps = 0;
  }
  if ((s.v ?? 1) < 3 && s.inventory.length === 0) {
    s.inventory.push(makeGear(s, 'wrench'), makeGear(s, 'baton'));
  }

  // Version 5: injuries, crew death, spreading breaches and mission decisions.
  if (!Array.isArray(s.shortages)) s.shortages = [];
  if (!Array.isArray(s.memorial)) s.memorial = [];
  for (const c of [...s.crew, ...s.pods.map((p) => p.survivor)]) {
    if (c.critical === undefined) c.critical = null;
    if (typeof c.treatLeft !== 'number') c.treatLeft = 0;
    if (c.treating === undefined) c.treating = null;
    if (typeof c.injury !== 'number') c.injury = 0;
    if (typeof c.hurtBy !== 'string') c.hurtBy = '';
  }
  if ((s.v ?? 1) < 5) {
    // The rules just got harder, so nobody starts the new version already dying.
    for (const c of s.crew) c.health = Math.max(c.health, 40);
    s.boarders = null;
    s.incoming = null;
    s.calmUntil = Math.max(s.calmUntil, s.lastTick + UPGRADE_CALM_SECONDS * 1000);
    addLog(s, s.lastTick, 'New standing orders. Breaches and raids now spread if ignored, and crew can die if nobody treats them in time. You have ten quiet minutes to prepare.', 'rescue');
  }
  if (s.mission) {
    const m = s.mission;
    if (!Array.isArray(m.events)) m.events = [];
    if (m.event === undefined) m.event = null;
    if (!m.haul) m.haul = {};
    if (!m.haulParts) m.haulParts = {};
    if (typeof m.cargo !== 'number') m.cargo = 1;
    if (typeof m.rescued !== 'number') m.rescued = 0;
    if (!Array.isArray(m.journal)) m.journal = [];
  }

  // Old saves had one pilot (crewId); now a team (crewIds).
  if (s.mission && !Array.isArray(s.mission.crewIds)) s.mission.crewIds = [(s.mission as any).crewId].filter((x) => typeof x === 'number');
  s.v = SAVE_VERSION;
  return s;
}

// ---------------------------------------------------------------------------
// Read-only helpers (including gear & level stat calculations)
// ---------------------------------------------------------------------------

/** Finds the room occupying grid cell (col, row), accounting for 2-wide and 3-wide merged rooms. */
export function roomAt(s: StationState, col: number, row: number): Room | undefined {
  return s.rooms.find((r) => r.row === row && col >= r.col && col < r.col + (r.width ?? 1));
}

/** True if two rooms share any orthogonally touching grid edge. */
export function roomsTouch(a: Room, b: Room): boolean {
  if (a.id === b.id) return false;
  const aw = a.width ?? 1, bw = b.width ?? 1;
  if (a.row === b.row) {
    return a.col + aw === b.col || b.col + bw === a.col;
  }
  if (Math.abs(a.row - b.row) === 1) {
    return a.col < b.col + bw && b.col < a.col + aw;
  }
  return false;
}

export function roomById(s: StationState, id: number | null): Room | undefined {
  return id === null ? undefined : s.rooms.find((r) => r.id === id);
}

export function crewById(s: StationState, id: number): CrewMember | undefined {
  return s.crew.find((c) => c.id === id);
}

/** All equipped gear blueprints on a crew member. */
export function equippedBlueprints(c: CrewMember): GearBlueprint[] {
  const out: GearBlueprint[] = [];
  for (const item of [c.gear?.tool, c.gear?.weapon, c.gear?.suit]) {
    if (item && GEAR_CATALOG[item.kind]) out.push(GEAR_CATALOG[item.kind]);
  }
  return out;
}

/** Crew member's effective skill including equipped tools/suits. */
export function effectiveSkill(c: CrewMember, skill: SkillId): number {
  let bonus = 0;
  for (const bp of equippedBlueprints(c)) bonus += bp.skillBonus?.[skill] ?? 0;
  return c.skills[skill] + bonus;
}

/** Crew member's max health (base 100 + level bonus + equipped suit). */
export function crewMaxHp(c: CrewMember): number {
  let hp = 100 + ((c.level ?? 1) - 1) * 5;
  for (const bp of equippedBlueprints(c)) hp += bp.hpBonus ?? 0;
  return hp;
}

/** Production multiplier from a crew member's level and equipped gear. */
export function crewWorkBonus(c: CrewMember): number {
  let mult = 1 + ((c.level ?? 1) - 1) * 0.02;
  for (const bp of equippedBlueprints(c)) mult += bp.workBonus ?? 0;
  return mult * injuryMultiplier(c);
}

/** Repair speed per second including level and equipped tool. */
export function crewRepairRate(c: CrewMember): number {
  let bonus = 0;
  for (const bp of equippedBlueprints(c)) bonus += bp.repairBonus ?? 0;
  return repairRate(effectiveSkill(c, 'eng')) * (1 + bonus) * injuryMultiplier(c);
}

/** Combat damage per second including weapon, skills, and level. */
export function crewFightDamage(c: CrewMember): number {
  let weaponDmg = 0;
  for (const bp of equippedBlueprints(c)) weaponDmg += bp.damageBonus ?? 0;
  const base = fightDamage(effectiveSkill(c, 'eng'), effectiveSkill(c, 'pil')) + weaponDmg;
  return base * (1 + ((c.level ?? 1) - 1) * 0.03) * injuryMultiplier(c);
}

/** Fraction of incoming damage blocked by equipped armor (0..0.5). */
export function crewDefense(c: CrewMember): number {
  let def = 0;
  for (const bp of equippedBlueprints(c)) def += bp.defense ?? 0;
  return Math.min(0.5, def);
}

/** Station morale multiplier: happy crew (75..100) get up to +12% speed. */
export function moraleMultiplier(morale: number): number {
  if (morale >= 60) return 1 + ((morale - 60) / 40) * 0.12;
  return 0.88 + (morale / 60) * 0.12;
}

/** Able to work: conscious, and not busy treating someone. */
export function isFit(c: CrewMember): boolean {
  return !c.away && c.health > 0 && c.critical === null && c.treating === null;
}

/** Share of normal work and fighting someone can do (serious injuries slow them down). */
export const injuryMultiplier = (c: CrewMember): number => (c.injury > 0 ? INJURED_WORK : 1);

/** Who is treating this person, if anyone. */
export function medicFor(s: StationState, patientId: number): CrewMember | undefined {
  return s.crew.find((c) => c.treating === patientId);
}

/** Fit crew who could treat this person, best first. */
export function availableMedics(s: StationState, patientId: number): CrewMember[] {
  return s.crew.filter((c) => c.id !== patientId && isFit(c)).sort((a, b) => effectiveSkill(b, 'sci') - effectiveSkill(a, 'sci'));
}

/** Crew who can work on a breach: whoever works there. Rooms with no jobs are fixed by crew resting in the Command Deck. */
export function breachCrew(s: StationState, room: Room): CrewMember[] {
  const noJobs = slotsFor(room) === 0;
  return s.crew.filter((c) => isFit(c) && (noJobs ? c.roomId === null : c.roomId === room.id));
}

/** Crew currently working in a room (not away on a mission). */
export function crewInRoom(s: StationState, roomId: number): CrewMember[] {
  return s.crew.filter((c) => c.roomId === roomId && !c.away);
}

export function slotsFor(room: Room): number {
  return workerSlots(ROOM_TYPES[room.type].workers, room.level, room.width ?? 1);
}

/** Total beds on the station. */
export function beds(s: StationState): number {
  let n = COMMAND_BEDS;
  for (const r of s.rooms) if (r.type === 'quarters') n += QUARTERS_BEDS * r.level * (r.width ?? 1);
  return n;
}

/** How much of each resource the station can hold. */
export function caps(s: StationState): Resources {
  const c = { ...BASE_CAPS };
  for (const r of s.rooms) {
    if (r.type !== 'storage') continue;
    for (const [res, amt] of Object.entries(STORAGE_PER_LEVEL)) c[res as keyof Resources] += (amt ?? 0) * r.level * (r.width ?? 1);
  }
  return c;
}

/** Can a new room go here? (inside the grid, empty, and touching an existing room) */
export function canBuildAt(s: StationState, col: number, row: number, gridCols: number, gridRows: number): boolean {
  if (col < 0 || row < 0 || col >= gridCols || row >= gridRows) return false;
  if (roomAt(s, col, row)) return false;
  return [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dc, dr]) => roomAt(s, col + dc, row + dr));
}

/** Deep copy (safe because the state is plain JSON data). */
export function cloneState(s: StationState): StationState {
  return structuredClone(s);
}
