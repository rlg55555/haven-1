/**
 * ui.ts — the menus, buttons and pop-ups on top of the station.
 *
 * Built with plain HTML (not Phaser) because text, lists and buttons are much
 * easier to make readable on a phone this way.
 *
 * Panels: build, crew, ship, log, menu, and "room" (when you tap a room).
 * Each panel is one function below that returns HTML text.
 * Buttons use data-act="..." attributes; onClick() at the bottom handles them.
 */
import {
  BUILD_ORDER, DATA_PER_FACT, GOALS, defendersIn, guards, MAX_LEVEL, MISSIONS, PATCH_COST, QUIZ_COOLDOWN_SECONDS, QUIZ_REWARD_SCRAP,
  RESOURCE_INFO, RESOURCE_ORDER, ROOM_TYPES, SKILL_INFO, beds, caps, crewInRoom, rates, roomById, slotsFor,
  upgradeCost, workerOutput, MAX_MISSION_CREW, cargoMultiplier, missionDanger, missionFuel, pilotMultiplier, sameTypeNeighbors, NEIGHBOR_BONUS,
} from '../sim';
import type { CrewMember, LogEntry, Room, RoomTypeId, SkillId, StationState } from '../sim';
import type { StationStore } from '../sync/store';
import { LAB_FACTS, factFor, randomQuestion, type QuizQuestion } from '../content/learning';
import type { StationScene } from '../game/StationScene';
import type { Updater } from '../updates/updater';
import { isMuted, play, setMuted, unlockAudio } from './sfx';
import { Reporter } from './reporter';

type Panel =
  | { kind: 'build' } | { kind: 'crew' } | { kind: 'ship' } | { kind: 'menu' }
  | { kind: 'log'; tab: 'events' | 'facts' | 'quiz' }
  | { kind: 'room'; roomId: number }
  | { kind: 'pods' };

/** Escapes text before putting it into HTML (names come from other players). */
const esc = (v: unknown) =>
  String(v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
const fmt = (n: number) => (n >= 10 ? Math.floor(n).toString() : (Math.floor(n * 10) / 10).toString());
/** Trivia pop-ups are switched off for now (Ryan: not helpful yet). Facts still collect in Log > Space facts. */
const SHOW_FACT_POPUPS = false;
const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

export class GameUI {
  private panel: Panel | null = null;
  private quiz: { q: QuizQuestion; picked: string | null } | null = null;
  private pendingBuild: RoomTypeId | null = null;
  private confirmDemolish = 0;
  private confirmNewGame = false;
  /** Crew picked in the Ship panel. */
  private shipCrew: number[] = [];
  private menuMsg = '';
  private lastFactAt = 0;
  private lastUpdateCheck = 0;
  /** "Report a problem" (Menu). */
  readonly reporter: Reporter;

  constructor(private store: StationStore, private scene: StationScene, private updater: Updater) {
    this.reporter = new Reporter(store, scene.game, () => scene.cameras.main, (m) => this.toast(m, 'good'));
    document.body.addEventListener('click', (e) => this.onClick(e));
    $('sheet-close').addEventListener('click', () => this.close());
    $('build-cancel').addEventListener('click', () => this.setBuild(null));
    $('station-name').addEventListener('click', () => this.openMenu());
    $('pod-alert').addEventListener('click', () => this.open({ kind: 'pods' }));
    $('recenter').addEventListener('click', () => { this.scene.resetGestures(); this.scene.fitCamera(); });
    $('goal').addEventListener('click', () => this.toast('Finish the goal to get the reward. A new goal appears right after.'));
    store.onChange(() => this.refresh());
    store.onToast((m) => { this.toast(m); play('error'); });
    // The first tap anywhere turns sound on (phones require a tap first).
    document.body.addEventListener('pointerdown', () => unlockAudio(), { capture: true });
    store.onLog((e) => this.announce(e));
    updater.onChange(() => {
      document.querySelector('#dock [data-panel=menu]')?.classList.toggle('alert', updater.phase === 'available');
      if (this.panel?.kind === 'menu') this.renderPanel(false);
    });
    this.refresh();
  }

  // ------------------------------------------------------------------ hooks from the scene

  openRoom(roomId: number) {
    if (this.pendingBuild) return;
    this.open({ kind: 'room', roomId });
    this.scene.focusRoom(roomId);
  }

  buildAt(col: number, row: number) {
    if (!this.pendingBuild) return;
    const type = this.pendingBuild;
    if (this.store.dispatch({ type: 'build', roomType: type, col, row })) {
      this.toast(`${ROOM_TYPES[type].label} built! Drag crew into it to start it working.`, 'good');
      this.setBuild(null);
    }
  }

  openPods() {
    if (!this.pendingBuild) this.open({ kind: 'pods' });
  }

  tapNothing() {
    if (!this.pendingBuild) this.close();
  }

  // ------------------------------------------------------------------ panels

  /** Opens the Menu, first grabbing a picture of the screen for "Report a problem". */
  private openMenu() {
    if (this.panel?.kind === 'menu') return;
    const what = this.panel
      ? this.panel.kind === 'room'
        ? `Room panel: ${ROOM_TYPES[this.store.state.rooms.find((r) => r.id === (this.panel as { roomId: number }).roomId)?.type ?? 'command'].label}`
        : `${this.panel.kind} panel`
      : this.pendingBuild ? `building a ${ROOM_TYPES[this.pendingBuild].label}` : 'station view (nothing open)';
    // Light up the Menu button straight away; the picture takes about half a second.
    document.querySelector('#dock button[data-panel="menu"]')?.classList.add('active');
    // Look for a newer build every time the Menu opens (quietly, at most once a minute).
    if (this.updater.native && this.updater.phase !== 'checking' && Date.now() - this.lastUpdateCheck > 60_000) {
      this.lastUpdateCheck = Date.now();
      this.updater.check(false);
    }
    this.reporter.capture(what).finally(() => {
      if (this.pendingBuild) this.setBuild(null);
      this.open({ kind: 'menu' });
    });
  }

  private open(p: Panel) {
    this.panel = p;
    this.confirmDemolish = 0;
    this.confirmNewGame = false;
    this.renderPanel(true);
  }

  private close() {
    this.panel = null;
    this.quiz = null;
    $('sheet').hidden = true;
    this.markDock();
  }

  private setBuild(type: RoomTypeId | null) {
    this.pendingBuild = type;
    this.scene.setBuildMode(type);
    $('build-banner').hidden = !type;
    if (type) {
      const def = ROOM_TYPES[type];
      $('build-banner-text').textContent = `Tap a glowing + spot to build the ${def.label} (${def.cost} scrap).`;
      $('sheet').hidden = true;
      this.panel = null;
      this.markDock();
    }
  }

  private markDock() {
    for (const b of document.querySelectorAll<HTMLButtonElement>('#dock button')) {
      b.classList.toggle('active', this.panel?.kind === b.dataset.panel);
    }
  }

  /** Called every time the station changes (about once a second). */
  private refresh() {
    this.renderHud();
    // Don't redraw a panel while someone is typing or choosing from a list.
    const busy = document.activeElement && ['INPUT', 'SELECT'].includes(document.activeElement.tagName);
    if (this.panel && !busy && this.panel.kind !== 'log') this.renderPanel(false);
    if (this.panel?.kind === 'log' && this.panel.tab === 'events') this.renderPanel(false);
  }

  private renderPanel(fresh: boolean) {
    if (!this.panel) return;
    const s = this.store.state;
    let title = '';
    let html = '';
    switch (this.panel.kind) {
      case 'build': title = 'Build a room'; html = this.buildPanel(s); break;
      case 'crew': title = `Crew (${s.crew.length}/${beds(s)} beds)`; html = this.crewPanel(s); break;
      case 'ship': title = 'Ship missions'; html = this.shipPanel(s); break;
      case 'log': title = 'Station Log'; html = this.logPanel(s); break;
      case 'menu': title = 'Menu'; html = this.menuPanel(s); break;
      case 'pods': title = 'Escape pods'; html = this.podsPanel(s); break;
      case 'room': {
        const room = roomById(s, this.panel.roomId);
        if (!room) return this.close();
        title = `${ROOM_TYPES[room.type].icon} ${ROOM_TYPES[room.type].label}${room.level > 1 ? ` · Lv ${room.level}` : ''}`;
        html = this.roomPanel(s, room);
        break;
      }
    }
    const body = $('sheet-body');
    const scroll = body.scrollTop;
    $('sheet-title').textContent = title;
    body.innerHTML = html;
    body.scrollTop = fresh ? 0 : scroll;
    $('sheet').hidden = false;
    this.markDock();
  }

  // ------------------------------------------------------------------ top bar

  private renderHud() {
    const s = this.store.state;
    const c = caps(s);
    const r = rates(s);
    $('station-name').textContent = s.name;
    $('crew-count').textContent = `👩‍🚀 ${s.crew.length}/${beds(s)}`;
    const badge = $('sync-badge');
    const st = this.store.syncStatus;
    badge.className = st;
    badge.textContent =
      st === 'solo' ? 'Solo' : st === 'online' ? `Co-op ${this.store.session.mode === 'coop' ? this.store.session.code : ''}` :
      st === 'connecting' ? 'Connecting…' : st === 'offline' ? 'Offline' : 'Sync problem';
    $('resources').innerHTML = RESOURCE_ORDER.map((id) => {
      const info = RESOURCE_INFO[id];
      const v = s.resources[id];
      const cap = c[id];
      const rate = r[id];
      const low = id !== 'data' && id !== 'scrap' && id !== 'fuel' && v < cap * 0.15;
      const pct = isFinite(cap) ? Math.min(100, (v / cap) * 100) : 0;
      const rateTxt = Math.abs(rate) < 0.005 ? '' : `<span class="rate ${rate < 0 ? 'neg' : ''}">${rate > 0 ? '+' : ''}${Math.abs(rate) >= 1 ? rate.toFixed(1) : rate.toFixed(2)}</span>`;
      return `<div class="res ${low ? 'low' : ''}" style="--c:#${info.color.toString(16).padStart(6, '0')}" title="${info.label}">
        ${info.icon} <b>${fmt(v)}</b>${rateTxt}<div class="bar" style="width:${pct}%"></div></div>`;
    }).join('');
    const g = GOALS[s.goal];
    const reward = g ? Object.entries(g.reward).map(([r, a]) => `+${a} ${RESOURCE_INFO[r as keyof typeof RESOURCE_INFO].icon}`).join(' ') : '';
    $('goal').innerHTML = g ? `🎯 <b>Goal ${s.goal + 1}:</b> ${esc(g.text)} <span class="muted">(${reward})</span>` : '🎯 All goals done! More are coming in a future build.';
    const podBtn = $('pod-alert');
    podBtn.hidden = s.pods.length === 0;
    podBtn.textContent = s.pods.length === 1 ? '🛟 Escape pod outside! Tap to see who' : `🛟 ${s.pods.length} escape pods outside! Tap to see`;
    // Red outline on the Crew button if anyone is hurt; on Ship when it's back
    const hurt = s.crew.some((cm) => cm.health < 50);
    document.querySelector('#dock [data-panel=crew]')?.classList.toggle('alert', hurt);
  }

  // ------------------------------------------------------------------ build

  private buildPanel(s: StationState) {
    return `<p class="muted">Rooms must touch another room. Two of the same kind side by side link up for +20% each. You have <b>${Math.floor(s.resources.scrap)}</b> 🔩 scrap.</p>` +
      BUILD_ORDER.map((type) => {
        const d = ROOM_TYPES[type];
        const can = s.resources.scrap >= d.cost;
        return `<div class="row"><div class="icon">${d.icon}</div>
          <div class="grow"><b>${d.label}</b><div class="muted">${esc(d.blurb)}</div></div>
          <button class="btn ${can ? 'primary' : ''}" data-act="build" data-type="${type}" ${can ? '' : 'disabled'}>${d.cost} 🔩</button></div>`;
      }).join('');
  }

  // ------------------------------------------------------------------ crew

  private crewPanel(s: StationState) {
    const roomsForSelect = s.rooms.filter((r) => slotsFor(r) > 0);
    return `<p class="muted">Tip: drag a crew member onto a room. Match their best skill to the room for a bonus. Crew slowly improve the skill their room uses.</p>` +
      s.crew.map((c) => {
        const opts = [`<option value="rest" ${c.roomId === null ? 'selected' : ''}>Resting (Command Deck)</option>`]
          .concat(roomsForSelect.map((r) => {
            const full = crewInRoom(s, r.id).length >= slotsFor(r) && c.roomId !== r.id;
            const d = ROOM_TYPES[r.type];
            return `<option value="${r.id}" ${c.roomId === r.id ? 'selected' : ''} ${full ? 'disabled' : ''}>${d.icon} ${d.label}${d.skill ? ` (${SKILL_INFO[d.skill].short})` : ''}${full ? ' · full' : ''}</option>`;
          })).join('');
        return `<div class="row"><div class="grow">${this.crewLine(c)}
          ${c.away ? '<div class="muted">🚀 Away on the ship</div>' : `<select data-act="assign-select" data-crew="${c.id}">${opts}</select>`}</div></div>`;
      }).join('');
  }

  private crewLine(c: CrewMember, highlight?: SkillId | null) {
    const best = (Object.keys(c.skills) as SkillId[]).reduce((a, b) => (c.skills[b] > c.skills[a] ? b : a));
    const skills = (Object.keys(SKILL_INFO) as SkillId[]).map((k) =>
      `<span class="${k === (highlight ?? best) ? 'best' : ''}">${SKILL_INFO[k].short} <b>${c.skills[k]}</b></span>`).join('');
    const hp = Math.round(c.health);
    return `<b style="color:#${c.color.toString(16).padStart(6, '0')}">●</b> <b>${esc(c.name)}</b>
      ${hp <= 0 ? '<span class="muted"> · knocked out</span>' : ''}
      <div class="skills">${skills}</div>
      <div class="health" title="Health ${hp}"><i style="width:${hp}%;${hp < 40 ? 'background:var(--bad)' : ''}"></i></div>`;
  }

  // ------------------------------------------------------------------ room

  private roomPanel(s: StationState, room: Room) {
    const d = ROOM_TYPES[room.type];
    const workers = crewInRoom(s, room.id);
    const slots = slotsFor(room);
    let html = '';
    if (room.breach) {
      const p = Math.round((1 - room.breach.hp / room.breach.maxHp) * 100);
      html += `<div class="box warn"><b>⚠ Hull breach!</b> Air is leaking out and this room has stopped working.
        <div class="meter"><i style="width:${p}%;background:var(--good)"></i></div>
        <div class="muted">${workers.length ? `Crew are fixing it (${p}%). Engineers fix fastest.` : slots ? 'Put crew in this room to fix it, or patch it now.' : 'Nobody works here, so patch it with scrap.'}</div>
        <p><button class="btn primary" data-act="patch" data-room="${room.id}">Patch now (${PATCH_COST} 🔩)</button></p></div>`;
    }
    if (s.boarders?.roomId === room.id) {
      const b = s.boarders;
      const p = Math.round((b.hp / b.maxHp) * 100);
      const fighters = defendersIn(s, room.id).length;
      const g = guards(s).length;
      html += `<div class="box warn"><b>⚔ ${b.count} ${b.kind} in here!</b> This room has stopped working${fighters + g ? '' : ' and they are stealing supplies'}.
        <div class="meter"><i style="width:${p}%;background:var(--bad)"></i></div>
        <div class="muted">${fighters ? `${fighters} crew fighting here.` : 'Nobody is fighting here!'} ${g ? `${g} Security guards are helping.` : ''}
        Add crew to this room (or drag them in) to fight. Engineers and pilots hit hardest. Hurt crew recover once the fight ends.</div></div>`;
    }
    html += `<p class="muted">${esc(d.blurb)}</p>`;
    if (d.makes) {
      const nb = sameTypeNeighbors(s, room);
      const out = workerOutput(room, workers, nb);
      const info = RESOURCE_INFO[d.makes];
      const noPower = d.power > 0 && s.resources.power <= 0 && workers.length > 0;
      html += `<div class="box">Makes <b>${out.toFixed(2)}</b> ${info.icon} ${info.label} per second${d.skill ? ` · best skill: <b>${SKILL_INFO[d.skill].label}</b>` : ''}
        ${nb ? `<div style="color:var(--good)">🔗 Linked with ${nb} matching room${nb > 1 ? 's' : ''} next door: +${Math.round(nb * NEIGHBOR_BONUS * 100)}%</div>` : '<div class="muted">Tip: build another one right next to it for a +20% link bonus.</div>'}
        ${noPower ? '<div style="color:var(--bad)">⚡ No power! Build or staff a Solar Array.</div>' : ''}</div>`;
    }
    if (room.type === 'command') {
      const resting = s.crew.filter((c) => c.roomId === null && !c.away);
      html += `<h3>Resting crew (${resting.length})</h3>` + (resting.map((c) => `<div class="row"><div class="grow">${this.crewLine(c)}</div></div>`).join('') || '<p class="muted">Everyone is working!</p>');
      html += `<p class="muted">The Command Deck sleeps 4. Build Crew Quarters for more beds, so survivors can join.</p>`;
      return html;
    }
    if (slots > 0) {
      html += `<h3>Working here (${workers.length}/${slots})</h3>`;
      html += workers.map((c) => `<div class="row"><div class="grow">${this.crewLine(c, d.skill)}</div>
        <button class="btn small" data-act="assign" data-crew="${c.id}" data-room="rest">Rest</button></div>`).join('') || '<p class="muted">Nobody yet.</p>';
      if (workers.length < slots) {
        const others = s.crew.filter((c) => c.roomId !== room.id && !c.away)
          .sort((a, b) => (d.skill ? b.skills[d.skill] - a.skills[d.skill] : 0));
        html += `<h3 style="margin-top:10px">Add crew</h3>` + others.map((c) => {
          const where = c.roomId === null ? 'Resting' : ROOM_TYPES[roomById(s, c.roomId)!.type].label;
          return `<div class="row"><div class="grow">${this.crewLine(c, d.skill)}<div class="muted">Now: ${where}</div></div>
          <button class="btn small primary" data-act="assign" data-crew="${c.id}" data-room="${room.id}">Add</button></div>`;
        }).join('');
      }
    }
    if (d.buildable) {
      html += '<div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:12px">';
      if (room.level < MAX_LEVEL) {
        const cost = upgradeCost(d.cost, room.level);
        html += `<button class="btn primary" data-act="upgrade" data-room="${room.id}" ${s.resources.scrap < cost ? 'disabled' : ''}>Upgrade to Lv ${room.level + 1} (${cost} 🔩)</button>`;
      } else html += '<span class="muted">Max level ★★★</span>';
      html += `<button class="btn danger" data-act="demolish" data-room="${room.id}">${this.confirmDemolish === room.id ? 'Tap again to remove' : 'Remove'}</button></div>`;
    }
    return html;
  }

  // ------------------------------------------------------------------ escape pods

  private podsPanel(s: StationState) {
    if (s.pods.length === 0) return '<p class="muted">No pods right now. They drift by now and then, more often while your crew is small.</p>';
    const free = beds(s) - s.crew.length;
    let html = `<p class="muted">Survivors are drifting by in escape pods. Take them aboard, or let them drift on. Free bunks: <b>${Math.max(0, free)}</b>.${free <= 0 ? ' Build Crew Quarters to make room.' : ''}</p>`;
    html += s.pods.map((p) => {
      const loot = Object.entries(p.loot).map(([r, a]) => `${a} ${RESOURCE_INFO[r as keyof typeof RESOURCE_INFO].icon}`).join(', ');
      return `<div class="box">${this.crewLine(p.survivor)}
        <div class="muted">${loot ? `The pod also holds ${loot}. ` : ''}Drifts away in ${Math.ceil(p.remaining)}s.</div>
        <div style="display:flex;gap:8px;margin-top:8px">
          <button class="btn primary" data-act="pod-accept" data-pod="${p.id}" ${free <= 0 ? 'disabled' : ''}>Take aboard</button>
          <button class="btn" data-act="pod-pass" data-pod="${p.id}">Pass</button></div></div>`;
    }).join('');
    return html;
  }

  // ------------------------------------------------------------------ ship

  private shipPanel(s: StationState) {
    const m = s.mission;
    if (m) {
      const def = MISSIONS[m.kind];
      const names = m.crewIds.map((id) => s.crew.find((c) => c.id === id)?.name.split(' ')[0] ?? '?').join(', ');
      const p = Math.round((1 - m.remaining / m.duration) * 100);
      return `<div class="box">🚀 <b>${esc(names)}</b> ${m.crewIds.length > 1 ? 'are' : 'is'} flying to the <b>${esc(def?.label ?? m.kind)}</b>.
        <div class="meter"><i style="width:${p}%"></i></div><div class="muted">Back in ${Math.ceil(m.remaining)} seconds.</div></div>`;
    }
    const avail = s.crew.filter((c) => !c.away && c.health > 0).sort((a, b) => b.skills.pil - a.skills.pil);
    // Keep only picks that are still available; default to the best pilot.
    this.shipCrew = this.shipCrew.filter((id) => avail.some((c) => c.id === id));
    if (this.shipCrew.length === 0 && avail[0]) this.shipCrew = [avail[0].id];
    const team = avail.filter((c) => this.shipCrew.includes(c.id));
    const n = Math.max(1, team.length);
    const bestPil = Math.max(1, ...team.map((c) => c.skills.pil));
    const mult = pilotMultiplier(bestPil) * cargoMultiplier(n);
    let html = `<p class="muted">You have <b>${Math.floor(s.resources.fuel)}</b> 🛢 fuel. More crew carry more cargo but the ship gets heavier and burns more fuel. A good pilot (PIL) makes trouble less likely.</p>
      <h3>1. Pick the crew (up to ${MAX_MISSION_CREW})</h3><div class="crewpick">` +
      avail.map((c) => {
        const on = this.shipCrew.includes(c.id);
        return `<button class="btn small ${on ? 'on' : ''}" data-act="ship-crew" data-crew="${c.id}">${on ? '✔ ' : ''}${esc(c.name.split(' ')[0])} · PIL ${c.skills.pil}</button>`;
      }).join('') + `</div>
      <div class="box">Crew of ${n}: fuel ×${(1 + 0.5 * (n - 1)).toFixed(1)}, cargo ×${cargoMultiplier(n).toFixed(1)}. Best pilot: PIL ${bestPil}.</div>
      <h3>2. Pick where to go</h3>`;
    html += Object.entries(MISSIONS).map(([kind, d]) => {
      const fuel = missionFuel(d.fuel, n);
      const can = s.resources.fuel >= fuel && team.length > 0;
      const loot = Object.entries(d.loot).map(([r, [a, b]]) => `${Math.round(a * mult)}-${Math.round(b * mult)} ${RESOURCE_INFO[r as keyof typeof RESOURCE_INFO].icon}`).join(', ');
      const risk = Math.round(missionDanger(d.danger, bestPil) * 100);
      return `<div class="row"><div class="icon">🪐</div><div class="grow"><b>${d.label}</b> <span class="muted">· ${d.distanceKm} km · ${d.seconds}s</span>
        <div class="muted">${esc(d.blurb)}</div>
        <div class="muted">Brings back about: ${loot}</div>
        <div class="muted" style="color:${risk >= 25 ? 'var(--bad)' : risk >= 10 ? 'var(--accent)' : 'var(--good)'}">Danger: ${risk}%</div></div>
        <button class="btn ${can ? 'primary' : ''}" data-act="launch" data-kind="${kind}" ${can ? '' : 'disabled'}>${fuel} 🛢</button></div>`;
    }).join('');
    return html;
  }

  // ------------------------------------------------------------------ log, facts, quiz

  private logPanel(s: StationState) {
    const tab = (this.panel as { tab: string }).tab;
    const tabs = `<div class="tabs">${[['events', 'Events'], ['facts', 'Space facts'], ['quiz', 'Quiz']]
      .map(([k, l]) => `<button class="btn small ${tab === k ? 'on' : ''}" data-act="logtab" data-tab="${k}">${l}</button>`).join('')}</div>`;
    if (tab === 'events') {
      return tabs + s.log.slice().reverse().map((e) =>
        `<div class="fact"><span class="muted">${new Date(e.t).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}</span> ${esc(e.text)}</div>`).join('');
    }
    if (tab === 'facts') {
      const n = Math.min(s.factsUnlocked, LAB_FACTS.length);
      const hasLab = s.rooms.some((r) => r.type === 'lab');
      const progress = Math.round((s.resources.data / DATA_PER_FACT) * 100);
      return tabs + `<p class="muted">${n} of ${LAB_FACTS.length} unlocked. ${n < LAB_FACTS.length ? (hasLab ? `Next fact: ${progress}% (Research Lab data).` : 'Build a Research Lab to unlock more.') : 'You found them all!'}</p>` +
        LAB_FACTS.slice(0, n).map((f, i) => `<div class="fact"><b>#${i + 1}</b> ${esc(f.text)}</div>`).join('');
    }
    // quiz
    const wait = Math.ceil(QUIZ_COOLDOWN_SECONDS - (s.lastTick - s.lastQuizAt) / 1000);
    if (!this.quiz) {
      return tabs + `<div class="box">Answer a space question to earn <b>${QUIZ_REWARD_SCRAP} 🔩 scrap</b>.</div>` +
        (wait > 0 ? `<p class="muted">The quiz computer is recharging: ${wait}s.</p><button class="btn" data-act="logtab" data-tab="quiz">Check again</button>`
          : `<button class="btn primary" data-act="quiz-start">Start a question</button>`);
    }
    const { q, picked } = this.quiz;
    return tabs + `<div class="box"><b>${esc(q.question)}</b><div class="answers">${q.answers.map((a) => {
      const cls = picked ? (a === q.right ? 'right' : a === picked ? 'wrong' : '') : '';
      return `<button class="btn ${cls}" data-act="quiz-answer" data-answer="${esc(a)}" ${picked ? 'disabled' : ''}>${esc(a)}</button>`;
    }).join('')}</div>
      ${picked ? `<p>${picked === q.right ? `✅ Correct! +${QUIZ_REWARD_SCRAP} scrap.` : `❌ Not quite. The answer is: <b>${esc(q.right)}</b>`}</p>
      <button class="btn" data-act="quiz-done">OK</button>` : ''}</div>`;
  }

  // ------------------------------------------------------------------ menu, co-op

  private menuPanel(s: StationState) {
    const st = this.store;
    let coop = '';
    if (!st.coopAvailable) {
      coop = `<div class="box"><b>Co-op is not switched on yet.</b><div class="muted">Ryan: follow docs/FIREBASE-SETUP.md, paste the settings into src/sync/firebaseConfig.ts, and rebuild. Until then the game saves on this phone only.</div></div>`;
    } else if (st.session.mode === 'coop') {
      coop = `<div class="box">Sharing station code:<div class="code">${esc(st.session.code)}</div>
        <div class="muted">Status: ${esc(st.syncStatus)} ${esc(st.syncMessage)}</div>
        <p><button class="btn danger" data-act="coop-leave">Stop sharing on this phone</button></p></div>`;
    } else {
      coop = `<div class="box"><b>Play together</b><div class="muted">One player shares their station and reads out the code. The other player types it in.</div>
        <p><button class="btn primary" data-act="coop-host">Share my station</button></p>
        <label class="muted">Have a code?</label>
        <div style="display:flex;gap:8px"><input id="join-code" type="text" maxlength="7" placeholder="ABC123" autocapitalize="characters" autocomplete="off" />
        <button class="btn primary" data-act="coop-join">Join</button></div>
        <div class="muted" style="margin-top:6px">Joining replaces the station on this phone with the shared one.</div>
        ${this.menuMsg ? `<p>${esc(this.menuMsg)}</p>` : ''}</div>`;
    }
    return `<button class="btn report-btn" data-act="report">🐞 Report a problem</button>` + this.updatePanel() + `<h3>Station name</h3>
      <div style="display:flex;gap:8px;margin:6px 0 12px"><input id="rename" type="text" maxlength="24" value="${esc(s.name)}" />
      <button class="btn" data-act="rename">Save</button></div>
      <h3>Co-op</h3>${coop}
      <h3>How to play</h3>
      <div class="muted"><p>Keep <b>oxygen, water, food and power</b> above zero or your crew get hurt. Tap a room to see it. Drag crew between rooms. Build a <b>Salvage Bay</b> early: scrap pays for everything. When a micrometeorite punches a hole, fix it fast: air leaks out! Fuel lets the ship fly missions for loot and survivors.</p></div>
      <h3>Station record</h3>
      <div class="muted">Breaches sealed ${s.stats.breachesSealed} · Missions ${s.stats.missionsFlown} · Survivors rescued ${s.stats.survivorsRescued} · Quizzes right ${s.stats.quizzesCorrect}</div>
      <p><button class="btn" data-act="mute">${isMuted() ? '🔇 Sound is off' : '🔊 Sound is on'}</button>
      <button class="btn" data-act="fit">Re-centre the view</button>
      <button class="btn danger" data-act="new-game">${this.confirmNewGame ? 'Tap again: erase and restart' : 'New station'}</button></p>`;
  }

  /** "Game updates" box at the top of the Menu (Android app only). */
  private updatePanel() {
    const u = this.updater;
    if (!u.native) return '';
    const mb = (b: number) => `${(b / 1_000_000).toFixed(1)} MB`;
    let body = '';
    switch (u.phase) {
      case 'idle': body = `<button class="btn" data-act="upd-check">Check for updates</button>`; break;
      case 'checking': body = `<p class="muted">Checking GitHub…</p>`; break;
      case 'current': body = `<p class="muted">You're up to date.</p>`; break;
      case 'available':
        body = `<p><b>Build ${u.latest!.number} is ready</b> (${mb(u.latest!.apkBytes)}).</p>
          ${u.latest!.notes ? `<p class="muted">What's new: ${esc(u.latest!.notes)}</p>` : ''}
          <button class="btn primary" data-act="upd-install">Download update</button>
          <p class="muted">Your browser downloads it. Then tap <b>Open</b> and <b>Update</b>. Your station is kept.</p>`;
        break;
      case 'browser': body = `<p>Your browser is downloading build ${u.latest!.number}.</p>
          <p class="muted">When it's done, tap <b>Open</b> (or the download notification), then <b>Update</b>. Your station is kept.</p>
          <button class="btn small" data-act="upd-install">Download again</button>`; break;
      case 'error': body = `<p style="color:var(--bad)">${esc(u.error)}</p>`; break;
    }
    // Ryan: there must ALWAYS be a way to check again, whatever happened before (e.g. a blocked install).
    const again = u.phase === 'checking' || u.phase === 'idle' ? '' : `<button class="btn small" data-act="upd-check">Check for updates</button>`;
    return `<h3>Game updates</h3><div class="box"><div class="muted">This phone has build ${u.currentBuild || '?'}.</div>${body}${again}</div>`;
  }

  // ------------------------------------------------------------------ pop-ups

  toast(msg: string, kind: '' | 'good' | 'breach' | 'goal-done' = '') {
    const el = document.createElement('div');
    el.className = `toast ${kind}`;
    el.textContent = msg;
    $('toasts').appendChild(el);
    setTimeout(() => el.remove(), 4200);
    while ($('toasts').children.length > 3) $('toasts').firstChild?.remove();
  }

  /** A new log entry: show it, and sometimes a related space fact. */
  private announce(e: LogEntry) {
    if (e.tag === 'start') return;
    const bad = e.tag === 'breach' || e.tag === 'boarding' || e.tag === 'boarding-move' || e.tag === 'incoming';
    const good = ['pod', 'pod-arrived', 'mission', 'sealed', 'repelled', 'welcome', 'rescue'].includes(e.tag);
    if (e.tag === 'pod-gone') return; // quiet
    const sound: Record<string, Parameters<typeof play>[0]> = {
      breach: 'alarm', boarding: 'alarm', incoming: 'alarm', 'mission-trouble': 'alarm', build: 'build', launch: 'launch',
      goal: 'goal', 'pod-arrived': 'tap', repelled: 'good', sealed: 'good', mission: 'good', pod: 'good', skill: 'good',
    };
    if (sound[e.tag]) play(sound[e.tag]);
    if (e.tag === 'mission-trouble') { this.toast(e.text, 'breach'); return; }
    this.toast(e.text, bad ? 'breach' : good ? 'good' : e.tag === 'goal' ? 'goal-done' : '');
    if ((e.tag === 'breach' || e.tag === 'boarding' || e.tag === 'incoming') && navigator.vibrate) try { navigator.vibrate([120, 60, 120]); } catch { /* not allowed */ }
    if (!SHOW_FACT_POPUPS) return;
    if (e.tag === 'fact') {
      const f = LAB_FACTS[this.store.state.factsUnlocked - 1];
      if (f) this.showFact(f.text, 'New Station Log entry');
      return;
    }
    // Space facts pop up now and then, not every time.
    if (Date.now() - this.lastFactAt > 90_000) {
      const f = factFor(e.tag);
      if (f) this.showFact(f.text, 'Did you know?');
    }
  }

  private showFact(text: string, head: string) {
    this.lastFactAt = Date.now();
    const card = $('fact-card');
    card.innerHTML = `<h3>📖 ${esc(head)}</h3><p>${esc(text)}</p><button class="btn small" data-act="fact-close">Got it</button>`;
    card.hidden = false;
    clearTimeout((card as any)._t);
    (card as any)._t = setTimeout(() => (card.hidden = true), 14000);
  }

  // ------------------------------------------------------------------ button handling

  private onClick(e: Event) {
    const target = e.target as HTMLElement;
    if (target.closest('button')) play('tap');
    const dockBtn = target.closest<HTMLButtonElement>('#dock button');
    if (dockBtn) {
      const kind = dockBtn.dataset.panel as Panel['kind'];
      if (this.panel?.kind === kind) return this.close();
      if (kind === 'menu') return this.openMenu();
      if (this.pendingBuild) this.setBuild(null);
      this.open(kind === 'log' ? { kind: 'log', tab: 'events' } : ({ kind } as Panel));
      return;
    }
    const el = target.closest<HTMLElement>('[data-act]');
    if (!el) return;
    const d = el.dataset;
    const st = this.store;
    switch (d.act) {
      case 'build': this.setBuild(d.type as RoomTypeId); break;
      case 'report': this.close(); this.reporter.open(); break;
      case 'assign':
        st.dispatch({ type: 'assign', crewId: Number(d.crew), roomId: d.room === 'rest' ? null : Number(d.room) });
        break;
      case 'patch': st.dispatch({ type: 'patch', roomId: Number(d.room) }); break;
      case 'upgrade': st.dispatch({ type: 'upgrade', roomId: Number(d.room) }); break;
      case 'demolish': {
        const id = Number(d.room);
        if (this.confirmDemolish !== id) { this.confirmDemolish = id; this.renderPanel(false); break; }
        if (st.dispatch({ type: 'demolish', roomId: id })) this.close();
        break;
      }
      case 'launch':
        if (st.dispatch({ type: 'launchMission', kind: d.kind!, crewIds: this.shipCrew })) this.shipCrew = [];
        break;
      case 'ship-crew': {
        const id = Number(d.crew);
        if (this.shipCrew.includes(id)) this.shipCrew = this.shipCrew.filter((x) => x !== id);
        else if (this.shipCrew.length < MAX_MISSION_CREW) this.shipCrew = [...this.shipCrew, id];
        else this.toast(`The ship holds ${MAX_MISSION_CREW} crew.`);
        this.renderPanel(false);
        break;
      }
      case 'logtab': this.panel = { kind: 'log', tab: d.tab as 'events' }; this.renderPanel(true); break;
      case 'quiz-start': {
        const q = randomQuestion();
        if (q) this.quiz = { q, picked: null };
        this.renderPanel(false);
        break;
      }
      case 'quiz-answer': {
        if (!this.quiz || this.quiz.picked) break;
        this.quiz.picked = d.answer ?? '';
        st.dispatch({ type: 'quizAnswer', correct: this.quiz.picked === this.quiz.q.right });
        this.renderPanel(false);
        break;
      }
      case 'quiz-done': this.quiz = null; this.renderPanel(false); break;
      case 'fact-close': $('fact-card').hidden = true; break;
      case 'rename': st.dispatch({ type: 'rename', name: ($('rename') as HTMLInputElement).value }); break;
      case 'fit': this.scene.fitCamera(); this.close(); break;
      case 'pod-accept':
        if (st.dispatch({ type: 'acceptPod', podId: Number(d.pod) }) && this.store.state.pods.length === 0) this.close();
        break;
      case 'pod-pass':
        if (st.dispatch({ type: 'passPod', podId: Number(d.pod) }) && this.store.state.pods.length === 0) this.close();
        break;
      case 'mute': setMuted(!isMuted()); this.renderPanel(false); break;
      case 'new-game':
        if (!this.confirmNewGame) { this.confirmNewGame = true; this.renderPanel(false); break; }
        st.newSoloGame(); this.scene.fitCamera(); this.close();
        break;
      case 'coop-host':
        this.menuMsg = 'Sharing…';
        this.renderPanel(false);
        st.hostCoop().then(() => { this.menuMsg = ''; this.renderPanel(false); })
          .catch((err) => { this.menuMsg = `Could not share: ${err?.message ?? err}`; this.renderPanel(false); });
        break;
      case 'coop-join': {
        const code = ($('join-code') as HTMLInputElement).value;
        this.menuMsg = 'Joining…';
        this.renderPanel(false);
        st.joinCoop(code).then(() => { this.menuMsg = ''; this.scene.fitCamera(); this.renderPanel(false); })
          .catch((err) => { this.menuMsg = `Could not join: ${err?.message ?? err}`; this.renderPanel(false); });
        break;
      }
      case 'coop-leave': st.leaveCoop(); this.renderPanel(false); break;
      case 'upd-check': this.updater.check(); break;
      case 'upd-install': this.updater.install(); break;
    }
  }

  /** The crew dropdown in the Crew panel. */
  bindSelects() {
    document.body.addEventListener('change', (e) => {
      const el = e.target as HTMLSelectElement;
      if (el.dataset.act !== 'assign-select') return;
      this.store.dispatch({ type: 'assign', crewId: Number(el.dataset.crew), roomId: el.value === 'rest' ? null : Number(el.value) });
      el.blur();
    });
  }
}
