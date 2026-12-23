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

/** Rare salvage parts used in the Workshop to build tools, weapons, and suits. */
export type PartId = 'chips' | 'cells' | 'alloys';

export type Parts = Record<PartId, number>;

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
  | 'security'
  | 'workshop'
  | 'lift';

/** Equipment slots every crew member has. */
export type GearSlot = 'tool' | 'weapon' | 'suit';

/** Rarity tiers for tools, weapons, and suits. */
export type GearRarity = 'common' | 'uncommon' | 'rare' | 'epic';

/** One crafted or salvaged item (either in the Locker or equipped by a crew member). */
export interface GearItem {
  id: number;
  /** Matches a key in GEAR_CATALOG (content.ts). */
  kind: string;
}

/** Visual traits that give every crew member a distinct face and style. */
export interface CrewLook {
  /** Skin tone index. */
  skin: number;
  /** Hair style index (0..6). */
  hair: number;
  /** Hair colour index. */
  hairColor: number;
  /** Eye / expression style index (0..3). */
  face: number;
  /** Accessory: 0=none, 1=goggles, 2=glasses, 3=headset, 4=bandana, 5=visor. */
  acc: number;
}

/** Equipment currently worn or carried by a crew member. */
export interface CrewGear {
  tool: GearItem | null;
  weapon: GearItem | null;
  suit: GearItem | null;
}

/** An item currently being built inside a Workshop room. */
export interface CraftJob {
  /** Key in GEAR_CATALOG. */
  kind: string;
  /** Seconds left until finished. At 0 the Workshop glows and can be tapped to collect. */
  remaining: number;
  /** Starting seconds, for the progress bar. */
  duration: number;
}

export interface Breach {
  /** Repair points left. Crew working in the room reduce this; at 0 the hole is sealed. */
  hp: number;
  /** Starting repair points, so the UI can draw a progress bar. */
  maxHp: number;
  /** Seconds nobody has been working on it. Left too long, it tears into the next room. */
  ignored?: number;
}

export interface Room {
  id: number;
  type: RoomTypeId;
  /** Leftmost grid column. col 0 is next to the docked ship; rows go top (0) to bottom. */
  col: number;
  row: number;
  /** Width in grid cells (1, 2, or 3). Identical adjacent rooms of the same level merge into one wide room! */
  width: 1 | 2 | 3;
  /** 1..3. Higher level = faster production / more storage / rarer crafting blueprints. */
  level: number;
  /** null when the hull is fine. */
  breach: Breach | null;
  /** Bonus harvest accumulated in this room (0..harvestTarget). Tap the glowing room to collect! */
  harvest: number;
  /** True when the harvest batch is full and the room is glowing ready to tap. */
  harvestReady: boolean;
  /** Current Overdrive (rush) failure risk (0..1). Rises when rushed, cools down over time. */
  rushRisk: number;
  /** Active crafting job (only used by Workshop rooms). */
  craft: CraftJob | null;
}

export interface CrewMember {
  id: number;
  name: string;
  skills: Record<SkillId, number>;
  /** Current health (0..crewMaxHp). At 0 the crew member is knocked out until they recover. */
  health: number;
  /** Seconds left to save them, or null when they are not in critical condition. */
  critical: number | null;
  /** Seconds of treatment still needed (only while someone is treating them). */
  treatLeft: number;
  /** Crew member they are treating right now. A medic does no other work. */
  treating: number | null;
  /** Seconds until a serious injury heals. They work slower and can't fly until then. */
  injury: number;
  /** What hurt them last, for the log and the memorial. */
  hurtBy: string;
  /** Room they work in, or null for "resting in the Command Deck". */
  roomId: number | null;
  /** True while flying a ship mission. */
  away: boolean;
  /** Seconds of work toward the next skill point (in the skill their room uses). */
  train: number;
  /** Suit colour, a number like 0xff8800, so each crew member looks a bit different. */
  color: number;
  /** Character level (1..50). Higher level = more health, work speed, and combat power. */
  level: number;
  /** Experience points earned toward the next level. */
  xp: number;
  /** Levels waiting to be claimed by tapping the glowing crew member! */
  pendingLevelUps: number;
  /** Hair, skin, expression and accessory for drawing expressive characters. */
  look: CrewLook;
  /** Equipped tool, weapon, and suit. */
  gear: CrewGear;
}

/** An escape pod drifting by the station, waiting for you to take it aboard or pass. */
export interface Pod {
  id: number;
  /** The survivor inside (not part of the crew until accepted). */
  survivor: CrewMember;
  /** Supplies on board, if any. */
  loot: Partial<Resources>;
  /** Rare crafting parts on board, if any. */
  parts?: Partial<Parts>;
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
  /** Rooms they have ransacked so far. After a few, they leave with what they took. */
  moves?: number;
}

export interface Mission {
  /** Which destination from MISSIONS in content.ts. */
  kind: string;
  /** Who is flying (1 to 3 crew). */
  crewIds: number[];
  /** Seconds left before the ship returns. The clock stops while the crew wait for an answer. */
  remaining: number;
  duration: number;
  /** Events still to come: which one, and at how many seconds remaining. */
  events: { id: string; at: number }[];
  /** The decision waiting for the player, and seconds until the crew decide for themselves. */
  event: { id: string; wait: number } | null;
  /** Extra things found on the way. */
  haul: Partial<Resources>;
  haulParts: Partial<Parts>;
  /** Multiplies the normal cargo (1 = normal). */
  cargo: number;
  /** Survivors picked up on the way. */
  rescued: number;
  /** What has happened so far, in order. */
  journal: string[];
}

/** Someone who died on the station. */
export interface Memorial {
  name: string;
  level: number;
  t: number;
  cause: string;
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
  /** Rare salvage parts for crafting gear in the Workshop. */
  parts: Parts;
  /** Unequipped tools, weapons, and suits stored in the Station Locker. */
  inventory: GearItem[];
  /** Station morale (0..100). Happy crew work and level up faster. */
  morale: number;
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
  /** Supplies that have run out, so each shortage is announced once. */
  shortages: ResourceId[];
  /** Crew who died. */
  memorial: Memorial[];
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
  nextGearId: number;
  /** Fun totals shown in the menu. */
  stats: {
    breachesSealed: number;
    missionsFlown: number;
    survivorsRescued: number;
    quizzesCorrect: number;
    boardersRepelled: number;
    harvestsCollected: number;
    itemsCrafted: number;
    crewLevelUps: number;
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
  | { type: 'collectRoom'; roomId: number }
  | { type: 'overdriveRoom'; roomId: number }
  | { type: 'levelUpCrew'; crewId: number }
  | { type: 'startCraft'; roomId: number; gearKind: string }
  | { type: 'cancelCraft'; roomId: number }
  | { type: 'equipGear'; crewId: number; gearId: number }
  | { type: 'unequipGear'; crewId: number; slot: GearSlot }
  | { type: 'launchMission'; kind: string; crewIds: number[] }
  | { type: 'missionChoice'; eventId: string; choice: number }
  | { type: 'treat'; crewId: number; medicId: number }
  | { type: 'acceptPod'; podId: number }
  | { type: 'passPod'; podId: number }
  | { type: 'quizAnswer'; correct: boolean }
  | { type: 'rename'; name: string }
  | { type: 'checkpoint' };

/** What an action returns: the new state, or an error message to show the player. */
export type ActionResult = { ok: true; state: StationState } | { ok: false; error: string };
