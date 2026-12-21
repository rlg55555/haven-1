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
  BREACH_HP, GEAR_CATALOG, GRID_COLS, GRID_ROWS, HARVEST_COLLECT_BONUS, MAX_LEVEL, MAX_MISSION_CREW,
  MISSIONS, PART_INFO, PATCH_COST, QUIZ_COOLDOWN_SECONDS, QUIZ_REWARD_SCRAP, RESOURCE_INFO, ROOM_TYPES,
  RUSH_RISK_STEP, SALVAGE_PART_CHANCE, harvestTarget, levelUpScrapReward, missionFuel, upgradeCost,
} from './content';
import { chance, rand } from './rng';
import {
  addLog, addRoom, beds, canBuildAt, cloneState, crewById, crewInRoom, crewMaxHp, makeGear, roomById,
  slotsFor,
} from './state';
import { awardCrewXp, clampResources } from './tick';
import type { Action, ActionResult, PartId, StationState } from './types';

const fail = (error: string): ActionResult => ({ ok: false, error });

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
      addRoom(s, action.roomType, action.col, action.row);
      addLog(s, t, `Built a new ${def.label}.`, 'build');
      break;
    }

    case 'upgrade': {
      const room = roomById(s, action.roomId);
      if (!room) return fail('Room not found.');
      const def = ROOM_TYPES[room.type];
      if (!def.buildable) return fail("This room can't be upgraded yet.");
      if (room.level >= MAX_LEVEL) return fail('Already at max level.');
      const cost = upgradeCost(def.cost, room.level);
      if (res.scrap < cost) return fail(`Need ${cost} scrap (you have ${Math.floor(res.scrap)}).`);
      res.scrap -= cost;
      room.level++;
      addLog(s, t, `Upgraded ${def.label} to level ${room.level}.`, 'build');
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
      res.scrap += Math.floor(def.cost / 2); // get half the scrap back
      addLog(s, t, `Took apart the ${def.label}.`, 'build');
      break;
    }

    case 'assign': {
      const c = crewById(s, action.crewId);
      if (!c) return fail('Crew member not found.');
      if (c.away) return fail(`${c.name} is away on the ship.`);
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
        for (const w of crewInRoom(s, room.id).filter((c) => c.health > 0)) awardCrewXp(s, t, w, 12);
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
      for (const w of crewInRoom(s, room.id).filter((c) => c.health > 0)) awardCrewXp(s, t, w, 12);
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
      const workers = crewInRoom(s, room.id).filter((c) => c.health > 0);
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
        const amt = Math.max(2, Math.round(harvestTarget(room.type, room.level) * 1.25));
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
      // Claim all stacked pending level-ups in one clean tap!
      const gained = c.pendingLevelUps;
      let scrapBonus = 0;
      for (let i = 0; i < gained; i++) {
        c.level++;
        scrapBonus += levelUpScrapReward(c.level);
      }
      c.pendingLevelUps = 0;
      c.health = crewMaxHp(c); // full heal on level up!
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
      for (const c of team) if (c!.health <= 0) return fail(`${c!.name} is too hurt to fly.`);
      const fuel = missionFuel(def.fuel, ids.length);
      if (res.fuel < fuel) return fail(`Need ${fuel} fuel (you have ${Math.floor(res.fuel)}).`);
      res.fuel -= fuel;
      for (const c of team) { c!.away = true; c!.roomId = null; }
      s.mission = { kind: action.kind, crewIds: ids, remaining: def.seconds, duration: def.seconds };
      addLog(s, t, `${team.map((c) => c!.name.split(' ')[0]).join(', ')} launched the ship toward the ${def.label}.`, 'launch');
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

/** True if all rooms touch each other in one connected piece. */
function isConnected(rooms: { col: number; row: number }[]): boolean {
  if (rooms.length === 0) return true;
  const key = (c: number, r: number) => `${c},${r}`;
  const all = new Set(rooms.map((r) => key(r.col, r.row)));
  const seen = new Set<string>();
  const queue = [rooms[0]];
  seen.add(key(rooms[0].col, rooms[0].row));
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
