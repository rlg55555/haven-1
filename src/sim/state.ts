/**
 * state.ts — creating a new station, loading old saves, and small helpers
 * that answer questions about a station ("how many beds?", "what's at this spot?").
 *
 * Nothing in here changes the station except newStation(), migrate(),
 * addLog() and makeCrew().
 */
import {
  BASE_CAPS, COMMAND_BEDS, COMMAND_POS, FIRST_NAMES, LAST_NAMES, QUARTERS_BEDS, RESOURCE_ORDER,
  ROOM_TYPES, STORAGE_PER_LEVEL, SUIT_COLORS, workerSlots,
} from './content';
import { pick, randInt } from './rng';
import type { CrewMember, LogEntry, Resources, Room, RoomTypeId, StationState } from './types';

/** Current save format version. */
export const SAVE_VERSION = 2;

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
    rooms: [],
    crew: [],
    mission: null,
    boarders: null,
    incoming: null,
    calmUntil: 0,
    pods: [],
    goal: 0,
    log: [],
    factsUnlocked: 1,
    lastQuizAt: 0,
    nextRoomId: 1,
    nextCrewId: 1,
    stats: { breachesSealed: 0, missionsFlown: 0, survivorsRescued: 0, quizzesCorrect: 0, boardersRepelled: 0 },
  };
  // Starter layout: Command Deck next to the ship, with four rooms in a row.
  const { col, row } = COMMAND_POS;
  addRoom(s, 'command', col, row);
  const solar = addRoom(s, 'solar', col + 1, row);
  const life = addRoom(s, 'lifesupport', col + 2, row);
  const water = addRoom(s, 'water', col + 1, row + 1);
  const hydro = addRoom(s, 'hydro', col + 2, row + 1);
  // Four starting crew, one in each working room.
  for (const room of [solar, life, water, hydro]) {
    const c = makeCrew(s);
    c.roomId = room.id;
    // Make sure each starter is decent at their job, so the station starts out balanced.
    const skill = ROOM_TYPES[room.type].skill;
    if (skill) c.skills[skill] = Math.max(c.skills[skill], 5);
    s.crew.push(c);
  }
  addLog(s, t, 'The bombs fell. Earth is gone. Haven-1 is all that is left. Keep everyone alive.', 'start');
  return s;
}

/** Adds a room at a spot (no checks; actions.ts does the checking). */
export function addRoom(s: StationState, type: RoomTypeId, col: number, row: number): Room {
  const room: Room = { id: s.nextRoomId++, type, col, row, level: 1, breach: null };
  s.rooms.push(room);
  return room;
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
    roomId: null,
    away: false,
    train: 0,
    color: pick(s, SUIT_COLORS),
  };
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
  for (const c of s.crew) if (typeof c.train !== 'number') c.train = 0;
  // Old saves had one pilot (crewId); now a team (crewIds).
  if (s.mission && !Array.isArray(s.mission.crewIds)) s.mission.crewIds = [(s.mission as any).crewId].filter((x) => typeof x === 'number');
  s.v = SAVE_VERSION;
  return s;
}

// ---------------------------------------------------------------------------
// Read-only helpers
// ---------------------------------------------------------------------------

export function roomAt(s: StationState, col: number, row: number): Room | undefined {
  return s.rooms.find((r) => r.col === col && r.row === row);
}

export function roomById(s: StationState, id: number | null): Room | undefined {
  return id === null ? undefined : s.rooms.find((r) => r.id === id);
}

export function crewById(s: StationState, id: number): CrewMember | undefined {
  return s.crew.find((c) => c.id === id);
}

/** Crew currently working in a room (not away on a mission). */
export function crewInRoom(s: StationState, roomId: number): CrewMember[] {
  return s.crew.filter((c) => c.roomId === roomId && !c.away);
}

export function slotsFor(room: Room): number {
  return workerSlots(ROOM_TYPES[room.type].workers, room.level);
}

/** Total beds on the station. */
export function beds(s: StationState): number {
  let n = COMMAND_BEDS;
  for (const r of s.rooms) if (r.type === 'quarters') n += QUARTERS_BEDS * r.level;
  return n;
}

/** How much of each resource the station can hold. */
export function caps(s: StationState): Resources {
  const c = { ...BASE_CAPS };
  for (const r of s.rooms) {
    if (r.type !== 'storage') continue;
    for (const [res, amt] of Object.entries(STORAGE_PER_LEVEL)) c[res as keyof Resources] += (amt ?? 0) * r.level;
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
