/**
 * ui.ts — the menus, buttons and pop-ups on top of the station.
 *
 * Built with plain HTML (not Phaser) because text, lists and buttons are much
 * easier to make readable on a phone this way.
 *
 * Panels: build, crew (roster + gear locker), crewDetail (tap any crew member),
 * ship, log, menu, pods, and room (tap any room).
 */
import {
  BREACH_SPREAD, BUILD_ORDER, DATA_PER_FACT, availableMedics, breachCrew, choiceOdds, isFit, medicFor, missionEventById, treatSeconds, GEAR_CATALOG, GEAR_ORDER, GOALS, HARVEST_COLLECT_BONUS,
  MAX_LEVEL, MAX_MISSION_CREW, MISSIONS, NEIGHBOR_BONUS, PART_INFO, PART_ORDER, PATCH_COST,
  QUIZ_COOLDOWN_SECONDS, QUIZ_REWARD_SCRAP, RARITY_INFO, RESOURCE_INFO, ROOM_TYPES,
  SKILL_INFO, beds, caps, cargoMultiplier, crewById, crewDefense, crewFightDamage,
  crewInRoom, crewMaxHp, crewRepairRate, defendersIn, effectiveSkill, equippedBlueprints, guards,
  missionDanger, missionFuel, pilotMultiplier, rates, roomById, sameTypeNeighbors, slotsFor,
  upgradeCost, workerOutput, xpForNextLevel,
} from '../sim';
import type { CrewMember, GearSlot, LogEntry, PartId, Room, RoomTypeId, SkillId, StationState } from '../sim';
import type { StationStore } from '../sync/store';
import { LAB_FACTS, factFor, randomQuestion, type QuizQuestion } from '../content/learning';
import { crewPortraitUrl } from '../game/art';
import type { StationScene } from '../game/StationScene';
import type { Updater } from '../updates/updater';
import { isMuted, play, setMuted, unlockAudio } from './sfx';
import { Reporter } from './reporter';

type Panel =
  | { kind: 'build' }
  | { kind: 'crew'; tab: 'roster' | 'locker' }
  | { kind: 'crewDetail'; crewId: number }
  | { kind: 'ship' }
  | { kind: 'menu' }
  | { kind: 'log'; tab: 'events' | 'memorial' | 'facts' | 'quiz' }
  | { kind: 'room'; roomId: number }
  | { kind: 'pods' };

/** Escapes text before putting it into HTML (names come from other players). */
const esc = (v: unknown) =>
  String(v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
const fmt = (n: number) => (n >= 10 ? Math.floor(n).toString() : (Math.floor(n * 10) / 10).toString());
/** Seconds as 2:05. */
const clock = (sec: number) => `${Math.floor(sec / 60)}:${String(Math.floor(sec % 60)).padStart(2, '0')}`;
const hex = (n: number) => `#${n.toString(16).padStart(6, '0')}`;
/** Trivia pop-ups are switched off for now (Ryan: not helpful yet). Facts still collect in Log > Space facts. */
const SHOW_FACT_POPUPS = false;
const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

/** Log entries shown in red. */
const SERIOUS = ['critical', 'death', 'shortage', 'breach-warning', 'mission-bad', 'boarding-left'];

export class GameUI {
  private panel: Panel | null = null;
  private quiz: { q: QuizQuestion; picked: string | null } | null = null;
  private pendingBuild: RoomTypeId | null = null;
  private confirmDemolish = 0;
  private confirmNewGame = false;
  /** Crew picked in the Ship panel. */
  private shipCrew: number[] = [];
  private menuMsg = '';
  private crisisHtml = '';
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

  openCrew(crewId: number) {
    if (this.pendingBuild) return;
    this.open({ kind: 'crewDetail', crewId });
  }

  openShip() {
    if (this.pendingBuild) return;
    this.open({ kind: 'ship' });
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

  private openMenu() {
    if (this.panel?.kind === 'menu') return;
    const what = this.panel
      ? this.panel.kind === 'room'
        ? `Room panel: ${ROOM_TYPES[this.store.state.rooms.find((r) => r.id === (this.panel as { roomId: number }).roomId)?.type ?? 'command'].label}`
        : `${this.panel.kind} panel`
      : this.pendingBuild ? `building a ${ROOM_TYPES[this.pendingBuild].label}` : 'station view (nothing open)';
    document.querySelector('#dock button[data-panel="menu"]')?.classList.add('active');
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
    const activeKind = this.panel?.kind === 'crewDetail' ? 'crew' : this.panel?.kind;
    for (const b of document.querySelectorAll<HTMLButtonElement>('#dock button')) {
      b.classList.toggle('active', activeKind === b.dataset.panel);
    }
  }

  /** Called every time the station changes (about once a second). */
  private refresh() {
    this.renderHud();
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
      case 'crew': title = `Crew & Gear (${s.crew.length}/${beds(s)} beds)`; html = this.crewPanel(s, this.panel.tab); break;
      case 'crewDetail': {
        const c = crewById(s, this.panel.crewId);
        if (!c) return this.close();
        title = `${c.name} · Lv ${c.level}`;
        html = this.crewDetailPanel(s, c);
        break;
      }
      case 'ship': title = 'Ship missions'; html = this.shipPanel(s); break;
      case 'log': title = 'Station Log'; html = this.logPanel(s); break;
      case 'menu': title = 'Menu'; html = this.menuPanel(s); break;
      case 'pods': title = 'Escape pods'; html = this.podsPanel(s); break;
      case 'room': {
        const room = roomById(s, this.panel.roomId);
        if (!room) return this.close();
        const wTag = (room.width ?? 1) > 1 ? ` · ${room.width}× Wide` : '';
        title = `${ROOM_TYPES[room.type].icon} ${ROOM_TYPES[room.type].label}${wTag}${room.level > 1 ? ` · Lv ${room.level}` : ''}`;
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
    const moodEmoji = s.morale >= 80 ? '😄' : s.morale >= 55 ? '🙂' : '😟';
    $('crew-count').innerHTML = `👩‍🚀 ${s.crew.length}/${beds(s)} <span class="morale-pill" title="Station morale gives a work speed bonus">${moodEmoji} ${Math.round(s.morale)}%</span>`;
    const badge = $('sync-badge');
    const st = this.store.syncStatus;
    badge.className = st;
    badge.textContent =
      st === 'solo' ? 'Solo' : st === 'online' ? `Co-op ${this.store.session.mode === 'coop' ? this.store.session.code : ''}` :
      st === 'connecting' ? 'Connecting…' : st === 'offline' ? 'Offline' : 'Sync problem';
    const gauges = (['power', 'oxygen', 'water', 'food'] as const).map((id) => {
      const info = RESOURCE_INFO[id];
      const v = s.resources[id];
      const cap = c[id];
      const rate = r[id];
      const pct = Math.min(100, (v / Math.max(1, cap)) * 100);
      const low = pct < 20;
      const barCol = low ? '#ff5c5c' : pct < 45 ? '#facc15' : '#4ade80';
      const rateTxt = Math.abs(rate) < 0.005 ? '' : `<span class="rate ${rate < 0 ? 'neg' : ''}">${rate > 0 ? '+' : ''}${Math.abs(rate) >= 1 ? rate.toFixed(1) : rate.toFixed(2)}</span>`;
      return `<div class="gauge ${low ? 'low' : ''}" title="${info.label}: ${fmt(v)}/${fmt(cap)}">
        <div class="gauge-top"><span>${info.icon} <b>${fmt(v)}</b></span>${rateTxt}</div>
        <div class="gauge-track"><div class="gauge-fill" style="width:${pct}%;--gc:${barCol}"></div><div class="gauge-tick"></div></div>
      </div>`;
    }).join('');
    const counters = (['scrap', 'fuel', 'data'] as const).map((id) => {
      const info = RESOURCE_INFO[id];
      const v = s.resources[id];
      return `<div class="res-pill" title="${info.label}">${info.icon} <b>${fmt(v)}</b></div>`;
    }).join('');
    $('resources').innerHTML = `<div class="res-gauges">${gauges}</div><div class="res-counters">${counters}</div>`;
    const g = GOALS[s.goal];
    const reward = g ? Object.entries(g.reward).map(([id, a]) => `+${a} ${RESOURCE_INFO[id as keyof typeof RESOURCE_INFO].icon}`).join(' ') : '';
    $('goal').innerHTML = g ? `🎯 <b>Goal ${s.goal + 1}:</b> ${esc(g.text)} <span class="muted">(${reward})</span>` : '🎯 All goals done! Keep building and crafting legendary gear.';
    const podBtn = $('pod-alert');
    podBtn.hidden = s.pods.length === 0;
    podBtn.textContent = s.pods.length === 1 ? '🛟 Escape pod outside! Tap to see who' : `🛟 ${s.pods.length} escape pods outside! Tap to see`;
    this.renderCrisis(s);
    const crewAlert = s.crew.some((cm) => cm.critical !== null || cm.health < 50 || cm.pendingLevelUps > 0);
    document.querySelector('#dock [data-panel=ship]')?.classList.toggle('alert', !!s.mission?.event);
    document.querySelector('#dock [data-panel=crew]')?.classList.toggle('alert', crewAlert);
  }

  /** Red strips under the goal for things that can't wait: someone dying, or the ship asking for orders. */
  private renderCrisis(s: StationState) {
    const rows: string[] = [];
    for (const c of s.crew) {
      if (c.critical === null) continue;
      const medic = medicFor(s, c.id);
      rows.push(medic
        ? `<button class="crisis calm" data-act="open-crew" data-crew="${c.id}">${esc(medic.name)} is treating ${esc(c.name)}: ${c.treatLeft}s</button>`
        : `<button class="crisis" data-act="open-crew" data-crew="${c.id}"><b>${esc(c.name)} is dying.</b> ${clock(c.critical)} left. Tap to treat.</button>`);
    }
    if (rows.length > 2) rows.splice(2, rows.length - 2, `<button class="crisis" data-act="open-roster">${s.crew.filter((c) => c.critical !== null).length - 2} more in critical condition</button>`);
    if (s.mission?.event) rows.push(`<button class="crisis calm" data-act="open-ship"><b>The ship needs an answer.</b> ${clock(s.mission.event.wait)} left.</button>`);
    const html = rows.join('');
    if (html !== this.crisisHtml) { this.crisisHtml = html; $('crisis').innerHTML = html; }
    $('toasts').style.top = `${$('hud').getBoundingClientRect().bottom + 6}px`; // pop-ups never cover the strips
  }

  /** Condition of someone who is hurt, with the button to treat them. */
  private conditionHtml(s: StationState, c: CrewMember): string {
    if (c.critical !== null) {
      const medic = medicFor(s, c.id);
      if (medic) return `<div class="box warn"><b>Critical condition</b><div>${esc(medic.name)} is treating them. ${c.treatLeft} seconds to go.</div></div>`;
      const medics = availableMedics(s, c.id).slice(0, 3);
      return `<div class="box warn"><b>Critical condition: ${clock(c.critical)} left</b>
        <div class="muted">A crewmate has to stop work to treat them. Science makes it quicker.</div>
        ${medics.map((m) => `<button class="btn primary treat" data-act="treat" data-crew="${c.id}" data-medic="${m.id}">Send ${esc(m.name)} (SCI ${effectiveSkill(m, 'sci')}, ${treatSeconds(effectiveSkill(m, 'sci'))}s)</button>`).join('')
          || '<div>Nobody is free to help. Someone has to finish what they are doing, or come home.</div>'}</div>`;
    }
    if (c.treating !== null) return `<div class="box">Treating ${esc(crewById(s, c.treating)?.name ?? 'someone')}.</div>`;
    if (c.injury > 0) return `<div class="box">Injured. Works at half speed and can't fly for ${clock(c.roomId === null ? Math.ceil(c.injury / 2) : c.injury)}. ${c.roomId === null ? 'Resting, so healing twice as fast.' : 'Rest them to heal twice as fast.'}</div>`;
    return '';
  }

  // ------------------------------------------------------------------ build

  private buildPanel(s: StationState) {
    return `<p class="muted">Rooms must touch another room. Matching rooms side-by-side visually merge and gain +20% output! You have <b>${Math.floor(s.resources.scrap)}</b> 🔩 scrap.</p>` +
      BUILD_ORDER.map((type) => {
        const d = ROOM_TYPES[type];
        const can = s.resources.scrap >= d.cost;
        const thumb = `<img class="room-thumb" style="--rc:${hex(d.color)}" src="./art/rooms/${type}.jpg" alt="${esc(d.label)}" onerror="this.style.display='none'" />`;
        return `<div class="row">${thumb}
          <div class="grow"><b>${d.icon} ${d.label}</b><div class="muted">${esc(d.blurb)}</div></div>
          <button class="btn ${can ? 'primary' : ''}" data-act="build" data-type="${type}" ${can ? '' : 'disabled'}>${d.cost} 🔩</button></div>`;
      }).join('');
  }

  // ------------------------------------------------------------------ Nano Banana portrait helper

  private crewAvatarHtml(c: CrewMember, small = false): string {
    return `<img class="${small ? 'avatar-sm' : 'avatar'}" src="${crewPortraitUrl(c)}" alt="${esc(c.name)}" />`;
  }

  // ------------------------------------------------------------------ crew & gear locker

  private crewPanel(s: StationState, tab: 'roster' | 'locker') {
    const tabs = `<div class="tabs">
      <button class="btn small ${tab === 'roster' ? 'on' : ''}" data-act="crewtab" data-tab="roster">👩‍🚀 Crew (${s.crew.length})</button>
      <button class="btn small ${tab === 'locker' ? 'on' : ''}" data-act="crewtab" data-tab="locker">🎒 Gear Locker (${s.inventory.length})</button>
    </div>`;

    if (tab === 'locker') {
      const partsHtml = `<div class="parts-bar">${PART_ORDER.map((p) =>
        `<span class="part-chip">${PART_INFO[p].icon} ${PART_INFO[p].label}: <b>${s.parts[p] ?? 0}</b></span>`
      ).join('')}</div>`;
      const availCrew = s.crew.filter((c) => !c.away);
      const invHtml = s.inventory.length === 0
        ? '<div class="box muted">Your Locker is empty. Build a <b>🛠 Workshop</b> to craft tools, energy weapons, and suits!</div>'
        : s.inventory.map((item) => {
            const bp = GEAR_CATALOG[item.kind];
            if (!bp) return '';
            const rar = RARITY_INFO[bp.rarity];
            const crewOpts = availCrew.map((c) => `<option value="${c.id}">${esc(c.name.split(' ')[0])} (Lv${c.level})</option>`).join('');
            return `<div class="gear-card" style="--rc:${rar.color}">
              <div class="g-icon">${bp.icon}</div>
              <div class="grow">
                <b>${esc(bp.label)}</b> <span class="rarity-tag">${rar.label} ${bp.slot}</span>
                <div class="muted">${esc(bp.blurb)}</div>
              </div>
              ${availCrew.length ? `<div style="display:flex;flex-direction:column;gap:4px">
                <select id="eq-who-${item.id}" style="min-height:32px;font-size:13px;padding:3px 6px">${crewOpts}</select>
                <button class="btn small primary" data-act="locker-equip" data-gear="${item.id}">Equip</button>
              </div>` : ''}
            </div>`;
          }).join('');
      return tabs + partsHtml + invHtml;
    }

    const roomsForSelect = s.rooms.filter((r) => slotsFor(r) > 0);
    return tabs + `<p class="muted">Tap any crew member on the station (or tap <b>Gear</b> below) to equip tools, weapons & suits. Drag them to move rooms!</p>` +
      s.crew.map((c) => {
        const opts = [`<option value="rest" ${c.roomId === null ? 'selected' : ''}>Resting (Command Deck)</option>`]
          .concat(roomsForSelect.map((r) => {
            const full = crewInRoom(s, r.id).length >= slotsFor(r) && c.roomId !== r.id;
            const d = ROOM_TYPES[r.type];
            return `<option value="${r.id}" ${c.roomId === r.id ? 'selected' : ''} ${full ? 'disabled' : ''}>${d.icon} ${d.label}${d.skill ? ` (${SKILL_INFO[d.skill].short})` : ''}${full ? ' · full' : ''}</option>`;
          })).join('');
        return `<div class="row">${this.crewAvatarHtml(c, true)}<div class="grow">${this.crewLine(c)}
          <div style="display:flex;gap:6px;margin-top:6px;align-items:center">
            ${c.away ? '<div class="muted" style="flex:1">🚀 Away on the ship</div>' : c.critical !== null || c.treating !== null ? '<div class="muted" style="flex:1">Can&#39;t be moved right now.</div>' : `<select style="flex:1" data-act="assign-select" data-crew="${c.id}">${opts}</select>`}
            ${c.pendingLevelUps > 0 && c.critical === null ? `<button class="btn small glow-gold" data-act="levelup" data-crew="${c.id}">▲ Lv Up!</button>` : ''}
            <button class="btn small" data-act="open-crew" data-crew="${c.id}">🎒 Gear</button>
          </div></div></div>`;
      }).join('');
  }

  private crewLine(c: CrewMember, highlight?: SkillId | null) {
    const best = (Object.keys(c.skills) as SkillId[]).reduce((a, b) => (effectiveSkill(c, b) > effectiveSkill(c, a) ? b : a));
    const skills = (Object.keys(SKILL_INFO) as SkillId[]).map((k) => {
      const eff = effectiveSkill(c, k);
      const bonus = eff - c.skills[k];
      return `<span class="${k === (highlight ?? best) ? 'best' : ''}">${SKILL_INFO[k].short} <b>${eff}</b>${bonus > 0 ? `<small style="color:var(--good)">(+${bonus})</small>` : ''}</span>`;
    }).join('');
    const maxHp = crewMaxHp(c);
    const hp = Math.round(c.health);
    const pct = Math.min(100, Math.round((hp / maxHp) * 100));
    const gearIcons = [c.gear.tool, c.gear.weapon, c.gear.suit]
      .filter((x): x is NonNullable<typeof x> => !!x && !!GEAR_CATALOG[x.kind])
      .map((x) => GEAR_CATALOG[x.kind].icon)
      .join(' ');
    return `<b style="color:${hex(c.color)}">●</b> <b>${esc(c.name)}</b><span class="lvl-chip">Lv ${c.level}</span>${gearIcons ? `<span class="gear-badges">${gearIcons}</span>` : ''}
      ${c.critical !== null ? `<span style="color:var(--bad)"> · critical, ${clock(c.critical)}</span>` : c.treating !== null ? '<span class="muted"> · treating someone</span>' : c.injury > 0 ? '<span class="muted"> · injured</span>' : ''}
      <div class="skills">${skills}</div>
      <div class="health" title="Health ${hp}/${maxHp}"><i style="width:${pct}%;${pct < 40 ? 'background:var(--bad)' : ''}"></i></div>`;
  }

  // ------------------------------------------------------------------ crew detail & gear inspector

  private crewDetailPanel(s: StationState, c: CrewMember) {
    const maxHp = crewMaxHp(c);
    const hp = Math.round(c.health);
    const needXp = xpForNextLevel(c.level + c.pendingLevelUps);
    const xpPct = Math.min(100, Math.round((c.xp / needXp) * 100));
    const roomsForSelect = s.rooms.filter((r) => slotsFor(r) > 0);
    const opts = [`<option value="rest" ${c.roomId === null ? 'selected' : ''}>Resting (Command Deck)</option>`]
      .concat(roomsForSelect.map((r) => {
        const full = crewInRoom(s, r.id).length >= slotsFor(r) && c.roomId !== r.id;
        const d = ROOM_TYPES[r.type];
        return `<option value="${r.id}" ${c.roomId === r.id ? 'selected' : ''} ${full ? 'disabled' : ''}>${d.icon} ${d.label}${d.skill ? ` (${SKILL_INFO[d.skill].short})` : ''}${full ? ' · full' : ''}</option>`;
      })).join('');

    let html = `<div class="crew-head">${this.crewAvatarHtml(c)}
      <div class="grow">
        <div><b>${esc(c.name)}</b> <span class="lvl-chip">Level ${c.level}</span></div>
        <div class="muted">HP ${hp}/${maxHp} · Combat ${crewFightDamage(c).toFixed(1)}/s · Repair ${crewRepairRate(c).toFixed(1)}/s${crewDefense(c) > 0 ? ` · Armor ${Math.round(crewDefense(c) * 100)}%` : ''}</div>
        <div class="xp-bar"><i style="width:${xpPct}%"></i></div>
        <div class="muted" style="font-size:11px">XP ${Math.floor(c.xp)} / ${needXp}</div>
      </div></div>`;

    html += this.conditionHtml(s, c);

    if (c.pendingLevelUps > 0 && c.critical === null) {
      html += `<p><button class="btn glow-gold" style="width:100%" data-act="levelup" data-crew="${c.id}">★ LEVEL UP TO LV ${c.level + c.pendingLevelUps}! (Full Heal + Scrap Bonus)</button></p>`;
    }

    html += `<div class="box">${this.crewLine(c)}
      ${c.away ? '<div class="muted" style="margin-top:6px">🚀 Away on a ship mission</div>' : c.critical !== null || c.treating !== null ? '' : `<div style="margin-top:8px"><select data-act="assign-select" data-crew="${c.id}">${opts}</select></div>`}</div>`;

    html += '<h3>Equipped Gear</h3><div class="slot-grid">';
    const slots: [GearSlot, string, string][] = [
      ['tool', '🔧', 'Tool'],
      ['weapon', '⚡', 'Weapon'],
      ['suit', '🦺', 'Suit'],
    ];
    for (const [slot, icon, label] of slots) {
      const eq = c.gear[slot];
      const bp = eq ? GEAR_CATALOG[eq.kind] : null;
      const matches = s.inventory.filter((g) => GEAR_CATALOG[g.kind]?.slot === slot);
      if (bp) {
        const rar = RARITY_INFO[bp.rarity];
        html += `<div class="gear-card" style="--rc:${rar.color}">
          <div class="g-icon">${bp.icon}</div>
          <div class="grow"><b>${esc(bp.label)}</b> <span class="rarity-tag">${rar.label}</span>
            <div class="muted">${esc(bp.blurb)}</div></div>
          <button class="btn small" data-act="unequip" data-crew="${c.id}" data-slot="${slot}" ${c.away ? 'disabled' : ''}>Remove</button>
        </div>`;
      } else {
        html += `<div class="gear-card" style="--rc:#475569">
          <div class="g-icon">${icon}</div>
          <div class="grow"><b>Empty ${label} Slot</b><div class="muted">${matches.length ? 'Pick one from Locker below.' : 'Craft one in a Workshop!'}</div></div>
        </div>`;
      }
      if (matches.length && !c.away) {
        html += `<div style="display:flex;gap:6px;flex-wrap:wrap;margin:-2px 0 6px 8px">${matches.map((m) => {
          const mbp = GEAR_CATALOG[m.kind];
          return `<button class="btn small primary" data-act="equip" data-crew="${c.id}" data-gear="${m.id}">Equip ${mbp.icon} ${esc(mbp.label)}</button>`;
        }).join('')}</div>`;
      }
    }
    html += '</div>';
    return html;
  }

  // ------------------------------------------------------------------ room (including Workshop & Overdrive!)

  private roomPanel(s: StationState, room: Room) {
    const d = ROOM_TYPES[room.type];
    const workers = crewInRoom(s, room.id);
    const slots = slotsFor(room);
    let html = '';

    // Ready-to-collect banner right at the top
    if (room.type === 'workshop' && room.craft && room.craft.remaining <= 0) {
      const bp = GEAR_CATALOG[room.craft.kind];
      html += `<div class="box"><button class="btn glow-cyan" style="width:100%" data-act="collect-room" data-room="${room.id}">✨ Claim ${bp?.icon ?? '🛠'} ${esc(bp?.label ?? 'Gear')}!</button></div>`;
    } else if (d.makes && room.harvestReady && !room.breach) {
      const amt = Math.max(1, Math.round(room.harvest * HARVEST_COLLECT_BONUS));
      html += `<div class="box"><button class="btn glow-gold" style="width:100%" data-act="collect-room" data-room="${room.id}">${RESOURCE_INFO[d.makes].icon} Collect +${amt} ${RESOURCE_INFO[d.makes].label} (+XP!)</button></div>`;
    }

    if (room.breach) {
      const p = Math.round((1 - room.breach.hp / room.breach.maxHp) * 100);
      html += `<div class="box warn"><b>⚠ Hull breach!</b> Air is leaking out and this room has stopped working.
        <div class="meter"><i style="width:${p}%;background:var(--good)"></i></div>
        <div class="muted">${breachCrew(s, room).length ? `Crew are fixing it (${p}%). Engineers with tools fix fastest.` : slots ? 'Put crew in this room to fix it, or patch it now.' : 'Nobody works here. Crew resting in the Command Deck will fix it, or patch it now.'}</div>
        ${breachCrew(s, room).length ? '' : `<div>Ignored, it tears into the next room in ${clock(Math.max(0, BREACH_SPREAD - (room.breach.ignored ?? 0)))}.</div>`}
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
        Send armed crew here. The one in front takes the worst of it, so pull anyone who is badly hurt out of the room. Left alone, they rob each room and may tear the hull on the way out.</div></div>`;
    }
    html += `<p class="muted">${esc(d.blurb)}</p>`;

    if (d.makes) {
      const nb = sameTypeNeighbors(s, room);
      const out = workerOutput(room, workers, nb, s.morale);
      const info = RESOURCE_INFO[d.makes];
      const noPower = d.power > 0 && s.resources.power <= 0 && workers.length > 0;
      const riskPct = Math.round(room.rushRisk * 100);
      const canRush = !room.breach && s.boarders?.roomId !== room.id && workers.some(isFit) && !noPower;
      const w = room.width ?? 1;
      const mergeNote = w >= 3
        ? `<div style="color:var(--good)">🏛 Grand 3× Merged Chamber (+30% speed & massive harvest!)</div>`
        : w === 2
          ? `<div style="color:var(--good)">🔗 2× Merged Chamber (+15% speed! Build one more next door for a 3× Grand Chamber.)</div>`
          : '<div class="muted">Tip: build an identical room right next to this one to merge into a 2× or 3× wide chamber!</div>';
      html += `<div class="box">Makes <b>${out.toFixed(2)}</b> ${info.icon} ${info.label}/s${d.skill ? ` · best skill: <b>${SKILL_INFO[d.skill].label}</b>` : ''}
        ${mergeNote}
        ${nb ? `<div style="color:var(--good)">🔗 Bonus link with ${nb} matching room${nb > 1 ? 's' : ''} above/below: +${Math.round(nb * NEIGHBOR_BONUS * 100)}%</div>` : ''}
        ${noPower ? '<div style="color:var(--bad)">⚡ No power! Build or staff a Solar Array.</div>' : ''}
        <div class="overdrive-row">
          <span class="muted">Instant burst + XP (risk cools down over time)</span>
          <button class="btn small ${canRush ? 'primary' : ''}" data-act="overdrive" data-room="${room.id}" ${canRush ? '' : 'disabled'}>⚡ Overdrive (${riskPct}% risk)</button>
        </div></div>`;
    }

    // Workshop crafting catalog!
    if (room.type === 'workshop') {
      html += this.workshopSection(s, room);
    }

    if (room.type === 'command') {
      const resting = s.crew.filter((c) => c.roomId === null && !c.away);
      html += `<h3>Resting crew (${resting.length})</h3>` + (resting.map((c) =>
        `<div class="row"><div class="grow">${this.crewLine(c)}</div>
          <button class="btn small" data-act="open-crew" data-crew="${c.id}">🎒 Gear</button></div>`).join('') || '<p class="muted">Everyone is working!</p>');
      html += `<p class="muted">The Command Deck sleeps 6. Build Crew Quarters for more beds, so survivors can join.</p>`;
      return html;
    }

    if (slots > 0) {
      html += `<h3>Working here (${workers.length}/${slots})</h3>`;
      html += workers.map((c) => `<div class="row"><div class="grow">${this.crewLine(c, d.skill)}</div>
        <button class="btn small" data-act="open-crew" data-crew="${c.id}">🎒</button>
        <button class="btn small" data-act="assign" data-crew="${c.id}" data-room="rest">Rest</button></div>`).join('') || '<p class="muted">Nobody yet — drag a crew member in or tap Add below.</p>';
      if (workers.length < slots) {
        const others = s.crew.filter((c) => c.roomId !== room.id && isFit(c))
          .sort((a, b) => (d.skill ? effectiveSkill(b, d.skill) - effectiveSkill(a, d.skill) : 0));
        html += `<h3 style="margin-top:10px">Add crew</h3>` + others.map((c) => {
          const where = c.roomId === null ? 'Resting' : ROOM_TYPES[roomById(s, c.roomId)!.type].label;
          return `<div class="row"><div class="grow">${this.crewLine(c, d.skill)}<div class="muted">Now: ${where}</div></div>
          <button class="btn small primary" data-act="assign" data-crew="${c.id}" data-room="${room.id}">Add</button></div>`;
        }).join('');
      }
    }

    if (d.buildable) {
      html += '<div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:12px">';
      if (room.type !== 'lift') {
        if (room.level < MAX_LEVEL) {
          const cost = upgradeCost(d.cost, room.level, room.width ?? 1);
          html += `<button class="btn primary" data-act="upgrade" data-room="${room.id}" ${s.resources.scrap < cost ? 'disabled' : ''}>Upgrade to Lv ${room.level + 1} (${cost} 🔩)</button>`;
        } else html += '<span class="muted">Max level ★★★</span>';
      }
      html += `<button class="btn danger" data-act="demolish" data-room="${room.id}">${this.confirmDemolish === room.id ? 'Tap again to remove' : 'Remove'}</button></div>`;
    }
    return html;
  }

  private workshopSection(s: StationState, room: Room): string {
    let html = `<div class="parts-bar">
      <span class="part-chip">🔩 Scrap: <b>${Math.floor(s.resources.scrap)}</b></span>` +
      PART_ORDER.map((p) => `<span class="part-chip">${PART_INFO[p].icon} ${PART_INFO[p].label}: <b>${s.parts[p] ?? 0}</b></span>`).join('') +
      '</div>';

    if (room.craft) {
      const bp = GEAR_CATALOG[room.craft.kind];
      const pct = Math.min(100, Math.round((1 - room.craft.remaining / Math.max(1, room.craft.duration)) * 100));
      const workers = crewInRoom(s, room.id).filter((c) => c.health > 0);
      html += `<div class="box"><b>🛠 Crafting: ${bp?.icon ?? ''} ${esc(bp?.label ?? room.craft.kind)}</b>
        <div class="meter"><i style="width:${pct}%;background:#2dd4bf"></i></div>
        <div class="muted">${room.craft.remaining <= 0 ? 'Finished! Tap Claim above or tap the glowing Workshop.' : workers.length ? `About ${Math.ceil(room.craft.remaining)}s left (engineers craft faster).` : 'Paused — put crew in the Workshop to build it!'}</div>
        ${room.craft.remaining > 0 ? `<p><button class="btn small danger" data-act="cancel-craft" data-room="${room.id}">Cancel & Refund</button></p>` : ''}
      </div>`;
      return html;
    }

    html += `<h3 style="margin-top:8px">Blueprints (Workshop Lv ${room.level})</h3>`;
    html += GEAR_ORDER.map((kind) => {
      const bp = GEAR_CATALOG[kind];
      const rar = RARITY_INFO[bp.rarity];
      const locked = room.level < bp.workshopLevel;
      const hasScrap = s.resources.scrap >= bp.scrap;
      const hasParts = Object.entries(bp.parts).every(([pid, need]) => (s.parts[pid as PartId] ?? 0) >= (need ?? 0));
      const can = !locked && hasScrap && hasParts && !room.breach;
      const costStr = [
        `${bp.scrap} 🔩`,
        ...Object.entries(bp.parts).map(([pid, n]) => `${n} ${PART_INFO[pid as PartId].icon}`),
      ].join(' · ');
      return `<div class="gear-card" style="--rc:${rar.color};${locked ? 'opacity:0.6' : ''}">
        <div class="g-icon">${bp.icon}</div>
        <div class="grow">
          <b>${esc(bp.label)}</b> <span class="rarity-tag">${rar.label} ${bp.slot}</span>
          <div class="muted">${esc(bp.blurb)}</div>
          <div class="muted">${locked ? `🔒 Needs Workshop Lv ${bp.workshopLevel}` : `Cost: ${costStr}`}</div>
        </div>
        <button class="btn small ${can ? 'primary' : ''}" data-act="start-craft" data-room="${room.id}" data-gear="${bp.kind}" ${can ? '' : 'disabled'}>Craft</button>
      </div>`;
    }).join('');
    return html;
  }

  // ------------------------------------------------------------------ escape pods

  private podsPanel(s: StationState) {
    if (s.pods.length === 0) return '<p class="muted">No pods right now. They drift by now and then, more often while your crew is small.</p>';
    const free = beds(s) - s.crew.length;
    let html = `<p class="muted">Survivors are drifting by in escape pods. Take them aboard, or let them drift on. Free bunks: <b>${Math.max(0, free)}</b>.${free <= 0 ? ' Build Crew Quarters to make room.' : ''}</p>`;
    html += s.pods.map((p) => {
      const loot = [
        ...Object.entries(p.loot).map(([r, a]) => `${a} ${RESOURCE_INFO[r as keyof typeof RESOURCE_INFO].icon}`),
        ...Object.entries(p.parts ?? {}).map(([pid, a]) => `${a} ${PART_INFO[pid as PartId].icon}`),
      ].join(', ');
      return `<div class="box"><div class="crew-head">${this.crewAvatarHtml(p.survivor)}<div class="grow">${this.crewLine(p.survivor)}</div></div>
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
      const ev = m.event ? missionEventById(m.event.id) : undefined;
      const ask = ev ? `<div class="box warn"><p style="margin-top:0">${esc(ev.text)}</p>
        ${ev.choices.map((ch, i) => {
          const odds = Math.round(choiceOdds(s, m, ch) * 100);
          return `<button class="btn choice" data-act="mission-choice" data-event="${ev.id}" data-choice="${i}"><b>${esc(ch.label)}</b>
            <span class="muted">${odds >= 100 ? 'No risk' : `${odds}% chance${ch.skill ? ` · ${SKILL_INFO[ch.skill].label} helps` : ''}`}</span></button>`;
        }).join('')}
        <div class="muted">With no answer in ${clock(m.event!.wait)}, they will choose the careful option.</div></div>` : '';
      const team = m.crewIds.map((id) => crewById(s, id)).filter((c): c is CrewMember => !!c);
      return ask + `<div class="box"><b>${esc(names)}</b> ${m.crewIds.length > 1 ? 'are' : 'is'} flying to the <b>${esc(def?.label ?? m.kind)}</b>.
        <div class="meter"><i style="width:${p}%"></i></div><div class="muted">${ev ? 'Waiting for your answer.' : `Back in ${clock(m.remaining)}.`} Health: ${team.map((c) => `${esc(c.name.split(' ')[0])} ${Math.round(c.health)}`).join(', ')}.</div></div>` +
        (m.journal.length ? `<h3>So far</h3>${m.journal.map((l) => `<div class="fact">${esc(l)}</div>`).join('')}` : '');
    }
    const avail = s.crew.filter((c) => isFit(c) && c.injury === 0).sort((a, b) => effectiveSkill(b, 'pil') - effectiveSkill(a, 'pil'));
    this.shipCrew = this.shipCrew.filter((id) => avail.some((c) => c.id === id));
    if (this.shipCrew.length === 0 && avail[0]) this.shipCrew = [avail[0].id];
    const team = avail.filter((c) => this.shipCrew.includes(c.id));
    const n = Math.max(1, team.length);
    const bestPil = Math.max(1, ...team.map((c) => effectiveSkill(c, 'pil')));
    let safetyBonus = 0;
    let lootBonus = 1;
    for (const c of team) {
      for (const bp of equippedBlueprints(c)) {
        safetyBonus += bp.missionSafety ?? 0;
        lootBonus += bp.missionLoot ?? 0;
      }
    }
    const mult = pilotMultiplier(bestPil) * cargoMultiplier(n) * lootBonus;
    let html = `<p class="muted">You have <b>${Math.floor(s.resources.fuel)}</b> 🛢 fuel. Missions bring back supplies and rare <b>Workshop parts</b> (💾 🔋 💎). The crew will radio for orders on the way, so keep an eye on the ship. Good pilots and weapons improve the odds.</p>
      <h3>1. Pick the crew (up to ${MAX_MISSION_CREW})</h3><div class="crewpick">` +
      avail.map((c) => {
        const on = this.shipCrew.includes(c.id);
        return `<button class="btn small ${on ? 'on' : ''}" data-act="ship-crew" data-crew="${c.id}">${on ? '✔ ' : ''}${esc(c.name.split(' ')[0])} · PIL ${effectiveSkill(c, 'pil')}</button>`;
      }).join('') + `</div>
      <div class="box">Crew of ${n}: fuel ×${(1 + 0.5 * (n - 1)).toFixed(1)}, cargo ×${(cargoMultiplier(n) * lootBonus).toFixed(2)}. Best pilot: PIL ${bestPil}${safetyBonus > 0 ? ` · Weapons -${Math.round(safetyBonus * 100)}% danger` : ''}.</div>
      <h3>2. Pick where to go</h3>`;
    html += Object.entries(MISSIONS).map(([kind, d]) => {
      const fuel = missionFuel(d.fuel, n);
      const can = s.resources.fuel >= fuel && team.length > 0;
      const loot = [
        ...Object.entries(d.loot).map(([r, [a, b]]) => `${Math.round(a * mult)}-${Math.round(b * mult)} ${RESOURCE_INFO[r as keyof typeof RESOURCE_INFO].icon}`),
        ...Object.entries(d.partLoot ?? {}).map(([pid, [a, b]]) => `${a}-${b} ${PART_INFO[pid as PartId].icon}`),
      ].join(', ');
      const risk = Math.round(missionDanger(d.danger, bestPil, safetyBonus) * 100);
      return `<div class="row"><div class="icon">🪐</div><div class="grow"><b>${d.label}</b> <span class="muted">· ${d.distanceKm} km · ${d.seconds}s</span>
        <div class="muted">${esc(d.blurb)}</div>
        <div class="muted">Brings back: ${loot}</div>
        <div class="muted" style="color:${risk >= 25 ? 'var(--bad)' : risk >= 10 ? 'var(--accent)' : 'var(--good)'}">Danger: ${risk >= 25 ? 'high' : risk >= 10 ? 'moderate' : 'low'} · ${d.events} decisions</div></div>
        <button class="btn ${can ? 'primary' : ''}" data-act="launch" data-kind="${kind}" ${can ? '' : 'disabled'}>${fuel} 🛢</button></div>`;
    }).join('');
    return html;
  }

  // ------------------------------------------------------------------ log, facts, quiz

  private logPanel(s: StationState) {
    const tab = (this.panel as { tab: string }).tab;
    const tabs = `<div class="tabs">${[['events', 'Events'], ['memorial', 'Memorial'], ['facts', 'Space facts'], ['quiz', 'Quiz']]
      .map(([k, l]) => `<button class="btn small ${tab === k ? 'on' : ''}" data-act="logtab" data-tab="${k}">${l}</button>`).join('')}</div>`;
    if (tab === 'events') {
      return tabs + s.log.slice().reverse().map((e) =>
        `<div class="fact"><span class="muted">${new Date(e.t).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}</span> ${esc(e.text)}</div>`).join('');
    }
    if (tab === 'memorial') {
      return tabs + (s.memorial.length === 0 ? '<p class="muted">Nobody has died on this station.</p>'
        : s.memorial.slice().reverse().map((m) => `<div class="fact"><b>${esc(m.name)}</b> <span class="muted">Level ${m.level}</span><br>Day ${Math.floor((m.t - s.createdAt) / 86_400_000) + 1}. Hurt ${esc(m.cause)}.</div>`).join(''));
    }
    if (tab === 'facts') {
      const n = Math.min(s.factsUnlocked, LAB_FACTS.length);
      const hasLab = s.rooms.some((r) => r.type === 'lab');
      const progress = Math.round((s.resources.data / DATA_PER_FACT) * 100);
      return tabs + `<p class="muted">${n} of ${LAB_FACTS.length} unlocked. ${n < LAB_FACTS.length ? (hasLab ? `Next fact: ${progress}% (Research Lab data).` : 'Build a Research Lab to unlock more.') : 'You found them all!'}</p>` +
        LAB_FACTS.slice(0, n).map((f, i) => `<div class="fact"><b>#${i + 1}</b> ${esc(f.text)}</div>`).join('');
    }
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
      <div class="muted"><p>Tap glowing rooms to collect bonus harvests and XP! Tap glowing golden crew members to level them up. Tap any crew member to equip tools, weapons & suits crafted in a <b>Workshop</b>. Drag crew between rooms, and tap the docked <b>Ship</b> to launch missions.</p>
      <p>A breach or a raid spreads if nobody deals with it. Anyone who drops to zero health has three minutes to be treated by a crewmate, or they die. Nothing bad happens while nobody is playing.</p></div>
      <h3>Station record</h3>
      <div class="muted">Harvests ${s.stats.harvestsCollected} · Gear crafted ${s.stats.itemsCrafted} · Level-ups ${s.stats.crewLevelUps} · Breaches sealed ${s.stats.breachesSealed} · Missions ${s.stats.missionsFlown} · Survivors ${s.stats.survivorsRescued} · Lost ${s.memorial.length}</div>
      <p><button class="btn" data-act="mute">${isMuted() ? '🔇 Sound is off' : '🔊 Sound is on'}</button>
      <button class="btn" data-act="fit">Re-centre the view</button>
      <button class="btn danger" data-act="new-game">${this.confirmNewGame ? 'Tap again: erase and restart' : 'New station'}</button></p>`;
  }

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
    const again = u.phase === 'checking' || u.phase === 'idle' ? '' : `<button class="btn small" data-act="upd-check">Check for updates</button>`;
    return `<h3>Game updates</h3><div class="box"><div class="muted">This phone has build ${u.currentBuild || '?'}.</div>${body}${again}</div>`;
  }

  // ------------------------------------------------------------------ pop-ups

  toast(msg: string, kind: '' | 'good' | 'breach' | 'goal-done' = '') {
    const el = document.createElement('div');
    el.className = `toast ${kind}`;
    el.textContent = msg;
    $('toasts').appendChild(el);
    setTimeout(() => el.remove(), 4000);
    while ($('toasts').children.length > 3) $('toasts').firstChild?.remove();
  }

  private announce(e: LogEntry) {
    if (e.tag === 'start' || e.tag === 'pod-gone' || e.tag === 'harvest' || e.tag === 'equip') return;
    const bad = e.tag === 'breach' || e.tag === 'boarding' || e.tag === 'boarding-move' || e.tag === 'incoming' || SERIOUS.includes(e.tag);
    const good = ['pod', 'pod-arrived', 'mission', 'sealed', 'repelled', 'welcome', 'rescue', 'levelup', 'level-ready', 'craft-ready', 'craft-done', 'overdrive', 'stabilised', 'recovered'].includes(e.tag);
    const sound: Record<string, Parameters<typeof play>[0]> = {
      breach: 'alarm', boarding: 'alarm', incoming: 'alarm', critical: 'alarm', death: 'alarm', shortage: 'alarm', 'breach-warning': 'alarm', 'mission-bad': 'alarm', 'mission-event': 'tap', stabilised: 'good', build: 'build', launch: 'launch',
      goal: 'goal', 'pod-arrived': 'tap', repelled: 'good', sealed: 'good', mission: 'good', pod: 'good', skill: 'good',
      'craft-ready': 'craft', 'craft-done': 'craft', 'level-ready': 'good', levelup: 'levelup', overdrive: 'overdrive',
    };
    if (sound[e.tag]) play(sound[e.tag]);
    if (e.tag === 'mission-event' || e.tag === 'treating') return; // the strip under the goal shows it
    this.toast(e.text, bad ? 'breach' : good ? 'good' : e.tag === 'goal' ? 'goal-done' : '');
    if ((e.tag === 'breach' || e.tag === 'boarding' || e.tag === 'incoming' || e.tag === 'critical' || e.tag === 'death') && navigator.vibrate) try { navigator.vibrate([120, 60, 120]); } catch { /* not allowed */ }
    if (!SHOW_FACT_POPUPS) return;
    if (e.tag === 'fact') {
      const f = LAB_FACTS[this.store.state.factsUnlocked - 1];
      if (f) this.showFact(f.text, 'New Station Log entry');
      return;
    }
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
      if (kind === 'log') this.open({ kind: 'log', tab: 'events' });
      else if (kind === 'crew') this.open({ kind: 'crew', tab: 'roster' });
      else this.open({ kind } as Panel);
      return;
    }
    const el = target.closest<HTMLElement>('[data-act]');
    if (!el) return;
    const d = el.dataset;
    const st = this.store;
    switch (d.act) {
      case 'build': this.setBuild(d.type as RoomTypeId); break;
      case 'report': this.close(); this.reporter.open(); break;
      case 'crewtab': this.panel = { kind: 'crew', tab: d.tab as 'roster' | 'locker' }; this.renderPanel(true); break;
      case 'open-crew': if (this.pendingBuild) this.setBuild(null); this.open({ kind: 'crewDetail', crewId: Number(d.crew) }); break;
      case 'assign':
        st.dispatch({ type: 'assign', crewId: Number(d.crew), roomId: d.room === 'rest' ? null : Number(d.room) });
        break;
      case 'patch': st.dispatch({ type: 'patch', roomId: Number(d.room) }); break;
      case 'collect-room':
        if (st.dispatch({ type: 'collectRoom', roomId: Number(d.room) })) play('collect');
        break;
      case 'overdrive':
        st.dispatch({ type: 'overdriveRoom', roomId: Number(d.room) });
        break;
      case 'levelup':
        st.dispatch({ type: 'levelUpCrew', crewId: Number(d.crew) });
        break;
      case 'start-craft':
        st.dispatch({ type: 'startCraft', roomId: Number(d.room), gearKind: d.gear! });
        break;
      case 'cancel-craft':
        st.dispatch({ type: 'cancelCraft', roomId: Number(d.room) });
        break;
      case 'equip':
        if (st.dispatch({ type: 'equipGear', crewId: Number(d.crew), gearId: Number(d.gear) })) play('equip');
        break;
      case 'unequip':
        if (st.dispatch({ type: 'unequipGear', crewId: Number(d.crew), slot: d.slot as GearSlot })) play('equip');
        break;
      case 'locker-equip': {
        const gearId = Number(d.gear);
        const sel = document.getElementById(`eq-who-${gearId}`) as HTMLSelectElement | null;
        if (sel && st.dispatch({ type: 'equipGear', crewId: Number(sel.value), gearId })) {
          play('equip');
          this.toast('Equipped gear!', 'good');
        }
        break;
      }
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
      case 'mission-choice': st.dispatch({ type: 'missionChoice', eventId: d.event!, choice: Number(d.choice) }); break;
      case 'treat': st.dispatch({ type: 'treat', crewId: Number(d.crew), medicId: Number(d.medic) }); break;
      case 'open-ship': if (this.pendingBuild) this.setBuild(null); this.open({ kind: 'ship' }); break;
      case 'open-roster': if (this.pendingBuild) this.setBuild(null); this.open({ kind: 'crew', tab: 'roster' }); break;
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

  /** The crew dropdown in the Crew panel and Crew Detail card. */
  bindSelects() {
    document.body.addEventListener('change', (e) => {
      const el = e.target as HTMLSelectElement;
      if (el.dataset.act !== 'assign-select') return;
      this.store.dispatch({ type: 'assign', crewId: Number(el.dataset.crew), roomId: el.value === 'rest' ? null : Number(el.value) });
      el.blur();
    });
  }
}
