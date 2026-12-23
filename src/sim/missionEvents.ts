/**
 * missionEvents.ts — the choices a crew faces while the ship is out.
 *
 * This is a list you can add to safely. Each event has:
 *   id      a short unique name. Never rename one: saves remember it.
 *   where   which missions it can happen on (keys of MISSIONS in content.ts).
 *           Leave it out for "anywhere".
 *   text    what the crew report. Short, calm, like a radio message.
 *   choices two or three options.
 *
 * Each choice:
 *   label   the button.
 *   odds    chance of going well, 0 to 1, for an average crew. 1 = always works.
 *           Skill and mission danger move it up or down (see choiceOdds in missions.ts).
 *   skill   the skill that helps ('eng', 'sci' or 'pil').
 *   good    what happens if it goes well.  bad = what happens if it doesn't.
 *   safe    exactly ONE choice per event must have this. The crew do it by
 *           themselves if nobody answers. It must have odds: 1 and never hurt anyone.
 *
 * Results can include:
 *   loot / parts   extra things for the hold          damage   hurts one of the crew
 *   cargo          multiplies the normal cargo        survivor someone comes home with them
 *   turnBack       the ship heads home early
 *
 * Tone: serious, plain, a little dry. No exclamation marks, no emoji, no gore.
 */
import type { PartId, ResourceId, SkillId } from './types';

export interface MissionResult {
  text: string;
  loot?: Partial<Record<ResourceId, number>>;
  parts?: Partial<Record<PartId, number>>;
  cargo?: number;
  damage?: number;
  survivor?: boolean;
  turnBack?: boolean;
}

export interface MissionChoice {
  label: string;
  odds: number;
  skill?: SkillId;
  safe?: boolean;
  good: MissionResult;
  bad?: MissionResult;
}

export interface MissionEvent {
  id: string;
  where?: string[];
  text: string;
  choices: MissionChoice[];
}

export const MISSION_EVENTS: MissionEvent[] = [
  // ---- Anywhere ----
  {
    id: 'coolant',
    text: 'Coolant leak behind the main panel. The engine still runs, but it is running hot.',
    choices: [
      { label: 'Repair it in flight', odds: 0.7, skill: 'eng',
        good: { text: 'The leak was sealed with the engine running. No time lost.', loot: { fuel: 6 } },
        bad: { text: 'A line burst during the repair. One of the crew was burned.', damage: 45 } },
      { label: 'Vent it and fly slow', odds: 1, safe: true,
        good: { text: 'They vented the coolant and left some cargo behind to spare the engine.', cargo: 0.75 } },
    ],
  },
  {
    id: 'beacon',
    text: 'A distress beacon, off course. It has been repeating the same eight seconds for months.',
    choices: [
      { label: 'Go and look', odds: 0.6, skill: 'pil',
        good: { text: 'Someone was still alive in there. They have not said much yet.', survivor: true },
        bad: { text: 'It was bait. The hull took fire on the way out.', damage: 50, cargo: 0.8 } },
      { label: 'Log it and move on', odds: 1, safe: true,
        good: { text: 'They logged the position and kept going. Nobody spoke for a while.' } },
    ],
  },
  {
    id: 'debrisStorm',
    text: 'Debris ahead, fast and thick. Going around costs time they had planned to spend loading.',
    choices: [
      { label: 'Fly through it', odds: 0.65, skill: 'pil',
        good: { text: 'Clean run. They were early, and filled the hold.', cargo: 1.35 },
        bad: { text: 'Something came through the cabin wall. The crew sealed it, but not before it did harm.', damage: 55 } },
      { label: 'Go around', odds: 1, safe: true,
        good: { text: 'They took the long way. Less time on site, less in the hold.', cargo: 0.8 } },
    ],
  },
  {
    id: 'oldWarhead',
    text: 'An unexploded warhead from the war is drifting beside the target. The casing is good alloy.',
    choices: [
      { label: 'Disarm it for parts', odds: 0.5, skill: 'eng',
        good: { text: 'It came apart quietly. They brought the casing home.', parts: { alloys: 2, cells: 1 } },
        bad: { text: 'The trigger was not dead. The blast caught someone outside.', damage: 80 } },
      { label: 'Push it away first', odds: 0.8, skill: 'pil',
        good: { text: 'A slow nudge and it drifted clear. They worked in peace.', cargo: 1.15 },
        bad: { text: 'It clipped the ship as it turned. Bruises, and a dent.', damage: 30 } },
      { label: 'Keep well back', odds: 1, safe: true,
        good: { text: 'They worked the far side and left the near half untouched.', cargo: 0.7 } },
    ],
  },
  {
    id: 'crewTired',
    text: 'The crew have been awake for thirty hours. There is more here, if they stay.',
    choices: [
      { label: 'Stay and load more', odds: 0.6,
        good: { text: 'They stayed. It was worth it.', cargo: 1.4 },
        bad: { text: 'Tired hands. A crate came loose and pinned someone.', damage: 40 } },
      { label: 'Bring them home', odds: 1, safe: true,
        good: { text: 'They slept in shifts on the way back.' } },
    ],
  },

  // ---- Debris Field ----
  {
    id: 'satellite', where: ['debris'],
    text: 'A weather satellite, still transmitting. It is reporting rain over a city that is not there.',
    choices: [
      { label: 'Recover its memory core', odds: 0.75, skill: 'sci',
        good: { text: 'The core was intact. Eleven years of readings.', loot: { data: 12 }, parts: { chips: 1 } },
        bad: { text: 'The capacitors were still charged. A bad shock, and the core was lost.', damage: 35 } },
      { label: 'Strip it for scrap', odds: 1, safe: true,
        good: { text: 'They cut the power first. It stopped transmitting.', loot: { scrap: 20 } } },
    ],
  },
  {
    id: 'suitTear', where: ['debris', 'ice'],
    text: 'Someone outside has a torn glove. The pressure is holding, for now.',
    choices: [
      { label: 'Finish the job quickly', odds: 0.55, skill: 'eng',
        good: { text: 'Taped and finished in nine minutes. The hold is full.', cargo: 1.3 },
        bad: { text: 'The tape gave out. They got them inside, but it was close.', damage: 65 } },
      { label: 'Call them in now', odds: 1, safe: true,
        good: { text: 'They came straight in. Half the net is still out there.', cargo: 0.8 } },
    ],
  },

  // ---- Ice Asteroid ----
  {
    id: 'iceCavity', where: ['ice'],
    text: 'The drill broke into a hollow. There is older ice below, and a supply crate that should not be there.',
    choices: [
      { label: 'Climb down for it', odds: 0.6, skill: 'eng',
        good: { text: 'Survey gear, sealed since before the war.', parts: { cells: 2, chips: 1 }, loot: { water: 25 } },
        bad: { text: 'The ledge went. It took them an hour to dig out the climber.', damage: 60 } },
      { label: 'Drill from the surface', odds: 1, safe: true,
        good: { text: 'They took what the drill could reach and marked the spot.', loot: { water: 10 } } },
    ],
  },
  {
    id: 'spinning', where: ['ice'],
    text: 'The asteroid is turning faster than the charts say. Landing will be hard. So will leaving.',
    choices: [
      { label: 'Match the spin and land', odds: 0.65, skill: 'pil',
        good: { text: 'A textbook landing. The pilot has mentioned it twice.', cargo: 1.3 },
        bad: { text: 'The landing leg folded. The cabin hit the ice.', damage: 50, cargo: 0.8 } },
      { label: 'Catch loose ice from orbit', odds: 1, safe: true,
        good: { text: 'Slow work with a net. They came home with less.', cargo: 0.65 } },
    ],
  },

  // ---- Derelict Freighter ----
  {
    id: 'sealedBay', where: ['derelict'],
    text: 'Cargo bay four is welded shut from the outside. Something knocks when they knock.',
    choices: [
      { label: 'Cut the door open', odds: 0.6, skill: 'eng',
        good: { text: 'A stowaway, half frozen. They had been counting the days on the wall.', survivor: true },
        bad: { text: 'It was the pressure. The door came off its frame.', damage: 65 } },
      { label: 'Leave it shut', odds: 1, safe: true,
        good: { text: 'They took the open bays and did not go back that way.' } },
    ],
  },
  {
    id: 'reactor', where: ['derelict'],
    text: 'The freighter still has power. Its reactor cells are worth more than the cargo.',
    choices: [
      { label: 'Pull the cells', odds: 0.55, skill: 'sci',
        good: { text: 'Shut down in the right order. Three good cells.', parts: { cells: 3 } },
        bad: { text: 'The shielding was gone. One of the crew took a dose.', damage: 70 } },
      { label: 'Drain the fuel instead', odds: 0.85, skill: 'eng',
        good: { text: 'The tanks were a third full. Enough to matter.', loot: { fuel: 18 } },
        bad: { text: 'A valve sheared off. Fuel burns on the hands.', damage: 30 } },
      { label: 'Stick to the cargo', odds: 1, safe: true,
        good: { text: 'They kept to the plan.' } },
    ],
  },
  {
    id: 'galley', where: ['derelict'],
    text: 'The table in the galley is set for nine. The food stores behind it are full.',
    choices: [
      { label: 'Take all of it', odds: 0.8,
        good: { text: 'Tins, flour, coffee. Real coffee.', loot: { food: 45 } },
        bad: { text: 'The coolant had got into it. Everyone who tasted it was sick.', damage: 30 } },
      { label: 'Take only the sealed tins', odds: 1, safe: true,
        good: { text: 'Enough for a few days. They left the table as it was.', loot: { food: 18 } } },
    ],
  },

  // ---- Pirate Hideout ----
  {
    id: 'sentry', where: ['pirateWreck'],
    text: 'A gun turret is tracking the ship. It has not fired. It may be out of ammunition.',
    choices: [
      { label: 'Fly past it', odds: 0.5, skill: 'pil',
        good: { text: 'It clicked at them all the way in. Empty.', cargo: 1.4 },
        bad: { text: 'It was not empty.', damage: 75, cargo: 0.8 } },
      { label: 'Jam its targeting', odds: 0.75, skill: 'sci',
        good: { text: 'The turret lost them and pointed at the sun.', cargo: 1.15 },
        bad: { text: 'It shook off the signal for four seconds. That was enough.', damage: 45 } },
      { label: 'Stay out of its reach', odds: 1, safe: true,
        good: { text: 'They worked the outer wreckage only.', cargo: 0.6 } },
    ],
  },
  {
    id: 'pirateSurvivor', where: ['pirateWreck'],
    text: 'One of the pirates is still here, alone and unarmed. They are asking to come aboard.',
    choices: [
      { label: 'Take them aboard', odds: 0.65,
        good: { text: 'They handed over the codes to the armoury and asked for water.', survivor: true, parts: { cells: 1 } },
        bad: { text: 'There was a knife after all.', damage: 60 } },
      { label: 'Leave them food and go', odds: 1, safe: true,
        good: { text: 'They left two days of rations at the airlock.' } },
    ],
  },

  // ---- Alien Relay ----
  {
    id: 'signal', where: ['alienRelay'],
    text: 'The relay has started answering them. The pattern repeats their own transmissions, slightly changed.',
    choices: [
      { label: 'Keep it talking', odds: 0.6, skill: 'sci',
        good: { text: 'Forty minutes of exchange. The lab will want all of it.', loot: { data: 30 } },
        bad: { text: 'The tone went through the hull. Two hours later one of them still could not stand.', damage: 60 } },
      { label: 'Cut the radio', odds: 1, safe: true,
        good: { text: 'They worked in silence. It kept calling.' } },
    ],
  },
  {
    id: 'alloyGrowth', where: ['alienRelay'],
    text: 'The hull of the relay is repairing itself while they watch. The new metal is soft for about a minute.',
    choices: [
      { label: 'Cut a piece while it is soft', odds: 0.55, skill: 'eng',
        good: { text: 'It hardened in the sample case. Two full plates.', parts: { alloys: 2 } },
        bad: { text: 'It closed around the cutter, and the hand holding it.', damage: 70 } },
      { label: 'Collect what has flaked off', odds: 1, safe: true,
        good: { text: 'A bag of cold metal scales.', loot: { scrap: 25 } } },
    ],
  },
];

export const missionEventById = (id: string): MissionEvent | undefined => MISSION_EVENTS.find((e) => e.id === id);
