import {
  CONSCRIPTION_POLICIES,
  CUSTOM_COLOR_PRESETS,
  Division,
  ECON_POLICIES,
  FORMABLES,
  GameState,
  IDEOLOGIES,
  IDEOLOGY_FOCUS_TREES,
  NATION_EMBLEMS,
  STATE_POLICIES,
  TECH_SECTORS,
  TECH_TREE,
  TrainingOrder,
  UNIT_DEFS,
} from '../shared/gameData.ts';
import {
  areAllied,
  checkPolicyCondition,
  getNationAirStats,
  getNationBonuses,
  getNationPolicyMetrics,
  getRelations,
  isAirUnit,
  isAtWar,
  isNavalUnit,
} from '../shared/gameSim.ts';
import { formatShort, getNationColor, isNearFriendlyPort } from '../shared/mapGeometry.ts';
import { GameCommand } from '../shared/protocol.ts';
import { MultiplayerClient } from './mpClient.ts';
import { MapRenderer } from './renderer.ts';
import { audio } from './audio.ts';

export type DispatchFn = (cmd: GameCommand) => void;

export interface UiCallbacks {
  closeAllModals: (except?: string) => void;
  openModal: (id: string) => void;
  focusCameraOn: (wx: number, wy: number, zoom?: number) => void;
  enterCountrySelectMapBrowse: () => void;
  returnToMainMenu: () => void;
}

function el<T extends HTMLElement = HTMLElement>(id: string): T | null {
  return document.getElementById(id) as T | null;
}

function esc(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function pushEvent(state: GameState, text: string): void {
  const id = Date.now() + Math.random();
  state.events.unshift({ text, id });
  if (state.events.length > 5) state.events.length = 5;
  const feed = el('event-feed');
  if (!feed) return;
  feed.innerHTML = '';
  for (const ev of state.events) {
    const div = document.createElement('div');
    div.className = 'event-item';
    div.textContent = ev.text;
    feed.appendChild(div);
  }
}

export function setRateEl(id: string, val: number, prefix = '', suffix = '/s'): void {
  const node = el(id);
  if (!node) return;
  const r = Math.round(val * 10) / 10;
  const sign = r >= 0 ? '+' : '';
  node.textContent = `${sign}${prefix}${Math.abs(r) >= 1000 ? formatShort(r) : r.toFixed(1)}${suffix}`;
  node.classList.toggle('neg', r < 0);
}

export function updateTopHUD(state: GameState, mp: MultiplayerClient): void {
  const mpTag = el('mp-room-tag');
  if (mpTag) {
    if (mp.isInRoom() && mp.state.roomId) {
      mpTag.style.display = 'inline-flex';
      const connectedCount = mp.state.players.filter(p => p.connected).length;
      mpTag.textContent = `ONLINE · ${mp.state.roomId} · ${connectedCount}P`;
    } else {
      mpTag.style.display = 'none';
    }
  }

  // Host / offline speed lock indicator
  const speedBtns = document.querySelectorAll<HTMLButtonElement>('.speed-btn');
  const onlineNonHost = mp.isOnlineMatch() && !mp.state.isHost;
  speedBtns.forEach(btn => {
    const spd = Number(btn.dataset.speed);
    btn.classList.toggle('active', state.speed === spd);
    btn.disabled = onlineNonHost;
    btn.title = onlineNonHost ? 'Only the room host can change match speed' : '';
  });

  if (state.playerId < 0) return;
  const p = state.nations[state.playerId];
  if (!p) return;

  // Sync auto-capture from server nation state when online
  if (mp.isOnlineMatch()) {
    state.autoCapture = !!p.autoCapture;
  }

  const fullTagName = p.emblem ? `${p.emblem} ${p.name}` : p.name;
  const nameLabel = el('player-name-label');
  if (nameLabel) nameLabel.textContent = fullTagName;
  const nationTag = el('player-nation-tag');
  if (nationTag) nationTag.title = `${fullTagName} — Click to customize country name, color & emblem`;
  const swatch = el('player-swatch');
  if (swatch) swatch.style.background = p.color.hex;
  const ideo = IDEOLOGIES[p.ideology] || IDEOLOGIES.non_aligned;
  const ideoLabel = el('player-ideology-label');
  if (ideoLabel) {
    ideoLabel.textContent = ideo.name;
    ideoLabel.style.color = ideo.color;
  }

  const resMoney = el('res-money');
  if (resMoney) resMoney.textContent = '$' + formatShort(p.money);
  const resMp = el('res-manpower');
  if (resMp) resMp.textContent = formatShort(p.manpower);
  const resGoods = el('res-goods');
  if (resGoods) resGoods.textContent = formatShort(p.goods);
  const resInf = el('res-inf');
  if (resInf) resInf.textContent = formatShort(p.infEquip);
  const resTanks = el('res-tanks');
  if (resTanks) resTanks.textContent = formatShort(p.tanks);
  const resRp = el('res-rp');
  if (resRp) resRp.textContent = formatShort(p.researchPoints);

  setRateEl('rate-money', p.rates.money, '$');
  setRateEl('rate-manpower', p.rates.manpower);
  setRateEl('rate-goods', p.rates.goods);
  setRateEl('rate-inf', p.rates.inf);
  setRateEl('rate-tanks', p.rates.tanks);
  setRateEl('rate-rp', p.rates.rp);

  const myDivs = state.divisions.filter(d => d.nationId === p.id).length;
  const myQueued = state.trainingQueue.filter(q => q.nationId === p.id).length;
  const resTiles = el('res-tiles');
  if (resTiles) resTiles.textContent = formatShort(p.totalOwnedTiles);
  const resDivs = el('res-divs');
  if (resDivs) resDivs.textContent = myQueued > 0 ? `${myDivs} div (+${myQueued})` : `${myDivs} div`;

  const autoBtn = el('btn-auto-capture');
  if (autoBtn) {
    autoBtn.textContent = state.autoCapture ? 'Auto: On (C)' : 'Auto: Off (C)';
    autoBtn.classList.toggle('active', state.autoCapture);
  }
}

export function updateSelectionHUD(state: GameState): void {
  const n = state.selectedDivIds.size;
  const selEl = el('sel-count');
  if (selEl) selEl.textContent = `${n} sel`;
  const clearBtn = el<HTMLButtonElement>('btn-clear-frontline');
  if (clearBtn) clearBtn.disabled = n === 0;
  const splitBtn = el<HTMLButtonElement>('btn-split');
  if (splitBtn) splitBtn.disabled = n === 0;
  const mergeBtn = el<HTMLButtonElement>('btn-merge');
  if (mergeBtn) mergeBtn.disabled = n < 2;
}

export function syncStrikeUI(state: GameState): void {
  if (state.playerId < 0) return;
  const p = state.nations[state.playerId];
  if (!p) return;
  const b = getNationBonuses(p);
  const stats = getNationAirStats(state, p.id);
  const siloEl = el('strike-silo-info');
  if (siloEl) {
    const enrichPct = b.nukesUnlocked && stats.silos > 0 ? ` · Enrich ${Math.round(p.enrichmentProg)}%` : '';
    siloEl.textContent = `${stats.silos} Silos · Air ${stats.airCount}/${stats.airCap}${enrichPct}`;
  }
  const misEl = el('strike-missile-cnt');
  if (misEl) misEl.textContent = String(p.missiles || 0);
  const nukEl = el('strike-nuke-cnt');
  if (nukEl) nukEl.textContent = String(p.nukes || 0);

  const btnBuildMis = el<HTMLButtonElement>('btn-build-missile');
  const btnLaunchMis = el<HTMLButtonElement>('btn-launch-missile');
  const btnBuildNuk = el<HTMLButtonElement>('btn-build-nuke');
  const btnLaunchNuk = el<HTMLButtonElement>('btn-launch-nuke');

  if (btnBuildMis) btnBuildMis.disabled = !b.missilesUnlocked || stats.silos === 0 || p.money < 110;
  if (btnLaunchMis) {
    btnLaunchMis.disabled = !b.missilesUnlocked || (p.missiles || 0) <= 0 || stats.silos === 0;
    btnLaunchMis.classList.toggle('active', state.strikeMode === 'missile');
  }
  if (btnBuildNuk) btnBuildNuk.disabled = !b.nukesUnlocked || stats.silos === 0 || p.money < 420 || p.researchPoints < 50;
  if (btnLaunchNuk) {
    btnLaunchNuk.disabled = !b.nukesUnlocked || (p.nukes || 0) <= 0 || stats.silos === 0;
    btnLaunchNuk.classList.toggle('active', state.strikeMode === 'nuke');
  }
}

export function syncFactoryAllocUI(state: GameState): void {
  if (state.playerId < 0) return;
  const p = state.nations[state.playerId];
  if (!p) return;
  const g = Math.round(p.allocGov * 100);
  const go = Math.round(p.allocGoods * 100);
  const m = Math.max(0, 100 - g - go);
  const barGov = el('alloc-bar-gov');
  const barGoods = el('alloc-bar-goods');
  const barMil = el('alloc-bar-mil');
  if (barGov) barGov.style.width = `${g}%`;
  if (barGoods) barGoods.style.width = `${go}%`;
  if (barMil) barMil.style.width = `${m}%`;
  const sGov = el<HTMLInputElement>('alloc-gov-slider');
  const sGoods = el<HTMLInputElement>('alloc-goods-slider');
  const sMil = el<HTMLInputElement>('alloc-mil-slider');
  if (sGov) sGov.value = String(g);
  if (sGoods) sGoods.value = String(go);
  if (sMil) sMil.value = String(m);
  const vGov = el('alloc-gov-val');
  const vGoods = el('alloc-goods-val');
  const vMil = el('alloc-mil-val');
  if (vGov) vGov.textContent = `${g}%`;
  if (vGoods) vGoods.textContent = `${go}%`;
  if (vMil) vMil.textContent = `${m}%`;
}

export function updateProdSliderLabel(state: GameState): void {
  if (state.playerId < 0) return;
  const p = state.nations[state.playerId];
  if (!p) return;
  const b = getNationBonuses(p);
  const wrap = el('prod-tank-wrap');
  if (wrap) wrap.style.opacity = b.tanksUnlocked ? '1' : '0.45';
  const slider = el<HTMLInputElement>('prod-slider');
  if (slider) slider.value = String(Math.round(p.tankProdShare * 100));
  const tk = Math.round(p.tankProdShare * 100);
  const label = el('prod-split-label');
  if (label) label.textContent = b.tanksUnlocked ? `${100 - tk}% Inf / ${tk}% Tk` : '100% Inf';
}

export function renderSidePanel(
  state: GameState,
  mp: MultiplayerClient,
  dispatch: DispatchFn,
  callbacks: UiCallbacks,
): void {
  const cid = state.selectedCountryId;
  const panel = el('side-panel');
  if (!panel) return;
  if (cid < 0) {
    panel.classList.remove('open');
    return;
  }
  const c = state.countries[cid];
  const ownerId = c.controller >= 0 ? c.controller : cid;
  const owner = state.nations[ownerId];
  const ownedTiles = c.ownerTileCounts.get(ownerId) || 0;
  const pct = c.totalTiles > 0 ? Math.round((ownedTiles / c.totalTiles) * 100) : 100;

  let suppliedCount = 0;
  for (const t of c.tilesList) if (state.tileSupplied[t]) suppliedCount++;
  const supOk = c.tilesList.length === 0 || suppliedCount / c.tilesList.length > 0.55;

  const spName = el('sp-country-name');
  if (spName) spName.textContent = c.name;
  const ownerLabel = el('sp-country-owner');
  if (ownerLabel) {
    const ownerDisplay = owner ? `${owner.emblem ? owner.emblem + ' ' : ''}${owner.name}` : 'Neutral';
    let label = `Controlled by ${ownerDisplay}`;
    if (mp.isInRoom() && owner && owner.playerName) {
      label += ` (Player: ${owner.playerName})`;
    }
    if (ownerId !== cid) label += ' (Occupied)';
    ownerLabel.textContent = label;
  }

  const spCtrl = el('sp-control-pct');
  if (spCtrl) spCtrl.textContent = `${pct}%`;
  const supEl = el('sp-supply');
  if (supEl) {
    supEl.textContent = supOk ? 'Supplied' : 'Low';
    supEl.style.color = supOk ? 'var(--accent-emerald)' : 'var(--accent-crimson)';
  }
  const spCities = el('sp-cities');
  if (spCities) spCities.textContent = `${c.cities}/${c.maxCities}`;
  const spSlots = el('sp-slots-info');
  if (spSlots) spSlots.textContent = `${c.factories}/${c.maxFactories}`;
  const spFac = el('sp-factories');
  if (spFac) spFac.textContent = String(c.factories);
  const spLab = el('sp-labs');
  if (spLab) spLab.textContent = String(c.labs);
  const spFort = el('sp-forts');
  if (spFort) spFort.textContent = String(c.forts);
  const spPort = el('sp-ports');
  if (spPort) spPort.textContent = String(c.ports);

  const ownedSec = el('sp-owned-section');
  const foreignSec = el('sp-foreign-section');
  const selectSec = el('sp-select-nation-section');
  if (ownedSec) ownedSec.style.display = 'none';
  if (foreignSec) foreignSec.style.display = 'none';
  if (selectSec) selectSec.style.display = 'none';

  if (state.phase === 'SELECT_COUNTRY') {
    if (selectSec) selectSec.style.display = 'flex';
    const playBtn = el<HTMLButtonElement>('btn-play-country');
    if (playBtn) {
      if (mp.isInRoom()) {
        const claimedBy = mp.state.players.find(pl => pl.nationId === cid);
        if (claimedBy && claimedBy.clientId !== mp.state.clientId) {
          playBtn.textContent = `Claimed by ${claimedBy.name}`;
          playBtn.disabled = true;
        } else if (mp.state.yourNationId === cid) {
          playBtn.textContent = `Selected: ${c.name}`;
          playBtn.disabled = false;
        } else {
          playBtn.textContent = `Claim ${c.name}`;
          playBtn.disabled = false;
        }
      } else {
        playBtn.textContent = `Command ${c.name}`;
        playBtn.disabled = false;
      }
    }
  } else if (state.phase === 'PLAYING') {
    if (ownerId === state.playerId) {
      if (ownedSec) ownedSec.style.display = 'flex';
    } else {
      if (foreignSec) foreignSec.style.display = 'flex';
      updateForeignSection(state, dispatch, callbacks);
    }
  }
  panel.classList.add('open');
}

export function updateForeignSection(
  state: GameState,
  _dispatch: DispatchFn,
  _callbacks: UiCallbacks,
): void {
  const cid = state.selectedCountryId;
  if (cid < 0 || state.playerId < 0) return;
  const c = state.countries[cid];
  const targetId = c.controller >= 0 ? c.controller : cid;
  const p = state.nations[state.playerId];
  const target = state.nations[targetId];
  const statusEl = el('sp-diplo-status');
  const warBtn = el<HTMLButtonElement>('btn-declare-war');
  const timerEl = el('sp-war-timer');
  const allyRow = el('sp-ally-row');
  const aidBtn = el<HTMLButtonElement>('btn-improve-rel');
  const allyBtn = el<HTMLButtonElement>('btn-offer-ally');
  const breakBtn = el<HTMLButtonElement>('btn-break-ally');
  if (!p || !target || !statusEl || !warBtn || !timerEl || !allyRow || !aidBtn || !allyBtn || !breakBtn) return;

  const rel = getRelations(state, p.id, targetId);
  const relCd = p.relCooldowns ? (p.relCooldowns.get(targetId) || 0) : 0;
  const allied = areAllied(state, p.id, targetId);
  const key = `${p.id}:${targetId}`;
  const just = state.justifications.get(key);
  const atWar = isAtWar(state, p.id, targetId);
  const ideo = IDEOLOGIES[p.ideology] || IDEOLOGIES.non_aligned;
  const targetIdeo = IDEOLOGIES[target.ideology] || IDEOLOGIES.non_aligned;

  if (atWar) {
    statusEl.textContent = `AT WAR with ${target.name} · Rel ${rel}`;
    statusEl.style.color = 'var(--accent-crimson)';
    warBtn.disabled = true;
    warBtn.textContent = 'At War';
    allyRow.style.display = 'none';
    breakBtn.style.display = 'none';
    timerEl.textContent = '';
  } else if (allied) {
    statusEl.textContent = `ALLIED (${targetIdeo.name}) · Rel ${rel >= 0 ? '+' : ''}${rel}`;
    statusEl.style.color = '#6ee7b7';
    allyRow.style.display = 'none';
    breakBtn.style.display = 'block';
    warBtn.disabled = false;
    warBtn.textContent = 'Break & Attack';
    timerEl.textContent = 'Allied nations share military access and count toward Formables.';
  } else if (just) {
    statusEl.textContent = `Justifying against ${target.name} · Rel ${rel}`;
    statusEl.style.color = 'var(--accent-gold)';
    allyRow.style.display = 'flex';
    aidBtn.disabled = true;
    allyBtn.disabled = true;
    breakBtn.style.display = 'none';
    warBtn.disabled = true;
    warBtn.textContent = `Justifying (${Math.ceil(just.remaining)}s)`;
    timerEl.textContent = `War goal ready in ${just.remaining.toFixed(1)}s`;
  } else {
    statusEl.textContent = `Peace (${targetIdeo.name}) · Rel ${rel >= 0 ? '+' : ''}${rel}`;
    statusEl.style.color = rel >= 35 ? '#6ee7b7' : 'var(--text-muted)';
    allyRow.style.display = 'flex';
    aidBtn.disabled = p.money < 60 || relCd > 0;
    aidBtn.textContent = relCd > 0 ? `Aid (${Math.ceil(relCd)}s)` : 'Aid ($60)';
    allyBtn.disabled = p.money < 80;
    breakBtn.style.display = 'none';
    warBtn.disabled = false;
    warBtn.textContent = ideo.justifyTime === 0 ? 'Declare War (Instant)' : `Justify & War (${ideo.justifyTime}s)`;
    timerEl.textContent = rel >= 35 ? 'High relations: Ready to form Alliance ($80).' : 'Send Aid ($60) to raise relations to +35 for Alliance.';
  }
}

export function renderProvincePopup(state: GameState): void {
  const popup = el('province-popup');
  if (!popup) return;
  const pid = state.selectedProvinceId;
  if (pid < 0 || state.phase !== 'PLAYING') {
    popup.classList.remove('open');
    return;
  }
  const prov = state.provinces[pid];
  const p = state.nations[state.playerId];
  if (!prov || !p || prov.controller !== p.id) {
    popup.classList.remove('open');
    return;
  }
  const b = getNationBonuses(p);
  const owned = prov.ownerTileCounts.get(p.id) || 0;
  const pct = prov.totalTiles > 0 ? Math.round((owned / prov.totalTiles) * 100) : 100;
  const country = state.countries[prov.countryId];
  const infCost = Math.round(100 * b.infCostMult);

  const ppName = el('pp-name');
  if (ppName) ppName.textContent = prov.name;
  const ppSub = el('pp-sub');
  if (ppSub) ppSub.textContent = `${country ? country.name : ''} · ${pct}%${prov.isCoastal ? ' · Coastal' : ''}`;

  const infBtn = el<HTMLButtonElement>('pp-spawn-inf');
  const armBtn = el<HTMLButtonElement>('pp-spawn-arm');
  const queueInProv = state.trainingQueue.filter(o => o.nationId === p.id && o.provId === pid);
  const queueFull = queueInProv.length >= 5;

  if (infBtn) {
    infBtn.textContent = `Infantry (${UNIT_DEFS.infantry.trainTime}s)`;
    infBtn.disabled = queueFull || p.manpower < 1000 || p.infEquip < infCost;
  }
  if (armBtn) {
    armBtn.textContent = b.tanksUnlocked ? `Armor (${UNIT_DEFS.armor.trainTime}s)` : 'Armor (Locked)';
    armBtn.disabled = queueFull || !b.tanksUnlocked || p.manpower < 800 || p.tanks < 60 || p.infEquip < 40;
  }
  const costHint = el('pp-cost-hint');
  if (costHint) {
    costHint.textContent = `Inf: 1k MP · ${infCost} Eq (${UNIT_DEFS.infantry.trainTime}s) | Arm: 800 MP · 60 Tk (${UNIT_DEFS.armor.trainTime}s)`;
  }

  const navalSec = el('pp-naval-section');
  if (navalSec) {
    if (prov.isCoastal) {
      navalSec.style.display = 'flex';
      const nearPort = isNearFriendlyPort(state, prov.x, prov.y, p.id, 34);
      const mult = nearPort ? 0.85 : 1.0;
      const shipCost = Math.round(150 * mult);
      const shipEq = Math.round(30 * mult);
      const subCost = Math.round(115 * mult);
      const subEq = Math.round(20 * mult);
      const shipBtn = el<HTMLButtonElement>('pp-spawn-warship');
      const subBtn = el<HTMLButtonElement>('pp-spawn-sub');
      const navalHint = el('pp-naval-hint');
      if (shipBtn) shipBtn.disabled = queueFull || p.manpower < 400 || p.money < shipCost || p.infEquip < shipEq;
      if (subBtn) subBtn.disabled = queueFull || p.manpower < 250 || p.money < subCost || p.infEquip < subEq;
      if (navalHint) {
        navalHint.textContent = `Ship: 400 MP·$${shipCost}·${shipEq} Eq (${UNIT_DEFS.warship.trainTime}s) | Sub: 250 MP·$${subCost}·${subEq} Eq (${UNIT_DEFS.submarine.trainTime}s)${nearPort ? ' · Port -15%' : ''}`;
      }
    } else {
      navalSec.style.display = 'none';
    }
  }

  const airSec = el('pp-air-section');
  if (airSec) {
    airSec.style.display = 'flex';
    const airStats = getNationAirStats(state, p.id);
    const figBtn = el<HTMLButtonElement>('pp-spawn-fighter');
    const bomBtn = el<HTMLButtonElement>('pp-spawn-bomber');
    const airHint = el('pp-air-hint');
    const capOk = airStats.airCount < airStats.airCap;
    if (figBtn) {
      figBtn.disabled = queueFull || !b.airUnlocked || !capOk || p.manpower < 350 || p.money < 135 || p.infEquip < 35;
      figBtn.textContent = b.airUnlocked ? `Fighter (${UNIT_DEFS.fighter.trainTime}s)` : 'Fighter (Tech)';
    }
    if (bomBtn) {
      bomBtn.disabled = queueFull || !b.airUnlocked || !capOk || p.manpower < 450 || p.money < 165 || p.infEquip < 50;
      bomBtn.textContent = b.airUnlocked ? `Bomber (${UNIT_DEFS.bomber.trainTime}s)` : 'Bomber (Tech)';
    }
    if (airHint) {
      airHint.textContent = b.airUnlocked
        ? `Cap ${airStats.airCount}/${airStats.airCap} · Fig: $135·35Eq | Bom: $165·50Eq`
        : 'Unlock Propeller Fighters tech to deploy Air Wings';
    }
  }

  // Training Queue List inside Province Popup
  const queueList = el('pp-queue-list');
  if (queueList) {
    if (queueInProv.length === 0) {
      queueList.style.display = 'none';
      queueList.innerHTML = '';
    } else {
      queueList.style.display = 'flex';
      queueList.innerHTML = queueInProv
        .map((q: TrainingOrder) => {
          const pctQ = Math.min(100, Math.round((q.prog / Math.max(0.1, q.total)) * 100));
          const rem = Math.max(0, q.total - q.prog).toFixed(1);
          const nm = UNIT_DEFS[q.type]?.name || q.type;
          return `<div class="pp-q-item">
            <div style="display:flex;justify-content:space-between;font-size:9.5px;color:#fde68a;">
              <span>Training ${esc(nm)}</span>
              <span class="tabular">${rem}s</span>
            </div>
            <div class="progress-track" style="height:3px;"><div class="progress-fill" style="width:${pctQ}%;background:#fbbf24;"></div></div>
          </div>`;
        })
        .join('');
    }
  }

  popup.classList.add('open');
}

export function positionProvincePopup(state: GameState, renderer: MapRenderer): void {
  const popup = el('province-popup');
  if (!popup || state.selectedProvinceId < 0 || !popup.classList.contains('open')) return;
  const prov = state.provinces[state.selectedProvinceId];
  if (!prov) return;
  const sc = renderer.worldToScreen(state, prov.x, prov.y);
  const w = popup.offsetWidth || 215;
  const h = popup.offsetHeight || 160;
  const x = Math.max(10, Math.min(window.innerWidth - w - 10, sc.x + 14));
  const y = Math.max(46, Math.min(window.innerHeight - h - 54, sc.y - 24));
  popup.style.left = `${x}px`;
  popup.style.top = `${y}px`;
}

function renderHoI4Tree(
  stageEl: HTMLElement,
  nodes: Array<{ id: string; col: number; row: number; name: string; cost?: number; rpCost?: number; time: number; reqs: string[]; desc: string }>,
  completedSet: Set<string>,
  activeId: string | null,
  activeProg: number,
  canStartFn: (n: any) => boolean,
  onStartFn: (id: string) => void,
  isTech: boolean,
  speedMult = 1,
): void {
  const NODE_W = 192;
  const NODE_H = 108;
  const COL_GAP = 64;
  const ROW_GAP = 24;
  const PAD_X = 16;
  const PAD_Y = 14;

  const maxCol = Math.max(0, ...nodes.map(n => n.col));
  const maxRow = Math.max(0, ...nodes.map(n => n.row));
  const width = PAD_X * 2 + (maxCol + 1) * NODE_W + maxCol * COL_GAP;
  const height = PAD_Y * 2 + (maxRow + 1) * NODE_H + maxRow * ROW_GAP;

  stageEl.innerHTML = '';
  stageEl.style.width = `${width}px`;
  stageEl.style.height = `${height}px`;

  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('width', String(width));
  svg.setAttribute('height', String(height));
  svg.style.position = 'absolute';
  svg.style.left = '0';
  svg.style.top = '0';
  svg.style.pointerEvents = 'none';

  const byId = new Map(nodes.map(n => [n.id, n]));
  for (const n of nodes) {
    const tx = PAD_X + n.col * (NODE_W + COL_GAP);
    const ty = PAD_Y + n.row * (NODE_H + ROW_GAP) + NODE_H / 2;
    for (const reqId of n.reqs) {
      const req = byId.get(reqId);
      if (!req) continue;
      const sx = PAD_X + req.col * (NODE_W + COL_GAP) + NODE_W;
      const sy = PAD_Y + req.row * (NODE_H + ROW_GAP) + NODE_H / 2;
      const midX = (sx + tx) / 2;
      const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      path.setAttribute('d', `M ${sx} ${sy} C ${midX} ${sy}, ${midX} ${ty}, ${tx} ${ty}`);
      path.setAttribute('fill', 'none');
      const done = completedSet.has(reqId) && (completedSet.has(n.id) || activeId === n.id);
      path.setAttribute('stroke', done ? '#2ea873' : (completedSet.has(reqId) ? '#d99b38' : 'rgba(148,175,204,0.28)'));
      path.setAttribute('stroke-width', done ? '2.5' : '1.8');
      svg.appendChild(path);
    }
  }
  stageEl.appendChild(svg);

  for (const n of nodes) {
    const done = completedSet.has(n.id);
    const active = activeId === n.id;
    const reqsMet = n.reqs.every(r => completedSet.has(r));
    const card = document.createElement('div');
    card.className = 'hoi4-node' + (done ? ' done' : active ? ' active' : !reqsMet ? ' locked' : '');
    card.style.left = `${PAD_X + n.col * (NODE_W + COL_GAP)}px`;
    card.style.top = `${PAD_Y + n.row * (NODE_H + ROW_GAP)}px`;
    card.style.width = `${NODE_W}px`;
    card.style.height = `${NODE_H}px`;

    const pct = active ? Math.min(100, Math.round((activeProg / Math.max(0.1, n.time)) * 100)) : (done ? 100 : 0);
    const effTime = Math.max(1.5, n.time / Math.max(0.25, speedMult));
    const rpTag = isTech ? ((n.rpCost || 0) > 0 ? `${n.rpCost} RP` : '0 RP') : `${n.time}s`;
    const costLine = isTech ? `$${n.cost} · ${rpTag} · ${effTime.toFixed(1)}s` : `Free Focus · ${n.time}s`;

    card.innerHTML = `
      <div class="hoi4-node-head">
        <span class="hoi4-node-title">${esc(n.name)}</span>
        <span class="hoi4-node-tier">T${n.col + 1}</span>
      </div>
      <div class="hoi4-node-desc">${esc(n.desc)}</div>
      <div class="hoi4-node-costs">
        <span>${costLine}</span>
        <span style="color:${done ? '#2ea873' : active ? 'var(--accent-gold)' : 'var(--text-muted)'};">${done ? 'Done' : active ? `${pct}%` : reqsMet ? 'Ready' : 'Locked'}</span>
      </div>
      ${active ? `<div class="progress-track"><div class="progress-fill" style="width:${pct}%"></div></div>` : ''}
    `;

    const btn = document.createElement('button');
    btn.style.marginTop = 'auto';
    btn.style.padding = '3px 7px';
    btn.style.fontSize = '10px';
    if (done) {
      btn.textContent = 'Completed';
      btn.disabled = true;
    } else if (active) {
      btn.textContent = `Researching (${pct}%)`;
      btn.disabled = true;
    } else {
      btn.className = 'primary';
      btn.textContent = isTech ? `Research ($${n.cost}${(n.rpCost || 0) > 0 ? ' + ' + n.rpCost + ' RP' : ''})` : 'Start Focus';
      btn.disabled = !canStartFn(n);
      btn.onclick = () => onStartFn(n.id);
    }
    card.appendChild(btn);
    stageEl.appendChild(card);
  }
}

export function renderResearchModal(state: GameState, dispatch: DispatchFn): void {
  if (state.playerId < 0) return;
  const p = state.nations[state.playerId];
  if (!p) return;
  const b = getNationBonuses(p);
  let labCount = 0;
  for (const bld of state.buildings) {
    if (bld.built && bld.type === 'lab' && state.tileOwner[bld.tileIdx] === p.id) labCount++;
  }
  const speedMult = Math.max(0.25, 1 + labCount * 0.20 + b.researchSpeedBonus);

  const summary = el('research-active-summary');
  if (summary) {
    const cur = p.activeTech ? TECH_TREE.find(t => t.id === p.activeTech) : null;
    summary.textContent = cur
      ? `Active: ${cur.name} (${Math.round((p.techProgress / cur.time) * 100)}%) · Labs: ${labCount} (${Math.round(speedMult * 100)}% speed) · RP Pool: ${p.researchPoints.toFixed(1)} (+${p.rates.rp.toFixed(1)}/s)`
      : `Idle · Labs: ${labCount} (${Math.round(speedMult * 100)}% speed) · RP Pool: ${p.researchPoints.toFixed(1)} (+${p.rates.rp.toFixed(1)}/s)`;
  }

  const tabsEl = el('research-sector-tabs');
  if (tabsEl) {
    tabsEl.innerHTML = '';
    for (const sec of TECH_SECTORS) {
      const btn = document.createElement('button');
      btn.className = 'hoi4-tab-btn' + (state.activeTechSector === sec.id ? ' active' : '');
      const doneInSec = TECH_TREE.filter(t => t.sector === sec.id && p.unlockedTechs.has(t.id)).length;
      const totalInSec = TECH_TREE.filter(t => t.sector === sec.id).length;
      btn.textContent = `${sec.name} (${doneInSec}/${totalInSec})`;
      btn.onclick = () => {
        state.activeTechSector = sec.id;
        renderResearchModal(state, dispatch);
      };
      tabsEl.appendChild(btn);
    }
  }

  const stage = el('research-tree-stage');
  if (!stage) return;
  const sectorNodes = TECH_TREE.filter(t => t.sector === state.activeTechSector);
  renderHoI4Tree(
    stage,
    sectorNodes,
    p.unlockedTechs,
    p.activeTech,
    p.techProgress,
    (tech) => {
      const reqsMet = tech.reqs.every((r: string) => p.unlockedTechs.has(r));
      return !p.activeTech && reqsMet && p.money >= tech.cost && p.researchPoints >= (tech.rpCost || 0);
    },
    (techId) => {
      dispatch({ type: 'start_tech', techId });
      audio.play('click');
      renderResearchModal(state, dispatch);
    },
    true,
    speedMult,
  );
}

export function renderPolicyModal(state: GameState, dispatch: DispatchFn): void {
  if (state.playerId < 0) return;
  const p = state.nations[state.playerId];
  if (!p) return;

  const statusEl = el('policy-status-text');
  const m = getNationPolicyMetrics(state, p);
  const ideoName = (IDEOLOGIES[p.ideology] || IDEOLOGIES.non_aligned).name;
  if (statusEl) {
    statusEl.textContent = `Nation: ${ideoName} · ${m.warsCount > 0 ? `${m.warsCount} Active War(s)` : 'At Peace'} · ${m.cities} Cities, ${m.factories} Factories, ${m.labs} Labs, ${m.forts} Forts, ${m.divCount} Divs`;
  }

  const buildGrid = (gridId: string, list: any[], currentId: string, kind: 'draft' | 'econ' | 'state') => {
    const grid = el(gridId);
    if (!grid) return;
    grid.innerHTML = '';
    for (const pol of list) {
      const isCur = currentId === pol.id;
      const condMet = checkPolicyCondition(state, p, kind, pol);
      const card = document.createElement('div');
      card.className = 'policy-card' + (isCur ? ' current' : (!condMet ? ' locked' : ''));
      card.innerHTML = `
        <div style="display:flex;justify-content:space-between;align-items:center;gap:6px;">
          <strong style="font-size:12px;">${esc(pol.name)}</strong>
          ${isCur ? '<span style="font-size:10px;color:var(--accent-gold);font-weight:700;">Active</span>' : ''}
        </div>
        <div class="policy-cond ${condMet ? 'met' : 'unmet'}">Condition: ${esc(pol.conditionDesc)}</div>
        <div class="policy-benefit">+ ${esc(pol.benefits)}</div>
        <div class="policy-cost">- ${esc(pol.tradeoffs)}</div>
      `;
      const btn = document.createElement('button');
      btn.style.marginTop = 'auto';
      if (isCur) {
        btn.textContent = 'Enacted';
        btn.disabled = true;
      } else if (!condMet) {
        btn.textContent = 'Condition Not Met';
        btn.disabled = true;
      } else {
        btn.className = 'primary';
        btn.textContent = 'Enact Law';
        btn.onclick = () => {
          dispatch({ type: 'enact_policy', kind, policyId: pol.id });
          audio.play('click');
          renderPolicyModal(state, dispatch);
        };
      }
      card.appendChild(btn);
      grid.appendChild(card);
    }
  };

  buildGrid('draft-policy-grid', CONSCRIPTION_POLICIES, p.draftPolicy, 'draft');
  buildGrid('econ-policy-grid', ECON_POLICIES, p.econPolicy, 'econ');
  buildGrid('state-policy-grid', STATE_POLICIES, p.statePolicy, 'state');
}

export function renderIdeologyModal(state: GameState, dispatch: DispatchFn): void {
  if (state.playerId < 0) return;
  const p = state.nations[state.playerId];
  if (!p) return;
  const cdEl = el('ideology-cooldown-text');
  if (cdEl) {
    cdEl.textContent = p.ideologyCooldown > 0
      ? `Ideology switch available in ${Math.ceil(p.ideologyCooldown)}s · Focuses execute continuously`
      : 'Choose national governance & execute ideology national focuses';
  }

  const grid = el('ideology-grid');
  if (grid) {
    grid.innerHTML = '';
    for (const key of Object.keys(IDEOLOGIES)) {
      const ideo = IDEOLOGIES[key];
      const isCur = p.ideology === key;
      const card = document.createElement('div');
      card.className = 'ideology-card' + (isCur ? ' current' : '');
      card.innerHTML = `
        <div style="display:flex;align-items:center;justify-content:space-between;">
          <strong style="color:${ideo.color}; font-size:13px;">${esc(ideo.name)}</strong>
          ${isCur ? '<span style="font-size:10px;color:var(--accent-gold);">Active</span>' : ''}
        </div>
        <div style="font-size:11px; color:var(--text-muted); line-height:1.4;">${esc(ideo.effects)}</div>
      `;
      const btn = document.createElement('button');
      btn.style.marginTop = 'auto';
      if (isCur) {
        btn.textContent = 'Current Governance';
        btn.disabled = true;
      } else {
        btn.className = 'primary';
        btn.textContent = 'Adopt ($120)';
        btn.disabled = p.ideologyCooldown > 0 || p.money < 120;
        btn.onclick = () => {
          dispatch({ type: 'switch_ideology', ideologyId: key });
          audio.play('click');
          renderIdeologyModal(state, dispatch);
        };
      }
      card.appendChild(btn);
      grid.appendChild(card);
    }
  }

  const curIdeo = IDEOLOGIES[p.ideology] || IDEOLOGIES.non_aligned;
  const heading = el('focus-tree-heading');
  if (heading) heading.textContent = `${curIdeo.name} National Focus Tree`;
  const focusNodes = IDEOLOGY_FOCUS_TREES[p.ideology] || IDEOLOGY_FOCUS_TREES.non_aligned;
  const activeFocusNode = p.activeFocus ? focusNodes.find(f => f.id === p.activeFocus) : null;
  const focusSummary = el('focus-active-summary');
  if (focusSummary) {
    focusSummary.textContent = activeFocusNode
      ? `Executing: ${activeFocusNode.name} (${Math.round((p.focusProgress / activeFocusNode.time) * 100)}%)`
      : 'Select an available focus below to advance your nation';
  }
  const stage = el('focus-tree-stage');
  if (!stage) return;
  renderHoI4Tree(
    stage,
    focusNodes,
    p.completedFocuses,
    p.activeFocus,
    p.focusProgress,
    (focus) => !p.activeFocus && focus.reqs.every((r: string) => p.completedFocuses.has(r)),
    (focusId) => {
      dispatch({ type: 'start_focus', focusId });
      audio.play('click');
      renderIdeologyModal(state, dispatch);
    },
    false,
    1.0,
  );
}

export function renderMilitaryModal(
  state: GameState,
  dispatch: DispatchFn,
  callbacks: UiCallbacks,
): void {
  if (state.playerId < 0) return;
  const p = state.nations[state.playerId];
  if (!p) return;
  const b = getNationBonuses(p);

  const myUnits = state.divisions.filter(d => d.nationId === p.id);
  const myQueue = state.trainingQueue.filter(q => q.nationId === p.id);
  let infCnt = 0, armCnt = 0, shipCnt = 0, subCnt = 0, airCnt = 0;
  for (const u of myUnits) {
    if (u.type === 'infantry') infCnt++;
    else if (u.type === 'armor') armCnt++;
    else if (u.type === 'warship') shipCnt++;
    else if (u.type === 'submarine') subCnt++;
    else if (isAirUnit(u)) airCnt++;
  }
  const airStats = getNationAirStats(state, p.id);

  const subEl = el('military-summary-sub');
  if (subEl) {
    subEl.textContent = `Active Upkeep: $${p.rates.armyUpkeep.toFixed(1)}/s · Air Wings: ${airStats.airCount}/${airStats.airCap} · In Training: ${myQueue.length}`;
  }

  const kpiEl = el('military-kpis');
  if (kpiEl) {
    kpiEl.innerHTML = `
      <div class="stat-cell"><div class="stat-k">Infantry</div><div class="stat-v tabular">${infCnt}</div></div>
      <div class="stat-cell"><div class="stat-k">Armored</div><div class="stat-v tabular">${armCnt}</div></div>
      <div class="stat-cell"><div class="stat-k">Naval Fleet</div><div class="stat-v tabular">${shipCnt + subCnt} (${shipCnt}W/${subCnt}S)</div></div>
      <div class="stat-cell"><div class="stat-k">Air Wings</div><div class="stat-v tabular">${airCnt} / ${airStats.airCap}</div></div>
      <div class="stat-cell"><div class="stat-k">Total Upkeep</div><div class="stat-v tabular" style="color:${p.lowFunding ? 'var(--accent-crimson)' : 'var(--accent-gold)'};">$${p.rates.armyUpkeep.toFixed(1)}/s</div></div>
    `;
  }

  const tabsEl = el('military-filter-tabs');
  if (tabsEl) {
    const filters = [
      { id: 'all', label: `All (${myUnits.length})` },
      { id: 'land', label: `Land (${infCnt + armCnt})` },
      { id: 'sea', label: `Naval (${shipCnt + subCnt})` },
      { id: 'air', label: `Air (${airCnt})` },
    ];
    tabsEl.innerHTML = '';
    for (const fl of filters) {
      const btn = document.createElement('button');
      btn.className = 'hoi4-tab-btn' + (state.militaryFilter === fl.id ? ' active' : '');
      btn.textContent = fl.label;
      btn.onclick = () => {
        state.militaryFilter = fl.id;
        renderMilitaryModal(state, dispatch, callbacks);
      };
      tabsEl.appendChild(btn);
    }
  }

  const roster = el('military-roster');
  if (!roster) return;
  const filtered = myUnits.filter(u => {
    if (state.militaryFilter === 'land') return !isNavalUnit(u) && !isAirUnit(u);
    if (state.militaryFilter === 'sea') return isNavalUnit(u);
    if (state.militaryFilter === 'air') return isAirUnit(u);
    return true;
  });

  if (filtered.length === 0 && myQueue.length === 0) {
    roster.innerHTML = '<div style="padding:18px;text-align:center;font-size:12px;color:var(--text-muted);">No divisions or ships in this category yet. Click any Province dot on the map to recruit.</div>';
    return;
  }

  roster.innerHTML = `
    <div class="mil-row header">
      <span>Unit Name</span>
      <span>Type / Domain</span>
      <span>Status</span>
      <span>Health</span>
      <span>Upkeep</span>
      <span style="text-align:right;">Actions</span>
    </div>
  `;

  // Active training orders first
  for (const q of myQueue) {
    const def = UNIT_DEFS[q.type];
    const prov = state.provinces[q.provId];
    const pct = Math.min(100, Math.round((q.prog / Math.max(0.1, q.total)) * 100));
    const rem = Math.max(0, q.total - q.prog).toFixed(1);
    const row = document.createElement('div');
    row.className = 'mil-row';
    row.style.background = 'rgba(217,155,56,0.06)';
    row.innerHTML = `
      <strong style="font-size:11px; color:#fde68a;">Training: ${esc(def.name)}</strong>
      <span style="font-size:10.5px; color:var(--text-muted);">${esc(prov ? prov.name : 'Province')}</span>
      <span style="font-size:10.5px; color:#fbbf24;">Recruiting (${pct}%)</span>
      <span class="tabular" style="font-size:10.5px;">${rem}s left</span>
      <span class="tabular" style="font-size:10.5px; color:var(--text-muted);">$${(def.upkeep * b.upkeep * b.armyUpkeepMult).toFixed(2)}/s</span>
    `;
    const actCell = document.createElement('div');
    actCell.className = 'mil-actions';
    const locBtn = document.createElement('button');
    locBtn.textContent = 'Locate';
    locBtn.style.padding = '3px 7px';
    locBtn.onclick = () => {
      callbacks.closeAllModals();
      callbacks.focusCameraOn(q.x, q.y, Math.max(state.cam.zoom, 1.55));
    };
    actCell.appendChild(locBtn);
    row.appendChild(actCell);
    roster.appendChild(row);
  }

  for (const u of filtered) {
    const def = UNIT_DEFS[u.type] || UNIT_DEFS.infantry;
    const costPerSec = (def.upkeep * b.upkeep * b.armyUpkeepMult).toFixed(2);
    const domain = isAirUnit(u)
      ? 'Air Wing'
      : isNavalUnit(u)
        ? 'Naval'
        : (u.isEmbarked ? 'Embarked Transport' : 'Land');
    // Fixed encirclement display bug: Air wings and naval units are never encircled
    let statusText = 'Ready';
    let statusCol = 'var(--text-muted)';
    if (!isNavalUnit(u) && !isAirUnit(u) && !u.isEmbarked && u.encircled) {
      statusText = 'Encircled!';
      statusCol = 'var(--accent-crimson)';
    } else if (u.isEmbarked) {
      statusText = 'At Sea';
      statusCol = '#7dd3fc';
    } else if (u.target) {
      statusText = isAirUnit(u) ? (u.type === 'bomber' ? 'Bombing Run' : 'Patrol/Intercept') : 'Advancing';
      statusCol = '#6ee7b7';
    } else if (u.frontlineId) {
      statusText = 'Frontline';
      statusCol = 'var(--accent-gold)';
    }

    const row = document.createElement('div');
    row.className = 'mil-row';
    row.innerHTML = `
      <strong style="font-size:11px;">${esc(u.name)}</strong>
      <span style="font-size:10.5px; color:var(--text-muted);">${esc(def.name)} · ${domain}</span>
      <span style="font-size:10.5px; color:${statusCol};">${statusText}</span>
      <span class="tabular" style="font-size:10.5px;">${Math.round(u.hp)} / ${u.maxHp}</span>
      <span class="tabular" style="font-size:10.5px; color:var(--accent-gold);">$${costPerSec}/s</span>
    `;

    const actCell = document.createElement('div');
    actCell.className = 'mil-actions';

    const locBtn = document.createElement('button');
    locBtn.textContent = 'Locate';
    locBtn.style.padding = '3px 7px';
    locBtn.onclick = () => {
      state.selectedDivIds.clear();
      state.selectedDivIds.add(u.id);
      updateSelectionHUD(state);
      callbacks.closeAllModals();
      callbacks.focusCameraOn(u.x, u.y, Math.max(state.cam.zoom, 1.55));
    };

    const disBtn = document.createElement('button');
    disBtn.className = 'danger';
    disBtn.style.padding = '3px 7px';
    const isPending = state.pendingDisbandId === u.id && state.pendingDisbandTimer > 0;
    disBtn.textContent = isPending ? 'Confirm Disband?' : 'Disband';
    disBtn.onclick = () => {
      if (state.pendingDisbandId === u.id && state.pendingDisbandTimer > 0) {
        dispatch({ type: 'disband_unit', divId: u.id });
        state.pendingDisbandId = -1;
        state.pendingDisbandTimer = 0;
        audio.play('click');
        renderMilitaryModal(state, dispatch, callbacks);
      } else {
        state.pendingDisbandId = u.id;
        state.pendingDisbandTimer = 4.0;
        renderMilitaryModal(state, dispatch, callbacks);
      }
    };

    actCell.appendChild(locBtn);
    actCell.appendChild(disBtn);
    row.appendChild(actCell);
    roster.appendChild(row);
  }
}

export function renderFormablesModal(
  state: GameState,
  dispatch: DispatchFn,
  callbacks: UiCallbacks,
): void {
  if (state.playerId < 0) return;
  const p = state.nations[state.playerId];
  if (!p) return;
  const grid = el('formables-grid');
  if (!grid) return;
  grid.innerHTML = '';

  const pColorHex = `rgb(${p.color.r},${p.color.g},${p.color.b})`;

  for (const f of FORMABLES) {
    let metCount = 0;
    const reqDetails: { name: string; status: 'own' | 'ally' | 'need' }[] = [];
    for (const cname of f.countries) {
      const cid = state.countryByName.get(cname);
      if (cid === undefined) {
        reqDetails.push({ name: cname, status: 'need' });
        continue;
      }
      const c = state.countries[cid];
      const ctrl = c.controller >= 0 ? c.controller : cid;
      if (ctrl === p.id) {
        metCount++;
        reqDetails.push({ name: cname, status: 'own' });
      } else if (areAllied(state, p.id, ctrl)) {
        metCount++;
        reqDetails.push({ name: cname, status: 'ally' });
      } else {
        reqDetails.push({ name: cname, status: 'need' });
      }
    }

    const totalReq = f.countries.length;
    const ready = metCount === totalReq && p.formedId !== f.id;
    const formed = p.formedId === f.id;
    const fHex = formed ? pColorHex : `rgb(${f.color.r},${f.color.g},${f.color.b})`;

    const card = document.createElement('div');
    card.className = 'formable-card' + (formed ? ' formed' : ready ? ' ready' : '');
    const tagsHtml = reqDetails
      .map(d => `<span class="req-tag ${d.status}">${esc(d.name === 'United States of America' ? 'USA' : d.name === 'United Kingdom' ? 'UK' : d.name)}</span>`)
      .join('');

    card.innerHTML = `
      <div style="display:flex;align-items:center;justify-content:space-between;gap:6px;">
        <div style="display:flex;align-items:center;gap:7px;">
          <span class="nation-swatch" style="background:${fHex};"></span>
          <strong style="font-size:13px;">${esc(f.name)}</strong>
        </div>
        <span class="tabular" style="font-size:11px; color:${formed ? '#6ee7b7' : ready ? 'var(--accent-gold)' : 'var(--text-muted)'};">${formed ? 'FORMED' : `${metCount}/${totalReq}`}</span>
      </div>
      <div style="font-size:10.5px; color:#6ee7b7; line-height:1.35;">${esc(f.buffDesc)}</div>
      <div class="formable-req-list">${tagsHtml}</div>
    `;

    const actions = document.createElement('div');
    actions.style.display = 'flex';
    actions.style.gap = '6px';
    actions.style.marginTop = 'auto';

    const viewBtn = document.createElement('button');
    viewBtn.style.flex = '1';
    viewBtn.textContent = 'View Required Land';
    viewBtn.onclick = () => {
      state.previewFormableId = f.id;
      const banner = el('formable-preview-banner');
      const txt = el('formable-preview-text');
      if (banner) banner.classList.add('open');
      if (txt) txt.textContent = `Viewing Required Land: ${f.name} (${metCount}/${totalReq})`;
      callbacks.closeAllModals();
      let sx = 0, sy = 0, sc = 0;
      for (const cname of f.countries) {
        const cid = state.countryByName.get(cname);
        if (cid !== undefined) {
          sx += state.countries[cid].cx;
          sy += state.countries[cid].cy;
          sc++;
        }
      }
      if (sc > 0) callbacks.focusCameraOn(sx / sc, sy / sc, Math.min(state.cam.zoom, 1.35));
    };

    const formBtn = document.createElement('button');
    formBtn.style.flex = '1';
    if (formed) {
      formBtn.textContent = 'Formed';
      formBtn.disabled = true;
    } else {
      formBtn.className = 'primary';
      formBtn.textContent = ready ? `Proclaim ${f.name}` : `Need ${totalReq - metCount} More`;
      formBtn.disabled = !ready;
      formBtn.onclick = () => {
        dispatch({ type: 'form_nation', formableId: f.id });
        audio.play('annex');
        renderFormablesModal(state, dispatch, callbacks);
      };
    }

    actions.appendChild(viewBtn);
    actions.appendChild(formBtn);
    card.appendChild(actions);
    grid.appendChild(card);
  }
}

export function clearFormablePreview(state: GameState): void {
  state.previewFormableId = null;
  const banner = el('formable-preview-banner');
  if (banner) banner.classList.remove('open');
}

export function renderMpLobbyModal(
  state: GameState,
  mp: MultiplayerClient,
  callbacks: UiCallbacks,
): void {
  const statusBadge = el('mp-conn-status');
  if (statusBadge) {
    if (mp.state.connected) {
      statusBadge.textContent = 'Connected to Server';
      statusBadge.style.color = '#6ee7b7';
    } else if (mp.state.connecting) {
      statusBadge.textContent = 'Connecting...';
      statusBadge.style.color = 'var(--accent-gold)';
    } else {
      statusBadge.textContent = 'Offline / Not Connected';
      statusBadge.style.color = 'var(--text-muted)';
    }
  }

  const errEl = el('mp-lobby-error');
  if (errEl) {
    if (mp.state.lastError) {
      errEl.style.display = 'block';
      errEl.textContent = mp.state.lastError;
    } else {
      errEl.style.display = 'none';
    }
  }

  const nameInput = el<HTMLInputElement>('mp-callsign-input');
  if (nameInput && document.activeElement !== nameInput) {
    nameInput.value = mp.state.playerName;
  }

  const browserPane = el('mp-browser-pane');
  const roomPane = el('mp-room-pane');

  if (!mp.isInRoom()) {
    if (browserPane) browserPane.style.display = 'flex';
    if (roomPane) roomPane.style.display = 'none';

    const listEl = el('mp-room-list');
    if (listEl) {
      if (mp.state.rooms.length === 0) {
        listEl.innerHTML = '<div style="padding:16px;text-align:center;font-size:11.5px;color:var(--text-muted);">No open rooms found. Create a room or share your code with friends!</div>';
      } else {
        listEl.innerHTML = '';
        for (const r of mp.state.rooms) {
          const row = document.createElement('div');
          row.className = 'mp-room-row';
          row.innerHTML = `
            <div>
              <strong style="font-size:12px;">${esc(r.name)}</strong>
              <div style="font-size:10px;color:var(--text-muted);">Code: <span class="tabular" style="color:var(--accent-gold);">${esc(r.roomId)}</span> · Host: ${esc(r.hostName)} · ${r.phase}</div>
            </div>
            <div class="tabular" style="font-size:11px;color:var(--text-muted);">${r.playerCount}/${r.maxPlayers}</div>
          `;
          const joinBtn = document.createElement('button');
          joinBtn.className = 'primary';
          joinBtn.textContent = r.phase === 'LOBBY' ? 'Join' : 'In Progress';
          joinBtn.disabled = r.phase !== 'LOBBY' || r.playerCount >= r.maxPlayers;
          joinBtn.onclick = () => {
            const ni = el<HTMLInputElement>('mp-callsign-input');
            if (ni && ni.value.trim()) mp.setPlayerName(ni.value);
            mp.joinRoom(r.roomId).catch(() => {});
          };
          row.appendChild(joinBtn);
          listEl.appendChild(row);
        }
      }
    }
    return;
  }

  // Active Room View
  if (browserPane) browserPane.style.display = 'none';
  if (roomPane) roomPane.style.display = 'flex';

  const codeEl = el('mp-room-code-display');
  if (codeEl) codeEl.textContent = mp.state.roomId || '------';
  const titleEl = el('mp-room-name-display');
  if (titleEl) titleEl.textContent = mp.state.roomName || 'Multiplayer Room';
  const roleEl = el('mp-room-role-display');
  if (roleEl) {
    roleEl.textContent = `${mp.state.isHost ? 'Host' : 'Player'} · Phase: ${mp.state.phase || 'LOBBY'} · ${mp.state.players.length} Players`;
  }

  const playersEl = el('mp-players-list');
  if (playersEl) {
    playersEl.innerHTML = '';
    for (const pl of mp.state.players) {
      const c = pl.nationId >= 0 ? state.countries[pl.nationId] : null;
      const n = pl.nationId >= 0 ? state.nations[pl.nationId] : null;
      const swatch = n ? n.color.hex : '#475569';
      const isMe = pl.clientId === mp.state.clientId;
      const row = document.createElement('div');
      row.className = 'mp-player-row' + (isMe ? ' me' : '');
      row.innerHTML = `
        <div style="display:flex;align-items:center;gap:7px;">
          <span class="nation-swatch" style="background:${swatch};"></span>
          <strong style="font-size:12px;">${esc(pl.name)}${isMe ? ' (You)' : ''}</strong>
          ${pl.isHost ? '<span class="mp-badge host">HOST</span>' : ''}
          ${!pl.connected ? '<span class="mp-badge dc">RECONNECTING</span>' : ''}
        </div>
        <span style="font-size:11px; color:${c ? '#6ee7b7' : 'var(--accent-gold)'};">
          ${c ? esc(c.name) : 'Selecting Nation...'}
        </span>
      `;
      playersEl.appendChild(row);
    }
  }

  const pickBtn = el<HTMLButtonElement>('mp-btn-pick-map');
  if (pickBtn) {
    const mine = mp.state.yourNationId >= 0 ? state.countries[mp.state.yourNationId]?.name : null;
    pickBtn.textContent = mine ? `Change Nation (${mine})` : 'Pick Nation on World Map';
    pickBtn.onclick = () => {
      mp.state.browsingMap = true;
      callbacks.closeAllModals();
      callbacks.enterCountrySelectMapBrowse();
    };
  }

  const startBtn = el<HTMLButtonElement>('mp-btn-start-match');
  if (startBtn) {
    const allClaimed = mp.state.players.length > 0 && mp.state.players.every(pl => pl.nationId >= 0);
    if (mp.state.isHost) {
      startBtn.style.display = 'inline-block';
      startBtn.disabled = !allClaimed;
      startBtn.textContent = allClaimed ? 'Start Match' : 'Waiting for All Players to Pick Nations...';
    } else {
      startBtn.style.display = 'none';
    }
  }
}

function rgbToHex(r: number, g: number, b: number): string {
  const hex = (v: number) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0');
  return `#${hex(r)}${hex(g)}${hex(b)}`;
}

export function hexToRgb(hex: string): { r: number; g: number; b: number } | null {
  const m = /^#?([a-f\d]{2})([a-f\d]{2})([a-f\d]{2})$/i.exec(hex.trim());
  if (!m) return null;
  return { r: parseInt(m[1], 16), g: parseInt(m[2], 16), b: parseInt(m[3], 16) };
}

let draftCustEmblem = '';
let draftCustColorHex = '#d99b38';

export function renderCustomizeModal(state: GameState, dispatch: DispatchFn, initDraft = false): void {
  if (state.playerId < 0) return;
  const p = state.nations[state.playerId];
  if (!p) return;

  const nameInput = el<HTMLInputElement>('cust-name-input');
  const colorPicker = el<HTMLInputElement>('cust-color-picker');

  if (initDraft) {
    draftCustEmblem = p.emblem || '';
    draftCustColorHex = rgbToHex(p.color.r, p.color.g, p.color.b);
    if (nameInput) nameInput.value = p.name;
    if (colorPicker) colorPicker.value = draftCustColorHex;
  } else if (colorPicker) {
    draftCustColorHex = colorPicker.value;
  }

  const updatePreview = () => {
    const nm = (nameInput?.value.trim() || p.name).slice(0, 36);
    const sw = el('cust-preview-swatch');
    const lbl = el('cust-preview-name');
    const mapLbl = el('cust-preview-maplabel');
    if (sw) sw.style.background = draftCustColorHex;
    if (lbl) lbl.textContent = draftCustEmblem ? `${draftCustEmblem} ${nm}` : nm;
    if (mapLbl) mapLbl.textContent = (draftCustEmblem ? `${draftCustEmblem} ` : '') + nm.toUpperCase();
  };
  updatePreview();

  const presetsEl = el('cust-color-presets');
  if (presetsEl) {
    presetsEl.innerHTML = '';
    for (const preset of CUSTOM_COLOR_PRESETS) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'cust-swatch-btn' + (draftCustColorHex.toLowerCase() === preset.hex.toLowerCase() ? ' active' : '');
      btn.title = preset.name;
      btn.style.background = preset.hex;
      btn.onclick = () => {
        draftCustColorHex = preset.hex;
        if (colorPicker) colorPicker.value = preset.hex;
        renderCustomizeModal(state, dispatch, false);
      };
      presetsEl.appendChild(btn);
    }
  }

  const emblemGrid = el('cust-emblem-grid');
  if (emblemGrid) {
    emblemGrid.innerHTML = '';
    for (const sym of NATION_EMBLEMS) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'cust-emblem-btn' + (draftCustEmblem === sym ? ' active' : '');
      btn.textContent = sym === '' ? 'None' : sym;
      btn.onclick = () => {
        draftCustEmblem = sym;
        renderCustomizeModal(state, dispatch, false);
      };
      emblemGrid.appendChild(btn);
    }
  }

  const applyBtn = el<HTMLButtonElement>('cust-btn-apply');
  if (applyBtn) {
    applyBtn.onclick = () => {
      const rgb = hexToRgb(draftCustColorHex);
      const nextName = (nameInput?.value || '').trim();
      dispatch({
        type: 'customize_nation',
        name: nextName || p.name,
        r: rgb ? rgb.r : p.color.r,
        g: rgb ? rgb.g : p.color.g,
        b: rgb ? rgb.b : p.color.b,
        emblem: draftCustEmblem,
      });
      audio.play('click');
      el('customize-modal')?.classList.remove('open');
    };
  }

  const resetBtn = el<HTMLButtonElement>('cust-btn-reset');
  if (resetBtn) {
    resetBtn.onclick = () => {
      const origCountry = state.countries[p.id];
      const origName = origCountry ? origCountry.name : p.name;
      const origColor = getNationColor(origName, p.id);
      draftCustEmblem = '';
      draftCustColorHex = rgbToHex(origColor.r, origColor.g, origColor.b);
      if (nameInput) nameInput.value = origName;
      if (colorPicker) colorPicker.value = draftCustColorHex;
      dispatch({
        type: 'customize_nation',
        name: origName,
        r: origColor.r,
        g: origColor.g,
        b: origColor.b,
        emblem: '',
      });
      audio.play('click');
      renderCustomizeModal(state, dispatch, true);
    };
  }
}

