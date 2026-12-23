/**
 * content.ts — the game's "settings sheet".
 *
 * Almost all balancing lives here: what rooms cost, what they make, how fast
 * crew eat and breathe, how often meteorites hit, what missions pay, and every
 * craftable tool, weapon, and suit.
 * Changing numbers here is the safest way to tweak the game.
 *
 * All rates are PER SECOND of game time.
 */
import type { GearRarity, GearSlot, PartId, ResourceId, RoomTypeId, SkillId } from './types';

// ---------------------------------------------------------------------------
// Resources & Salvage Parts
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

/** Rare crafting components found on missions, salvage harvests, pods, and boarders. */
export const PART_INFO: Record<PartId, { label: string; icon: string; color: number }> = {
  chips: { label: 'Microchips', icon: '💾', color: 0x4cc9f0 },
  cells: { label: 'Power Cells', icon: '🔋', color: 0xffd23f },
  alloys: { label: 'Alien Alloys', icon: '💎', color: 0xc792ea },
};
export const PART_ORDER: PartId[] = ['chips', 'cells', 'alloys'];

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
// Rooms (each with its own colour theme, glow colour, and harvest batch)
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
  /** Main accent colour for the room. */
  color: number;
  /** Bright pulsating glow colour when this room is ready to collect! */
  glowColor: number;
  /** Interior wall tint for unique visual identity. */
  wallColor: number;
  /** Floor metal tint. */
  floorColor: number;
  /** How many resource units build up before the room glows ready for a tap-to-collect harvest. */
  harvestBatch: number;
  icon: string;
  /** False for rooms players can't build (the Command Deck). */
  buildable: boolean;
  /** Crew who can work here at level 1 (more at higher levels). 0 = nobody works here. */
  workers: number;
}

export const ROOM_TYPES: Record<RoomTypeId, RoomType> = {
  command: {
    label: 'Command Deck',
    blurb: 'The heart of the station. Resting crew hang out here. Sleeps 6.',
    cost: 0, makes: null, rate: 0, skill: null, power: 0,
    color: 0x4cc9f0, glowColor: 0x7fdbff, wallColor: 0x16243d, floorColor: 0x263859, harvestBatch: 0,
    icon: '🛰', buildable: false, workers: 0,
  },
  solar: {
    label: 'Solar Array',
    blurb: 'Turns sunlight into power. Every other room needs power.',
    cost: 30, makes: 'power', rate: 0.5, skill: 'eng', power: 0,
    color: 0xf4b942, glowColor: 0xffe066, wallColor: 0x2b2410, floorColor: 0x453a1b, harvestBatch: 20,
    icon: '☀', buildable: true, workers: 2,
  },
  lifesupport: {
    label: 'Life Support',
    blurb: 'Makes oxygen so the crew can breathe.',
    cost: 40, makes: 'oxygen', rate: 0.35, skill: 'sci', power: 0.08,
    color: 0x38bdf8, glowColor: 0x7fdbff, wallColor: 0x102a38, floorColor: 0x1d4357, harvestBatch: 15,
    icon: '🫧', buildable: true, workers: 2,
  },
  water: {
    label: 'Water Recycler',
    blurb: 'Cleans and recycles every drop of water on board.',
    cost: 40, makes: 'water', rate: 0.3, skill: 'sci', power: 0.08,
    color: 0x3b82f6, glowColor: 0x60a5fa, wallColor: 0x102042, floorColor: 0x1c3466, harvestBatch: 14,
    icon: '💧', buildable: true, workers: 2,
  },
  hydro: {
    label: 'Hydroponics',
    blurb: 'Grows food without soil. Uses a little water.',
    cost: 45, makes: 'food', rate: 0.3, uses: { water: 0.05 }, skill: 'sci', power: 0.08,
    color: 0x4ade80, glowColor: 0x6bff8b, wallColor: 0x132b1c, floorColor: 0x224730, harvestBatch: 14,
    icon: '🌱', buildable: true, workers: 2,
  },
  salvage: {
    label: 'Salvage Bay',
    blurb: 'Drones grab space junk for scrap and rare crafting parts.',
    cost: 40, makes: 'scrap', rate: 0.25, skill: 'pil', power: 0.08,
    color: 0x94a3b8, glowColor: 0xffb347, wallColor: 0x22262e, floorColor: 0x383e4a, harvestBatch: 12,
    icon: '🔩', buildable: true, workers: 2,
  },
  workshop: {
    label: 'Workshop',
    blurb: 'Builds tools, energy weapons, and suits for your crew. Upgrade for rarer blueprints.',
    cost: 55, makes: null, rate: 0, skill: 'eng', power: 0.1,
    color: 0xe67e22, glowColor: 0x2dd4bf, wallColor: 0x2c1e16, floorColor: 0x463226, harvestBatch: 0,
    icon: '🛠', buildable: true, workers: 2,
  },
  refinery: {
    label: 'Fuel Refinery',
    blurb: 'Splits water into hydrogen fuel and oxygen. Fuel lets the ship fly missions.',
    cost: 60, makes: 'fuel', rate: 0.1, uses: { water: 0.15 }, bonus: { oxygen: 0.05 }, skill: 'eng', power: 0.15,
    color: 0xf97316, glowColor: 0xff9f43, wallColor: 0x331910, floorColor: 0x4f2a1c, harvestBatch: 8,
    icon: '🛢', buildable: true, workers: 2,
  },
  quarters: {
    label: 'Crew Quarters',
    blurb: 'Cozy bunks for 4 more crew. Survivors only dock if there is a bed.',
    cost: 50, makes: null, rate: 0, skill: null, power: 0,
    color: 0xa78bfa, glowColor: 0xd8b4fe, wallColor: 0x261a36, floorColor: 0x3c2c52, harvestBatch: 0,
    icon: '🛏', buildable: true, workers: 0,
  },
  storage: {
    label: 'Storage Hold',
    blurb: 'Raises how much of every resource you can keep.',
    cost: 35, makes: null, rate: 0, skill: null, power: 0,
    color: 0x84cc16, glowColor: 0xbef264, wallColor: 0x22291c, floorColor: 0x38422f, harvestBatch: 0,
    icon: '📦', buildable: true, workers: 0,
  },
  lab: {
    label: 'Research Lab',
    blurb: 'Collects science data. Unlocks space facts and boosts station tech.',
    cost: 70, makes: 'data', rate: 0.1, skill: 'sci', power: 0.1,
    color: 0xc084fc, glowColor: 0xe879f9, wallColor: 0x221438, floorColor: 0x362157, harvestBatch: 8,
    icon: '🔬', buildable: true, workers: 2,
  },
  security: {
    label: 'Security Post',
    blurb: 'Guards with stun gear. They join every fight against boarders anywhere on the station.',
    cost: 60, makes: null, rate: 0, skill: 'pil', power: 0.05,
    color: 0xf43f5e, glowColor: 0xff6b81, wallColor: 0x30121a, floorColor: 0x4a1f2b, harvestBatch: 0,
    icon: '🛡', buildable: true, workers: 2,
  },
  lift: {
    label: 'Transit Lift',
    blurb: 'Glowing glass elevator shaft connecting decks vertically. Crew ride lifts smoothly between floors!',
    cost: 20, makes: null, rate: 0, skill: null, power: 0,
    color: 0x38bdf8, glowColor: 0x7fdbff, wallColor: 0x0f2035, floorColor: 0x1e3a5f, harvestBatch: 0,
    icon: '🛗', buildable: true, workers: 0,
  },
};

/** Order rooms appear in the build menu. */
export const BUILD_ORDER: RoomTypeId[] = [
  'solar', 'lifesupport', 'water', 'hydro', 'salvage', 'lift', 'workshop', 'storage', 'quarters', 'refinery', 'security', 'lab',
];

export const MAX_LEVEL = 3;
export const MAX_ROOM_WIDTH = 3;
/** Efficiency multiplier for merged wide chambers (1-wide = 1x, 2-wide = 1.15x, 3-wide = 1.3x). */
export const mergedOutputMultiplier = (width: number) => (width >= 3 ? 1.3 : width === 2 ? 1.15 : 1);
/** Production multiplier per room level: level 1 = x1, 2 = x1.5, 3 = x2. */
export const levelMultiplier = (level: number) => 1 + 0.5 * (level - 1);
/** Scrap to upgrade FROM this level to the next (scales with merged width). */
export const upgradeCost = (base: number, level: number, width = 1) => Math.round(base * (level === 1 ? 1.5 : 2.5) * width);
/** Crew slots: level 1 = base, each level adds one (multiplied by merged width: up to 6 at Lv1 3-wide!). */
export const workerSlots = (base: number, level: number, width = 1) => (base === 0 ? 0 : (base + (level - 1)) * width);
/** Rooms of the same type side by side work together: +20% output for each matching neighbour. */
export const NEIGHBOR_BONUS = 0.2;
/** Training: seconds of work per current skill point to gain +1 (skill 5 -> 6 takes 5 x 60s = 5 minutes). */
export const TRAIN_SECONDS = 60;
export const MAX_SKILL = 10;
/** How good a worker is: skill 5 = 1.0x, skill 10 = 1.4x, skill 1 = 0.68x. */
export const skillMultiplier = (skill: number) => 0.6 + skill * 0.08;

// ---------------------------------------------------------------------------
// Tap-to-collect Harvests, Overdrive & Crew Levelling
// ---------------------------------------------------------------------------

/** Harvest batch target for a room (higher level & wider merged rooms give huge juicy payouts per tap!). */
export const harvestTarget = (type: RoomTypeId, level: number, width = 1) => {
  const widthScale = width >= 3 ? 3.5 : width === 2 ? 2.2 : 1;
  return Math.round(ROOM_TYPES[type].harvestBatch * (1 + 0.65 * (level - 1)) * widthScale);
};

/** Base time in seconds for a working room to fill a glowing harvest batch (~4 minutes). */
export const HARVEST_CYCLE_SECONDS = 240;

/** Extra bonus multiplier when collecting a glowing harvest by tapping it. */
export const HARVEST_COLLECT_BONUS = 1.25;

/** Chance a Salvage Bay harvest also turns up a rare crafting part! */
export const SALVAGE_PART_CHANCE = 0.6;

/** Overdrive (rush): starting failure risk and how much each consecutive rush adds. */
export const BASE_RUSH_RISK = 0.18;
export const RUSH_RISK_STEP = 0.14;
export const RUSH_RISK_COOLDOWN_PER_SEC = 0.0015; // cools ~9% per minute

/** Crew character level cap and RPG XP curve (calm pace: Lv 2 = 155 XP, Lv 3 = 260 XP, Lv 4 = 435 XP). */
export const MAX_CREW_LEVEL = 50;
export const xpForNextLevel = (level: number) => 120 + level * level * 35;
/** Scrap reward when tapping a glowing crew member to level them up. */
export const levelUpScrapReward = (newLevel: number) => 12 + Math.min(28, newLevel * 3);

// ---------------------------------------------------------------------------
// Crafting & Equipment (Tools, Weapons, Suits)
// ---------------------------------------------------------------------------

export interface GearBlueprint {
  kind: string;
  label: string;
  slot: GearSlot;
  rarity: GearRarity;
  icon: string;
  blurb: string;
  /** Minimum Workshop level needed to craft this item (1..3). */
  workshopLevel: number;
  /** Scrap cost to craft. */
  scrap: number;
  /** Rare salvage parts needed. */
  parts: Partial<Record<PartId, number>>;
  /** Base seconds to craft (faster with higher ENG workers in the Workshop). */
  craftSeconds: number;
  /** Accent colour when drawn on the crew member and in the UI. */
  color: number;
  /** Stat bonuses. */
  skillBonus?: Partial<Record<SkillId, number>>;
  /** Extra room production multiplier (e.g. 0.2 = +20%). */
  workBonus?: number;
  /** Extra hull-repair speed multiplier (e.g. 0.5 = +50%). */
  repairBonus?: number;
  /** Extra combat damage per second against boarders. */
  damageBonus?: number;
  /** Reduces boarder counter-attack damage while this crew member is fighting (e.g. 0.25 = -25%). */
  chillBoarders?: number;
  /** Extra max health. */
  hpBonus?: number;
  /** Damage reduction fraction (0..0.45) when taking hits. */
  defense?: number;
  /** Reduces ship mission danger (e.g. 0.08 = -8% raw danger). */
  missionSafety?: number;
  /** Bonus ship mission loot multiplier (e.g. 0.15 = +15%). */
  missionLoot?: number;
}

export const RARITY_INFO: Record<GearRarity, { label: string; color: string }> = {
  common: { label: 'Common', color: '#cbd5e1' },
  uncommon: { label: 'Uncommon', color: '#4ade80' },
  rare: { label: 'Rare', color: '#60a5fa' },
  epic: { label: 'Epic', color: '#c084fc' },
};

export const GEAR_CATALOG: Record<string, GearBlueprint> = {
  // ---- Tools ----
  wrench: {
    kind: 'wrench', label: 'Plasma Wrench', slot: 'tool', rarity: 'common', icon: '🔧',
    blurb: '+1 ENG and +40% faster hull repairs.',
    workshopLevel: 1, scrap: 20, parts: {}, craftSeconds: 60, color: 0x7fdbff,
    skillBonus: { eng: 1 }, repairBonus: 0.4,
  },
  sprayer: {
    kind: 'sprayer', label: 'Bio-Grow Sprayer', slot: 'tool', rarity: 'common', icon: '🌿',
    blurb: '+1 SCI and +18% faster room output.',
    workshopLevel: 1, scrap: 20, parts: {}, craftSeconds: 60, color: 0x4ade80,
    skillBonus: { sci: 1 }, workBonus: 0.18,
  },
  navpad: {
    kind: 'navpad', label: 'Astro-Nav Pad', slot: 'tool', rarity: 'uncommon', icon: '🧭',
    blurb: '+2 PIL and +15% cargo on ship missions.',
    workshopLevel: 1, scrap: 30, parts: { chips: 1 }, craftSeconds: 95, color: 0x38bdf8,
    skillBonus: { pil: 2 }, missionLoot: 0.15,
  },
  arcwelder: {
    kind: 'arcwelder', label: 'Arc Welder', slot: 'tool', rarity: 'rare', icon: '⚡',
    blurb: '+2 ENG, +15% output, and +80% faster breach repairs.',
    workshopLevel: 2, scrap: 45, parts: { chips: 2, cells: 1 }, craftSeconds: 150, color: 0xfacc15,
    skillBonus: { eng: 2 }, workBonus: 0.15, repairBonus: 0.8,
  },
  multitool: {
    kind: 'multitool', label: 'Quantum Multi-Tool', slot: 'tool', rarity: 'epic', icon: '✨',
    blurb: '+2 to all skills, +25% output, +60% repairs.',
    workshopLevel: 3, scrap: 70, parts: { chips: 3, cells: 2, alloys: 1 }, craftSeconds: 220, color: 0xc084fc,
    skillBonus: { eng: 2, sci: 2, pil: 2 }, workBonus: 0.25, repairBonus: 0.6,
  },

  // ---- Weapons (sci-fi stun/energy, kid-friendly) ----
  baton: {
    kind: 'baton', label: 'Stun Baton', slot: 'weapon', rarity: 'common', icon: '⚡',
    blurb: 'Crackling stun baton. +1.8 fight power against boarders.',
    workshopLevel: 1, scrap: 20, parts: {}, craftSeconds: 60, color: 0x38bdf8,
    damageBonus: 1.8,
  },
  arcpistol: {
    kind: 'arcpistol', label: 'Arc Pistol', slot: 'weapon', rarity: 'uncommon', icon: '🔫',
    blurb: 'Zappy sidearm. +3.4 fight power and safer ship missions.',
    workshopLevel: 1, scrap: 32, parts: { cells: 1 }, craftSeconds: 95, color: 0x4ade80,
    damageBonus: 3.4, missionSafety: 0.04,
  },
  pulsecarbine: {
    kind: 'pulsecarbine', label: 'Pulse Carbine', slot: 'weapon', rarity: 'rare', icon: '💥',
    blurb: 'Rapid energy bursts. +5.8 fight power and -8% mission danger.',
    workshopLevel: 2, scrap: 50, parts: { cells: 2, chips: 1 }, craftSeconds: 150, color: 0x60a5fa,
    damageBonus: 5.8, missionSafety: 0.08,
  },
  cryoblaster: {
    kind: 'cryoblaster', label: 'Cryo Blaster', slot: 'weapon', rarity: 'rare', icon: '❄️',
    blurb: '+5.0 fight power and slows boarders (-25% enemy hits).',
    workshopLevel: 2, scrap: 55, parts: { cells: 2, alloys: 1 }, craftSeconds: 165, color: 0x7fdbff,
    damageBonus: 5.0, chillBoarders: 0.25, missionSafety: 0.05,
  },
  novacannon: {
    kind: 'novacannon', label: 'Nova Launcher', slot: 'weapon', rarity: 'epic', icon: '🌟',
    blurb: 'Heavy plasma-stun cannon. +9.5 fight power and -12% mission danger.',
    workshopLevel: 3, scrap: 80, parts: { cells: 3, alloys: 2 }, craftSeconds: 240, color: 0xe879f9,
    damageBonus: 9.5, missionSafety: 0.12,
  },

  // ---- Suits & Armor ----
  padded: {
    kind: 'padded', label: 'Padded Jumpsuit', slot: 'suit', rarity: 'common', icon: '🦺',
    blurb: 'Sturdy insulated suit. +25 Max HP and 12% defense.',
    workshopLevel: 1, scrap: 20, parts: {}, craftSeconds: 60, color: 0xf59e0b,
    hpBonus: 25, defense: 0.12,
  },
  evasuit: {
    kind: 'evasuit', label: 'Hazard EVA Suit', slot: 'suit', rarity: 'uncommon', icon: '🧑‍🚀',
    blurb: '+40 Max HP, 20% defense, and +1 ENG.',
    workshopLevel: 1, scrap: 35, parts: { chips: 1 }, craftSeconds: 100, color: 0xe2e8f0,
    hpBonus: 40, defense: 0.2, skillBonus: { eng: 1 },
  },
  scrapvest: {
    kind: 'scrapvest', label: 'Scrap-Plate Armor', slot: 'suit', rarity: 'rare', icon: '🛡',
    blurb: 'Welded hull plates. +65 Max HP and 30% defense.',
    workshopLevel: 2, scrap: 52, parts: { chips: 2, alloys: 1 }, craftSeconds: 155, color: 0x94a3b8,
    hpBonus: 65, defense: 0.3,
  },
  exorig: {
    kind: 'exorig', label: 'Starlight Exo-Rig', slot: 'suit', rarity: 'epic', icon: '🤖',
    blurb: 'Powered exosuit. +95 Max HP, 38% defense, +1 ENG, +1 PIL.',
    workshopLevel: 3, scrap: 85, parts: { chips: 2, cells: 2, alloys: 2 }, craftSeconds: 240, color: 0xc084fc,
    hpBonus: 95, defense: 0.38, skillBonus: { eng: 1, pil: 1 },
  },
};

export const GEAR_ORDER: string[] = [
  'wrench', 'sprayer', 'navpad', 'arcwelder', 'multitool',
  'baton', 'arcpistol', 'pulsecarbine', 'cryoblaster', 'novacannon',
  'padded', 'evasuit', 'scrapvest', 'exorig',
];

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
export const HEAL_RATE = 0.25;
/** Command Deck beds (4 starting crew + room for the first 2 escape-pod survivors). */
export const COMMAND_BEDS = 6;
/** Beds per Crew Quarters level. */
export const QUARTERS_BEDS = 4;

// ---------------------------------------------------------------------------
// Hazards and events
// ---------------------------------------------------------------------------

/** No meteorites in the first 5 minutes of a new station. */
export const BREACH_GRACE_SECONDS = 300;
/** Chance per second of a micrometeorite hit (about one every 10 minutes). */
export const BREACH_CHANCE = 1 / 600;
export const BREACH_HP = 40;
/** Extra oxygen leaking per second from each hole. */
export const BREACH_LEAK = 0.3;
/** Repair points one worker removes per second: 0.5 + 0.1 x Engineering. */
export const repairRate = (eng: number) => 0.5 + eng * 0.1;
/** A breach nobody works on gives a warning after this many seconds, and tears into the next room after BREACH_SPREAD. */
export const BREACH_SPREAD_WARNING = 45;
export const BREACH_SPREAD = 90;
/** Breaches stop spreading once this many rooms are open to space. */
export const BREACH_SPREAD_MAX = 4;
/** Scrap to patch a hole instantly. */
export const PATCH_COST = 15;

// ---------------------------------------------------------------------------
// Boarders (pirates and aliens)
// ---------------------------------------------------------------------------

/** No boarders until the station is this old (seconds). Aliens come later than pirates. */
export const PIRATE_GRACE_SECONDS = 15 * 60;
export const ALIEN_GRACE_SECONDS = 30 * 60;
/** Chance per second of a boarding (about one every 20 minutes). */
export const BOARDING_CHANCE = 1 / 1200;
/** Health of a boarding party: base + per-crew (bigger stations attract bigger raids). */
export const BOARDER_HP = { pirates: { base: 40, perCrew: 6 }, aliens: { base: 70, perCrew: 8 } };
/** Damage each boarder does per second to each crew member fighting them. */
export const BOARDER_DAMAGE = { pirates: 0.45, aliens: 0.7 };
/** Share of their damage aimed at one defender: the person in front. */
export const FRONT_SHARE = 0.5;
/** Bigger stations draw bigger parties, up to this many. */
export const MAX_BOARDERS = 7;
/** Every raid beaten makes the next one this much stronger, up to the limit. */
export const RAID_GROWTH = 0.08;
export const RAID_GROWTH_MAX = 1.2;
/** Undefended boarders ransack this many rooms, then leave with what they took. */
export const BOARDER_MAX_MOVES = 5;
/** Chance they damage the hull of a room as they leave it. */
export const BOARDER_SABOTAGE = 0.5;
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
/** Rare crafting parts dropped when beating boarders. */
export const BOARDER_PARTS: Record<'pirates' | 'aliens', Partial<Record<PartId, [number, number]>>> = {
  pirates: { chips: [1, 2], cells: [1, 2] },
  aliens: { cells: [1, 2], alloys: [1, 2] },
};

/** Escape pods drifting by. Calm pace so you have plenty of breathing room. */
export const POD_CHANCE_EARLY = 1 / 300; // while crew < POD_EARLY_CREW: about one every 5 minutes
export const POD_CHANCE_LATE = 1 / 720; // later: about one every 12 minutes
export const POD_EARLY_CREW = 6;
/** At most this many pods waiting at once. */
export const MAX_WAITING_PODS = 1;
/** Seconds a pod waits before it drifts away. */
export const POD_WAIT_SECONDS = 180;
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
/** The Command Deck's backup life support while nobody is playing. Keeps a small crew alive. */
export const BACKUP_LIFE_SUPPORT: Partial<Record<ResourceId, number>> = { oxygen: 0.25, water: 0.2, food: 0.2 };

/**
 * Backup life support while someone IS playing: only a trickle, and only once a supply is
 * below BACKUP_BELOW. Enough for two people. It buys time; it does not replace working rooms.
 */
export const BACKUP_TRICKLE: Partial<Record<ResourceId, number>> = { oxygen: 0.1, water: 0.08, food: 0.08 };
export const BACKUP_BELOW = 10;

// ---------------------------------------------------------------------------
// Serious injuries and death. Time only runs down while someone is playing.
// ---------------------------------------------------------------------------

/** Seconds to save someone in critical condition. The clock stops while a crewmate treats them. */
export const CRITICAL_SECONDS = 180;
/** Seconds a crewmate needs to stabilise them. Science helps. */
export const treatSeconds = (sci: number) => Math.max(20, 70 - sci * 5);
/** Health right after being stabilised, and how long the injury lasts (half as long when resting). */
export const STABILISED_HEALTH = 25;
export const INJURY_SECONDS = 600;
/** A hit this hard on a mission leaves an injury, even if they stay on their feet. */
export const MISSION_INJURY_DAMAGE = 50;
export const MISSION_INJURY_SECONDS = 300;
/** While injured: share of normal work and fighting, and the most health they can have. */
export const INJURED_WORK = 0.5;
export const INJURED_MAX_HEALTH = 0.6;
/** The last few crew can't die: the Command Deck's old medical unit saves them. The station can always recover. */
export const MIN_SURVIVORS = 2;
export const DEATH_MORALE = 15;
/** During a shortage, everyone else holds on at this health while one person is in critical condition. */
export const SHORTAGE_HOLD_HEALTH = 5;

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
  /** Rare salvage parts found on this mission (chance -> [min, max]). */
  partLoot?: Partial<Record<PartId, [number, number]>>;
  /** Chance (0..1) of rescuing a survivor, if there is a free bed. */
  survivorChance: number;
  /** How dangerous the place is (0..1). It lowers the odds of every risky choice there. Good pilots and weapons lower it. */
  danger: number;
  /** Distance in km, shown in the mission planner. */
  distanceKm: number;
  /** How many decisions the crew will face. */
  events: number;
}

export const MISSIONS: Record<string, MissionType> = {
  debris: {
    label: 'Debris Field',
    blurb: 'A cloud of wrecked satellites nearby. Quick and safe. Good for Microchips.',
    fuel: 10, seconds: 60, loot: { scrap: [40, 70] }, partLoot: { chips: [1, 2] },
    survivorChance: 0.05, danger: 0.05, distanceKm: 40, events: 2,
  },
  ice: {
    label: 'Ice Asteroid',
    blurb: 'Chip off ice and melt it into water. Sometimes hides old Power Cells.',
    fuel: 20, seconds: 120, loot: { water: [50, 80], scrap: [15, 30] }, partLoot: { cells: [1, 2] },
    survivorChance: 0.1, danger: 0.15, distanceKm: 300, events: 2,
  },
  derelict: {
    label: 'Derelict Freighter',
    blurb: 'A drifting cargo ship. Big salvage, rare parts, and maybe someone still aboard.',
    fuel: 30, seconds: 180, loot: { scrap: [80, 130], food: [10, 30] }, partLoot: { chips: [1, 3], cells: [1, 2] },
    survivorChance: 0.5, danger: 0.25, distanceKm: 900, events: 3,
  },
  pirateWreck: {
    label: 'Pirate Hideout',
    blurb: 'A wrecked pirate base packed with fuel and Alien Alloys. Its guns may still work.',
    fuel: 25, seconds: 150, loot: { scrap: [60, 100], fuel: [20, 40] }, partLoot: { cells: [1, 2], alloys: [1, 2] },
    survivorChance: 0.15, danger: 0.4, distanceKm: 600, events: 2,
  },
  alienRelay: {
    label: 'Alien Relay',
    blurb: 'A mysterious signal beacon in high orbit. Rich in Data and Alien Alloys.',
    fuel: 35, seconds: 210, loot: { data: [20, 40], scrap: [50, 90] }, partLoot: { alloys: [2, 3], chips: [1, 2] },
    survivorChance: 0.2, danger: 0.35, distanceKm: 1400, events: 3,
  },
};
/** Up to this many crew can fly on the ship. */
export const MAX_MISSION_CREW = 3;
/** More crew = more mass = more fuel: +50% fuel for each extra crew member. */
export const missionFuel = (base: number, crew: number) => Math.round(base * (1 + 0.5 * (crew - 1)));
/** More crew = more hands to carry cargo: +60% loot for each extra crew member. */
export const cargoMultiplier = (crew: number) => 1 + 0.6 * (crew - 1);
/** Chance of trouble: base danger, made smaller by the best pilot aboard (Piloting 10 halves it) and weapons. */
export const missionDanger = (base: number, bestPil: number, safetyBonus = 0) =>
  Math.max(0.02, base * (1.3 - bestPil * 0.08) - safetyBonus);
/** Seconds the crew wait for an answer before they pick the careful option themselves. */
export const MISSION_ANSWER_SECONDS = 120;
/** Pilot bonus: Piloting 5 = 1.1x loot, 10 = 1.4x. */
export const pilotMultiplier = (pil: number) => 0.8 + pil * 0.06;

// ---------------------------------------------------------------------------
// Crew names & visual palettes (so every crew member has personality!)
// ---------------------------------------------------------------------------

export const FIRST_NAMES = [
  'Ada', 'Bo', 'Cass', 'Dev', 'Eli', 'Fen', 'Gus', 'Hana', 'Ivo', 'Jax', 'Kira', 'Leo', 'Mira', 'Nico',
  'Oona', 'Pip', 'Quinn', 'Rex', 'Sol', 'Tess', 'Uri', 'Vera', 'Wren', 'Xan', 'Yuki', 'Zed',
];
export const LAST_NAMES = [
  'Vega', 'Orion', 'Nova', 'Kepler', 'Halley', 'Sagan', 'Lovell', 'Jemison', 'Ride', 'Gagarin',
  'Hubble', 'Tereshkova', 'Armstrong', 'Glenn', 'Ochoa', 'Hadfield', 'Johnson', 'Bolt', 'Rivets', 'Sparks',
];
export const SUIT_COLORS = [0xff8c42, 0x38bdf8, 0xf43f5e, 0x4ade80, 0xfacc15, 0xa78bfa, 0xfb7185, 0x2dd4bf];
export const SKIN_TONES = [0xffdbac, 0xf1c27d, 0xe0ac69, 0xc68642, 0x8d5524, 0xffe5cc];
export const HAIR_COLORS = [0x1f1b18, 0x5c3a21, 0xb86b2a, 0xe6be5c, 0xc94a38, 0xd8dee9, 0x4361ee, 0x9b5de5];
export const HAIR_STYLE_COUNT = 7;
export const FACE_STYLE_COUNT = 4;
export const ACC_STYLE_COUNT = 6;
