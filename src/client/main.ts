import worldAtlas from 'world-atlas/countries-110m.json';
import * as topojson from 'topojson-client';
import {
  BUILDING_DEFS,
  BuildingType,
  GameState,
  GRID_H,
  GRID_W,
  MAJOR_PICKS,
  MAP_H,
  MAP_W,
  TILE_SIZE,
  UnitType,
} from '../shared/gameData.ts';
import {
  applyCommand,
  seedInitialNationSetup,
  stepSimulation,
} from '../shared/gameCommands.ts';
import {
  canPlaceBuilding,
  isAirUnit,
  isNavalUnit,
  recomputeAllSupply,
  recomputeBuildingStats,
} from '../shared/gameSim.ts';
import {
  buildBaseGeography,
  createInitialGameState,
  findCountryAtWorld,
  formatShort,
  getNationColor,
  worldToTile,
} from '../shared/mapGeometry.ts';
import {
  applyDelta,
  applyFullSnapshot,
  GameCommand,
} from '../shared/protocol.ts';
import { audio } from './audio.ts';
import {
  clearFormablePreview,
  positionProvincePopup,
  pushEvent,
  renderFormablesModal,
  renderIdeologyModal,
  renderMilitaryModal,
  renderMpLobbyModal,
  renderPolicyModal,
  renderProvincePopup,
  renderResearchModal,
  renderSidePanel,
  renderCustomizeModal,
  syncFactoryAllocUI,
  syncStrikeUI,
  UiCallbacks,
  updateForeignSection,
  updateProdSliderLabel,
  updateSelectionHUD,
  updateTopHUD,
} from './modals.ts';
import { MultiplayerClient } from './mpClient.ts';
import { MapRenderer } from './renderer.ts';

function el<T extends HTMLElement = HTMLElement>(id: string): T | null {
  return document.getElementById(id) as T | null;
}

const canvas = el<HTMLCanvasElement>('game-canvas')!;
const state: GameState = createInitialGameState(false);
const renderer = new MapRenderer(canvas);
const mp = new MultiplayerClient();

let allocSendTimer: number | null = null;
let prodSendTimer: number | null = null;

// Wire simulation notification & victory hooks for offline single-player
state.onNotify = (nationId, text, sound) => {
  if (nationId !== state.playerId) return;
  pushEvent(state, text);
  if (sound) audio.play(sound);
};

state.onGameOverForNation = (nationId, won, message) => {
  if (nationId !== state.playerId) return;
  showVictoryModal(won, message);
};

function showVictoryModal(won: boolean, message: string): void {
  state.phase = 'GAME_OVER';
  const titleEl = el('victory-title');
  const descEl = el('victory-desc');
  const statsEl = el('victory-stats');
  if (titleEl) {
    titleEl.textContent = won ? 'GLOBAL HEGEMONY ACHIEVED' : 'NATION CAPITULATED';
    titleEl.style.color = won ? '#2ea873' : '#dc4c4c';
  }
  if (descEl) descEl.textContent = message;
  const p = state.playerId >= 0 ? state.nations[state.playerId] : null;
  if (statsEl) {
    statsEl.innerHTML = `
      <div class="stat-cell"><div class="stat-k">Time Survived</div><div class="stat-v tabular">${Math.round(state.simTime)}s</div></div>
      <div class="stat-cell"><div class="stat-k">Territory</div><div class="stat-v tabular">${p ? p.totalOwnedTiles : 0} tiles</div></div>
      <div class="stat-cell"><div class="stat-k">Wars / Annexed</div><div class="stat-v tabular">${state.stats.warsWon} / ${state.stats.annexed}</div></div>
      <div class="stat-cell"><div class="stat-k">Peak Divisions</div><div class="stat-v tabular">${state.stats.peakDivs}</div></div>
    `;
  }
  const modal = el('victory-modal');
  if (modal) modal.classList.add('open');
  audio.play(won ? 'annex' : 'war');
}

function dispatchCommand(cmd: GameCommand): void {
  if (state.phase !== 'PLAYING' || state.playerId < 0) return;
  if (mp.isOnlineMatch()) {
    mp.sendCommand(cmd);
  } else {
    applyCommand(state, state.playerId, cmd);
    refreshOpenPanelsAfterAction();
  }
}

function refreshOpenPanelsAfterAction(): void {
  updateTopHUD(state, mp);
  updateSelectionHUD(state);
  syncFactoryAllocUI(state);
  updateProdSliderLabel(state);
  if (state.strikeMenuOpen) syncStrikeUI(state);
  if (state.selectedProvinceId >= 0) renderProvincePopup(state);
  if (state.selectedCountryId >= 0) renderSidePanel(state, mp, dispatchCommand, callbacks);
}

// ============================================================================
// SETTINGS & MOBILE MODE
// ============================================================================
function loadSettings(): void {
  try {
    const raw = localStorage.getItem('iron_frontline_settings');
    if (raw) {
      const parsed = JSON.parse(raw);
      if (typeof parsed.mobileMode === 'boolean') state.settings.mobileMode = parsed.mobileMode;
      if (typeof parsed.edgePan === 'boolean') state.settings.edgePan = parsed.edgePan;
    } else if (window.matchMedia && window.matchMedia('(pointer: coarse)').matches) {
      state.settings.mobileMode = true;
    }
  } catch {
    // ignore
  }
}

function saveSettings(): void {
  try {
    localStorage.setItem('iron_frontline_settings', JSON.stringify(state.settings));
  } catch {
    // ignore
  }
}

function syncTopBarHeight(): void {
  const bar = el('top-bar');
  if (!bar) return;
  const h = bar.offsetHeight;
  if (h > 0) {
    document.documentElement.style.setProperty('--top-bar-h', `${h}px`);
  }
}

function applySettingsUI(): void {
  document.body.classList.toggle('mobile-mode', !!state.settings.mobileMode);
  const mobBtn = el('setting-mobile-btn');
  if (mobBtn) {
    mobBtn.textContent = state.settings.mobileMode ? 'On (Landscape)' : 'Off';
    mobBtn.classList.toggle('active', !!state.settings.mobileMode);
  }
  const edgeBtn = el('setting-edgepan-btn');
  if (edgeBtn) {
    edgeBtn.textContent = state.settings.edgePan ? 'On' : 'Off';
    edgeBtn.classList.toggle('active', !!state.settings.edgePan);
  }
  const audBtn = el('setting-audio-btn');
  if (audBtn) {
    audBtn.textContent = audio.muted ? 'Muted' : 'On';
    audBtn.classList.toggle('active', !audio.muted);
  }
  const muteBtn = el('btn-mute');
  if (muteBtn) muteBtn.textContent = audio.muted ? 'Muted' : 'Audio';
  const retRow = el('settings-menu-return-row');
  if (retRow) retRow.style.display = state.phase === 'PLAYING' || state.phase === 'SELECT_COUNTRY' || mp.isInRoom() ? 'flex' : 'none';
  updateMobileTouchBar();
  syncTopBarHeight();
  renderer.resizeMainCanvas();
  if (state.selectedProvinceId >= 0) positionProvincePopup(state, renderer);
}

function updateMobileTouchBar(): void {
  const bar = el('mobile-touch-bar');
  if (!bar) return;
  const active = state.settings.mobileMode && (state.phase === 'PLAYING' || state.phase === 'SELECT_COUNTRY');
  bar.classList.toggle('playing', active);
  el('mt-pan')?.classList.toggle('active', state.touchMode === 'pan');
  el('mt-box')?.classList.toggle('active', state.touchMode === 'box');
  el('mt-order')?.classList.toggle('active', state.touchMode === 'order');
  const cancelBtn = el('mt-cancel');
  if (cancelBtn) {
    cancelBtn.style.display = (state.buildMode || state.strikeMode || state.frontlineDrawMode) ? 'inline-block' : 'none';
  }
}

function setTouchMode(mode: 'pan' | 'box' | 'order'): void {
  state.touchMode = mode;
  updateMobileTouchBar();
}

function toggleFullscreen(): void {
  const docEl = document.documentElement;
  if (!document.fullscreenElement) {
    if (docEl.requestFullscreen) docEl.requestFullscreen().catch(() => {});
    if (screen.orientation && (screen.orientation as any).lock) {
      (screen.orientation as any).lock('landscape').catch(() => {});
    }
  } else if (document.exitFullscreen) {
    document.exitFullscreen().catch(() => {});
  }
}

// ============================================================================
// CAMERA HELPERS
// ============================================================================
function clampCamera(): void {
  const minZoom = Math.max(window.innerWidth / MAP_W, window.innerHeight / MAP_H) * 0.9;
  state.cam.zoom = Math.max(minZoom, Math.min(7.5, state.cam.zoom));
  const halfW = (window.innerWidth / 2) / state.cam.zoom;
  const halfH = (window.innerHeight / 2) / state.cam.zoom;
  if (halfW * 2 >= MAP_W) state.cam.x = MAP_W / 2;
  else state.cam.x = Math.max(halfW, Math.min(MAP_W - halfW, state.cam.x));
  if (halfH * 2 >= MAP_H) state.cam.y = MAP_H / 2;
  else state.cam.y = Math.max(halfH, Math.min(MAP_H - halfH, state.cam.y));
}

function fitWorldCamera(): void {
  const zx = window.innerWidth / MAP_W;
  const zy = window.innerHeight / MAP_H;
  state.cam.zoom = Math.max(zx, zy) * 1.02;
  state.cam.x = MAP_W * 0.52;
  state.cam.y = MAP_H * 0.48;
  clampCamera();
}

function focusCameraOn(wx: number, wy: number, zoom?: number): void {
  if (zoom !== undefined) state.cam.zoom = zoom;
  state.cam.x = wx;
  state.cam.y = wy;
  clampCamera();
}

function zoomAtScreenPoint(sx: number, sy: number, factor: number): void {
  const before = renderer.screenToWorld(state, sx, sy);
  state.cam.zoom *= factor;
  clampCamera();
  const after = renderer.screenToWorld(state, sx, sy);
  state.cam.x += before.x - after.x;
  state.cam.y += before.y - after.y;
  clampCamera();
}

// ============================================================================
// MODALS, MENUS & FLOWS
// ============================================================================
const ALL_MODALS = [
  'research-modal',
  'policy-modal',
  'ideology-modal',
  'military-modal',
  'formables-modal',
  'customize-modal',
  'settings-modal',
  'mp-lobby-modal',
];

function closeAllModals(exceptId?: string): void {
  for (const id of ALL_MODALS) {
    if (id !== exceptId) el(id)?.classList.remove('open');
  }
}

function openModal(id: string): void {
  closeAllModals(id);
  el(id)?.classList.add('open');
}

function openMainMenu(): void {
  closeAllModals();
  state.phase = 'MAIN_MENU';
  state.playerId = -1;
  state.selectedCountryId = -1;
  state.selectedProvinceId = -1;
  state.buildMenuOpen = false;
  state.buildMode = null;
  state.strikeMenuOpen = false;
  state.strikeMode = null;
  state.frontlineDrawMode = false;
  clearFormablePreview(state);

  el('top-bar')!.style.display = 'none';
  el('select-banner')?.classList.remove('open');
  el('side-panel')?.classList.remove('open');
  el('province-popup')?.classList.remove('open');
  el('bottom-bar')!.style.display = 'none';
  el('build-palette')?.classList.remove('open');
  el('strike-palette')?.classList.remove('open');
  el('controls-hint')!.style.display = 'none';
  el('main-menu-overlay')?.classList.add('open');
  applySettingsUI();
  fitWorldCamera();
}

function enterCountrySelectMode(): void {
  closeAllModals();
  state.phase = 'SELECT_COUNTRY';
  state.playerId = -1;
  state.selectedCountryId = -1;
  state.selectedProvinceId = -1;
  el('main-menu-overlay')?.classList.remove('open');
  el('top-bar')!.style.display = 'flex';
  el('top-bar')?.classList.remove('in-game');
  el('player-nation-tag')!.style.display = 'none';
  el('resource-strip')!.style.display = 'none';
  el('top-actions')!.style.display = 'none';
  el('bottom-bar')!.style.display = 'none';
  el('controls-hint')!.style.display = 'none';
  el('select-banner')?.classList.add('open');
  updateSelectBannerMpState();
  applySettingsUI();
  syncTopBarHeight();
  fitWorldCamera();
}

function updateSelectBannerMpState(): void {
  const banner = el('select-banner');
  if (!banner) return;
  const mpBar = el('mp-select-info');
  const mpLabel = el('mp-select-status-text');
  const mpBackBtn = el('mp-select-back-lobby');
  if (mp.isInRoom()) {
    if (mpBar) mpBar.style.display = 'flex';
    const picked = mp.state.yourNationId >= 0 ? state.countries[mp.state.yourNationId]?.name : 'None yet';
    const readyCnt = mp.state.players.filter(p => p.nationId >= 0).length;
    if (mpLabel) {
      mpLabel.textContent = `Room ${mp.state.roomId} · Your Nation: ${picked} · ${readyCnt}/${mp.state.players.length} Ready`;
    }
    if (mpBackBtn) mpBackBtn.textContent = 'Back to Room Lobby';
  } else {
    if (mpBar) mpBar.style.display = 'none';
  }

  // Update quick picks to reflect claimed nations in MP
  const qp = el('quick-picks');
  if (qp) {
    const claimedByOther = new Map<number, string>();
    if (mp.isInRoom()) {
      for (const pl of mp.state.players) {
        if (pl.nationId >= 0 && pl.clientId !== mp.state.clientId) {
          claimedByOther.set(pl.nationId, pl.name);
        }
      }
    }
    qp.querySelectorAll<HTMLButtonElement>('.quick-pick-btn').forEach(btn => {
      const cid = Number(btn.dataset.cid);
      const claimer = claimedByOther.get(cid);
      btn.disabled = !!claimer;
      btn.classList.toggle('active', mp.isInRoom() && mp.state.yourNationId === cid);
      btn.title = claimer ? `Claimed by ${claimer}` : '';
    });
  }
}

function selectPlayerNation(cid: number): void {
  if (cid < 0 || cid >= state.countries.length) return;
  const c = state.countries[cid];
  if (!c || c.totalTiles === 0) return;

  if (mp.isInRoom()) {
    const taken = mp.state.players.find(pl => pl.nationId === cid && pl.clientId !== mp.state.clientId);
    if (taken) {
      pushEvent(state, `${c.name} is already claimed by ${taken.name}.`);
      return;
    }
    mp.claimNation(cid);
    audio.play('click');
    mp.state.browsingMap = false;
    el('select-banner')?.classList.remove('open');
    el('side-panel')?.classList.remove('open');
    openModal('mp-lobby-modal');
    renderMpLobbyModal(state, mp, callbacks);
    return;
  }

  // Single-player start
  state.playerId = cid;
  const pn = state.nations[cid];
  pn.isAI = false;
  pn.money = Math.max(pn.money, 230);
  pn.manpower = Math.max(pn.manpower, 3400);
  pn.goods = Math.max(pn.goods, 110);
  pn.infEquip = Math.max(pn.infEquip, 250);

  state.phase = 'PLAYING';
  state.speed = 1;
  state.simTime = 0;
  state.peaceEraAnnounced = false;
  state.selectedCountryId = -1;
  state.selectedProvinceId = -1;
  state.events = [];

  el('select-banner')?.classList.remove('open');
  el('side-panel')?.classList.remove('open');
  el('top-bar')!.style.display = 'flex';
  el('top-bar')?.classList.add('in-game');
  el('player-nation-tag')!.style.display = 'flex';
  el('resource-strip')!.style.display = 'flex';
  el('top-actions')!.style.display = 'flex';
  el('bottom-bar')!.style.display = 'flex';
  el('controls-hint')!.style.display = 'block';
  syncTopBarHeight();

  focusCameraOn(pn.capitalX, pn.capitalY, Math.max(1.5, 58 / Math.max(16, Math.sqrt(Math.max(1, c.totalTiles)) * 2.2)));
  pushEvent(state, `Commanding ${pn.name}. Click Province dots (●) to train divisions & ships!`);
  pushEvent(state, '75s Peace Window active before world powers begin border wars.');
  audio.play('annex');
  applySettingsUI();
  updateTopHUD(state, mp);
  updateSelectionHUD(state);
  syncFactoryAllocUI(state);
  updateProdSliderLabel(state);
}

function returnToMainMenu(): void {
  if (mp.isInRoom()) {
    mp.leaveRoom();
  }
  resetLocalCampaignWorld();
  openMainMenu();
}

function resetLocalCampaignWorld(): void {
  state.wars.clear();
  state.allies.clear();
  state.justifications.clear();
  state.selectedDivIds.clear();
  state.activeMissiles = [];
  state.blastFlashes = [];
  state.nukeZones = [];
  state.navalTracers = [];
  state.frontlines = [];
  state.trainingQueue = [];
  state.events = [];
  state.simTime = 0;
  state.speed = 1;
  state.stats = { warsWon: 0, annexed: 0, peakDivs: 0 };

  for (let i = 0; i < state.tileCountry.length; i++) {
    state.tileOwner[i] = state.tileCountry[i];
  }
  for (const c of state.countries) {
    c.controller = c.id;
    c.ownerTileCounts.clear();
    if (c.totalTiles > 0) c.ownerTileCounts.set(c.id, c.totalTiles);
  }
  for (const prov of state.provinces) {
    prov.controller = prov.countryId;
    prov.ownerTileCounts.clear();
    if (prov.totalTiles > 0) prov.ownerTileCounts.set(prov.countryId, prov.totalTiles);
  }
  for (const n of state.nations) {
    const origName = state.countries[n.id].name;
    n.name = origName;
    n.emblem = '';
    n.color = getNationColor(origName, n.id);
    n.alive = state.countries[n.id].totalTiles > 0;
    n.isAI = true;
    n.autoCapture = false;
    n.playerName = null;
    n.formedId = null;
    n.formedBonuses = null;
    n.unlockedTechs.clear();
    n.activeTech = null;
    n.techProgress = 0;
    n.completedFocuses.clear();
    n.activeFocus = null;
    n.focusProgress = 0;
    n.draftPolicy = 'volunteer';
    n.econPolicy = 'balanced';
    n.statePolicy = 'civil_rule';
    n.missiles = 0;
    n.nukes = 0;
    n.enrichmentProg = 0;
    n.allocGov = 0.40;
    n.allocGoods = 0.30;
    n.allocMil = 0.30;
    n.tankProdShare = 0;
    n.totalOwnedTiles = state.countries[n.id].totalTiles;
    n.relations.clear();
    n.relCooldowns.clear();
    n._bonusesDirty = true;
    state.labelDirtySet.add(n.id);
  }
  seedInitialNationSetup(state);
  recomputeAllSupply(state, true);
  state.tilesDirty = true;
  state.buildingsDirty = true;
}

function toggleBuildMenu(force?: boolean): void {
  const open = force !== undefined ? force : !state.buildMenuOpen;
  state.buildMenuOpen = open;
  el('build-palette')?.classList.toggle('open', open);
  el('btn-build-menu')?.classList.toggle('active', open);
  if (open) {
    toggleStrikeMenu(false);
    syncFactoryAllocUI(state);
    updateProdSliderLabel(state);
  } else {
    state.buildMode = null;
    document.querySelectorAll('.build-btn').forEach(b => b.classList.remove('active'));
    canvas.classList.remove('crosshair');
  }
  updateMobileTouchBar();
}

function toggleStrikeMenu(force?: boolean): void {
  const open = force !== undefined ? force : !state.strikeMenuOpen;
  state.strikeMenuOpen = open;
  el('strike-palette')?.classList.toggle('open', open);
  el('btn-strike-menu')?.classList.toggle('active', open);
  if (open) {
    toggleBuildMenu(false);
    syncStrikeUI(state);
  } else {
    state.strikeMode = null;
    canvas.classList.remove('crosshair');
  }
  updateMobileTouchBar();
}

function setGameSpeed(spd: number): void {
  if (mp.isOnlineMatch()) {
    if (!mp.state.isHost) {
      pushEvent(state, 'Only the room host can adjust match speed.');
      return;
    }
    mp.setSpeed(spd);
    return;
  }
  state.speed = spd;
  document.querySelectorAll<HTMLButtonElement>('.speed-btn').forEach(btn => {
    btn.classList.toggle('active', Number(btn.dataset.speed) === spd);
  });
}

const callbacks: UiCallbacks = {
  closeAllModals,
  openModal,
  focusCameraOn,
  enterCountrySelectMapBrowse: enterCountrySelectMode,
  returnToMainMenu,
};

// ============================================================================
// MULTIPLAYER CALLBACKS
// ============================================================================
mp.callbacks = {
  onStatusChange: () => {
    updateTopHUD(state, mp);
    if (el('mp-lobby-modal')?.classList.contains('open')) {
      renderMpLobbyModal(state, mp, callbacks);
    }
    if (state.phase === 'SELECT_COUNTRY') {
      updateSelectBannerMpState();
      if (state.selectedCountryId >= 0) renderSidePanel(state, mp, dispatchCommand, callbacks);
    }
  },
  onRoomList: () => {
    if (el('mp-lobby-modal')?.classList.contains('open')) {
      renderMpLobbyModal(state, mp, callbacks);
    }
  },
  onRoomState: (msg) => {
    updateTopHUD(state, mp);
    if (msg.phase === 'LOBBY') {
      if (!mp.state.browsingMap && state.phase !== 'PLAYING') {
        el('main-menu-overlay')?.classList.remove('open');
        openModal('mp-lobby-modal');
      }
      if (state.phase === 'SELECT_COUNTRY') {
        updateSelectBannerMpState();
        if (state.selectedCountryId >= 0) renderSidePanel(state, mp, dispatchCommand, callbacks);
      }
      if (el('mp-lobby-modal')?.classList.contains('open')) {
        renderMpLobbyModal(state, mp, callbacks);
      }
    }
  },
  onSnapshot: (snap) => {
    applyFullSnapshot(state, snap);
    recomputeBuildingStats(state);
    for (const n of state.nations) {
      if (n.alive) state.labelDirtySet.add(n.id);
    }
    renderer.rebuildTerritoryCanvas(state);

    if (mp.state.phase !== 'PLAYING') {
      updateTopHUD(state, mp);
      if (state.phase === 'SELECT_COUNTRY') {
        updateSelectBannerMpState();
        if (state.selectedCountryId >= 0) renderSidePanel(state, mp, dispatchCommand, callbacks);
      }
      if (el('mp-lobby-modal')?.classList.contains('open')) {
        renderMpLobbyModal(state, mp, callbacks);
      }
      return;
    }

    state.playerId = mp.state.yourNationId;
    state.phase = 'PLAYING';
    state.selectedCountryId = -1;
    state.selectedProvinceId = -1;
    state.selectedDivIds.clear();
    state.events = [];
    mp.state.browsingMap = false;

    closeAllModals();
    el('main-menu-overlay')?.classList.remove('open');
    el('select-banner')?.classList.remove('open');
    el('side-panel')?.classList.remove('open');
    el('victory-modal')?.classList.remove('open');
    el('top-bar')!.style.display = 'flex';
    el('top-bar')?.classList.add('in-game');
    el('player-nation-tag')!.style.display = 'flex';
    el('resource-strip')!.style.display = 'flex';
    el('top-actions')!.style.display = 'flex';
    el('bottom-bar')!.style.display = 'flex';
    el('controls-hint')!.style.display = 'block';
    syncTopBarHeight();

    const pn = state.nations[state.playerId];
    if (pn) {
      const c = state.countries[pn.id];
      focusCameraOn(pn.capitalX, pn.capitalY, Math.max(1.5, 58 / Math.max(16, Math.sqrt(Math.max(1, c?.totalTiles || 16)) * 2.2)));
      pushEvent(state, `Online Match Started! Commanding ${pn.name} in Room ${mp.state.roomId}.`);
    }
    audio.play('annex');
    applySettingsUI();
    refreshOpenPanelsAfterAction();
  },
  onDelta: (delta) => {
    applyDelta(state, delta);
    // Keep selectedDivIds pruned of dead units
    const aliveIds = new Set(state.divisions.map(d => d.id));
    for (const id of [...state.selectedDivIds]) {
      if (!aliveIds.has(id)) state.selectedDivIds.delete(id);
    }
    if (state.buildingsDirty) {
      recomputeBuildingStats(state);
      state.buildingsDirty = false;
    }
    refreshOpenPanelsAfterAction();
  },
  onNotify: (text, sound) => {
    pushEvent(state, text);
    if (sound) audio.play(sound);
  },
  onGameOver: (won, message) => {
    showVictoryModal(won, message);
  },
  onError: (message) => {
    if (el('mp-lobby-modal')?.classList.contains('open')) {
      renderMpLobbyModal(state, mp, callbacks);
    } else {
      pushEvent(state, message);
    }
  },
};

// ============================================================================
// DOM EVENT WIRING
// ============================================================================
function wireDomEvents(): void {
  el('menu-btn-play')?.addEventListener('click', () => {
    audio.play('click');
    if (mp.isInRoom()) mp.leaveRoom();
    enterCountrySelectMode();
  });

  el('menu-btn-multiplayer')?.addEventListener('click', () => {
    audio.play('click');
    openModal('mp-lobby-modal');
    renderMpLobbyModal(state, mp, callbacks);
    mp.refreshRooms().catch(() => {});
  });

  el('menu-btn-settings')?.addEventListener('click', () => {
    audio.play('click');
    openModal('settings-modal');
    applySettingsUI();
  });

  el('menu-btn-guide')?.addEventListener('click', () => {
    el('menu-guide-box')?.classList.toggle('open');
  });

  // Multiplayer Lobby Events
  el('close-mp-lobby')?.addEventListener('click', () => {
    el('mp-lobby-modal')?.classList.remove('open');
    if (!mp.isOnlineMatch() && state.phase === 'MAIN_MENU') {
      el('main-menu-overlay')?.classList.add('open');
    }
  });

  el('mp-callsign-input')?.addEventListener('change', (e) => {
    mp.setPlayerName((e.target as HTMLInputElement).value);
  });

  el('mp-btn-refresh')?.addEventListener('click', () => {
    mp.refreshRooms().catch(() => {});
  });

  el('mp-btn-create')?.addEventListener('click', () => {
    const ni = el<HTMLInputElement>('mp-callsign-input');
    if (ni && ni.value.trim()) mp.setPlayerName(ni.value);
    const rn = el<HTMLInputElement>('mp-room-name-input')?.value || '';
    mp.createRoom(rn).catch(() => {});
  });

  el('mp-btn-join-code')?.addEventListener('click', () => {
    const ni = el<HTMLInputElement>('mp-callsign-input');
    if (ni && ni.value.trim()) mp.setPlayerName(ni.value);
    const code = el<HTMLInputElement>('mp-join-code-input')?.value || '';
    mp.joinRoom(code).catch(() => {});
  });

  el('mp-btn-leave-room')?.addEventListener('click', () => {
    mp.leaveRoom();
    renderMpLobbyModal(state, mp, callbacks);
  });

  el('mp-btn-start-match')?.addEventListener('click', () => {
    mp.startMatch();
  });

  el('mp-select-back-lobby')?.addEventListener('click', () => {
    mp.state.browsingMap = false;
    el('select-banner')?.classList.remove('open');
    el('side-panel')?.classList.remove('open');
    openModal('mp-lobby-modal');
    renderMpLobbyModal(state, mp, callbacks);
  });

  // Top Bar Modals & Speed
  el('btn-military')?.addEventListener('click', () => {
    if (state.phase !== 'PLAYING') return;
    openModal('military-modal');
    renderMilitaryModal(state, dispatchCommand, callbacks);
  });
  el('btn-policy')?.addEventListener('click', () => {
    if (state.phase !== 'PLAYING') return;
    openModal('policy-modal');
    renderPolicyModal(state, dispatchCommand);
  });
  el('btn-research')?.addEventListener('click', () => {
    if (state.phase !== 'PLAYING') return;
    openModal('research-modal');
    renderResearchModal(state, dispatchCommand);
  });
  el('btn-ideology')?.addEventListener('click', () => {
    if (state.phase !== 'PLAYING') return;
    openModal('ideology-modal');
    renderIdeologyModal(state, dispatchCommand);
  });
  el('btn-formables')?.addEventListener('click', () => {
    if (state.phase !== 'PLAYING') return;
    openModal('formables-modal');
    renderFormablesModal(state, dispatchCommand, callbacks);
  });
  const openCustomizeModal = () => {
    if (state.phase !== 'PLAYING') return;
    openModal('customize-modal');
    renderCustomizeModal(state, dispatchCommand, true);
  };
  el('btn-customize')?.addEventListener('click', openCustomizeModal);
  el('player-nation-tag')?.addEventListener('click', openCustomizeModal);
  el('btn-sp-customize')?.addEventListener('click', openCustomizeModal);
  el('cust-name-input')?.addEventListener('input', () => renderCustomizeModal(state, dispatchCommand, false));
  el('cust-color-picker')?.addEventListener('input', () => renderCustomizeModal(state, dispatchCommand, false));
  el('btn-settings')?.addEventListener('click', () => {
    openModal('settings-modal');
    applySettingsUI();
  });
  el('btn-mute')?.addEventListener('click', () => {
    audio.muted = !audio.muted;
    applySettingsUI();
  });

  document.querySelectorAll<HTMLButtonElement>('.speed-btn').forEach(btn => {
    btn.addEventListener('click', () => setGameSpeed(Number(btn.dataset.speed)));
  });

  // Close Modal Buttons
  el('close-research')?.addEventListener('click', () => el('research-modal')?.classList.remove('open'));
  el('close-policy')?.addEventListener('click', () => el('policy-modal')?.classList.remove('open'));
  el('close-ideology')?.addEventListener('click', () => el('ideology-modal')?.classList.remove('open'));
  el('close-military')?.addEventListener('click', () => el('military-modal')?.classList.remove('open'));
  el('close-formables')?.addEventListener('click', () => el('formables-modal')?.classList.remove('open'));
  el('close-customize')?.addEventListener('click', () => el('customize-modal')?.classList.remove('open'));
  el('close-settings')?.addEventListener('click', () => el('settings-modal')?.classList.remove('open'));

  // Settings Modal Controls
  el('setting-mobile-btn')?.addEventListener('click', () => {
    state.settings.mobileMode = !state.settings.mobileMode;
    if (state.settings.mobileMode) state.settings.edgePan = false;
    saveSettings();
    applySettingsUI();
  });
  el('setting-fullscreen-btn')?.addEventListener('click', toggleFullscreen);
  el('setting-edgepan-btn')?.addEventListener('click', () => {
    state.settings.edgePan = !state.settings.edgePan;
    saveSettings();
    applySettingsUI();
  });
  el('setting-audio-btn')?.addEventListener('click', () => {
    audio.muted = !audio.muted;
    applySettingsUI();
  });
  el('setting-return-menu-btn')?.addEventListener('click', () => {
    el('settings-modal')?.classList.remove('open');
    returnToMainMenu();
  });

  // Side Panel Actions
  el('sp-close')?.addEventListener('click', () => {
    state.selectedCountryId = -1;
    el('side-panel')?.classList.remove('open');
  });
  el('btn-play-country')?.addEventListener('click', () => {
    if (state.selectedCountryId >= 0) selectPlayerNation(state.selectedCountryId);
  });
  el('btn-sp-open-build')?.addEventListener('click', () => toggleBuildMenu(true));
  el('btn-sp-open-military')?.addEventListener('click', () => {
    openModal('military-modal');
    renderMilitaryModal(state, dispatchCommand, callbacks);
  });
  el('btn-sp-open-policy')?.addEventListener('click', () => {
    openModal('policy-modal');
    renderPolicyModal(state, dispatchCommand);
  });
  el('btn-improve-rel')?.addEventListener('click', () => {
    const cid = state.selectedCountryId;
    if (cid < 0) return;
    const tid = state.countries[cid].controller >= 0 ? state.countries[cid].controller : cid;
    dispatchCommand({ type: 'improve_relations', targetNationId: tid });
    audio.play('click');
  });
  el('btn-offer-ally')?.addEventListener('click', () => {
    const cid = state.selectedCountryId;
    if (cid < 0) return;
    const tid = state.countries[cid].controller >= 0 ? state.countries[cid].controller : cid;
    dispatchCommand({ type: 'offer_alliance', targetNationId: tid });
    audio.play('click');
  });
  el('btn-break-ally')?.addEventListener('click', () => {
    const cid = state.selectedCountryId;
    if (cid < 0) return;
    const tid = state.countries[cid].controller >= 0 ? state.countries[cid].controller : cid;
    dispatchCommand({ type: 'break_alliance', targetNationId: tid });
    audio.play('click');
  });
  el('btn-declare-war')?.addEventListener('click', () => {
    const cid = state.selectedCountryId;
    if (cid < 0) return;
    const tid = state.countries[cid].controller >= 0 ? state.countries[cid].controller : cid;
    dispatchCommand({ type: 'declare_war', targetNationId: tid });
    audio.play('war');
  });

  // Province Popup Spawn Buttons
  el('pp-close')?.addEventListener('click', () => {
    state.selectedProvinceId = -1;
    el('province-popup')?.classList.remove('open');
  });
  const bindUnitSpawn = (btnId: string, unitType: UnitType) => {
    el(btnId)?.addEventListener('click', () => {
      if (state.selectedProvinceId < 0) return;
      dispatchCommand({ type: 'queue_unit', provId: state.selectedProvinceId, unitType });
      audio.play('click');
    });
  };
  bindUnitSpawn('pp-spawn-inf', 'infantry');
  bindUnitSpawn('pp-spawn-arm', 'armor');
  bindUnitSpawn('pp-spawn-warship', 'warship');
  bindUnitSpawn('pp-spawn-sub', 'submarine');
  bindUnitSpawn('pp-spawn-fighter', 'fighter');
  bindUnitSpawn('pp-spawn-bomber', 'bomber');

  // Bottom Bar & Drawers
  el('btn-build-menu')?.addEventListener('click', () => toggleBuildMenu());
  el('btn-close-build')?.addEventListener('click', () => toggleBuildMenu(false));
  el('btn-strike-menu')?.addEventListener('click', () => toggleStrikeMenu());
  el('btn-close-strike')?.addEventListener('click', () => toggleStrikeMenu(false));

  document.querySelectorAll<HTMLButtonElement>('.build-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      const bType = btn.dataset.build as BuildingType;
      if (bType === 'airbase' && state.playerId >= 0 && !state.nations[state.playerId].unlockedTechs.has('air_1')) {
        pushEvent(state, 'Unlock Propeller Fighters tech in Air & Strategic first.');
        return;
      }
      if (bType === 'silo' && state.playerId >= 0 && !state.nations[state.playerId].unlockedTechs.has('mis_1')) {
        pushEvent(state, 'Unlock Ballistic Rocketry tech in Air & Strategic first.');
        return;
      }
      state.buildMode = state.buildMode === bType ? null : bType;
      document.querySelectorAll('.build-btn').forEach(b => b.classList.toggle('active', b === btn && !!state.buildMode));
      canvas.classList.toggle('crosshair', !!state.buildMode);
      updateMobileTouchBar();
    });
  });

  // Factory Allocation Sliders
  const bindAllocSlider = (sliderId: string, key: 'allocGov' | 'allocGoods' | 'allocMil') => {
    el(sliderId)?.addEventListener('input', (e) => {
      if (state.playerId < 0) return;
      const p = state.nations[state.playerId];
      const v = Math.max(0, Math.min(1, Number((e.target as HTMLInputElement).value) / 100));
      // Optimistic local UI update
      const rem = Math.max(0, 1 - v);
      const otherKeys = (['allocGov', 'allocGoods', 'allocMil'] as const).filter(k => k !== key);
      const otherSum = p[otherKeys[0]] + p[otherKeys[1]];
      p[key] = v;
      if (otherSum > 0.001) {
        p[otherKeys[0]] = rem * (p[otherKeys[0]] / otherSum);
        p[otherKeys[1]] = rem * (p[otherKeys[1]] / otherSum);
      } else {
        p[otherKeys[0]] = rem * 0.5;
        p[otherKeys[1]] = rem * 0.5;
      }
      syncFactoryAllocUI(state);
      if (mp.isOnlineMatch()) {
        if (allocSendTimer !== null) window.clearTimeout(allocSendTimer);
        allocSendTimer = window.setTimeout(() => {
          dispatchCommand({ type: 'set_alloc', changedKey: key, value: v });
        }, 60);
      } else {
        dispatchCommand({ type: 'set_alloc', changedKey: key, value: v });
      }
    });
  };
  bindAllocSlider('alloc-gov-slider', 'allocGov');
  bindAllocSlider('alloc-goods-slider', 'allocGoods');
  bindAllocSlider('alloc-mil-slider', 'allocMil');

  el('prod-slider')?.addEventListener('input', (e) => {
    if (state.playerId < 0) return;
    const p = state.nations[state.playerId];
    const v = Math.max(0, Math.min(1, Number((e.target as HTMLInputElement).value) / 100));
    p.tankProdShare = v;
    updateProdSliderLabel(state);
    if (mp.isOnlineMatch()) {
      if (prodSendTimer !== null) window.clearTimeout(prodSendTimer);
      prodSendTimer = window.setTimeout(() => {
        dispatchCommand({ type: 'set_tank_share', value: v });
      }, 60);
    } else {
      dispatchCommand({ type: 'set_tank_share', value: v });
    }
  });

  // Strike Drawer Buttons
  el('btn-build-missile')?.addEventListener('click', () => {
    dispatchCommand({ type: 'assemble_missile' });
    audio.play('click');
  });
  el('btn-build-nuke')?.addEventListener('click', () => {
    dispatchCommand({ type: 'enrich_nuke' });
    audio.play('click');
  });
  el('btn-launch-missile')?.addEventListener('click', () => {
    state.strikeMode = state.strikeMode === 'missile' ? null : 'missile';
    canvas.classList.toggle('crosshair', !!state.strikeMode);
    syncStrikeUI(state);
    updateMobileTouchBar();
  });
  el('btn-launch-nuke')?.addEventListener('click', () => {
    state.strikeMode = state.strikeMode === 'nuke' ? null : 'nuke';
    canvas.classList.toggle('crosshair', !!state.strikeMode);
    syncStrikeUI(state);
    updateMobileTouchBar();
  });

  // Frontline / Auto / Split / Merge / Clear
  el('btn-frontline')?.addEventListener('click', () => {
    if (state.selectedDivIds.size === 0) {
      pushEvent(state, 'Select divisions first to draw a frontline.');
      return;
    }
    state.frontlineDrawMode = !state.frontlineDrawMode;
    el('btn-frontline')?.classList.toggle('active', state.frontlineDrawMode);
    el('frontline-banner')!.style.display = state.frontlineDrawMode ? 'block' : 'none';
    canvas.classList.toggle('crosshair', state.frontlineDrawMode);
    updateMobileTouchBar();
  });

  el('btn-auto-capture')?.addEventListener('click', () => {
    state.autoCapture = !state.autoCapture;
    dispatchCommand({ type: 'toggle_auto_capture', enabled: state.autoCapture });
    audio.play('click');
    updateTopHUD(state, mp);
  });

  el('btn-clear-frontline')?.addEventListener('click', () => {
    const ids = [...state.selectedDivIds];
    if (ids.length === 0) return;
    dispatchCommand({ type: 'clear_orders', divIds: ids });
    audio.play('click');
  });

  el('btn-split')?.addEventListener('click', () => {
    const ids = [...state.selectedDivIds];
    if (ids.length === 0) return;
    dispatchCommand({ type: 'split_units', divIds: ids });
    audio.play('click');
  });

  el('btn-merge')?.addEventListener('click', () => {
    const ids = [...state.selectedDivIds];
    if (ids.length < 2) return;
    dispatchCommand({ type: 'merge_units', divIds: ids });
    audio.play('click');
  });

  // Formable Preview Banner
  el('btn-preview-back-formables')?.addEventListener('click', () => {
    openModal('formables-modal');
    renderFormablesModal(state, dispatchCommand, callbacks);
  });
  el('btn-preview-clear')?.addEventListener('click', () => clearFormablePreview(state));

  // Victory Play Again
  el('btn-play-again')?.addEventListener('click', () => {
    el('victory-modal')?.classList.remove('open');
    returnToMainMenu();
  });

  // Mobile Touch Bar Buttons
  el('mt-pan')?.addEventListener('click', () => setTouchMode('pan'));
  el('mt-box')?.addEventListener('click', () => setTouchMode('box'));
  el('mt-order')?.addEventListener('click', () => setTouchMode('order'));
  el('mt-zoom-in')?.addEventListener('click', () => zoomAtScreenPoint(window.innerWidth / 2, window.innerHeight / 2, 1.25));
  el('mt-zoom-out')?.addEventListener('click', () => zoomAtScreenPoint(window.innerWidth / 2, window.innerHeight / 2, 0.8));
  el('mt-cancel')?.addEventListener('click', () => {
    state.buildMode = null;
    state.strikeMode = null;
    state.frontlineDrawMode = false;
    state.frontlineDraft = [];
    document.querySelectorAll('.build-btn').forEach(b => b.classList.remove('active'));
    el('btn-frontline')?.classList.remove('active');
    el('frontline-banner')!.style.display = 'none';
    canvas.classList.remove('crosshair');
    syncStrikeUI(state);
    updateMobileTouchBar();
  });
}

// ============================================================================
// CANVAS INPUT HANDLERS (MOUSE + TOUCH + KEYBOARD)
// ============================================================================
function selectSingleOrBoxDivisions(wx1: number, wy1: number, wx2: number, wy2: number, addToSel: boolean): void {
  const minX = Math.min(wx1, wx2);
  const maxX = Math.max(wx1, wx2);
  const minY = Math.min(wy1, wy2);
  const maxY = Math.max(wy1, wy2);
  if (!addToSel) state.selectedDivIds.clear();
  for (const d of state.divisions) {
    if (d.nationId !== state.playerId) continue;
    if (d.x >= minX && d.x <= maxX && d.y >= minY && d.y <= maxY) {
      state.selectedDivIds.add(d.id);
    }
  }
  updateSelectionHUD(state);
}

function findProvinceDotAt(wx: number, wy: number): number {
  if (state.phase !== 'PLAYING' || state.playerId < 0) return -1;
  const hitR = 9 / Math.max(0.6, state.cam.zoom);
  let best = -1;
  let bestD = hitR * hitR;
  for (const prov of state.provinces) {
    if (prov.controller !== state.playerId) continue;
    const d2 = (prov.x - wx) ** 2 + (prov.y - wy) ** 2;
    if (d2 <= bestD) {
      bestD = d2;
      best = prov.id;
    }
  }
  return best;
}

function findUnitAt(wx: number, wy: number): number {
  const hitR = 11 / Math.max(0.6, state.cam.zoom);
  let best = -1;
  let bestD = hitR * hitR;
  for (const d of state.divisions) {
    if (d.nationId !== state.playerId) continue;
    const d2 = (d.x - wx) ** 2 + (d.y - wy) ** 2;
    if (d2 <= bestD) {
      bestD = d2;
      best = d.id;
    }
  }
  return best;
}

function handleWorldClick(sx: number, sy: number, shiftKey: boolean): void {
  const w = renderer.screenToWorld(state, sx, sy);
  if (state.phase === 'PLAYING' && state.strikeMode) {
    dispatchCommand({ type: 'launch_strike', kind: state.strikeMode, wx: w.x, wy: w.y });
    state.strikeMode = null;
    canvas.classList.remove('crosshair');
    syncStrikeUI(state);
    updateMobileTouchBar();
    return;
  }

  if (state.phase === 'PLAYING' && state.buildMode) {
    const tIdx = worldToTile(w.x, w.y);
    if (tIdx >= 0) {
      const check = canPlaceBuilding(state, state.playerId, state.buildMode, tIdx);
      if (!check.ok) {
        pushEvent(state, check.reason);
      } else {
        dispatchCommand({ type: 'place_building', buildingType: state.buildMode, tileIdx: tIdx });
        audio.play('click');
      }
    }
    return;
  }

  if (state.phase === 'PLAYING') {
    const provId = findProvinceDotAt(w.x, w.y);
    if (provId >= 0) {
      state.selectedProvinceId = provId;
      renderProvincePopup(state);
      positionProvincePopup(state, renderer);
      audio.play('click');
      return;
    }

    const unitId = findUnitAt(w.x, w.y);
    if (unitId >= 0) {
      if (!shiftKey) state.selectedDivIds.clear();
      if (shiftKey && state.selectedDivIds.has(unitId)) state.selectedDivIds.delete(unitId);
      else state.selectedDivIds.add(unitId);
      updateSelectionHUD(state);
      audio.play('click');
      return;
    }
  }

  // Country inspection / selection
  state.selectedProvinceId = -1;
  el('province-popup')?.classList.remove('open');
  const cid = findCountryAtWorld(state, w.x, w.y);
  state.selectedCountryId = cid;
  if (cid >= 0) {
    renderSidePanel(state, mp, dispatchCommand, callbacks);
    audio.play('click');
  } else {
    el('side-panel')?.classList.remove('open');
    if (!shiftKey && state.phase === 'PLAYING') {
      state.selectedDivIds.clear();
      updateSelectionHUD(state);
    }
  }
}

function wireCanvasInputs(): void {
  canvas.addEventListener('contextmenu', (e) => e.preventDefault());

  canvas.addEventListener('wheel', (e) => {
    e.preventDefault();
    const factor = e.deltaY < 0 ? 1.15 : 1 / 1.15;
    zoomAtScreenPoint(e.clientX, e.clientY, factor);
  }, { passive: false });

  canvas.addEventListener('mousedown', (e) => {
    state.pointer.down = true;
    state.pointer.button = e.button;
    state.pointer.dragStartX = e.clientX;
    state.pointer.dragStartY = e.clientY;
    state.pointer.panStartCamX = state.cam.x;
    state.pointer.panStartCamY = state.cam.y;
    state.pointer.movedDist = 0;
    state.pointer.x = e.clientX;
    state.pointer.y = e.clientY;

    if (e.button === 1 || e.button === 2 || state.phase === 'SELECT_COUNTRY' || (e.button === 0 && e.altKey)) {
      state.pointer.isPanning = e.button !== 2;
      if (e.button === 2) {
        state.pointer.isPanning = false;
      }
    }
    if (e.button === 0 && state.phase === 'PLAYING' && state.frontlineDrawMode) {
      const w = renderer.screenToWorld(state, e.clientX, e.clientY);
      state.frontlineDraft = [{ x: w.x, y: w.y }];
    }
  });

  window.addEventListener('mousemove', (e) => {
    state.pointer.x = e.clientX;
    state.pointer.y = e.clientY;

    if (!state.pointer.down) {
      if (state.phase === 'PLAYING' || state.phase === 'SELECT_COUNTRY') {
        const w = renderer.screenToWorld(state, e.clientX, e.clientY);
        state.hoveredCountryId = findCountryAtWorld(state, w.x, w.y);
        state.hoveredProvinceId = findProvinceDotAt(w.x, w.y);
        canvas.classList.toggle('pointer', state.hoveredProvinceId >= 0 && !state.buildMode && !state.strikeMode);
      }
      return;
    }

    const dx = e.clientX - state.pointer.dragStartX;
    const dy = e.clientY - state.pointer.dragStartY;
    state.pointer.movedDist = Math.hypot(dx, dy);

    if (state.pointer.button === 1 || (state.pointer.button === 2 && state.pointer.movedDist > 6) || (state.pointer.button === 0 && state.phase === 'SELECT_COUNTRY' && state.pointer.movedDist > 5)) {
      state.pointer.isPanning = true;
      canvas.classList.add('panning');
      state.cam.x = state.pointer.panStartCamX - dx / state.cam.zoom;
      state.cam.y = state.pointer.panStartCamY - dy / state.cam.zoom;
      clampCamera();
      return;
    }

    if (state.pointer.button === 0 && state.phase === 'PLAYING') {
      if (state.frontlineDrawMode) {
        const w = renderer.screenToWorld(state, e.clientX, e.clientY);
        const last = state.frontlineDraft[state.frontlineDraft.length - 1];
        if (!last || Math.hypot(w.x - last.x, w.y - last.y) > 8) {
          state.frontlineDraft.push({ x: w.x, y: w.y });
        }
      } else if (!state.buildMode && !state.strikeMode && state.pointer.movedDist > 6) {
        state.pointer.isBoxSelect = true;
      }
    }
  });

  window.addEventListener('mouseup', (e) => {
    if (!state.pointer.down) return;
    const wasPanning = state.pointer.isPanning;
    const wasBox = state.pointer.isBoxSelect;
    const moved = state.pointer.movedDist;
    const btn = state.pointer.button;
    state.pointer.down = false;
    state.pointer.isPanning = false;
    state.pointer.isBoxSelect = false;
    canvas.classList.remove('panning');

    if (btn === 0 && state.frontlineDrawMode && state.frontlineDraft.length >= 2) {
      const ids = [...state.selectedDivIds];
      if (ids.length > 0) {
        dispatchCommand({ type: 'create_frontline', divIds: ids, points: state.frontlineDraft });
        audio.play('order');
      }
      state.frontlineDraft = [];
      state.frontlineDrawMode = false;
      el('btn-frontline')?.classList.remove('active');
      el('frontline-banner')!.style.display = 'none';
      canvas.classList.remove('crosshair');
      updateMobileTouchBar();
      return;
    }
    state.frontlineDraft = [];

    if (btn === 2 && moved <= 6 && state.phase === 'PLAYING') {
      if (state.selectedDivIds.size > 0) {
        const w = renderer.screenToWorld(state, e.clientX, e.clientY);
        dispatchCommand({ type: 'move_units', divIds: [...state.selectedDivIds], wx: w.x, wy: w.y });
        audio.play('order');
      }
      return;
    }

    if (btn === 0 && wasBox && moved > 6 && state.phase === 'PLAYING') {
      const w1 = renderer.screenToWorld(state, state.pointer.dragStartX, state.pointer.dragStartY);
      const w2 = renderer.screenToWorld(state, e.clientX, e.clientY);
      selectSingleOrBoxDivisions(w1.x, w1.y, w2.x, w2.y, e.shiftKey);
      return;
    }

    if (btn === 0 && !wasPanning && moved <= 6) {
      handleWorldClick(e.clientX, e.clientY, e.shiftKey);
    }
  });

  // Touch support (Mobile Landscape Mode)
  canvas.addEventListener('touchstart', (e) => {
    state.touchState.activeCount = e.touches.length;
    if (e.touches.length === 2) {
      e.preventDefault();
      state.touchState._wasPinching = true;
      const t0 = e.touches[0], t1 = e.touches[1];
      state.touchState.pinchDist = Math.hypot(t1.clientX - t0.clientX, t1.clientY - t0.clientY);
      state.touchState.pinchMidX = (t0.clientX + t1.clientX) / 2;
      state.touchState.pinchMidY = (t0.clientY + t1.clientY) / 2;
      state.pointer.down = false;
      return;
    }
    if (e.touches.length === 1) {
      state.touchState._wasPinching = false;
      const t = e.touches[0];
      state.pointer.down = true;
      state.pointer.button = 0;
      state.pointer.dragStartX = t.clientX;
      state.pointer.dragStartY = t.clientY;
      state.pointer.x = t.clientX;
      state.pointer.y = t.clientY;
      state.pointer.panStartCamX = state.cam.x;
      state.pointer.panStartCamY = state.cam.y;
      state.pointer.movedDist = 0;

      if (state.phase === 'PLAYING' && state.frontlineDrawMode) {
        const w = renderer.screenToWorld(state, t.clientX, t.clientY);
        state.frontlineDraft = [{ x: w.x, y: w.y }];
      }
    }
  }, { passive: false });

  canvas.addEventListener('touchmove', (e) => {
    if (e.touches.length === 2) {
      e.preventDefault();
      const t0 = e.touches[0], t1 = e.touches[1];
      const dist = Math.hypot(t1.clientX - t0.clientX, t1.clientY - t0.clientY);
      const midX = (t0.clientX + t1.clientX) / 2;
      const midY = (t0.clientY + t1.clientY) / 2;
      if (state.touchState.pinchDist > 10) {
        zoomAtScreenPoint(midX, midY, dist / state.touchState.pinchDist);
      }
      state.cam.x -= (midX - state.touchState.pinchMidX) / state.cam.zoom;
      state.cam.y -= (midY - state.touchState.pinchMidY) / state.cam.zoom;
      clampCamera();
      state.touchState.pinchDist = dist;
      state.touchState.pinchMidX = midX;
      state.touchState.pinchMidY = midY;
      return;
    }
    if (e.touches.length === 1 && state.pointer.down) {
      e.preventDefault();
      const t = e.touches[0];
      state.pointer.x = t.clientX;
      state.pointer.y = t.clientY;
      const dx = t.clientX - state.pointer.dragStartX;
      const dy = t.clientY - state.pointer.dragStartY;
      state.pointer.movedDist = Math.hypot(dx, dy);

      if (state.frontlineDrawMode && state.phase === 'PLAYING') {
        const w = renderer.screenToWorld(state, t.clientX, t.clientY);
        const last = state.frontlineDraft[state.frontlineDraft.length - 1];
        if (!last || Math.hypot(w.x - last.x, w.y - last.y) > 8) {
          state.frontlineDraft.push({ x: w.x, y: w.y });
        }
      } else if (state.touchMode === 'box' && state.phase === 'PLAYING' && state.pointer.movedDist > 8) {
        state.pointer.isBoxSelect = true;
      } else if (state.pointer.movedDist > 5) {
        state.pointer.isPanning = true;
        state.cam.x = state.pointer.panStartCamX - dx / state.cam.zoom;
        state.cam.y = state.pointer.panStartCamY - dy / state.cam.zoom;
        clampCamera();
      }
    }
  }, { passive: false });

  canvas.addEventListener('touchend', (e) => {
    if (state.touchState._wasPinching) {
      if (e.touches.length === 0) state.touchState._wasPinching = false;
      state.pointer.down = false;
      return;
    }
    if (!state.pointer.down) return;
    const moved = state.pointer.movedDist;
    const wasBox = state.pointer.isBoxSelect;
    const wasPan = state.pointer.isPanning;
    const sx = state.pointer.x;
    const sy = state.pointer.y;
    state.pointer.down = false;
    state.pointer.isPanning = false;
    state.pointer.isBoxSelect = false;

    if (state.frontlineDrawMode && state.frontlineDraft.length >= 2) {
      const ids = [...state.selectedDivIds];
      if (ids.length > 0) {
        dispatchCommand({ type: 'create_frontline', divIds: ids, points: state.frontlineDraft });
        audio.play('order');
      }
      state.frontlineDraft = [];
      state.frontlineDrawMode = false;
      el('btn-frontline')?.classList.remove('active');
      el('frontline-banner')!.style.display = 'none';
      updateMobileTouchBar();
      return;
    }

    if (wasBox && moved > 8 && state.phase === 'PLAYING') {
      const w1 = renderer.screenToWorld(state, state.pointer.dragStartX, state.pointer.dragStartY);
      const w2 = renderer.screenToWorld(state, sx, sy);
      selectSingleOrBoxDivisions(w1.x, w1.y, w2.x, w2.y, false);
      return;
    }

    if (!wasPan && moved <= 8) {
      if (state.touchMode === 'order' && state.phase === 'PLAYING' && state.selectedDivIds.size > 0 && !state.buildMode && !state.strikeMode) {
        const w = renderer.screenToWorld(state, sx, sy);
        dispatchCommand({ type: 'move_units', divIds: [...state.selectedDivIds], wx: w.x, wy: w.y });
        audio.play('order');
      } else {
        handleWorldClick(sx, sy, false);
      }
    }
  });

  // Keyboard shortcuts
  window.addEventListener('keydown', (e) => {
    const tag = (document.activeElement?.tagName || '').toLowerCase();
    if (tag === 'input' || tag === 'textarea') return;

    const k = e.key.toLowerCase();
    state.keys.add(k);

    if (k === 'escape') {
      state.buildMode = null;
      state.strikeMode = null;
      state.frontlineDrawMode = false;
      state.frontlineDraft = [];
      document.querySelectorAll('.build-btn').forEach(b => b.classList.remove('active'));
      el('btn-frontline')?.classList.remove('active');
      el('frontline-banner')!.style.display = 'none';
      canvas.classList.remove('crosshair');
      closeAllModals();
      updateMobileTouchBar();
      return;
    }

    if (state.phase !== 'PLAYING') return;
    if (k === 'b') toggleBuildMenu();
    else if (k === 'n') toggleStrikeMenu();
    else if (k === 'f') el('btn-frontline')?.click();
    else if (k === 'c') el('btn-auto-capture')?.click();
    else if (k === 'x') el('btn-split')?.click();
    else if (k === 'm') el('btn-merge')?.click();
    else if (k === ' ') {
      e.preventDefault();
      setGameSpeed(state.speed === 0 ? 1 : 0);
    } else if (k === '1') setGameSpeed(1);
    else if (k === '2') setGameSpeed(2);
    else if (k === '3' || k === '4') setGameSpeed(4);
  });

  window.addEventListener('keyup', (e) => {
    state.keys.delete(e.key.toLowerCase());
  });
}

// ============================================================================
// MAIN GAME LOOP & BOOTSTRAP
// ============================================================================
let lastFrameTime = performance.now();

function stepVisualEffectsOnly(dt: number): void {
  for (let i = state.navalTracers.length - 1; i >= 0; i--) {
    state.navalTracers[i].life -= dt;
    if (state.navalTracers[i].life <= 0) state.navalTracers.splice(i, 1);
  }
  for (let i = state.blastFlashes.length - 1; i >= 0; i--) {
    state.blastFlashes[i].life -= dt;
    if (state.blastFlashes[i].life <= 0) state.blastFlashes.splice(i, 1);
  }
  for (let i = state.nukeZones.length - 1; i >= 0; i--) {
    state.nukeZones[i].life -= dt;
    if (state.nukeZones[i].life <= 0) state.nukeZones.splice(i, 1);
  }
  for (const m of state.activeMissiles) {
    m.progress += dt / Math.max(0.1, m.duration);
  }
  state.screenShake = Math.max(0, state.screenShake - dt * 18);
  if (state.pendingDisbandTimer > 0) {
    state.pendingDisbandTimer -= dt;
    if (state.pendingDisbandTimer <= 0) state.pendingDisbandId = -1;
  }
}

function gameLoop(now: number): void {
  const realDt = Math.min(0.05, Math.max(0.001, (now - lastFrameTime) / 1000));
  lastFrameTime = now;

  // Camera WASD / Arrow / Edge Pan
  if (state.phase === 'PLAYING' || state.phase === 'SELECT_COUNTRY') {
    const panSpd = (480 / Math.max(0.6, state.cam.zoom)) * realDt;
    let moved = false;
    if (state.keys.has('w') || state.keys.has('arrowup')) { state.cam.y -= panSpd; moved = true; }
    if (state.keys.has('s') || state.keys.has('arrowdown')) { state.cam.y += panSpd; moved = true; }
    if (state.keys.has('a') || state.keys.has('arrowleft')) { state.cam.x -= panSpd; moved = true; }
    if (state.keys.has('d') || state.keys.has('arrowright')) { state.cam.x += panSpd; moved = true; }

    if (state.settings.edgePan && !state.settings.mobileMode && state.pointer.x > 0 && state.pointer.y > 0) {
      const m = 12;
      if (state.pointer.x < m) { state.cam.x -= panSpd * 0.85; moved = true; }
      else if (state.pointer.x > window.innerWidth - m) { state.cam.x += panSpd * 0.85; moved = true; }
      if (state.pointer.y < m) { state.cam.y -= panSpd * 0.85; moved = true; }
      else if (state.pointer.y > window.innerHeight - m) { state.cam.y += panSpd * 0.85; moved = true; }
    }
    if (moved) clampCamera();
  }

  // Simulation step (single-player local vs server-authoritative online)
  if (state.phase === 'PLAYING') {
    if (!mp.isOnlineMatch()) {
      stepSimulation(state, realDt);
      if (state.pendingDisbandTimer > 0) {
        state.pendingDisbandTimer -= realDt;
        if (state.pendingDisbandTimer <= 0) state.pendingDisbandId = -1;
      }
      if (state.buildingsDirty) {
        recomputeBuildingStats(state);
        state.buildingsDirty = false;
      }
    } else {
      stepVisualEffectsOnly(realDt);
    }

    if (state.tilesDirty && now - state.lastTileRenderTime > 80) {
      renderer.rebuildTerritoryCanvas(state);
      state.tilesDirty = false;
      state.lastTileRenderTime = now;
    }

    if (state.labelDirtySet.size > 0) {
      for (const nid of state.labelDirtySet) {
        renderer.recomputeNationLabel(state, nid);
      }
      state.labelDirtySet.clear();
    }

    state.hudTimer += realDt;
    if (state.hudTimer >= 0.20) {
      state.hudTimer = 0;
      updateTopHUD(state, mp);
      if (state.selectedProvinceId >= 0) renderProvincePopup(state);
    }
    if (state.selectedProvinceId >= 0) positionProvincePopup(state, renderer);
  }

  // Claimed nations highlight during MP map pick
  let claimedSet: Set<number> | undefined;
  if (mp.isInRoom() && state.phase === 'SELECT_COUNTRY') {
    claimedSet = new Set<number>();
    for (const pl of mp.state.players) {
      if (pl.nationId >= 0) claimedSet.add(pl.nationId);
    }
  }

  renderer.renderScene(state, now, claimedSet);
  requestAnimationFrame(gameLoop);
}

function loadWorldMap(): void {
  const statusEl = el('loading-status');
  try {
    if (statusEl) statusEl.textContent = 'Rasterizing bundled world cartography...';
    const geo = topojson.feature(worldAtlas as any, (worldAtlas as any).objects.countries) as any;
    buildBaseGeography(state, geo.features);
    renderer.renderStaticMapLayers(state);
    seedInitialNationSetup(state);
    renderer.rebuildTerritoryCanvas(state);
    for (const n of state.nations) {
      if (n.alive) renderer.recomputeNationLabel(state, n.id);
    }

    // Populate Quick Picks
    const qp = el('quick-picks');
    if (qp) {
      qp.innerHTML = '';
      for (const name of MAJOR_PICKS) {
        const cid = state.countryByName.get(name);
        if (cid === undefined) continue;
        const n = state.nations[cid];
        const btn = document.createElement('button');
        btn.className = 'quick-pick-btn';
        btn.dataset.cid = String(cid);
        btn.innerHTML = `<span class="nation-swatch" style="background:${n.color.hex};"></span><span>${name === 'United States of America' ? 'USA' : name === 'United Kingdom' ? 'UK' : name}</span>`;
        btn.addEventListener('click', () => selectPlayerNation(cid));
        qp.appendChild(btn);
      }
    }

    el('loading-overlay')?.classList.add('hidden');
    openMainMenu();
    requestAnimationFrame(gameLoop);
  } catch (err) {
    console.error(err);
    if (statusEl) statusEl.textContent = 'Failed to initialize world cartography.';
    const retry = el('retry-load-btn');
    if (retry) {
      retry.style.display = 'inline-block';
      retry.onclick = () => loadWorldMap();
    }
  }
}

// Live modal refresh interval (keeps progress bars, queues, and timers alive smoothly)
window.setInterval(() => {
  if (state.phase !== 'PLAYING') return;
  if (el('research-modal')?.classList.contains('open')) renderResearchModal(state, dispatchCommand);
  if (el('ideology-modal')?.classList.contains('open')) renderIdeologyModal(state, dispatchCommand);
  if (el('policy-modal')?.classList.contains('open')) renderPolicyModal(state, dispatchCommand);
  if (el('side-panel')?.classList.contains('open') && state.selectedCountryId >= 0) {
    renderSidePanel(state, mp, dispatchCommand, callbacks);
  }
  if (el('military-modal')?.classList.contains('open') && state.pendingDisbandId < 0) {
    renderMilitaryModal(state, dispatchCommand, callbacks);
  }
  if (el('formables-modal')?.classList.contains('open')) {
    renderFormablesModal(state, dispatchCommand, callbacks);
  }
  if (state.strikeMenuOpen) syncStrikeUI(state);
}, 450);

// Bootstrap
loadSettings();
window.addEventListener('resize', () => {
  renderer.resizeMainCanvas();
  clampCamera();
  syncTopBarHeight();
});
if (typeof ResizeObserver !== 'undefined') {
  const barEl = el('top-bar');
  if (barEl) new ResizeObserver(() => syncTopBarHeight()).observe(barEl);
}
renderer.resizeMainCanvas();
wireDomEvents();
wireCanvasInputs();
applySettingsUI();
syncTopBarHeight();
loadWorldMap();
