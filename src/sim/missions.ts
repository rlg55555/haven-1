/**
 * missions.ts — what happens during a ship mission: picking events, working out
 * the odds of a choice, and applying the result. The events themselves (the text
 * and rewards) are in missionEvents.ts, which is safe to add to.
 */
import { MISSIONS, MISSION_ANSWER_SECONDS, MISSION_INJURY_DAMAGE, MISSION_INJURY_SECONDS, missionDanger } from './content';
import { chance, pick } from './rng';
import { MISSION_EVENTS, missionEventById, type MissionChoice } from './missionEvents';
import { addLog, crewById, crewDefense, effectiveSkill, equippedBlueprints } from './state';
import type { CrewMember, Mission, PartId, ResourceId, StationState } from './types';

/** Chooses which events this flight will run into, and when. */
export function planMissionEvents(s: StationState, kind: string, duration: number): Mission['events'] {
  const count = MISSIONS[kind]?.events ?? 2;
  const own = MISSION_EVENTS.filter((e) => e.where?.includes(kind));
  const anywhere = MISSION_EVENTS.filter((e) => !e.where);
  const out: Mission['events'] = [];
  for (let i = 0; i < count; i++) {
    // The first event belongs to the destination; later ones can be either.
    const pool = (i === 0 ? own : [...own, ...anywhere]).filter((e) => !out.some((o) => o.id === e.id));
    if (pool.length === 0) break;
    out.push({ id: pick(s, pool).id, at: Math.round(duration * (1 - (i + 1) / (count + 1))) });
  }
  return out;
}

export function missionTeam(s: StationState, m: Mission): CrewMember[] {
  return m.crewIds.map((id) => crewById(s, id)).filter((c): c is CrewMember => !!c);
}

/** Chance (0..1) that a choice goes well with this crew. */
export function choiceOdds(s: StationState, m: Mission, choice: MissionChoice): number {
  if (choice.odds >= 1) return 1;
  const up = missionTeam(s, m).filter((c) => c.health > 0);
  const best = (skill: 'eng' | 'sci' | 'pil') => Math.max(1, ...up.map((c) => effectiveSkill(c, skill)));
  let safety = 0;
  for (const c of up) for (const bp of equippedBlueprints(c)) safety += bp.missionSafety ?? 0;
  const danger = missionDanger(MISSIONS[m.kind]?.danger ?? 0.2, best('pil'), safety);
  const skill = choice.skill ? (best(choice.skill) - 5) * 0.05 : 0;
  return Math.max(0.1, Math.min(0.95, choice.odds + skill - (danger - 0.15) * 0.5));
}

/** Applies a choice to the flight in progress. */
export function resolveMissionChoice(s: StationState, t: number, index: number, byCrew = false): void {
  const m = s.mission;
  const ev = m?.event ? missionEventById(m.event.id) : undefined;
  if (!m) return;
  m.event = null;
  const choice = ev?.choices[index];
  if (!choice) return;
  const result = choice.odds >= 1 || chance(s, choiceOdds(s, m, choice)) ? choice.good : choice.bad ?? choice.good;
  let text = result.text;
  for (const [r, n] of Object.entries(result.loot ?? {}) as [ResourceId, number][]) m.haul[r] = (m.haul[r] ?? 0) + n;
  for (const [p, n] of Object.entries(result.parts ?? {}) as [PartId, number][]) m.haulParts[p] = (m.haulParts[p] ?? 0) + n;
  if (result.cargo) m.cargo = Math.round(m.cargo * result.cargo * 100) / 100;
  if (result.survivor) m.rescued++;
  if (result.damage) {
    const up = missionTeam(s, m).filter((c) => c.health > 0);
    if (up.length) {
      const c = pick(s, up);
      const hit = result.damage * (1 - crewDefense(c));
      c.health = Math.max(0, Math.round(c.health - hit));
      if (hit >= MISSION_INJURY_DAMAGE) c.injury = Math.max(c.injury, MISSION_INJURY_SECONDS);
      c.hurtBy = `on the ${MISSIONS[m.kind]?.label ?? 'ship'} mission`;
      text += c.health <= 0 ? ` ${c.name} is in a bad way. They are turning for home.` : ` ${c.name} is hurt${c.injury > 0 ? ' and will need time to heal' : ''}.`;
      if (c.health <= 0) goHome(m);
    }
  }
  if (result.turnBack) goHome(m);
  m.journal.push(text);
  addLog(s, t, byCrew ? `No answer from the station, so the crew decided. ${text}` : text, result === choice.bad ? 'mission-bad' : 'mission-news');
}

/** The ship skips whatever was left and comes straight back. */
function goHome(m: Mission): void {
  m.events = [];
  m.remaining = Math.min(m.remaining, 20);
}

/** What the crew do when nobody answers. */
export const safeChoice = (eventId: string): number =>
  Math.max(0, missionEventById(eventId)?.choices.findIndex((c) => c.safe) ?? 0);

/** Moves events along. Returns true while the ship is waiting for an answer. */
export function stepMissionEvents(s: StationState, t: number, live: boolean): boolean {
  const m = s.mission!;
  if (m.event) {
    m.event.wait -= 1;
    if (!live || m.event.wait <= 0) resolveMissionChoice(s, t, safeChoice(m.event.id), true);
    return !!m.event;
  }
  const next = m.events[0];
  if (!next || m.remaining > next.at) return false;
  m.events.shift();
  const ev = missionEventById(next.id);
  if (!ev) return false;
  m.event = { id: next.id, wait: MISSION_ANSWER_SECONDS };
  if (live) addLog(s, t, `Message from the ship: ${ev.text}`, 'mission-event');
  return true;
}
