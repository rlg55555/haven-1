/**
 * types.ts — the shape of the whole game, as plain data.
 *
 * IMPORTANT RULE FOR THIS PROJECT:
 * Everything about a station lives in ONE plain object (`StationState`).
 * It must stay "JSON-safe": only numbers, strings, booleans, arrays, plain
 * objects and null. No classes, no functions, no Dates, no `undefined`.
 * That is what lets us save it to the phone, and send it to Firebase so two
 * phones share the same station.
 *
 * If you add a field, also:
 *   1. give it a starting value in `newStation()` (state.ts), and
 *   2. handle old saves that lack it in `migrate()` (state.ts).
 */

/** The resources a station tracks. */
export type ResourceId = 'power' | 'oxygen' | 'water' | 'food' | 'scrap' | 'fuel' | 'data';

export type Resources = Record<ResourceId, number>;

/** Crew skills. Each is 1..10. A room "likes" one skill (see content.ts). */
export type SkillId = 'eng' | 'sci' | 'pil';

/** Every kind of room. The details for each live in content.ts (ROOM_TYPES). */
export type RoomTypeId =
  | 'command'
  | 'solar'
  | 'lifesupport'
  | 'water'
  | 'hydro'
  | 'salvage'
  | 'refinery'
  | 'quarters'
  | 'storage'
  | 'lab'
  | 'security';

export interface Breach {
  /** Repair points left. Crew working in the room reduce this; at 0 the hole is sealed. */
  hp: number;
  /** Starting repair points, so the UI can draw a progress bar. */
  maxHp: number;
}

export interface Room {
  id: number;
  type: RoomTypeId;
  /** Grid position. col 0 is next to the docked ship; rows go top (0) to bottom. */
  col: number;
  row: number;
  /** 1..3. Higher level = faster production / more storage. */
  level: number;
  /** null when the hull is fine. */
  breach: Breach | null;
}

export interface CrewMember {
  id: number;
  name: string;
  skills: Record<SkillId, number>;
  /** 0..100. At 0 the crew member is knocked out and cannot work until they recover. */
  health: number;
  /** Room they work in, or null for "resting in the Command Deck". */
  roomId: number | null;
  /** True while flying a ship mission. */
  away: boolean;
  /** Seconds of work toward the next skill point (in the skill their room uses). */
  train: number;
  /** Suit colour, a number like 0xff8800, so each crew member looks a bit different. */
  color: number;
}

/** An escape pod drifting by the station, waiting for you to take it aboard or pass. */
export interface Pod {
  id: number;
  /** The survivor inside (not part of the crew until accepted). */
  survivor: CrewMember;
  /** Supplies on board, if any. */
  loot: Partial<Resources>;
  /** Secret: a pirate is hiding inside! (The UI never shows this.) */
  stowaway: boolean;
  /** Seconds before it drifts away. */
  remaining: number;
}

/** A boarding party of pirates or aliens loose on the station. */
export interface Boarders {
  kind: 'pirates' | 'aliens';
  /** Room they are in now. */
  roomId: number;
  /** Health left for the whole party. 0 = defeated. */
  hp: number;
  maxHp: number;
  /** How many there are (just for drawing and text). */
  count: number;
  /** Seconds until they move to another room if nobody fights them. */
  moveIn: number;
}

export interface Mission {
  /** Which destination from MISSIONS in content.ts. */
  kind: string;
  /** Who is flying (1 to 3 crew). */
  crewIds: number[];
  /** Seconds left before the ship returns. */
  remaining: number;
  duration: number;
}

export interface LogEntry {
  /** Game time (ms since 1970) when it happened. */
  t: number;
  text: string;
  /** Matches tags in station-log.txt so the game can pop up a related space fact. */
  tag: string;
}

export interface StationState {
  /** Save format version. Bump it when the shape changes, and update migrate(). */
  v: number;
  name: string;
  createdAt: number;
  /** The simulation has been run up to this moment (ms since 1970, whole seconds). */
  lastTick: number;
  /** Random number generator state. Kept in the save so both phones roll the same dice. */
  seed: number;
  resources: Resources;
  rooms: Room[];
  crew: CrewMember[];
  mission: Mission | null;
  /** Escape pods waiting outside. */
  pods: Pod[];
  /** Raid spotted on sensors: boarders arrive at game time `at`. */
  incoming: { kind: 'pirates' | 'aliens'; at: number } | null;
  /** No meteorites or raids before this game time (a calm spell after someone comes back). */
  calmUntil: number;
  /** Pirates or aliens on board, or null. */
  boarders: Boarders | null;
  /** Index of the current station goal (see GOALS in goals.ts). */
  goal: number;
  log: LogEntry[];
  /** How many Station Log facts have been unlocked by the Research Lab. */
  factsUnlocked: number;
  /** Game time of the last quiz answered, for a short cooldown. */
  lastQuizAt: number;
  /** Counters for new ids, so ids never repeat. */
  nextRoomId: number;
  nextCrewId: number;
  /** Fun totals shown in the menu. */
  stats: {
    breachesSealed: number;
    missionsFlown: number;
    survivorsRescued: number;
    quizzesCorrect: number;
    boardersRepelled: number;
  };
}

/**
 * Actions: every change a PLAYER makes is one of these small messages.
 * The simulation (time passing) is not an action; it happens in tick.ts.
 * Keeping player changes as actions makes syncing between phones simple:
 * each phone sends its action, and the shared station applies it.
 */
export type Action =
  | { type: 'build'; roomType: RoomTypeId; col: number; row: number }
  | { type: 'upgrade'; roomId: number }
  | { type: 'demolish'; roomId: number }
  | { type: 'assign'; crewId: number; roomId: number | null }
  | { type: 'patch'; roomId: number }
  | { type: 'launchMission'; kind: string; crewIds: number[] }
  | { type: 'acceptPod'; podId: number }
  | { type: 'passPod'; podId: number }
  | { type: 'quizAnswer'; correct: boolean }
  | { type: 'rename'; name: string }
  | { type: 'checkpoint' };

/** What an action returns: the new state, or an error message to show the player. */
export type ActionResult = { ok: true; state: StationState } | { ok: false; error: string };
