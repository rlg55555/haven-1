/**
 * content.ts — the game's "settings sheet".
 *
 * Almost all balancing lives here: what rooms cost, what they make, how fast
 * crew eat and breathe, how often meteorites hit, what missions pay.
 * Changing numbers here is the safest way to tweak the game.
 *
 * All rates are PER SECOND of game time.
 */
import type { ResourceId, RoomTypeId, SkillId } from './types';

// ---------------------------------------------------------------------------
// Resources
// ---------------------------------------------------------------------------

export const RESOURCE_INFO: Record<ResourceId, { label: string; icon: string; color: number }> = {
  power: { label: 'Power', icon: '⚡', color: 0xffd23f },
  oxygen: { label: 'Oxygen', icon: 'O₂', color: 0x7fdbff },
  water: { label: 'Water', icon: '💧', color: 0x3d8bfd },
  food: { label: 'Food', icon: '🌱', color: 0x6bd968 },
  scrap: { label: 'Scrap', icon: '🔩', color: 0xc0c7d1 },
  fuel: { label: 'Fuel', icon: '🛢', color: 0xff8c42 },
  data: { label: 'Data', icon: '🔬', color: 0xc792ea },
};

/** Order resources appear in the top bar. */
export const RESOURCE_ORDER: ResourceId[] = ['power', 'oxygen', 'water', 'food', 'scrap', 'fuel', 'data'];

/** Storage limits before any Storage Hold is built. Data has no limit. */
export const BASE_CAPS: Resources_ = {
  power: 100,
  oxygen: 100,
  water: 100,
  food: 100,
  scrap: 200,
  fuel: 50,
  data: Infinity,
};
type Resources_ = Record<ResourceId, number>;

/** Each Storage Hold level adds this much room for every resource. */
export const STORAGE_PER_LEVEL: Partial<Record<ResourceId, number>> = {
  power: 50,
  oxygen: 75,
  water: 75,
  food: 75,
  scrap: 150,
  fuel: 25,
};

// ---------------------------------------------------------------------------
// Skills
// ---------------------------------------------------------------------------

export const SKILL_INFO: Record<SkillId, { label: string; short: string }> = {
  eng: { label: 'Engineering', short: 'ENG' },
  sci: { label: 'Science', short: 'SCI' },
  pil: { label: 'Piloting', short: 'PIL' },
};

// ---------------------------------------------------------------------------
// Rooms
// ---------------------------------------------------------------------------

export interface RoomType {
  label: string;
  /** One line shown in the build menu. */
  blurb: string;
  /** Scrap to build level 1. */
  cost: number;
  /** Which resource it makes (null for rooms that don't make anything). */
  makes: ResourceId | null;
  /** How much one average worker makes per second at level 1. */
  rate: number;
  /** Resources one worker USES per second while working (e.g. hydroponics drinks water). */
  uses?: Partial<Record<ResourceId, number>>;
  /** Bonus resources one worker makes on the side (e.g. the refinery splits water and releases oxygen). */
  bonus?: Partial<Record<ResourceId, number>>;
  /** The skill that makes workers better here. */
  skill: SkillId | null;
  /** Power the room uses per second when anyone is working in it. */
  power: number;
  /** Room colour on screen. */
  color: number;
  icon: string;
  /** False for rooms players can't build (the Command Deck). */
  buildable: boolean;
  /** Crew who can work here at level 1 (more at higher levels). 0 = nobody works here. */
  workers: number;
}

export const ROOM_TYPES: Record<RoomTypeId, RoomType> = {
  command: {
    label: 'Command Deck',
    blurb: 'The heart of the station. Resting crew hang out here. Sleeps 4.',
    cost: 0, makes: null, rate: 0, skill: null, power: 0,
    color: 0x3a4a6b, icon: '🛰', buildable: false, workers: 0,
  },
  solar: {
    label: 'Solar Array',
    blurb: 'Turns sunlight into power. Every other room needs power.',
    cost: 30, makes: 'power', rate: 0.5, skill: 'eng', power: 0,
    color: 0x8a6d1a, icon: '☀', buildable: true, workers: 2,
  },
  lifesupport: {
    label: 'Life Support',
    blurb: 'Makes oxygen so the crew can breathe.',
    cost: 40, makes: 'oxygen', rate: 0.35, skill: 'sci', power: 0.08,
    color: 0x1f6f8b, icon: '🫧', buildable: true, workers: 2,
  },
  water: {
    label: 'Water Recycler',
    blurb: 'Cleans and recycles every drop of water on board.',
    cost: 40, makes: 'water', rate: 0.3, skill: 'sci', power: 0.08,
    color: 0x1e4fa3, icon: '💧', buildable: true, workers: 2,
  },
  hydro: {
    label: 'Hydroponics',
    blurb: 'Grows food without soil. Uses a little water.',
    cost: 45, makes: 'food', rate: 0.3, uses: { water: 0.05 }, skill: 'sci', power: 0.08,
    color: 0x2e7d32, icon: '🌱', buildable: true, workers: 2,
  },
  salvage: {
    label: 'Salvage Bay',
    blurb: 'Drones grab floating space junk and turn it into scrap for building.',
    cost: 40, makes: 'scrap', rate: 0.25, skill: 'pil', power: 0.08,
    color: 0x5d5f66, icon: '🔩', buildable: true, workers: 2,
  },
  refinery: {
    label: 'Fuel Refinery',
    blurb: 'Splits water into hydrogen fuel and oxygen. Fuel lets the ship fly missions.',
    cost: 60, makes: 'fuel', rate: 0.1, uses: { water: 0.15 }, bonus: { oxygen: 0.05 }, skill: 'eng', power: 0.15,
    color: 0xa3471e, icon: '🛢', buildable: true, workers: 2,
  },
  quarters: {
    label: 'Crew Quarters',
    blurb: 'Bunks for 4 more crew. Survivors only dock if there is a bed.',
    cost: 50, makes: null, rate: 0, skill: null, power: 0,
    color: 0x6b4a8a, icon: '🛏', buildable: true, workers: 0,
  },
  storage: {
    label: 'Storage Hold',
    blurb: 'Raises how much of every resource you can keep.',
    cost: 35, makes: null, rate: 0, skill: null, power: 0,
    color: 0x4a5a4a, icon: '📦', buildable: true, workers: 0,
  },
  lab: {
    label: 'Research Lab',
    blurb: 'Collects science data. Data unlocks Station Log facts and quizzes.',
    cost: 70, makes: 'data', rate: 0.1, skill: 'sci', power: 0.1,
    color: 0x5e3a8a, icon: '🔬', buildable: true, workers: 2,
  },
  security: {
    label: 'Security Post',
    blurb: 'Guards with stun batons. They join every fight against boarders, anywhere on the station.',
    cost: 60, makes: null, rate: 0, skill: 'pil', power: 0.05,
    color: 0x8a1e2e, icon: '🛡', buildable: true, workers: 2,
  },
};

/** Order rooms appear in the build menu. */
export const BUILD_ORDER: RoomTypeId[] = [
  'solar', 'lifesupport', 'water', 'hydro', 'salvage', 'storage', 'quarters', 'refinery', 'security', 'lab',
];

export const MAX_LEVEL = 3;
/** Production multiplier per room level: level 1 = x1, 2 = x1.5, 3 = x2. */
export const levelMultiplier = (level: number) => 1 + 0.5 * (level - 1);
/** Scrap to upgrade FROM this level to the next. */
export const upgradeCost = (base: number, level: number) => Math.round(base * (level === 1 ? 1.5 : 2.5));
/** Crew slots: level 1 = base, each level adds one. */
export const workerSlots = (base: number, level: number) => (base === 0 ? 0 : base + (level - 1));
/** Rooms of the same type side by side work together: +20% output for each matching neighbour. */
export const NEIGHBOR_BONUS = 0.2;
/** Training: seconds of work per current skill point to gain +1 (skill 5 -> 6 takes 5 x 60s = 5 minutes). */
export const TRAIN_SECONDS = 60;
export const MAX_SKILL = 10;
/** How good a worker is: skill 5 = 1.0x, skill 10 = 1.4x, skill 1 = 0.68x. */
export const skillMultiplier = (skill: number) => 0.6 + skill * 0.08;

// Station layout grid
export const GRID_COLS = 8;
export const GRID_ROWS = 6;
export const COMMAND_POS = { col: 0, row: 2 };

// ---------------------------------------------------------------------------
// Crew needs
// ---------------------------------------------------------------------------

/** What each crew member uses per second (while on the station). */
export const CREW_NEEDS: Partial<Record<ResourceId, number>> = {
  oxygen: 0.05,
  water: 0.04,
  food: 0.04,
};
/** Health lost per second when oxygen, water or food has run out. */
export const STARVE_DAMAGE = 0.4;
/** Health regained per second when needs are met. */
export const HEAL_RATE = 0.2;
/** Command Deck beds (4 starting crew + room for the first 2 escape-pod survivors). */
export const COMMAND_BEDS = 6;
/** Beds per Crew Quarters level. */
export const QUARTERS_BEDS = 4;

// ---------------------------------------------------------------------------
// Hazards and events
// ---------------------------------------------------------------------------

/** No meteorites in the first few minutes of a new station. */
export const BREACH_GRACE_SECONDS = 120;
/** Chance per second of a micrometeorite hit (1/200 = about one every 3 to 4 minutes). */
export const BREACH_CHANCE = 1 / 200;
export const BREACH_HP = 40;
/** Extra oxygen leaking per second from each hole. */
export const BREACH_LEAK = 0.3;
/** Repair points one worker removes per second: 0.5 + 0.1 x Engineering. */
export const repairRate = (eng: number) => 0.5 + eng * 0.1;
/** Scrap to patch a hole instantly. */
export const PATCH_COST = 15;

// ---------------------------------------------------------------------------
// Boarders (pirates and aliens)
// ---------------------------------------------------------------------------

/** No boarders until the station is this old (seconds). Aliens come later than pirates. */
export const PIRATE_GRACE_SECONDS = 8 * 60;
export const ALIEN_GRACE_SECONDS = 20 * 60;
/** Chance per second of a boarding (about one every 10 minutes). */
export const BOARDING_CHANCE = 1 / 600;
/** Health of a boarding party: base + per-crew (bigger stations attract bigger raids). */
export const BOARDER_HP = { pirates: { base: 40, perCrew: 6 }, aliens: { base: 70, perCrew: 8 } };
/** Damage each boarder does per second to each crew member fighting them. */
export const BOARDER_DAMAGE = { pirates: 0.3, aliens: 0.5 };
/** What they steal per second from a room nobody is defending. */
export const BOARDER_THEFT: Partial<Record<ResourceId, number>> = { scrap: 0.4, food: 0.3 };
/** Seconds an undefended party stays in a room before moving on. */
export const BOARDER_MOVE_SECONDS = 20;
/** Damage a crew member does per second: 1 + (Engineering + Piloting) x 0.15. Guards in a Security Post add theirs from anywhere. */
export const fightDamage = (eng: number, pil: number) => 1 + (eng + pil) * 0.15;
/** Bonus multiplier for Security Post guards. */
export const GUARD_BONUS = 1.5;
/** Loot for beating them. */
export const BOARDER_LOOT = {
  pirates: { scrap: [30, 60] as [number, number], fuel: [5, 15] as [number, number] },
  aliens: { scrap: [20, 40] as [number, number], data: [15, 30] as [number, number] },
};

/** Escape pods drifting by. Often while the crew is small (to get things going), rarer later. */
export const POD_CHANCE_EARLY = 1 / 45; // while crew < POD_EARLY_CREW: about one every 45 seconds
export const POD_CHANCE_LATE = 1 / 240; // later: about one every 4 minutes
export const POD_EARLY_CREW = 8;
/** At most this many pods waiting at once. */
export const MAX_WAITING_PODS = 2;
/** Seconds a pod waits before it drifts away. */
export const POD_WAIT_SECONDS = 120;
/** Chance a pod carries supplies, and the range for each. */
export const POD_LOOT_CHANCE = 0.4;
export const POD_LOOT: Partial<Record<ResourceId, [number, number]>> = { scrap: [10, 30], food: [5, 20], fuel: [3, 10] };
/** Chance a pod hides a stowaway pirate (only once pirates have started showing up). */
export const POD_STOWAWAY_CHANCE = 0.1;

/** Research data needed per Station Log fact. */
export const DATA_PER_FACT = 25;
/** Seconds between quizzes, and scrap reward for a right answer. */
export const QUIZ_COOLDOWN_SECONDS = 45;
export const QUIZ_REWARD_SCRAP = 15;

// ---------------------------------------------------------------------------
// Away from the game (nobody has it open)
// ---------------------------------------------------------------------------

/** Seconds of catch-up beyond this count as "away": rooms keep working, but nothing bad happens. */
export const AWAY_AFTER_SECONDS = 30;
/** After someone comes back, this many calm seconds before meteorites or raids can happen again. */
export const CALM_AFTER_RETURN_SECONDS = 180;
/** Raids are spotted this many seconds before the boarders arrive. */
export const BOARDING_WARNING_SECONDS = 30;
/** While away, crew health never drops below this. */
export const AWAY_MIN_HEALTH = 40;
/** The Command Deck's backup life support: always on, no power or crew needed. Keeps a small crew alive. */
export const BACKUP_LIFE_SUPPORT: Partial<Record<ResourceId, number>> = { oxygen: 0.25, water: 0.2, food: 0.2 };

/** The longest we "catch up" when nobody has played for a while (8 hours). */
export const MAX_CATCHUP_SECONDS = 8 * 60 * 60;

// ---------------------------------------------------------------------------
// Ship missions
// ---------------------------------------------------------------------------

export interface MissionType {
  label: string;
  blurb: string;
  fuel: number;
  seconds: number;
  /** [min, max] of each resource brought home, before the pilot bonus. */
  loot: Partial<Record<ResourceId, [number, number]>>;
  /** Chance (0..1) of rescuing a survivor, if there is a free bed. */
  survivorChance: number;
  /** Base chance (0..1) that something goes wrong: crew get hurt and part of the cargo is lost. Good pilots lower it. */
  danger: number;
  /**
   * LEARNING HOOK (not used yet): distance and cargo mass, for a future
   * "fuel versus cargo" math mini-game in the mission planner.
   */
  distanceKm: number;
}

export const MISSIONS: Record<string, MissionType> = {
  debris: {
    label: 'Debris Field',
    blurb: 'A cloud of wrecked satellites nearby. Quick and safe.',
    fuel: 10, seconds: 60, loot: { scrap: [40, 70] }, survivorChance: 0.05, danger: 0.05, distanceKm: 40,
  },
  ice: {
    label: 'Ice Asteroid',
    blurb: 'Chip off ice and melt it into water.',
    fuel: 20, seconds: 120, loot: { water: [50, 80], scrap: [15, 30] }, survivorChance: 0.1, danger: 0.15, distanceKm: 300,
  },
  derelict: {
    label: 'Derelict Freighter',
    blurb: 'A drifting cargo ship. Big salvage, and maybe someone still aboard.',
    fuel: 30, seconds: 180, loot: { scrap: [80, 130], food: [10, 30] }, survivorChance: 0.5, danger: 0.25, distanceKm: 900,
  },
  pirateWreck: {
    label: 'Pirate Hideout',
    blurb: 'A wrecked pirate base packed with stolen fuel. Its guns may still work.',
    fuel: 25, seconds: 150, loot: { scrap: [60, 100], fuel: [20, 40] }, survivorChance: 0.15, danger: 0.4, distanceKm: 600,
  },
};
/** Up to this many crew can fly on the ship. */
export const MAX_MISSION_CREW = 3;
/** More crew = more mass = more fuel: +50% fuel for each extra crew member. */
export const missionFuel = (base: number, crew: number) => Math.round(base * (1 + 0.5 * (crew - 1)));
/** More crew = more hands to carry cargo: +60% loot for each extra crew member. */
export const cargoMultiplier = (crew: number) => 1 + 0.6 * (crew - 1);
/** Chance of trouble: base danger, made smaller by the best pilot aboard (Piloting 10 halves it). */
export const missionDanger = (base: number, bestPil: number) => Math.max(0.02, base * (1.3 - bestPil * 0.08));
/** When trouble hits: crew lose this much health, and this share of the cargo is lost. */
export const TROUBLE_DAMAGE = 35;
export const TROUBLE_CARGO_LOSS = 0.5;
/** Pilot bonus: Piloting 5 = 1.1x loot, 10 = 1.4x. */
export const pilotMultiplier = (pil: number) => 0.8 + pil * 0.06;

// ---------------------------------------------------------------------------
// Crew names (add more!)
// ---------------------------------------------------------------------------

export const FIRST_NAMES = [
  'Ada', 'Bo', 'Cass', 'Dev', 'Eli', 'Fen', 'Gus', 'Hana', 'Ivo', 'Jax', 'Kira', 'Leo', 'Mira', 'Nico',
  'Oona', 'Pip', 'Quinn', 'Rex', 'Sol', 'Tess', 'Uri', 'Vera', 'Wren', 'Xan', 'Yuki', 'Zed',
];
export const LAST_NAMES = [
  'Vega', 'Orion', 'Nova', 'Kepler', 'Halley', 'Sagan', 'Lovell', 'Jemison', 'Ride', 'Gagarin',
  'Hubble', 'Tereshkova', 'Armstrong', 'Glenn', 'Ochoa', 'Hadfield', 'Johnson', 'Bolt', 'Rivets', 'Sparks',
];
export const SUIT_COLORS = [0xff8c42, 0x4cc9f0, 0xf72585, 0x80ed99, 0xffd166, 0xb388ff, 0xff6b6b, 0x48cae4];
