import {
  Building,
  BuildingType,
  Division,
  Frontline,
  GameState,
  GRID_H,
  GRID_W,
  NationState,
  TOTAL_TILES,
  TrainingOrder,
  UnitType,
} from './gameData.ts';
import { makeRgbColor } from './mapGeometry.ts';

export type GameCommand =
  | { type: 'queue_unit'; provId: number; unitType: UnitType }
  | { type: 'place_building'; buildingType: BuildingType; tileIdx: number }
  | { type: 'move_units'; divIds: number[]; wx: number; wy: number }
  | { type: 'create_frontline'; divIds: number[]; points: { x: number; y: number }[] }
  | { type: 'clear_orders'; divIds: number[] }
  | { type: 'split_units'; divIds: number[] }
  | { type: 'merge_units'; divIds: number[] }
  | { type: 'disband_unit'; divId: number }
  | { type: 'toggle_auto_capture'; enabled?: boolean }
  | { type: 'set_alloc'; changedKey: 'allocGov' | 'allocGoods' | 'allocMil'; value: number }
  | { type: 'set_tank_share'; value: number }
  | { type: 'enact_policy'; kind: 'draft' | 'econ' | 'state'; policyId: string }
  | { type: 'switch_ideology'; ideologyId: string }
  | { type: 'start_focus'; focusId: string }
  | { type: 'start_tech'; techId: string }
  | { type: 'assemble_missile' }
  | { type: 'enrich_nuke' }
  | { type: 'launch_strike'; kind: 'missile' | 'nuke'; wx: number; wy: number }
  | { type: 'improve_relations'; targetNationId: number }
  | { type: 'offer_alliance'; targetNationId: number }
  | { type: 'break_alliance'; targetNationId: number }
  | { type: 'declare_war'; targetNationId: number }
  | { type: 'form_nation'; formableId: string }
  | { type: 'customize_nation'; name?: string; r?: number; g?: number; b?: number; emblem?: string };

export type RoomPhase = 'LOBBY' | 'PLAYING' | 'GAME_OVER';

export interface RoomPlayerInfo {
  clientId: string;
  name: string;
  nationId: number;
  isHost: boolean;
  connected: boolean;
}

export interface RoomPublicSummary {
  roomId: string;
  name: string;
  phase: RoomPhase;
  playerCount: number;
  maxPlayers: number;
  speed: number;
  hostName: string;
}

export interface SerializedNation {
  id: number;
  name: string;
  emblem?: string;
  r: number;
  g: number;
  b: number;
  alive: boolean;
  isAI: boolean;
  autoCapture: boolean;
  playerName: string | null;
  ideology: string;
  ideologyCooldown: number;
  draftPolicy: string;
  econPolicy: string;
  statePolicy: string;
  draftSurgeCooldown: number;
  econSurgeCooldown: number;
  capitalTile: number;
  capitalX: number;
  capitalY: number;
  money: number;
  manpower: number;
  goods: number;
  infEquip: number;
  tanks: number;
  researchPoints: number;
  missiles: number;
  nukes: number;
  enrichmentProg: number;
  allocGov: number;
  allocGoods: number;
  allocMil: number;
  tankProdShare: number;
  rates: NationState['rates'];
  lowFunding: boolean;
  unitSerials: Record<string, number>;
  relations: [number, number][];
  relCooldowns: [number, number][];
  formedId: string | null;
  formedBonuses: Record<string, number> | null;
  unlockedTechs: string[];
  activeTech: string | null;
  techProgress: number;
  completedFocuses: string[];
  activeFocus: string | null;
  focusProgress: number;
  researchSpeedMult?: number;
  labCount?: number;
  totalOwnedTiles: number;
}

export interface SerializedSnapshot {
  simTime: number;
  speed: number;
  peaceEraAnnounced: boolean;
  tileOwner: number[];
  tileSupplied: number[];
  nations: SerializedNation[];
  countryControllers: number[];
  provinceControllers: number[];
  divisions: Division[];
  nextDivId: number;
  trainingQueue: TrainingOrder[];
  nextTrainId: number;
  frontlines: Frontline[];
  nextFrontlineId: number;
  buildings: Building[];
  nextBuildingId: number;
  wars: string[];
  allies: string[];
  justifications: { key: string; attackerId: number; targetId: number; remaining: number; total: number }[];
  activeMissiles: GameState['activeMissiles'];
  nukeZones: GameState['nukeZones'];
}

export interface SerializedDelta {
  simTime: number;
  speed: number;
  peaceEraAnnounced: boolean;
  changedTiles: [number, number][];
  tileSuppliedChanged: [number, number][];
  nations: SerializedNation[];
  countryControllers: number[];
  provinceControllers: number[];
  divisions: Division[];
  nextDivId: number;
  trainingQueue: TrainingOrder[];
  nextTrainId: number;
  frontlines: Frontline[];
  buildings: Building[];
  wars: string[];
  allies: string[];
  justifications: { key: string; attackerId: number; targetId: number; remaining: number; total: number }[];
  activeMissiles: GameState['activeMissiles'];
  nukeZones: GameState['nukeZones'];
  blastFlashes: GameState['blastFlashes'];
  navalTracers: GameState['navalTracers'];
}

export type ClientWsMessage =
  | { type: 'list_rooms' }
  | { type: 'create_room'; playerName: string; roomName?: string }
  | { type: 'join_room'; roomId: string; playerName: string }
  | { type: 'leave_room' }
  | { type: 'claim_nation'; nationId: number }
  | { type: 'start_match' }
  | { type: 'set_speed'; speed: number }
  | { type: 'cmd'; cmd: GameCommand };

export type ServerWsMessage =
  | { type: 'welcome'; clientId: string; rooms: RoomPublicSummary[] }
  | { type: 'room_list'; rooms: RoomPublicSummary[] }
  | {
      type: 'room_state';
      roomId: string;
      roomName: string;
      phase: RoomPhase;
      players: RoomPlayerInfo[];
      yourNationId: number;
      isHost: boolean;
      speed: number;
    }
  | { type: 'snapshot'; snapshot: SerializedSnapshot }
  | { type: 'delta'; delta: SerializedDelta }
  | { type: 'notify'; text: string; sound?: string }
  | { type: 'game_over'; won: boolean; message: string }
  | { type: 'error'; message: string };

export function serializeNation(n: NationState): SerializedNation {
  return {
    id: n.id,
    name: n.name,
    emblem: n.emblem || '',
    r: n.color.r,
    g: n.color.g,
    b: n.color.b,
    alive: n.alive,
    isAI: n.isAI,
    autoCapture: n.autoCapture,
    playerName: n.playerName ?? null,
    ideology: n.ideology,
    ideologyCooldown: n.ideologyCooldown,
    draftPolicy: n.draftPolicy,
    econPolicy: n.econPolicy,
    statePolicy: n.statePolicy,
    draftSurgeCooldown: n.draftSurgeCooldown,
    econSurgeCooldown: n.econSurgeCooldown,
    capitalTile: n.capitalTile,
    capitalX: n.capitalX,
    capitalY: n.capitalY,
    money: Math.round(n.money * 10) / 10,
    manpower: Math.round(n.manpower),
    goods: Math.round(n.goods * 10) / 10,
    infEquip: Math.round(n.infEquip * 10) / 10,
    tanks: Math.round(n.tanks * 10) / 10,
    researchPoints: Math.round(n.researchPoints * 10) / 10,
    missiles: n.missiles,
    nukes: n.nukes,
    enrichmentProg: Math.round(n.enrichmentProg * 100) / 100,
    allocGov: n.allocGov,
    allocGoods: n.allocGoods,
    allocMil: n.allocMil,
    tankProdShare: n.tankProdShare,
    rates: n.rates,
    lowFunding: n.lowFunding,
    unitSerials: { ...n.unitSerials },
    relations: Array.from(n.relations.entries()),
    relCooldowns: Array.from(n.relCooldowns.entries()),
    formedId: n.formedId,
    formedBonuses: n.formedBonuses,
    unlockedTechs: Array.from(n.unlockedTechs),
    activeTech: n.activeTech,
    techProgress: Math.round(n.techProgress * 100) / 100,
    completedFocuses: Array.from(n.completedFocuses),
    activeFocus: n.activeFocus,
    focusProgress: Math.round(n.focusProgress * 100) / 100,
    researchSpeedMult: n.researchSpeedMult,
    labCount: n.labCount,
    totalOwnedTiles: n.totalOwnedTiles,
  };
}

export function applySerializedNation(target: NationState, src: SerializedNation): boolean {
  const nextEmblem = src.emblem || '';
  const colorOrNameChanged =
    target.name !== src.name ||
    (target.emblem || '') !== nextEmblem ||
    target.color.r !== src.r ||
    target.color.g !== src.g ||
    target.color.b !== src.b ||
    target.totalOwnedTiles !== src.totalOwnedTiles ||
    target.alive !== src.alive;

  target.name = src.name;
  target.emblem = nextEmblem;
  if (target.color.r !== src.r || target.color.g !== src.g || target.color.b !== src.b) {
    target.color = makeRgbColor(src.r, src.g, src.b);
  }
  target.alive = src.alive;
  target.isAI = src.isAI;
  target.autoCapture = src.autoCapture;
  target.playerName = src.playerName;
  target.ideology = src.ideology;
  target.ideologyCooldown = src.ideologyCooldown;
  target.draftPolicy = src.draftPolicy;
  target.econPolicy = src.econPolicy;
  target.statePolicy = src.statePolicy;
  target.draftSurgeCooldown = src.draftSurgeCooldown;
  target.econSurgeCooldown = src.econSurgeCooldown;
  target.capitalTile = src.capitalTile;
  target.capitalX = src.capitalX;
  target.capitalY = src.capitalY;
  target.money = src.money;
  target.manpower = src.manpower;
  target.goods = src.goods;
  target.infEquip = src.infEquip;
  target.tanks = src.tanks;
  target.researchPoints = src.researchPoints;
  target.missiles = src.missiles;
  target.nukes = src.nukes;
  target.enrichmentProg = src.enrichmentProg;
  target.allocGov = src.allocGov;
  target.allocGoods = src.allocGoods;
  target.allocMil = src.allocMil;
  target.tankProdShare = src.tankProdShare;
  target.rates = { ...src.rates };
  target.lowFunding = src.lowFunding;
  target.unitSerials = { ...src.unitSerials };
  target.relations = new Map(src.relations);
  target.relCooldowns = new Map(src.relCooldowns);
  target.formedId = src.formedId;
  target.formedBonuses = src.formedBonuses;
  target.unlockedTechs = new Set(src.unlockedTechs);
  target.activeTech = src.activeTech;
  target.techProgress = src.techProgress;
  target.completedFocuses = new Set(src.completedFocuses);
  target.activeFocus = src.activeFocus;
  target.focusProgress = src.focusProgress;
  target.researchSpeedMult = src.researchSpeedMult;
  target.labCount = src.labCount;
  target.totalOwnedTiles = src.totalOwnedTiles;
  target._bonusesDirty = true;
  return colorOrNameChanged;
}

export function rebuildCountryAndProvinceCounts(state: GameState): void {
  for (const c of state.countries) {
    c.ownerTileCounts.clear();
  }
  for (const p of state.provinces) {
    p.ownerTileCounts.clear();
  }
  for (let i = 0; i < TOTAL_TILES; i++) {
    const owner = state.tileOwner[i];
    if (owner < 0) continue;
    const cid = state.tileCountry[i];
    if (cid >= 0 && state.countries[cid]) {
      const m = state.countries[cid].ownerTileCounts;
      m.set(owner, (m.get(owner) || 0) + 1);
    }
    const pid = state.tileProvince[i];
    if (pid >= 0 && state.provinces[pid]) {
      const pm = state.provinces[pid].ownerTileCounts;
      pm.set(owner, (pm.get(owner) || 0) + 1);
    }
  }
  state.tileBuildingCount.fill(0);
  for (const b of state.buildings) {
    if (b.tileIdx >= 0 && b.tileIdx < TOTAL_TILES) {
      state.tileBuildingCount[b.tileIdx] = Math.min(255, state.tileBuildingCount[b.tileIdx] + 1);
    }
  }
  state.buildingsDirty = true;
}

export function serializeFullSnapshot(state: GameState): SerializedSnapshot {
  return {
    simTime: state.simTime,
    speed: state.speed,
    peaceEraAnnounced: state.peaceEraAnnounced,
    tileOwner: Array.from(state.tileOwner),
    tileSupplied: Array.from(state.tileSupplied),
    nations: state.nations.map(serializeNation),
    countryControllers: state.countries.map(c => c.controller),
    provinceControllers: state.provinces.map(p => p.controller),
    divisions: state.divisions.map(d => ({
      ...d,
      target: d.target ? { ...d.target } : null,
      seaDest: d.seaDest ? { ...d.seaDest } : null,
    })),
    nextDivId: state.nextDivId,
    trainingQueue: state.trainingQueue.map(o => ({ ...o })),
    nextTrainId: state.nextTrainId,
    frontlines: state.frontlines.map(f => ({
      ...f,
      points: f.points.map(pt => ({ ...pt })),
      divisionIds: [...f.divisionIds],
    })),
    nextFrontlineId: state.nextFrontlineId,
    buildings: state.buildings.map(b => ({ ...b })),
    nextBuildingId: state.nextBuildingId,
    wars: Array.from(state.wars),
    allies: Array.from(state.allies),
    justifications: Array.from(state.justifications.entries()).map(([key, j]) => ({ key, ...j })),
    activeMissiles: state.activeMissiles.map(m => ({ ...m })),
    nukeZones: state.nukeZones.map(z => ({ ...z })),
  };
}

export function applyFullSnapshot(state: GameState, snap: SerializedSnapshot): void {
  state.simTime = snap.simTime;
  state.speed = snap.speed;
  state.peaceEraAnnounced = snap.peaceEraAnnounced;
  for (let i = 0; i < Math.min(TOTAL_TILES, snap.tileOwner.length); i++) {
    state.tileOwner[i] = snap.tileOwner[i];
    state.tileSupplied[i] = snap.tileSupplied[i] ?? 1;
  }
  for (const sn of snap.nations) {
    if (state.nations[sn.id]) {
      applySerializedNation(state.nations[sn.id], sn);
      state.labelDirtySet.add(sn.id);
    }
  }
  for (let i = 0; i < Math.min(state.countries.length, snap.countryControllers.length); i++) {
    state.countries[i].controller = snap.countryControllers[i];
  }
  for (let i = 0; i < Math.min(state.provinces.length, snap.provinceControllers.length); i++) {
    state.provinces[i].controller = snap.provinceControllers[i];
  }
  state.divisions = snap.divisions;
  state.nextDivId = snap.nextDivId;
  state.trainingQueue = snap.trainingQueue;
  state.nextTrainId = snap.nextTrainId;
  state.frontlines = snap.frontlines;
  state.nextFrontlineId = snap.nextFrontlineId;
  state.buildings = snap.buildings;
  state.nextBuildingId = snap.nextBuildingId;
  state.wars = new Set(snap.wars);
  state.allies = new Set(snap.allies);
  state.justifications = new Map(
    snap.justifications.map(j => [j.key, { attackerId: j.attackerId, targetId: j.targetId, remaining: j.remaining, total: j.total }])
  );
  state.activeMissiles = snap.activeMissiles;
  state.nukeZones = snap.nukeZones;
  rebuildCountryAndProvinceCounts(state);
  state.tilesDirty = true;
}

export function applyDelta(state: GameState, delta: SerializedDelta): void {
  state.simTime = delta.simTime;
  state.speed = delta.speed;
  state.peaceEraAnnounced = delta.peaceEraAnnounced;

  let tilesModified = false;
  if (delta.changedTiles.length > 0) {
    tilesModified = true;
    for (const [tIdx, newOwner] of delta.changedTiles) {
      if (tIdx >= 0 && tIdx < TOTAL_TILES) {
        const oldOwner = state.tileOwner[tIdx];
        if (oldOwner !== newOwner) {
          state.tileOwner[tIdx] = newOwner;
          const cid = state.tileCountry[tIdx];
          if (cid >= 0 && state.countries[cid]) {
            const m = state.countries[cid].ownerTileCounts;
            if (oldOwner >= 0) m.set(oldOwner, Math.max(0, (m.get(oldOwner) || 0) - 1));
            if (newOwner >= 0) m.set(newOwner, (m.get(newOwner) || 0) + 1);
          }
          const pid = state.tileProvince[tIdx];
          if (pid >= 0 && state.provinces[pid]) {
            const pm = state.provinces[pid].ownerTileCounts;
            if (oldOwner >= 0) pm.set(oldOwner, Math.max(0, (pm.get(oldOwner) || 0) - 1));
            if (newOwner >= 0) pm.set(newOwner, (pm.get(newOwner) || 0) + 1);
          }
        }
      }
    }
  }
  if (delta.tileSuppliedChanged.length > 0) {
    tilesModified = true;
    for (const [tIdx, sup] of delta.tileSuppliedChanged) {
      if (tIdx >= 0 && tIdx < TOTAL_TILES) state.tileSupplied[tIdx] = sup;
    }
  }

  for (const sn of delta.nations) {
    if (state.nations[sn.id]) {
      const changed = applySerializedNation(state.nations[sn.id], sn);
      if (changed) {
        state.labelDirtySet.add(sn.id);
        tilesModified = true;
      }
    }
  }
  for (let i = 0; i < Math.min(state.countries.length, delta.countryControllers.length); i++) {
    state.countries[i].controller = delta.countryControllers[i];
  }
  for (let i = 0; i < Math.min(state.provinces.length, delta.provinceControllers.length); i++) {
    state.provinces[i].controller = delta.provinceControllers[i];
  }

  state.divisions = delta.divisions;
  state.nextDivId = delta.nextDivId;
  state.trainingQueue = delta.trainingQueue;
  state.nextTrainId = delta.nextTrainId;
  state.frontlines = delta.frontlines;
  state.buildings = delta.buildings;
  state.tileBuildingCount.fill(0);
  for (const b of state.buildings) {
    if (b.tileIdx >= 0 && b.tileIdx < TOTAL_TILES) {
      state.tileBuildingCount[b.tileIdx] = Math.min(255, state.tileBuildingCount[b.tileIdx] + 1);
    }
  }
  state.buildingsDirty = true;

  state.wars = new Set(delta.wars);
  state.allies = new Set(delta.allies);
  state.justifications = new Map(
    delta.justifications.map(j => [j.key, { attackerId: j.attackerId, targetId: j.targetId, remaining: j.remaining, total: j.total }])
  );
  state.activeMissiles = delta.activeMissiles;
  state.nukeZones = delta.nukeZones;

  // Merge newly emitted visual flashes/tracers without clobbering mid-decay local ones
  if (delta.blastFlashes.length > 0) {
    for (const bf of delta.blastFlashes) {
      state.blastFlashes.push(bf);
      if (bf.isNuke) state.screenShake = Math.min(1.0, state.screenShake + 0.7);
    }
    if (state.blastFlashes.length > 80) state.blastFlashes.splice(0, state.blastFlashes.length - 80);
  }
  if (delta.navalTracers.length > 0) {
    for (const tr of delta.navalTracers) state.navalTracers.push(tr);
    if (state.navalTracers.length > 80) state.navalTracers.splice(0, state.navalTracers.length - 80);
  }

  if (tilesModified) state.tilesDirty = true;
}

export function getWorldTileCenter(tileIdx: number): { x: number; y: number } {
  return {
    x: (tileIdx % GRID_W) * 8 + 4,
    y: Math.floor(tileIdx / GRID_W) * 8 + 4,
  };
}
