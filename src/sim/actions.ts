/**
 * actions.ts — everything a player can DO, and the rules for when it's allowed.
 *
 * `applyAction(state, action)` never changes the state you pass in. It returns
 * either a NEW state, or an error message ("Not enough scrap") for the UI.
 *
 * To add a new player action:
 *   1. add its shape to `Action` in types.ts
 *   2. add a `case` below
 *   3. call `store.dispatch({ type: '...' })` from the UI
 */
import {
  BREACH_HP, GEAR_CATALOG, INJURED_MAX_HEALTH, treatSeconds, GRID_COLS, GRID_ROWS, HARVEST_COLLECT_BONUS, MAX_LEVEL, MAX_MISSION_CREW,
  MAX_ROOM_WIDTH, MISSIONS, PART_INFO, PATCH_COST, QUIZ_COOLDOWN_SECONDS, QUIZ_REWARD_SCRAP, RESOURCE_INFO,
  ROOM_TYPES, RUSH_RISK_STEP, SALVAGE_PART_CHANCE, harvestTarget, levelUpScrapReward, missionFuel, upgradeCost,
} from './content';
import { chance, rand } from './rng';
import {
  addLog, addRoom, beds, effectiveSkill, isFit, medicFor, canBuildAt, cloneState, crewById, crewInRoom, crewMaxHp, makeGear, roomAt,
  roomById, slotsFor,
} from './state';
import { missionEventById } from './missionEvents';
import { planMissionEvents, resolveMissionChoice } from './missions';
import { awardCrewXp, clampResources } from './tick';
import type { Action, ActionResult, PartId, Room, RoomTypeId, StationState } from './types';

const fail = (error: string): ActionResult => ({ ok: false, error });
const canMergeType = (t: RoomTypeId) => t !== 'command' && t !== 'lift';

/**
 * Merges `room` horizontally with any touching same-type, same-level rooms on the same deck
 * (up to MAX_ROOM_WIDTH = 3 cells wide, just like Fallout Shelter's 2x & 3x merged rooms!).
 */
function mergeAdjacentRooms(s: StationState, room: Room, t: number): void {
  if (!canMergeType(room.type)) return;
  let merged = false;
  // Loop handles merging left AND right if built between two identical rooms!
  for (let pass = 0; pass < 2; pass++) {
    const left = roomAt(s, room.col - 1, room.row);
    if (left && left.id !== room.id && left.type === room.type && left.level === room.level && left.width + room.width <= MAX_ROOM_WIDTH) {
      absorbRoom(s, room, left, true);
      merged = true;
      continue;
    }
    const right = roomAt(s, room.col + room.width, room.row);
    if (right && right.id !== room.id && right.type === room.type && right.level === room.level && room.width + right.width <= MAX_ROOM_WIDTH) {
      absorbRoom(s, room, right, false);
      merged = true;
    }
  }
  if (merged) {
    const def = ROOM_TYPES[room.type];
    addLog(s, t, `Merged into a wide ${room.width}× ${def.label} (${slotsFor(room)} crew slots)!`, 'build');
  }
}

function absorbRoom(s: StationState, keep: Room, other: Room, otherOnLeft: boolean): void {
  if (otherOnLeft) keep.col = other.col;
  keep.width = Math.min(MAX_ROOM_WIDTH, keep.width + other.width) as 1 | 2 | 3;
  // Combine harvest progress & check ready state
  const target = harvestTarget(keep.type, keep.level, keep.width);
  keep.harvest = Math.min(target, Math.round((keep.harvest + other.harvest) * 1000) / 1000);
  keep.harvestReady = target > 0 && keep.harvest >= target;
  if (!keep.craft && other.craft) keep.craft = other.craft;
  if (!keep.breach && other.breach) keep.breach = other.breach;
  // Move all crew & any boarders from the absorbed room into the merged room
  for (const c of s.crew) if (c.roomId === other.id) c.roomId = keep.id;
  if (s.boarders?.roomId === other.id) s.boarders.roomId = keep.id;
  s.rooms = s.rooms.filter((r) => r.id !== other.id);
}

export function applyAction(input: StationState, action: Action): ActionResult {
  const s = cloneState(input);
  const t = s.lastTick;
  const res = s.resources;

  switch (action.type) {
    case 'build': {
      const def = ROOM_TYPES[action.roomType];
      if (!def || !def.buildable) return fail("That room can't be built.");
      if (!canBuildAt(s, action.col, action.row, GRID_COLS, GRID_ROWS)) return fail('Rooms must be built next to another room.');
      if (res.scrap < def.cost) return fail(`Need ${def.cost} scrap (you have ${Math.floor(res.scrap)}).`);
      res.scrap -= def.cost;
      const created = addRoom(s, action.roomType, action.col, action.row);
      addLog(s, t, `Built a new ${def.label}.`, 'build');
      mergeAdjacentRooms(s, created, t);
      break;
    }

    case 'upgrade': {
      const room = roomById(s, action.roomId);
      if (!room) return fail('Room not found.');
      const def = ROOM_TYPES[room.type];
      if (!def.buildable || room.type === 'lift') return fail("This room can't be upgraded.");
      if (room.level >= MAX_LEVEL) return fail('Already at max level.');
      const cost = upgradeCost(def.cost, room.level, room.width);
      if (res.scrap < cost) return fail(`Need ${cost} scrap (you have ${Math.floor(res.scrap)}).`);
      res.scrap -= cost;
      room.level++;
      addLog(s, t, `Upgraded ${def.label} to level ${room.level}.`, 'build');
      mergeAdjacentRooms(s, room, t);
      break;
    }

    case 'demolish': {
      const room = roomById(s, action.roomId);
      if (!room) return fail('Room not found.');
      const def = ROOM_TYPES[room.type];
      if (!def.buildable) return fail("You can't remove the Command Deck!");
      if (room.craft) return fail('Finish or cancel the Workshop craft first.');
      // Don't allow cutting the station in two.
      const rest = s.rooms.filter((r) => r.id !== room.id);
      if (!isConnected(rest)) return fail('Removing this room would cut the station in two.');
      for (const c of s.crew) if (c.roomId === room.id) c.roomId = null;
      s.rooms = rest;
      res.scrap += Math.floor((def.cost * room.width) / 2); // get half the scrap back
      addLog(s, t, `Took apart the ${def.label}.`, 'build');
      break;
    }

    case 'assign': {
      const c = crewById(s, action.crewId);
      if (!c) return fail('Crew member not found.');
      if (c.away) return fail(`${c.name} is away on the ship.`);
      if (c.critical !== null) return fail(`${c.name} is in critical condition and can't be moved.`);
      if (c.treating !== null) return fail(`${c.name} is treating someone.`);
      if (action.roomId !== null) {
        const room = roomById(s, action.roomId);
        if (!room) return fail('Room not found.');
        if (room.type === 'command') {
          c.roomId = null; // the Command Deck is the rest area
          break;
        }
        const slots = slotsFor(room);
        if (slots === 0) return fail(`Nobody works in the ${ROOM_TYPES[room.type].label}.`);
        if (c.roomId !== room.id && crewInRoom(s, room.id).length >= slots) return fail('That room is full.');
      }
      c.roomId = action.roomId;
      break;
    }

    case 'patch': {
      const room = roomById(s, action.roomId);
      if (!room?.breach) return fail('There is no breach there.');
      if (res.scrap < PATCH_COST) return fail(`Need ${PATCH_COST} scrap to patch.`);
      res.scrap -= PATCH_COST;
      room.breach = null;
      s.stats.breachesSealed++;
      addLog(s, t, `Patched the hull breach in ${ROOM_TYPES[room.type].label}.`, 'sealed');
      break;
    }

    case 'collectRoom': {
      const room = roomById(s, action.roomId);
      if (!room) return fail('Room not found.');
      // Workshop ready craft collection
      if (room.type === 'workshop' && room.craft && room.craft.remaining <= 0) {
        const bp = GEAR_CATALOG[room.craft.kind];
        const item = makeGear(s, room.craft.kind);
        s.inventory.push(item);
        room.craft = null;
        s.stats.itemsCrafted++;
        s.morale = Math.min(100, Math.round((s.morale + 3) * 10) / 10);
        for (const w of crewInRoom(s, room.id).filter(isFit)) awardCrewXp(s, t, w, 12);
        addLog(s, t, `Collected ${bp?.icon ?? '🛠'} ${bp?.label ?? item.kind} from the Workshop! Equip it on a crew member.`, 'craft-done');
        break;
      }
      const def = ROOM_TYPES[room.type];
      if (!def.makes || !room.harvestReady) return fail('Nothing ready to collect in this room yet.');
      const amount = Math.max(1, Math.round(room.harvest * HARVEST_COLLECT_BONUS));
      res[def.makes] += amount;
      room.harvest = 0;
      room.harvestReady = false;
      s.stats.harvestsCollected++;
      s.morale = Math.min(100, Math.round((s.morale + 1.2) * 10) / 10);
      let extraPart = '';
      if (room.type === 'salvage' && chance(s, SALVAGE_PART_CHANCE)) {
        const roll = rand(s);
        const partId: PartId = roll < 0.55 ? 'chips' : roll < 0.9 ? 'cells' : 'alloys';
        s.parts[partId] = (s.parts[partId] ?? 0) + 1;
        extraPart = ` and 1 ${PART_INFO[partId].label}`;
      }
      for (const w of crewInRoom(s, room.id).filter(isFit)) awardCrewXp(s, t, w, 12);
      addLog(s, t, `Collected +${amount} ${RESOURCE_INFO[def.makes].label}${extraPart} from ${def.label}.`, 'harvest');
      break;
    }

    case 'overdriveRoom': {
      const room = roomById(s, action.roomId);
      if (!room) return fail('Room not found.');
      const def = ROOM_TYPES[room.type];
      if (!def.makes) return fail("This room can't be overdriven.");
      if (room.breach) return fail('Seal the hull breach first.');
      if (s.boarders?.roomId === room.id) return fail('Clear the boarders out first.');
      const workers = crewInRoom(s, room.id).filter(isFit);
      if (workers.length === 0) return fail('Put at least one healthy crew member in the room to run Overdrive.');
      if (def.power > 0 && res.power <= 0) return fail('No power for Overdrive!');
      const risk = room.rushRisk;
      room.rushRisk = Math.min(0.85, Math.round((room.rushRisk + RUSH_RISK_STEP) * 100) / 100);
      if (chance(s, risk)) {
        const hp = Math.round(BREACH_HP * 0.65);
        room.breach = { hp, maxHp: hp };
        s.morale = Math.max(20, Math.round((s.morale - 3) * 10) / 10);
        addLog(s, t, `Overdrive overloaded in ${def.label}! A hull breach opened — fix it fast!`, 'breach');
      } else {
        const amt = Math.max(2, Math.round(harvestTarget(room.type, room.level, room.width) * 1.25));
        res[def.makes] += amt;
        room.harvest = 0;
        room.harvestReady = false;
        s.stats.harvestsCollected++;
        s.morale = Math.min(100, Math.round((s.morale + 2.5) * 10) / 10);
        for (const w of workers) awardCrewXp(s, t, w, 18);
        addLog(s, t, `Overdrive success in ${def.label}! +${amt} ${RESOURCE_INFO[def.makes].label} and bonus XP!`, 'overdrive');
      }
      break;
    }

    case 'levelUpCrew': {
      const c = crewById(s, action.crewId);
      if (!c) return fail('Crew member not found.');
      if (c.pendingLevelUps <= 0) return fail(`${c.name} is not ready to level up yet.`);
      if (c.critical !== null) return fail(`${c.name} needs treatment first.`);
      // Claim all stacked pending level-ups in one clean tap!
      const gained = c.pendingLevelUps;
      let scrapBonus = 0;
      for (let i = 0; i < gained; i++) {
        c.level++;
        scrapBonus += levelUpScrapReward(c.level);
      }
      c.pendingLevelUps = 0;
      c.health = Math.round(crewMaxHp(c) * (c.injury > 0 ? INJURED_MAX_HEALTH : 1)); // full heal, as far as an injury allows
      res.scrap += scrapBonus;
      s.stats.crewLevelUps += gained;
      s.morale = Math.min(100, Math.round((s.morale + 3 * gained) * 10) / 10);
      addLog(s, t, `${c.name} reached Level ${c.level}! Full health and +${scrapBonus} scrap bonus.`, 'levelup');
      break;
    }

    case 'startCraft': {
      const room = roomById(s, action.roomId);
      if (!room || room.type !== 'workshop') return fail('Build a Workshop first.');
      if (room.breach) return fail('Seal the Workshop breach before crafting.');
      if (room.craft) return fail('This Workshop is already busy.');
      const bp = GEAR_CATALOG[action.gearKind];
      if (!bp) return fail('Unknown blueprint.');
      if (room.level < bp.workshopLevel) return fail(`Upgrade this Workshop to Level ${bp.workshopLevel} to craft ${bp.label}.`);
      if (res.scrap < bp.scrap) return fail(`Need ${bp.scrap} scrap (you have ${Math.floor(res.scrap)}).`);
      for (const [partId, need] of Object.entries(bp.parts) as [PartId, number][]) {
        if ((s.parts[partId] ?? 0) < need) {
          return fail(`Need ${need} ${PART_INFO[partId].label} (you have ${s.parts[partId] ?? 0}).`);
        }
      }
      res.scrap -= bp.scrap;
      for (const [partId, need] of Object.entries(bp.parts) as [PartId, number][]) {
        s.parts[partId] -= need;
      }
      room.craft = { kind: bp.kind, remaining: bp.craftSeconds, duration: bp.craftSeconds };
      addLog(s, t, `Workshop started crafting ${bp.label}.`, 'build');
      break;
    }

    case 'cancelCraft': {
      const room = roomById(s, action.roomId);
      if (!room || room.type !== 'workshop' || !room.craft) return fail('Nothing is crafting here.');
      if (room.craft.remaining <= 0) return fail('It is already finished — tap to collect it!');
      const bp = GEAR_CATALOG[room.craft.kind];
      if (bp) {
        res.scrap += bp.scrap;
        for (const [partId, amt] of Object.entries(bp.parts) as [PartId, number][]) {
          s.parts[partId] = (s.parts[partId] ?? 0) + amt;
        }
      }
      room.craft = null;
      addLog(s, t, 'Cancelled Workshop craft and refunded materials.', 'info');
      break;
    }

    case 'equipGear': {
      const c = crewById(s, action.crewId);
      if (!c) return fail('Crew member not found.');
      if (c.away) return fail(`${c.name} is away on the ship.`);
      const idx = s.inventory.findIndex((g) => g.id === action.gearId);
      if (idx < 0) return fail('Item not found in Locker.');
      const item = s.inventory[idx];
      const bp = GEAR_CATALOG[item.kind];
      if (!bp) return fail('Unknown gear item.');
      const oldMax = crewMaxHp(c);
      const prev = c.gear[bp.slot];
      s.inventory.splice(idx, 1);
      if (prev) s.inventory.push(prev);
      c.gear[bp.slot] = item;
      const newMax = crewMaxHp(c);
      if (newMax > oldMax && c.health > 0) c.health = Math.min(newMax, c.health + (newMax - oldMax));
      else c.health = Math.min(newMax, c.health);
      addLog(s, t, `${c.name} equipped ${bp.label}.`, 'equip');
      break;
    }

    case 'unequipGear': {
      const c = crewById(s, action.crewId);
      if (!c) return fail('Crew member not found.');
      if (c.away) return fail(`${c.name} is away on the ship.`);
      const prev = c.gear[action.slot];
      if (!prev) return fail('Nothing equipped in that slot.');
      c.gear[action.slot] = null;
      s.inventory.push(prev);
      c.health = Math.min(crewMaxHp(c), c.health);
      break;
    }

    case 'launchMission': {
      const def = MISSIONS[action.kind];
      if (!def) return fail('Unknown mission.');
      if (s.mission) return fail('The ship is already out.');
      const ids = [...new Set(action.crewIds)];
      if (ids.length === 0) return fail('Pick at least one crew member to fly.');
      if (ids.length > MAX_MISSION_CREW) return fail(`The ship holds ${MAX_MISSION_CREW} crew.`);
      const team = ids.map((id) => crewById(s, id));
      if (team.some((c) => !c)) return fail('Crew member not found.');
      for (const c of team) {
        if (c!.health <= 0 || c!.injury > 0) return fail(`${c!.name} is too hurt to fly.`);
        if (c!.treating !== null) return fail(`${c!.name} is treating someone.`);
      }
      const fuel = missionFuel(def.fuel, ids.length);
      if (res.fuel < fuel) return fail(`Need ${fuel} fuel (you have ${Math.floor(res.fuel)}).`);
      res.fuel -= fuel;
      for (const c of team) { c!.away = true; c!.roomId = null; }
      s.mission = { kind: action.kind, crewIds: ids, remaining: def.seconds, duration: def.seconds,
        events: planMissionEvents(s, action.kind, def.seconds), event: null, haul: {}, haulParts: {}, cargo: 1, rescued: 0, journal: [],
      };
      addLog(s, t, `${team.map((c) => c!.name.split(' ')[0]).join(', ')} launched the ship toward the ${def.label}.`, 'launch');
      break;
    }

    case 'missionChoice': {
      const m = s.mission;
      // The id check stops two phones (or a double tap) answering twice.
      if (!m?.event || m.event.id !== action.eventId) return fail('The crew have already moved on.');
      if (!missionEventById(m.event.id)?.choices[action.choice]) return fail('Unknown choice.');
      resolveMissionChoice(s, t, action.choice);
      break;
    }

    case 'treat': {
      const c = crewById(s, action.crewId);
      const medic = crewById(s, action.medicId);
      if (!c || c.critical === null) return fail('They do not need treatment.');
      if (medicFor(s, c.id)) return fail(`${c.name} is already being treated.`);
      if (!medic || medic.id === c.id || !isFit(medic)) return fail('That crew member can\'t treat anyone right now.');
      medic.treating = c.id;
      c.treatLeft = treatSeconds(effectiveSkill(medic, 'sci'));
      addLog(s, t, `${medic.name} is treating ${c.name}. ${c.treatLeft} seconds.`, 'treating');
      break;
    }

    case 'acceptPod': {
      const pod = s.pods.find((p) => p.id === action.podId);
      if (!pod) return fail('That pod has already gone.');
      if (s.crew.length >= beds(s)) return fail('No free bunk! Build Crew Quarters to make room.');
      s.pods = s.pods.filter((p) => p !== pod);
      s.crew.push({ ...pod.survivor, roomId: null, away: false });
      s.stats.survivorsRescued++;
      for (const [r, amt] of Object.entries(pod.loot)) res[r as keyof typeof res] += amt ?? 0;
      const gotParts: string[] = [];
      for (const [pId, amt] of Object.entries(pod.parts ?? {}) as [PartId, number][]) {
        s.parts[pId] = (s.parts[pId] ?? 0) + amt;
        gotParts.push(`${amt} ${PART_INFO[pId].label}`);
      }
      const lootText = [
        ...Object.entries(pod.loot).map(([r, a]) => `${a} ${r}`),
        ...gotParts,
      ].join(', ');
      addLog(s, t, `${pod.survivor.name} joined the crew!${lootText ? ` The pod also had ${lootText}.` : ''}`, 'pod');
      if (pod.stowaway && !s.boarders) {
        const cmd = s.rooms.find((r) => r.type === 'command')!;
        s.boarders = { kind: 'pirates', roomId: cmd.id, hp: 30, maxHp: 30, count: 1, moveIn: 20 };
        addLog(s, t, 'A stowaway pirate jumped out of the pod into the Command Deck!', 'boarding');
      }
      break;
    }

    case 'passPod': {
      const pod = s.pods.find((p) => p.id === action.podId);
      if (!pod) return fail('That pod has already gone.');
      s.pods = s.pods.filter((p) => p !== pod);
      addLog(s, t, `You let the pod with ${pod.survivor.name} drift on.`, 'pod-gone');
      break;
    }

    case 'quizAnswer': {
      if (t - s.lastQuizAt < QUIZ_COOLDOWN_SECONDS * 1000) return fail('The quiz computer is recharging.');
      s.lastQuizAt = t;
      if (action.correct) {
        res.scrap += QUIZ_REWARD_SCRAP;
        s.stats.quizzesCorrect++;
        addLog(s, t, `Quiz answered correctly! +${QUIZ_REWARD_SCRAP} scrap.`, 'quiz');
      }
      break;
    }

    case 'rename': {
      const name = action.name.trim().slice(0, 24);
      if (!name) return fail('Name is empty.');
      s.name = name;
      addLog(s, t, `The station is now called ${name}.`, 'info');
      break;
    }

    case 'checkpoint':
      break; // just saves the current state

    default:
      return fail('Unknown action.');
  }

  clampResources(s);
  return { ok: true, state: s };
}

/** True if all rooms (expanded across their 1..3 width cells) touch each other in one connected piece. */
function isConnected(rooms: { col: number; row: number; width?: number }[]): boolean {
  if (rooms.length === 0) return true;
  const key = (c: number, r: number) => `${c},${r}`;
  const all = new Set<string>();
  const cells: { col: number; row: number }[] = [];
  for (const r of rooms) {
    const w = r.width ?? 1;
    for (let dx = 0; dx < w; dx++) {
      all.add(key(r.col + dx, r.row));
      cells.push({ col: r.col + dx, row: r.row });
    }
  }
  const seen = new Set<string>();
  const queue = [cells[0]];
  seen.add(key(cells[0].col, cells[0].row));
  while (queue.length) {
    const { col, row } = queue.pop()!;
    for (const [dc, dr] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const k = key(col + dc, row + dr);
      if (all.has(k) && !seen.has(k)) {
        seen.add(k);
        queue.push({ col: col + dc, row: row + dr });
      }
    }
  }
  return seen.size === all.size;
}
