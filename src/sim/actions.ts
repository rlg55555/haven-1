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
  GRID_COLS, GRID_ROWS, MAX_LEVEL, MAX_MISSION_CREW, MISSIONS, missionFuel, PATCH_COST, QUIZ_COOLDOWN_SECONDS, QUIZ_REWARD_SCRAP, ROOM_TYPES,
  upgradeCost,
} from './content';
import { addLog, addRoom, beds, canBuildAt, cloneState, crewById, crewInRoom, roomById, slotsFor } from './state';
import { clampResources } from './tick';
import type { Action, ActionResult, StationState } from './types';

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
      const lootText = Object.entries(pod.loot).map(([r, a]) => `${a} ${r}`).join(', ');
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
