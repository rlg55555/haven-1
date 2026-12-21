/**
 * goals.ts — the list of station goals. There is always one "next thing to do".
 * Finish the current goal to get its reward, and the next goal appears.
 *
 * To add a goal: add a line to GOALS. `done` looks at the station and returns true when finished.
 * Keep the order: easy things first. Don't reorder old goals (saves remember the index).
 */
import type { Resources, StationState } from './types';

export interface Goal {
  text: string;
  done: (s: StationState) => boolean;
  reward: Partial<Resources>;
}

const has = (s: StationState, type: string) => s.rooms.some((r) => r.type === type);
const maxLevel = (s: StationState) => Math.max(...s.rooms.map((r) => r.level));

export const GOALS: Goal[] = [
  { text: 'Build a Salvage Bay and put crew in it', done: (s) => s.rooms.some((r) => r.type === 'salvage' && s.crew.some((c) => c.roomId === r.id)), reward: { scrap: 30 } },
  { text: 'Build a Storage Hold', done: (s) => has(s, 'storage'), reward: { scrap: 25 } },
  { text: 'Seal a hull breach', done: (s) => s.stats.breachesSealed >= 1, reward: { scrap: 25 } },
  { text: 'Build Crew Quarters so survivors can join', done: (s) => has(s, 'quarters'), reward: { scrap: 30 } },
  { text: 'Grow your crew to 6', done: (s) => s.crew.length >= 6, reward: { scrap: 40 } },
  { text: 'Build a Fuel Refinery', done: (s) => has(s, 'refinery'), reward: { fuel: 15 } },
  { text: 'Fly a ship mission', done: (s) => s.stats.missionsFlown >= 1, reward: { scrap: 40 } },
  { text: 'Upgrade any room to level 2', done: (s) => maxLevel(s) >= 2, reward: { scrap: 40 } },
  { text: 'Build a Security Post and staff it', done: (s) => s.rooms.some((r) => r.type === 'security' && s.crew.some((c) => c.roomId === r.id)), reward: { scrap: 30 } },
  { text: 'Fight off a boarding party', done: (s) => s.stats.boardersRepelled >= 1, reward: { scrap: 60 } },
  { text: 'Build a Research Lab', done: (s) => has(s, 'lab'), reward: { scrap: 40 } },
  { text: 'Grow your crew to 10', done: (s) => s.crew.length >= 10, reward: { scrap: 80 } },
  { text: 'Expand the station to 12 rooms', done: (s) => s.rooms.length >= 12, reward: { scrap: 80 } },
  { text: 'Get a room to level 3', done: (s) => maxLevel(s) >= 3, reward: { scrap: 100 } },
  { text: 'Fly 5 ship missions', done: (s) => s.stats.missionsFlown >= 5, reward: { fuel: 40 } },
  { text: 'Fight off 5 boarding parties', done: (s) => s.stats.boardersRepelled >= 5, reward: { scrap: 150 } },
  { text: 'Grow your crew to 16', done: (s) => s.crew.length >= 16, reward: { scrap: 150 } },
  { text: 'Expand the station to 20 rooms', done: (s) => s.rooms.length >= 20, reward: { scrap: 200 } },
  // New goals appended at the end so existing saves keep their exact goal index!
  { text: 'Build a Workshop and craft your first piece of gear', done: (s) => has(s, 'workshop') && s.stats.itemsCrafted >= 1, reward: { scrap: 120 } },
  { text: 'Level up crew members 5 times', done: (s) => s.stats.crewLevelUps >= 5, reward: { scrap: 150 } },
  { text: 'Collect 25 glowing room harvests', done: (s) => s.stats.harvestsCollected >= 25, reward: { scrap: 180, fuel: 30 } },
];

export const currentGoal = (s: StationState): Goal | undefined => GOALS[s.goal];
