import { describe, expect, it } from 'vitest';
import {
  advance, applyAction, migrate, newStation, rates, roomAt, step, choiceOdds,
  BREACH_HP, BREACH_SPREAD, BREACH_SPREAD_WARNING, CRITICAL_SECONDS, MIN_SURVIVORS, MISSIONS, MISSION_ANSWER_SECONDS,
  MISSION_EVENTS, SAVE_VERSION,
} from './index';
import type { Action, StationState } from './index';

const T0 = 1_700_000_000_000;

describe('simulation', () => {
  it('is deterministic: same start + same time = same station', () => {
    const a = advance(newStation(T0, 42), T0 + 3_600_000);
    const b = advance(newStation(T0, 42), T0 + 3_600_000);
    expect(JSON.stringify(a)).toEqual(JSON.stringify(b));
  });

  it('gives the same result however the live clock is chopped up', () => {
    const a = newStation(T0, 7);
    const b = newStation(T0, 7);
    for (let t = T0; t <= T0 + 600_000; t += 20_000) advance(a, t);
    for (let t = T0; t <= T0 + 600_000; t += 7_000) advance(b, t);
    advance(a, T0 + 600_000);
    advance(b, T0 + 600_000);
    expect(JSON.stringify(a)).toEqual(JSON.stringify(b));
  });

  it('nothing bad happens while nobody is playing', () => {
    const s = newStation(T0, 8);
    s.boarders = { kind: 'pirates', roomId: s.rooms[1].id, hp: 999, maxHp: 999, count: 4, moveIn: 20 };
    const scrap = s.resources.scrap;
    advance(s, T0 + 6 * 3_600_000); // 6 hours away
    expect(s.crew.every((c) => c.health >= 40)).toBe(true);
    expect(s.rooms.filter((r) => r.breach).length).toBe(0);
    expect(s.resources.scrap).toBeGreaterThanOrEqual(scrap); // nothing stolen
    expect(s.calmUntil).toBeGreaterThan(s.lastTick); // calm spell after coming back
    expect(s.log.some((e) => e.tag === 'welcome')).toBe(true);
  });

  it('raids are announced before boarders arrive', () => {
    const s = newStation(T0, 9);
    s.createdAt = T0 - 3_600_000; // old enough for raids
    let warned = false;
    for (let t = T0; t < T0 + 3 * 3_600_000 && !s.boarders; t += 1000) {
      advance(s, t);
      if (s.incoming) warned = true;
    }
    expect(warned).toBe(true);
  });

  it('a version 1 save gets the one-time rescue', () => {
    const s: any = JSON.parse(JSON.stringify(newStation(T0, 10)));
    s.v = 1;
    for (const c of s.crew) c.health = 0;
    s.resources.oxygen = 0;
    s.boarders = { kind: 'pirates', roomId: s.rooms[1].id, hp: 50, maxHp: 50, count: 3, moveIn: 5 };
    const m = migrate(s);
    expect(m.crew.every((c) => c.health === 100)).toBe(true);
    expect(m.boarders).toBeNull();
    expect(m.resources.oxygen).toBeGreaterThan(0);
  });

  it('starter station is self-sustaining for an hour', () => {
    const s = advance(newStation(T0, 1), T0 + 3_600_000);
    expect(s.crew.every((c) => c.health > 50)).toBe(true);
  });

  it('starter economy has positive oxygen, water, food and power', () => {
    const r = rates(newStation(T0, 3));
    expect(r.oxygen).toBeGreaterThan(0);
    expect(r.water).toBeGreaterThan(0);
    expect(r.food).toBeGreaterThan(0);
    expect(r.power).toBeGreaterThan(0);
  });

  it('survives JSON round trips (what Firebase does)', () => {
    const s = advance(newStation(T0, 5), T0 + 1_000_000);
    const copy = JSON.parse(JSON.stringify(s));
    expect(JSON.stringify(advance(copy, T0 + 2_000_000))).toEqual(JSON.stringify(advance(s, T0 + 2_000_000)));
  });

  it('caps very long absences at 8 hours', () => {
    const s = advance(newStation(T0, 9), T0 + 3 * 24 * 3_600_000);
    expect(s.lastTick).toBe(T0 + 3 * 24 * 3_600_000);
  });
});

describe('actions', () => {
  it('builds next to an existing room and spends scrap', () => {
    const s = newStation(T0, 1);
    const r = applyAction(s, { type: 'build', roomType: 'salvage', col: 3, row: 2 });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(roomAt(r.state, 3, 2)?.type).toBe('salvage');
    expect(r.state.resources.scrap).toBe(20);
    expect(s.resources.scrap).toBe(60); // original untouched
  });

  it('refuses floating rooms and empty wallets', () => {
    const s = newStation(T0, 1);
    expect(applyAction(s, { type: 'build', roomType: 'solar', col: 6, row: 5 }).ok).toBe(false);
    expect(applyAction(s, { type: 'build', roomType: 'lab', col: 3, row: 2 }).ok).toBe(false);
  });

  it('enforces room capacity', () => {
    let s = newStation(T0, 1);
    const solar = roomAt(s, 1, 2)!;
    const others = s.crew.filter((c) => c.roomId !== solar.id);
    let r = applyAction(s, { type: 'assign', crewId: others[0].id, roomId: solar.id });
    expect(r.ok).toBe(true);
    if (r.ok) s = r.state;
    r = applyAction(s, { type: 'assign', crewId: others[1].id, roomId: solar.id });
    expect(r.ok).toBe(false);
  });

  it('crew seal breaches over time, or players patch them', () => {
    const s = newStation(T0, 1);
    const life = roomAt(s, 2, 2)!;
    life.breach = { hp: BREACH_HP, maxHp: BREACH_HP };
    const later = advance(structuredClone(s), T0 + 120_000);
    expect(later.rooms.find((r) => r.id === life.id)!.breach).toBeNull();
    const r = applyAction(s, { type: 'patch', roomId: life.id });
    expect(r.ok && r.state.rooms.find((x) => x.id === life.id)!.breach).toBeNull();
  });

  it('missions use fuel and come back with loot', () => {
    const s = newStation(T0, 1);
    const pilot = s.crew[0];
    const r = applyAction(s, { type: 'launchMission', kind: 'debris', crewIds: [pilot.id] });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.state.resources.fuel).toBe(10);
    const scrapBefore = r.state.resources.scrap;
    // The ship stops its clock for each decision. With no answer, the crew choose the careful option.
    const back = r.state;
    for (let i = 0; i < 400 && back.mission; i++) advance(back, back.lastTick + 1000);
    expect(back.mission).toBeNull();
    expect(back.crew.find((c) => c.id === pilot.id)!.away).toBe(false);
    expect(back.resources.scrap).toBeGreaterThan(scrapBefore);
  });

  it('cannot demolish a room that would split the station', () => {
    const s = newStation(T0, 1);
    // Solar (1,2) connects Command (0,2) to everything else.
    const solar = roomAt(s, 1, 2)!;
    expect(applyAction(s, { type: 'demolish', roomId: solar.id }).ok).toBe(false);
  });
});

describe('boarders and goals', () => {
  it('crew in the room beat a boarding party and get loot', () => {
    const s = newStation(T0, 11);
    const solar = roomAt(s, 1, 2)!;
    s.boarders = { kind: 'pirates', roomId: solar.id, hp: 40, maxHp: 40, count: 2, moveIn: 20 };
    const scrap = s.resources.scrap;
    const later = advance(s, T0 + 60_000);
    expect(later.boarders).toBeNull();
    expect(later.stats.boardersRepelled).toBe(1);
    expect(later.resources.scrap).toBeGreaterThan(scrap);
  });

  it('undefended boarders steal and wander', () => {
    const s = newStation(T0, 12);
    for (const c of s.crew) c.roomId = s.rooms.find((r) => r.type === 'solar')!.id;
    s.crew = s.crew.slice(0, 1); // only one crew, in solar
    const water = roomAt(s, 1, 3)!;
    s.boarders = { kind: 'pirates', roomId: water.id, hp: 999, maxHp: 999, count: 4, moveIn: 2 };
    const before = s.resources.scrap;
    advance(s, T0 + 3_000);
    expect(s.resources.scrap).toBeLessThan(before);
    expect(s.boarders!.roomId).not.toBe(water.id);
  });

  it('goals pay out and advance', () => {
    const s = newStation(T0, 13);
    const r = applyAction(s, { type: 'build', roomType: 'salvage', col: 3, row: 2 });
    if (!r.ok) throw new Error(r.error);
    const st = r.state;
    const salvage = roomAt(st, 3, 2)!;
    const a = applyAction(st, { type: 'assign', crewId: st.crew[0].id, roomId: salvage.id });
    if (!a.ok) throw new Error(a.error);
    const after = advance(a.state, T0 + 1_000);
    expect(after.goal).toBe(1);
  });

  it('old saves without new fields still load', () => {
    const s: any = JSON.parse(JSON.stringify(newStation(T0, 14)));
    delete s.boarders; delete s.goal; delete s.stats.boardersRepelled;
    const m = migrate(s);
    expect(m.boarders).toBeNull();
    expect(m.goal).toBe(0);
    expect(m.stats.boardersRepelled).toBe(0);
  });
});

describe('linked rooms and training', () => {
  it('same-type neighbours make more', () => {
    const s = newStation(T0, 21);
    s.resources.scrap = 200;
    const life = roomAt(s, 2, 2)!;
    const before = rates(s).oxygen;
    const r = applyAction(s, { type: 'build', roomType: 'lifesupport', col: 3, row: 2 });
    if (!r.ok) throw new Error(r.error);
    expect(rates(r.state).oxygen).toBeGreaterThan(before);
    expect(life).toBeTruthy();
  });

  it('crew improve the skill their room uses', () => {
    const s = newStation(T0, 22);
    s.createdAt = T0 + 1e9; // no meteorites or boarders during this test
    const c = s.crew[0];
    const room = s.rooms.find((r) => r.id === c.roomId)!;
    const skill = room.type === 'solar' ? 'eng' : 'sci';
    const before = c.skills[skill];
    advance(s, T0 + 60_000 * before + 2_000);
    expect(s.crew[0].skills[skill]).toBe(Math.min(10, before + 1));
  });
});

describe('missions v2', () => {
  it('bigger crews use more fuel and bring back more', () => {
    const s = newStation(T0, 31);
    s.resources.fuel = 50;
    const one = applyAction(s, { type: 'launchMission', kind: 'debris', crewIds: [s.crew[0].id] });
    const three = applyAction(s, { type: 'launchMission', kind: 'debris', crewIds: s.crew.slice(0, 3).map((c) => c.id) });
    if (!one.ok || !three.ok) throw new Error('launch failed');
    expect(one.state.resources.fuel).toBe(40);
    expect(three.state.resources.fuel).toBe(30);
    expect(applyAction(s, { type: 'launchMission', kind: 'debris', crewIds: s.crew.map((c) => c.id) }).ok).toBe(false);
  });

  it('old saves with a single pilot still load', () => {
    const s: any = JSON.parse(JSON.stringify(newStation(T0, 32)));
    s.mission = { kind: 'debris', crewId: s.crew[0].id, remaining: 10, duration: 60 };
    expect(migrate(s).mission!.crewIds).toEqual([s.crew[0].id]);
  });
});

describe('escape pods', () => {
  const live = (s: ReturnType<typeof newStation>, seconds: number, stopOnPod = false) => {
    for (let i = 1; i <= seconds; i++) {
      advance(s, s.lastTick + 1000);
      if (stopOnPod && s.pods.length > 0) break;
    }
  };

  it('pods drift by while playing, and you choose who comes aboard', () => {
    const s = newStation(T0, 41);
    live(s, 3000, true);
    expect(s.pods.length).toBeGreaterThan(0);
    // Command Deck has 6 beds and 4 crew: room for two survivors straight away
    const pod = s.pods[0];
    const first = applyAction(s, { type: 'acceptPod', podId: pod.id });
    expect(first.ok && first.state.crew.length).toBe(5);
    // Fill the deck, then the next survivor needs a Crew Quarters
    s.crew.push({ ...s.crew[0], id: 900 }, { ...s.crew[0], id: 901 });
    expect(applyAction(s, { type: 'acceptPod', podId: pod.id }).ok).toBe(false);
    s.resources.scrap = 200;
    const built = applyAction(s, { type: 'build', roomType: 'quarters', col: 0, row: 3 });
    if (!built.ok) throw new Error(built.error);
    const acc = applyAction(built.state, { type: 'acceptPod', podId: pod.id });
    if (!acc.ok) throw new Error(acc.error);
    expect(acc.state.crew.length).toBe(7);
    expect(acc.state.pods.some((p) => p.id === pod.id)).toBe(false);
  });

  it('passing lets a pod go, and no pods come while nobody is playing', () => {
    const s = newStation(T0, 42);
    live(s, 3000, true);
    const pass = applyAction(s, { type: 'passPod', podId: s.pods[0].id });
    expect(pass.ok && pass.state.pods.length).toBe(s.pods.length - 1);
    const away = newStation(T0, 43);
    advance(away, T0 + 3_600_000);
    // Only the last 30 seconds count as "playing", so any pod must have arrived then.
    expect(away.log.filter((e) => e.tag === 'pod-arrived').every((e) => e.t > away.lastTick - 31_000)).toBe(true);
  });
});

describe('harvests, crew level-ups, and workshop crafting', () => {
  it('rooms fill a glowing harvest batch and collecting grants bonus resources + XP', () => {
    const s = newStation(T0, 51);
    s.createdAt = T0 + 1e9; // keep events quiet
    const solar = roomAt(s, 1, 2)!;
    // Starter rooms begin partially filled and reach harvestReady after a relaxed cycle
    advance(s, T0 + 240_000);
    expect(solar.harvestReady).toBe(true);
    s.resources.power = 20;
    const worker = s.crew.find((c) => c.roomId === solar.id)!;
    const xpBefore = worker.xp + worker.pendingLevelUps * 100;
    const res = applyAction(s, { type: 'collectRoom', roomId: solar.id });
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.state.resources.power).toBeGreaterThan(20);
    expect(res.state.rooms.find((r) => r.id === solar.id)!.harvestReady).toBe(false);
    expect(res.state.stats.harvestsCollected).toBe(1);
    const wAfter = res.state.crew.find((c) => c.id === worker.id)!;
    expect(wAfter.xp + wAfter.pendingLevelUps * 100).toBeGreaterThan(xpBefore);
  });

  it('crew earn pending level-ups and one tap claims all pending levels without away-XP spam', () => {
    const away = newStation(T0, 56);
    advance(away, T0 + 6 * 3_600_000); // 6 hours away should NOT pile up pending level-ups
    expect(away.crew.every((c) => c.pendingLevelUps === 0)).toBe(true);

    const s = newStation(T0, 52);
    const c = s.crew[0];
    c.pendingLevelUps = 2;
    c.health = 50;
    const scrapBefore = s.resources.scrap;
    const r = applyAction(s, { type: 'levelUpCrew', crewId: c.id });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const c2 = r.state.crew.find((x) => x.id === c.id)!;
    expect(c2.level).toBe(3);
    expect(c2.pendingLevelUps).toBe(0);
    expect(c2.health).toBe(110); // 100 base + 10 for reaching level 3
    expect(r.state.resources.scrap).toBeGreaterThan(scrapBefore);
    expect(r.state.stats.crewLevelUps).toBe(2);
  });

  it('workshop crafts gear, tapping collects it, and equipping boosts crew stats', () => {
    let s = newStation(T0, 53);
    s.createdAt = T0 + 1e9;
    s.resources.scrap = 200;
    s.parts = { chips: 5, cells: 5, alloys: 2 };
    const built = applyAction(s, { type: 'build', roomType: 'workshop', col: 3, row: 2 });
    expect(built.ok).toBe(true);
    if (!built.ok) return;
    s = built.state;
    const shop = roomAt(s, 3, 2)!;
    const worker = s.crew[0];
    const assigned = applyAction(s, { type: 'assign', crewId: worker.id, roomId: shop.id });
    if (!assigned.ok) throw new Error(assigned.error);
    s = assigned.state;
    const started = applyAction(s, { type: 'startCraft', roomId: shop.id, gearKind: 'arcpistol' });
    expect(started.ok).toBe(true);
    if (!started.ok) return;
    s = started.state;
    expect(s.parts.cells).toBe(4);
    advance(s, T0 + 200_000);
    const shopAfter = s.rooms.find((r) => r.id === shop.id)!;
    expect(shopAfter.craft?.remaining).toBe(0);
    const invBefore = s.inventory.length;
    const collected = applyAction(s, { type: 'collectRoom', roomId: shop.id });
    expect(collected.ok).toBe(true);
    if (!collected.ok) return;
    s = collected.state;
    expect(s.inventory.length).toBe(invBefore + 1);
    const pistol = s.inventory.find((g) => g.kind === 'arcpistol')!;
    const eq = applyAction(s, { type: 'equipGear', crewId: worker.id, gearId: pistol.id });
    expect(eq.ok).toBe(true);
    if (!eq.ok) return;
    expect(eq.state.crew.find((c) => c.id === worker.id)!.gear.weapon?.kind).toBe('arcpistol');
  });

  it('overdrive rushes a room and raises risk', () => {
    const s = newStation(T0, 54);
    const solar = roomAt(s, 1, 2)!;
    const riskBefore = solar.rushRisk;
    const r = applyAction(s, { type: 'overdriveRoom', roomId: solar.id });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const solarAfter = r.state.rooms.find((x) => x.id === solar.id)!;
    expect(solarAfter.rushRisk).toBeGreaterThan(riskBefore);
  });

  it('v2 saves migrate cleanly to the current version with looks, gear, parts, harvest, and room width fields', () => {
    const old: any = JSON.parse(JSON.stringify(newStation(T0, 55)));
    old.v = 2;
    delete old.parts; delete old.inventory; delete old.morale; delete old.nextGearId;
    for (const r of old.rooms) { delete r.width; delete r.harvest; delete r.harvestReady; delete r.rushRisk; delete r.craft; }
    for (const c of old.crew) { delete c.level; delete c.xp; delete c.pendingLevelUps; delete c.look; delete c.gear; }
    const m = migrate(old);
    expect(m.v).toBe(SAVE_VERSION);
    expect(m.crew[0].critical).toBeNull();
    expect(m.crew[0].injury).toBe(0);
    expect(m.memorial).toEqual([]);
    expect(m.parts.chips).toBeGreaterThanOrEqual(0);
    expect(m.inventory.length).toBeGreaterThan(0);
    expect(m.rooms.every((r) => r.width === 1)).toBe(true);
    expect(m.crew[0].level).toBe(1);
    expect(m.crew[0].look).toBeTruthy();
    expect(m.crew[0].gear).toEqual({ tool: null, weapon: null, suit: null });
  });

  it('adjacent same-type rooms truly merge up to 3-wide with 2/4/6 crew slots and higher output', () => {
    let s = newStation(T0, 61);
    s.resources.scrap = 400;
    const before = rates(s).oxygen;
    // Life Support is at (2, 2); build a 2nd Life Support at (3, 2) -> merges into 2-wide!
    const r2 = applyAction(s, { type: 'build', roomType: 'lifesupport', col: 3, row: 2 });
    expect(r2.ok).toBe(true);
    if (!r2.ok) return;
    s = r2.state;
    const merged2 = roomAt(s, 2, 2)!;
    expect(merged2.width).toBe(2);
    expect(roomAt(s, 3, 2)?.id).toBe(merged2.id);
    expect(rates(s).oxygen).toBeGreaterThan(before);
    // Build a 3rd Life Support at (4, 2) -> merges into 3-wide!
    const r3 = applyAction(s, { type: 'build', roomType: 'lifesupport', col: 4, row: 2 });
    expect(r3.ok).toBe(true);
    if (!r3.ok) return;
    s = r3.state;
    const merged3 = roomAt(s, 4, 2)!;
    expect(merged3.width).toBe(3);
    expect(merged3.col).toBe(2);
    // A 4th Life Support at (5, 2) stays separate (max width 3)
    const r4 = applyAction(s, { type: 'build', roomType: 'lifesupport', col: 5, row: 2 });
    expect(r4.ok).toBe(true);
    if (!r4.ok) return;
    expect(roomAt(r4.state, 5, 2)!.width).toBe(1);
    expect(roomAt(r4.state, 5, 2)!.id).not.toBe(merged3.id);
  });

  it('Transit Lifts can be built and stacked vertically without merging horizontally', () => {
    let s = newStation(T0, 62);
    s.resources.scrap = 100;
    const l1 = applyAction(s, { type: 'build', roomType: 'lift', col: 0, row: 3 });
    expect(l1.ok).toBe(true);
    if (!l1.ok) return;
    s = l1.state;
    const l2 = applyAction(s, { type: 'build', roomType: 'lift', col: 0, row: 4 });
    expect(l2.ok).toBe(true);
    if (!l2.ok) return;
    expect(roomAt(l2.state, 0, 3)?.type).toBe('lift');
    expect(roomAt(l2.state, 0, 4)?.type).toBe('lift');
  });
});

describe('injuries, death and spreading trouble', () => {
  const quiet = (seed: number) => {
    const s = newStation(T0, seed);
    s.createdAt = T0 + 1e9; // no random meteorites or raids
    return s;
  };
  const play = (s: StationState, seconds: number) => { for (let i = 0; i < seconds; i++) step(s, true); return s; };
  const act = (s: StationState, a: Action) => {
    const r = applyAction(s, a);
    if (!r.ok) throw new Error(r.error);
    return r.state;
  };

  it('nobody dies without a warning and the full time to act', () => {
    const s = quiet(101);
    const c = s.crew[0];
    c.health = 0;
    c.hurtBy = 'fighting pirates';
    play(s, 1);
    expect(c.critical).toBe(CRITICAL_SECONDS);
    expect(s.log.some((e) => e.tag === 'critical')).toBe(true);
    play(s, CRITICAL_SECONDS - 1);
    expect(s.crew.length).toBe(4);
    play(s, 1);
    expect(s.crew.length).toBe(3);
    expect(s.memorial[0]).toMatchObject({ name: c.name, cause: 'fighting pirates' });
  });

  it('a crewmate can save them, and they come back injured', () => {
    let s = quiet(102);
    s.crew[0].health = 0;
    play(s, 100);
    s = act(s, { type: 'treat', crewId: s.crew[0].id, medicId: s.crew[1].id });
    expect(applyAction(s, { type: 'assign', crewId: s.crew[1].id, roomId: null }).ok).toBe(false); // busy
    play(s, 100); // longer than the 80 seconds that were left: treatment stops the clock
    expect(s.crew.length).toBe(4);
    expect(s.crew[0].critical).toBeNull();
    expect(s.crew[0].injury).toBeGreaterThan(0);
    expect(s.crew[1].treating).toBeNull();
    expect(applyAction(s, { type: 'launchMission', kind: 'debris', crewIds: [s.crew[0].id] }).ok).toBe(false);
  });

  it('nobody gets closer to dying while nobody is playing', () => {
    const s = quiet(103);
    s.crew[0].health = 0;
    play(s, 10);
    const left = s.crew[0].critical!;
    for (let i = 0; i < 3600; i++) step(s, false);
    expect(s.crew[0].critical).toBe(left);
    expect(s.crew.length).toBe(4);
  });

  it('the last crew always pull through, so a station can recover', () => {
    const s = quiet(104);
    for (const c of s.crew) c.health = 0;
    play(s, CRITICAL_SECONDS + 5);
    expect(s.crew.length).toBe(MIN_SURVIVORS);
    expect(s.crew.every((c) => c.health > 0)).toBe(true);
  });

  it('a shortage never takes the whole crew at once', () => {
    const s = quiet(110);
    for (const r of s.rooms) if (r.type !== 'command') r.breach = { hp: 1e6, maxHp: 1e6 };
    s.resources.oxygen = 0;
    let most = 0;
    for (let i = 0; i < 900; i++) { step(s, true); most = Math.max(most, s.crew.filter((c) => c.critical !== null).length); }
    expect(most).toBe(1);
    expect(s.log.some((e) => e.tag === 'shortage')).toBe(true);
  });

  it('a dead crew member leaves their gear behind', () => {
    let s = quiet(105);
    const id = s.crew[0].id;
    s = act(s, { type: 'equipGear', crewId: id, gearId: s.inventory[0].id });
    const items = s.inventory.length;
    s.crew[0].health = 0;
    play(s, CRITICAL_SECONDS + 2);
    expect(s.crew.some((c) => c.id === id)).toBe(false);
    expect(s.inventory.length).toBe(items + 1);
  });

  it('an ignored breach warns, then spreads; an attended one does not', () => {
    const s = quiet(106);
    const solar = roomAt(s, 1, 2)!;
    for (const c of s.crew) if (c.roomId === solar.id) c.roomId = null;
    solar.breach = { hp: BREACH_HP, maxHp: BREACH_HP };
    play(s, BREACH_SPREAD_WARNING);
    expect(s.log.some((e) => e.tag === 'breach-warning')).toBe(true);
    expect(s.rooms.filter((r) => r.breach).length).toBe(1);
    play(s, BREACH_SPREAD - BREACH_SPREAD_WARNING);
    expect(s.rooms.filter((r) => r.breach).length).toBe(2);
  });

  it('resting crew fix breaches in rooms where nobody works', () => {
    let s = quiet(107);
    s.resources.scrap = 100;
    s = act(s, { type: 'build', roomType: 'storage', col: 0, row: 3 });
    const store = roomAt(s, 0, 3)!;
    store.breach = { hp: BREACH_HP, maxHp: BREACH_HP };
    s.crew[0].roomId = null;
    play(s, 60);
    expect(store.breach).toBeNull();
  });

  it('undefended boarders leave in the end', () => {
    const s = quiet(108);
    for (const c of s.crew) c.away = true;
    s.boarders = { kind: 'pirates', roomId: s.rooms[1].id, hp: 500, maxHp: 500, count: 3, moveIn: 5 };
    play(s, 200);
    expect(s.boarders).toBeNull();
    expect(s.log.some((e) => e.tag === 'boarding-left')).toBe(true);
  });

  it('older saves get quiet time and nobody starts out dying', () => {
    const old: any = JSON.parse(JSON.stringify(quiet(109)));
    old.v = 4;
    delete old.memorial; delete old.shortages;
    for (const c of old.crew) { delete c.critical; delete c.treatLeft; delete c.treating; delete c.injury; delete c.hurtBy; c.health = 0; }
    const m = migrate(old);
    expect(m.crew.every((c) => c.health >= 40 && c.critical === null)).toBe(true);
    expect(m.calmUntil).toBeGreaterThanOrEqual(m.lastTick + 600_000);
  });
});

describe('mission decisions', () => {
  const launch = (seed: number, kind = 'debris') => {
    const s = newStation(T0, seed);
    s.createdAt = T0 + 1e9;
    s.resources.fuel = 200;
    const r = applyAction(s, { type: 'launchMission', kind, crewIds: s.crew.slice(0, 2).map((c) => c.id) });
    if (!r.ok) throw new Error(r.error);
    return r.state;
  };
  const untilEvent = (s: StationState) => { for (let i = 0; i < 300 && !s.mission?.event; i++) step(s, true); return s; };

  it('every event has exactly one safe choice, and it never hurts anyone', () => {
    const ids = new Set(MISSION_EVENTS.map((e) => e.id));
    expect(ids.size).toBe(MISSION_EVENTS.length);
    for (const e of MISSION_EVENTS) {
      const safe = e.choices.filter((c) => c.safe);
      expect(safe.length, e.id).toBe(1);
      expect(safe[0].odds, e.id).toBe(1);
      expect(safe[0].good.damage ?? 0, e.id).toBe(0);
      for (const c of e.choices) if (c.odds < 1) expect(c.bad, `${e.id}: ${c.label}`).toBeTruthy();
      for (const k of e.where ?? []) expect(MISSIONS[k], `${e.id}: ${k}`).toBeTruthy();
    }
  });

  it('the ship waits for an answer, and an answer can only be given once', () => {
    const s = untilEvent(launch(201));
    const ev = s.mission!.event!;
    const left = s.mission!.remaining;
    for (let i = 0; i < 30; i++) step(s, true);
    expect(s.mission!.remaining).toBe(left);
    const r = applyAction(s, { type: 'missionChoice', eventId: ev.id, choice: 0 });
    if (!r.ok) throw new Error(r.error);
    expect(r.state.mission!.journal.length).toBe(1);
    expect(applyAction(r.state, { type: 'missionChoice', eventId: ev.id, choice: 0 }).ok).toBe(false);
  });

  it('with no answer the crew take the careful option and get home unhurt', () => {
    const s = untilEvent(launch(202, 'derelict'));
    for (let i = 0; i < 180 + 3 * (MISSION_ANSWER_SECONDS + 5) && s.mission; i++) step(s, true);
    expect(s.mission).toBeNull();
    expect(s.crew.every((c) => !c.away && c.health > 90)).toBe(true);
  });

  it('missions finish safely while nobody is playing', () => {
    const s = launch(203, 'alienRelay');
    for (let i = 0; i < 400; i++) step(s, false);
    expect(s.mission).toBeNull();
    expect(s.crew.every((c) => c.critical === null)).toBe(true);
  });

  it('skill improves the odds', () => {
    const s = launch(204);
    const choice = MISSION_EVENTS.find((e) => e.id === 'coolant')!.choices[0];
    for (const c of s.crew) { c.skills.eng = 2; c.skills.pil = 5; }
    const low = choiceOdds(s, s.mission!, choice);
    s.crew[0].skills.eng = 9;
    expect(choiceOdds(s, s.mission!, choice)).toBeGreaterThan(low);
  });
});
