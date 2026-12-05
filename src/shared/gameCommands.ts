import {
  CONSCRIPTION_POLICIES,
  CountryData,
  Division,
  ECON_POLICIES,
  FORMABLES,
  GameState,
  GRID_H,
  GRID_W,
  IDEOLOGIES,
  IDEOLOGY_FOCUS_TREES,
  MAP_H,
  MAP_W,
  NATION_EMBLEMS,
  PEACE_ERA_SECONDS,
  STATE_POLICIES,
  TECH_TREE,
  TILE_SIZE,
  TrainingOrder,
  UNIT_DEFS,
  UnitType,
} from './gameData.ts';
import {
  findBestLaunchOrigin,
  findNearestOceanPoint,
  formatOrdinal,
  isNearFriendlyPort,
  makeRgbColor,
  worldToTile,
} from './mapGeometry.ts';
import {
  areAllied,
  breakAlliance,
  canPlaceBuilding,
  checkPolicyCondition,
  findAttackableBorderTile,
  formAlliance,
  getNationAirStats,
  getNationBonuses,
  getNationPolicyMetrics,
  getRelations,
  isAirUnit,
  isAtWar,
  isNavalUnit,
  pickTileForBuilding,
  placeBuilding,
  recomputeAllSupply,
  recomputeBuildingStats,
  spawnDivision,
  startWarJustification,
  updateDivisionsAndCombat,
  updateEconomyAndTech,
  validateAirMoveTarget,
} from './gameSim.ts';
import { GameCommand } from './protocol.ts';

export function seedInitialNationSetup(state: GameState): void {
  state.buildings = [];
  state.builtForts = [];
  state.builtPorts = [];
  state.nextBuildingId = 1;
  state.tileBuildingCount.fill(0);
  state.divisions = [];
  state.nextDivId = 1;
  state.trainingQueue = [];
  state.nextTrainId = 1;
  state.frontlines = [];
  state.nextFrontlineId = 1;

  for (const c of state.countries) {
    const n = state.nations[c.id];
    if (!n || !n.alive || c.totalTiles === 0) continue;

    n.money = Math.min(240, 175 + c.totalTiles * 0.22);
    n.manpower = Math.min(5800, 2400 + c.totalTiles * 22);
    n.goods = Math.min(150, 80 + c.totalTiles * 0.42);
    n.infEquip = Math.min(340, 175 + c.totalTiles * 1.0);
    n.tanks = 0;
    n.researchPoints = 0;

    c.baseMaxCities = Math.max(3, Math.min(6, Math.round(Math.sqrt(Math.max(1, c.totalTiles)) * 0.35) + 2));
    c.maxCities = c.baseMaxCities;

    const cityCount = c.totalTiles >= 36 ? 2 : 1;
    const facCount = c.totalTiles >= 28 ? 2 : 1;

    placeBuilding(state, n.id, 'city', n.capitalTile, false, true);
    for (let k = 1; k < cityCount; k++) {
      const t = pickTileForBuilding(state, c, n.id, k * 13 + c.id);
      if (t >= 0) placeBuilding(state, n.id, 'city', t, false, true);
    }
    for (let k = 0; k < facCount; k++) {
      const t = pickTileForBuilding(state, c, n.id, k * 31 + c.id * 7 + 5);
      if (t >= 0) placeBuilding(state, n.id, 'factory', t, false, true);
    }

    const startDivs = c.totalTiles >= 60 ? 2 : 1;
    for (let i = 0; i < startDivs; i++) {
      const provId = c.provinceIds[i % Math.max(1, c.provinceIds.length)];
      const prov = provId !== undefined ? state.provinces[provId] : null;
      const sx = prov ? prov.x : n.capitalX;
      const sy = prov ? prov.y : n.capitalY;
      spawnDivision(state, n.id, 'infantry', sx, sy, false);
    }
  }

  recomputeBuildingStats(state);
  recomputeAllSupply(state, true);
}

export function queueUnitTraining(
  state: GameState,
  nationId: number,
  provId: number,
  type: UnitType,
): { ok: boolean; msg: string; order?: TrainingOrder } {
  const nation = state.nations[nationId];
  const prov = state.provinces[provId];
  if (!nation || !nation.alive || !prov || prov.controller !== nationId) {
    return { ok: false, msg: 'Province is not under your control.' };
  }
  const activeInProv = state.trainingQueue.filter(o => o.nationId === nationId && o.provId === provId).length;
  if (activeInProv >= 5) {
    return { ok: false, msg: `${prov.name} training queue full (max 5).` };
  }

  const b = getNationBonuses(nation);
  const def = UNIT_DEFS[type];
  if (!def) return { ok: false, msg: 'Invalid unit type.' };

  if (type === 'warship' || type === 'submarine') {
    if (!prov.isCoastal) return { ok: false, msg: 'Warships & Submarines require a Coastal province.' };
    const nearPort = isNearFriendlyPort(state, prov.x, prov.y, nationId, 34);
    const mult = nearPort ? 0.85 : 1.0;
    const cMoney = Math.round((def.costMoney || 130) * mult);
    const cEq = Math.round((def.costEq || 25) * mult);
    const cMp = def.costMP || 300;
    if (nation.manpower < cMp || nation.money < cMoney || nation.infEquip < cEq) {
      return { ok: false, msg: `Need ${cMp} MP, $${cMoney}, ${cEq} Inf Equip for ${def.name}.` };
    }
    nation.manpower -= cMp;
    nation.money -= cMoney;
    nation.infEquip -= cEq;
  } else if (type === 'fighter' || type === 'bomber') {
    if (!b.airUnlocked) return { ok: false, msg: 'Unlock Propeller Fighters tech in Air & Strategic first.' };
    const airStats = getNationAirStats(state, nationId);
    if (airStats.airCount >= airStats.airCap) {
      return { ok: false, msg: `Air Wing cap reached (${airStats.airCount}/${airStats.airCap}). Build Airbases (B) for +4 cap each!` };
    }
    const cMp = def.costMP || 350;
    const cMoney = def.costMoney || 135;
    const cEq = def.costEq || 35;
    if (nation.manpower < cMp || nation.money < cMoney || nation.infEquip < cEq) {
      return { ok: false, msg: `Need ${cMp} MP, $${cMoney}, ${cEq} Eq for ${def.name}.` };
    }
    nation.manpower -= cMp;
    nation.money -= cMoney;
    nation.infEquip -= cEq;
  } else if (type === 'armor') {
    if (!b.tanksUnlocked) return { ok: false, msg: 'Research Light Tanks & Mechanization first.' };
    if (nation.manpower < 800 || nation.tanks < 60 || nation.infEquip < 40) {
      return { ok: false, msg: 'Need 800 MP, 60 Tanks, 40 Inf Equip.' };
    }
    nation.manpower -= 800;
    nation.tanks -= 60;
    nation.infEquip -= 40;
  } else {
    const infCost = Math.round(100 * b.infCostMult);
    if (nation.manpower < 1000 || nation.infEquip < infCost) {
      return { ok: false, msg: `Need 1,000 MP and ${infCost} Inf Equip.` };
    }
    nation.manpower -= 1000;
    nation.infEquip -= infCost;
  }

  const order: TrainingOrder = {
    id: state.nextTrainId++,
    nationId,
    provId,
    type,
    x: prov.x,
    y: prov.y,
    prog: 0,
    total: def.trainTime,
  };
  state.trainingQueue.push(order);
  return { ok: true, msg: `Training ${def.name} in ${prov.name} (${def.trainTime}s)...`, order };
}

export function splitDivisionsFor(state: GameState, nationId: number, divIds: number[]): number[] {
  const idSet = new Set(divIds);
  const selected = state.divisions.filter(
    d => idSet.has(d.id) && d.nationId === nationId && !isNavalUnit(d),
  );
  if (selected.length === 0) {
    state.onNotify?.(nationId, 'Select a land division or air wing first to divide it.');
    return [];
  }

  const nation = state.nations[nationId];
  const createdIds: number[] = [];
  for (const div of selected) {
    if (div.hp < 16) continue;
    const halfHp = div.hp * 0.5;
    const halfMax = Math.max(25, div.maxHp * 0.5);
    div.hp = halfHp;
    div.maxHp = halfMax;

    const ang = (div.id * 1.618) % (Math.PI * 2);
    const ox = Math.cos(ang) * 5.2;
    const oy = Math.sin(ang) * 5.2;
    let cx = Math.max(4, Math.min(MAP_W - 4, div.x + ox));
    let cy = Math.max(4, Math.min(MAP_H - 4, div.y + oy));

    if (!isAirUnit(div)) {
      const cTile = worldToTile(cx, cy);
      const validClonePos = div.isEmbarked
        ? (cTile >= 0 && state.tileCountry[cTile] === -1)
        : (cTile >= 0 && state.tileOwner[cTile] === div.nationId);

      if (!validClonePos) {
        cx = Math.max(4, Math.min(MAP_W - 4, div.x - ox));
        cy = Math.max(4, Math.min(MAP_H - 4, div.y - oy));
      } else {
        const origAltTile = worldToTile(div.x - ox * 0.65, div.y - oy * 0.65);
        const validOrigAlt = div.isEmbarked
          ? (origAltTile >= 0 && state.tileCountry[origAltTile] === -1)
          : (origAltTile >= 0 && state.tileOwner[origAltTile] === div.nationId);
        if (validOrigAlt) {
          div.x -= ox * 0.65;
          div.y -= oy * 0.65;
        }
      }
    }

    if (nation) {
      nation.unitSerials[div.type] = (nation.unitSerials[div.type] || 0) + 1;
    }
    const clone: Division = {
      id: state.nextDivId++,
      nationId: div.nationId,
      type: div.type,
      name: nation ? `${formatOrdinal(nation.unitSerials[div.type])} ${(UNIT_DEFS[div.type] || UNIT_DEFS.infantry).name}` : div.name,
      x: cx,
      y: cy,
      hp: halfHp,
      maxHp: halfMax,
      target: div.target ? { ...div.target } : null,
      frontlineId: div.frontlineId,
      frontlineSlot: div.frontlineSlot,
      encircled: div.encircled,
      isEmbarked: div.isEmbarked,
      inSeaTransit: false,
      seaDest: null,
      sortieCd: 0,
    };
    state.divisions.push(clone);
    createdIds.push(clone.id);
    if (clone.frontlineId !== null) {
      const fl = state.frontlines.find(f => f.id === clone.frontlineId);
      if (fl) fl.divisionIds.push(clone.id);
    }
  }

  if (createdIds.length > 0) {
    state.onNotify?.(nationId, `Divided ${createdIds.length} formation(s) into half-strength units.`, 'select');
  } else {
    state.onNotify?.(nationId, 'Selected strength is too low to divide (min 16 HP).');
  }
  return createdIds;
}

export function mergeDivisionsFor(state: GameState, nationId: number, divIds: number[]): number[] {
  const idSet = new Set(divIds);
  const selected = state.divisions.filter(
    d => idSet.has(d.id) && d.nationId === nationId && !isNavalUnit(d),
  );
  if (selected.length < 2) return [];

  // Merge land divisions together, fighter wings together, and bomber wings together (NO 420 HP cap!)
  const groups: Division[][] = [
    selected.filter(d => !isAirUnit(d)),
    selected.filter(d => d.type === 'fighter'),
    selected.filter(d => d.type === 'bomber'),
  ];

  const removeIds = new Set<number>();
  const keptIds: number[] = [];

  for (const grp of groups) {
    if (grp.length < 2) {
      if (grp.length === 1) keptIds.push(grp[0].id);
      continue;
    }
    let avgX = 0, avgY = 0, totalHp = 0, totalMaxHp = 0, armorCount = 0;
    for (const d of grp) {
      avgX += d.x;
      avgY += d.y;
      totalHp += d.hp;
      totalMaxHp += d.maxHp;
      if (d.type === 'armor') armorCount++;
    }
    avgX /= grp.length;
    avgY /= grp.length;

    const primary = grp[0];
    // For land units ensure merged center stays on valid tile if possible
    if (!isAirUnit(primary)) {
      const midTile = worldToTile(avgX, avgY);
      const midOk = midTile >= 0 && (primary.isEmbarked ? state.tileCountry[midTile] === -1 : state.tileOwner[midTile] === nationId);
      if (midOk) {
        primary.x = avgX;
        primary.y = avgY;
      }
    } else {
      primary.x = avgX;
      primary.y = avgY;
    }
    primary.hp = totalHp;
    primary.maxHp = totalMaxHp;
    if (!isAirUnit(primary) && armorCount > grp.length / 2) {
      primary.type = 'armor';
    }
    keptIds.push(primary.id);
    for (let i = 1; i < grp.length; i++) removeIds.add(grp[i].id);
  }

  if (removeIds.size === 0) return keptIds;
  state.divisions = state.divisions.filter(d => !removeIds.has(d.id));
  for (const fl of state.frontlines) {
    fl.divisionIds = fl.divisionIds.filter(id => !removeIds.has(id));
  }
  state.frontlines = state.frontlines.filter(fl => fl.divisionIds.length > 0);
  state.onNotify?.(nationId, `Merged ${removeIds.size + keptIds.length} formation(s) at full strength.`, 'order');
  return keptIds;
}

export function disbandUnitFor(state: GameState, nationId: number, divId: number): boolean {
  const idx = state.divisions.findIndex(d => d.id === divId && d.nationId === nationId);
  if (idx < 0) return false;
  const div = state.divisions[idx];
  const p = state.nations[nationId];
  if (!p) return false;
  const hpFrac = Math.max(0.15, div.hp / Math.max(1, div.maxHp));

  let refundDesc = '';
  if (div.type === 'infantry') {
    const mp = Math.round(500 * hpFrac);
    const eq = Math.round(35 * hpFrac);
    p.manpower += mp;
    p.infEquip += eq;
    refundDesc = `+${mp} MP, +${eq} Eq`;
  } else if (div.type === 'armor') {
    const mp = Math.round(400 * hpFrac);
    const tk = Math.round(21 * hpFrac);
    const eq = Math.round(14 * hpFrac);
    p.manpower += mp;
    p.tanks += tk;
    p.infEquip += eq;
    refundDesc = `+${mp} MP, +${tk} Tanks`;
  } else if (div.type === 'warship') {
    const mp = Math.round(200 * hpFrac);
    const cash = Math.round(55 * hpFrac);
    p.manpower += mp;
    p.money += cash;
    refundDesc = `+${mp} MP, +$${cash}`;
  } else if (div.type === 'submarine') {
    const mp = Math.round(125 * hpFrac);
    const cash = Math.round(42 * hpFrac);
    p.manpower += mp;
    p.money += cash;
    refundDesc = `+${mp} MP, +$${cash}`;
  } else if (div.type === 'fighter') {
    const mp = Math.round(175 * hpFrac);
    const cash = Math.round(50 * hpFrac);
    p.manpower += mp;
    p.money += cash;
    refundDesc = `+${mp} MP, +$${cash}`;
  } else if (div.type === 'bomber') {
    const mp = Math.round(225 * hpFrac);
    const cash = Math.round(62 * hpFrac);
    p.manpower += mp;
    p.money += cash;
    refundDesc = `+${mp} MP, +$${cash}`;
  }

  state.divisions.splice(idx, 1);
  state.selectedDivIds.delete(div.id);
  for (const fl of state.frontlines) {
    fl.divisionIds = fl.divisionIds.filter(id => id !== div.id);
  }
  state.frontlines = state.frontlines.filter(fl => fl.divisionIds.length > 0);
  state.onNotify?.(nationId, `Disbanded ${div.name} (${refundDesc}).`, 'select');
  return true;
}

export function issueMoveOrderFor(state: GameState, nationId: number, divIds: number[], wx: number, wy: number): void {
  const idSet = new Set(divIds);
  const selected = state.divisions.filter(d => idSet.has(d.id) && d.nationId === nationId);
  if (selected.length === 0) return;

  const airUnits = selected.filter(d => isAirUnit(d));
  const seaUnits = selected.filter(d => isNavalUnit(d));
  const landUnits = selected.filter(d => !isNavalUnit(d) && !isAirUnit(d));

  const targetTile = worldToTile(wx, wy);
  const targetOwner = targetTile >= 0 ? state.tileOwner[targetTile] : -1;
  const targetIsOcean = targetTile >= 0 && state.tileCountry[targetTile] === -1;

  if (airUnits.length > 0) {
    let rejectedReason = '';
    for (let i = 0; i < airUnits.length; i++) {
      const a = airUnits[i];
      const check = validateAirMoveTarget(state, nationId, a.type, wx, wy);
      if (!check.ok) {
        rejectedReason = check.reason;
        continue;
      }
      a.frontlineId = null;
      const angle = i * 2.39996;
      const rad = airUnits.length > 1 ? Math.min(12, i * 2.2) : 0;
      const sx = Math.max(6, Math.min(MAP_W - 6, wx + Math.cos(angle) * rad));
      const sy = Math.max(6, Math.min(MAP_H - 6, wy + Math.sin(angle) * rad));
      const spreadCheck = rad > 0 ? validateAirMoveTarget(state, nationId, a.type, sx, sy) : check;
      a.target = spreadCheck.ok ? { x: sx, y: sy } : { x: Math.max(6, Math.min(MAP_W - 6, wx)), y: Math.max(6, Math.min(MAP_H - 6, wy)) };
    }
    if (rejectedReason) {
      state.onNotify?.(nationId, rejectedReason);
    }
  }

  if (landUnits.length > 0) {
    const canEnter =
      targetIsOcean ||
      targetOwner < 0 ||
      targetOwner === nationId ||
      areAllied(state, nationId, targetOwner) ||
      isAtWar(state, nationId, targetOwner);
    if (!canEnter) {
      state.onNotify?.(nationId, `Cannot march into ${state.nations[targetOwner]?.name ?? 'neutral territory'} during peace. Ally or declare war first.`);
    } else {
      for (let i = 0; i < landUnits.length; i++) {
        const d = landUnits[i];
        d.frontlineId = null;
        const angle = i * 2.39996;
        const rad = landUnits.length > 1 ? Math.min(10, i * 1.8) : 0;
        d.target = {
          x: Math.max(4, Math.min(MAP_W - 4, wx + Math.cos(angle) * rad)),
          y: Math.max(4, Math.min(MAP_H - 4, wy + Math.sin(angle) * rad)),
        };
      }
    }
  }

  if (seaUnits.length > 0) {
    const oceanDest = targetIsOcean ? { x: wx, y: wy } : findNearestOceanPoint(state, wx, wy, 14);
    if (!oceanDest) {
      state.onNotify?.(nationId, 'Warships & Submarines can only navigate ocean or coastal waters.');
    } else {
      for (let i = 0; i < seaUnits.length; i++) {
        const s = seaUnits[i];
        s.frontlineId = null;
        const angle = i * 2.39996;
        const rad = seaUnits.length > 1 ? Math.min(10, i * 2.0) : 0;
        const sx = Math.max(4, Math.min(MAP_W - 4, oceanDest.x + Math.cos(angle) * rad));
        const sy = Math.max(4, Math.min(MAP_H - 4, oceanDest.y + Math.sin(angle) * rad));
        const st = worldToTile(sx, sy);
        s.target = (st >= 0 && state.tileCountry[st] === -1) ? { x: sx, y: sy } : { x: oceanDest.x, y: oceanDest.y };
      }
    }
  }
}

export function createFrontlineFor(
  state: GameState,
  nationId: number,
  divIds: number[],
  points: { x: number; y: number }[],
): void {
  if (points.length < 2) return;
  const idSet = new Set(divIds);
  let selected = state.divisions.filter(d => idSet.has(d.id) && d.nationId === nationId && !isNavalUnit(d) && !isAirUnit(d));
  if (selected.length === 0) {
    selected = state.divisions.filter(d => d.nationId === nationId && !isNavalUnit(d) && !isAirUnit(d) && d.frontlineId === null);
  }
  if (selected.length === 0) {
    state.onNotify?.(nationId, 'Deploy or select divisions before drawing a frontline.');
    return;
  }

  const first = points[0];
  const last = points[points.length - 1];
  const dx = last.x - first.x;
  const dy = last.y - first.y;
  const len = Math.max(1, Math.hypot(dx, dy));
  let nx = -dy / len;
  let ny = dx / len;
  const mid = points[Math.floor(points.length / 2)];
  const testA = worldToTile(mid.x + nx * 16, mid.y + ny * 16);
  const testB = worldToTile(mid.x - nx * 16, mid.y - ny * 16);
  const oA = testA >= 0 ? state.tileOwner[testA] : -1;
  const oB = testB >= 0 ? state.tileOwner[testB] : -1;
  if (oB >= 0 && oB !== nationId && (oA === nationId || oA < 0)) {
    nx = -nx;
    ny = -ny;
  }

  const fl = {
    id: state.nextFrontlineId++,
    nationId,
    points: points.map(p => ({ x: p.x, y: p.y })),
    dirX: nx,
    dirY: ny,
    divisionIds: selected.map(d => d.id),
  };
  for (const d of selected) {
    d.frontlineId = fl.id;
    d.target = null;
  }
  state.frontlines.push(fl);
  state.onNotify?.(nationId, `Frontline established with ${selected.length} division(s).`, 'order');
}

export function clearOrdersFor(state: GameState, nationId: number, divIds: number[]): void {
  const idSet = new Set(divIds);
  for (const d of state.divisions) {
    if (d.nationId === nationId && idSet.has(d.id)) {
      d.target = null;
      d.frontlineId = null;
      d.inSeaTransit = false;
      d.seaDest = null;
    }
  }
}

export function setFactoryAllocFor(
  state: GameState,
  nationId: number,
  changedKey: 'allocGov' | 'allocGoods' | 'allocMil',
  newVal: number,
): void {
  const p = state.nations[nationId];
  if (!p) return;
  const clamped = Math.max(0, Math.min(100, Math.round(newVal)));
  const keys: ('allocGov' | 'allocGoods' | 'allocMil')[] = ['allocGov', 'allocGoods', 'allocMil'];
  const others = keys.filter(k => k !== changedKey);
  const rem = 100 - clamped;
  const prevOtherSum = p[others[0]] + p[others[1]];
  p[changedKey] = clamped;
  if (prevOtherSum <= 0) {
    p[others[0]] = Math.floor(rem / 2);
    p[others[1]] = rem - p[others[0]];
  } else {
    const share0 = Math.round((p[others[0]] / prevOtherSum) * rem);
    p[others[0]] = Math.max(0, Math.min(rem, share0));
    p[others[1]] = rem - p[others[0]];
  }
}

export function enactPolicyFor(state: GameState, nationId: number, kind: 'draft' | 'econ' | 'state', policyId: string): void {
  const p = state.nations[nationId];
  if (!p || !p.alive) return;
  const metrics = getNationPolicyMetrics(state, p);

  if (kind === 'draft') {
    const pol: any = CONSCRIPTION_POLICIES.find(x => x.id === policyId);
    if (!pol || p.draftPolicy === pol.id || !checkPolicyCondition(state, p, 'draft', pol, metrics)) return;
    p.draftPolicy = pol.id;
    p._bonusesDirty = true;
    let msg = `Enacted ${pol.name}.`;
    if (pol.mpSurge > 0 && p.draftSurgeCooldown <= 0) {
      p.manpower += pol.mpSurge;
      p.draftSurgeCooldown = 30;
      msg += ` Emergency surge: +${pol.mpSurge} Manpower!`;
    }
    state.onNotify?.(nationId, msg, 'war');
  } else if (kind === 'econ') {
    const pol: any = ECON_POLICIES.find(x => x.id === policyId);
    if (!pol || p.econPolicy === pol.id || !checkPolicyCondition(state, p, 'econ', pol, metrics)) return;
    p.econPolicy = pol.id;
    p._bonusesDirty = true;
    let msg = `Adopted ${pol.name}.`;
    if (pol.moneySurge > 0 && p.econSurgeCooldown <= 0) {
      p.money += pol.moneySurge;
      p.econSurgeCooldown = 30;
      msg += ` Emergency cash raised: +$${pol.moneySurge}!`;
    }
    state.onNotify?.(nationId, msg, 'order');
  } else if (kind === 'state') {
    const pol: any = STATE_POLICIES.find(x => x.id === policyId);
    if (!pol || p.statePolicy === pol.id || !checkPolicyCondition(state, p, 'state', pol, metrics)) return;
    p.statePolicy = pol.id;
    p._bonusesDirty = true;
    state.onNotify?.(nationId, `Proclaimed ${pol.name}.`, 'order');
  }
}

export function switchIdeologyFor(state: GameState, nationId: number, ideologyId: string): void {
  const p = state.nations[nationId];
  const ideo = IDEOLOGIES[ideologyId];
  if (!p || !p.alive || !ideo || p.ideology === ideologyId || p.ideologyCooldown > 0) return;
  p.ideology = ideologyId;
  p._bonusesDirty = true;
  p.ideologyCooldown = 30;
  p.activeFocus = null;
  p.focusProgress = 0;
  state.onNotify?.(nationId, `Government reformed to ${ideo.name}.`, 'annex');
}

export function startFocusFor(state: GameState, nationId: number, focusId: string): void {
  const p = state.nations[nationId];
  if (!p || !p.alive || p.activeFocus) return;
  const tree = IDEOLOGY_FOCUS_TREES[p.ideology] || [];
  const focus = tree.find(f => f.id === focusId);
  if (!focus || p.completedFocuses.has(focus.id)) return;
  if (!focus.reqs.every(r => p.completedFocuses.has(r))) return;
  p.activeFocus = focus.id;
  p.focusProgress = 0;
}

export function startTechFor(state: GameState, nationId: number, techId: string): void {
  const p = state.nations[nationId];
  if (!p || !p.alive || p.activeTech) return;
  const tech = TECH_TREE.find(t => t.id === techId);
  if (!tech || p.unlockedTechs.has(tech.id)) return;
  if (!tech.reqs.every(r => p.unlockedTechs.has(r))) return;
  if (p.money < tech.cost || p.researchPoints < tech.rpCost) return;
  p.money -= tech.cost;
  p.researchPoints -= tech.rpCost;
  p.activeTech = tech.id;
  p.techProgress = 0;
}

export function assembleMissileFor(state: GameState, nationId: number): void {
  const p = state.nations[nationId];
  if (!p || !p.alive) return;
  const b = getNationBonuses(p);
  const { silos } = getNationAirStats(state, nationId);
  if (!b.missilesUnlocked) { state.onNotify?.(nationId, 'Unlock Ballistic Rocketry in Air & Strategic tech first.'); return; }
  if (silos <= 0) { state.onNotify?.(nationId, 'Build at least 1 Missile Silo (B) to assemble missiles.'); return; }
  if (p.money < 110) { state.onNotify?.(nationId, 'Need $110 to assemble a Tactical Missile.'); return; }
  p.money -= 110;
  p.missiles = (p.missiles || 0) + 1;
  state.onNotify?.(nationId, `Tactical Missile assembled (${p.missiles} ready).`, 'order');
}

export function enrichNukeFor(state: GameState, nationId: number): void {
  const p = state.nations[nationId];
  if (!p || !p.alive) return;
  const b = getNationBonuses(p);
  const { silos } = getNationAirStats(state, nationId);
  if (!b.nukesUnlocked) { state.onNotify?.(nationId, 'Unlock Atomic Fission in Air & Strategic tech first.'); return; }
  if (silos <= 0) { state.onNotify?.(nationId, 'Build at least 1 Missile Silo (B) to enrich Nuclear Warheads.'); return; }
  if (p.money < 420 || p.researchPoints < 50) { state.onNotify?.(nationId, 'Need $420 and 50 RP to enrich a Nuclear Warhead.'); return; }
  p.money -= 420;
  p.researchPoints -= 50;
  p.nukes = (p.nukes || 0) + 1;
  state.onNotify?.(nationId, `Nuclear Warhead enriched (${p.nukes} in stockpile).`, 'annex');
}

export function launchStrikeFor(state: GameState, nationId: number, kind: 'missile' | 'nuke', wx: number, wy: number): boolean {
  const p = state.nations[nationId];
  if (!p || !p.alive) return false;
  const b = getNationBonuses(p);
  if (kind === 'missile' && (p.missiles || 0) <= 0) return false;
  if (kind === 'nuke' && (p.nukes || 0) <= 0) return false;

  const tIdx = worldToTile(wx, wy);
  const targetOwner = tIdx >= 0 ? state.tileOwner[tIdx] : -1;
  if (targetOwner === p.id || areAllied(state, p.id, targetOwner)) {
    state.onNotify?.(nationId, 'Cannot target friendly or allied territory.');
    return false;
  }
  let targetAtWar = targetOwner >= 0 && isAtWar(state, p.id, targetOwner);
  if (!targetAtWar) {
    for (const d of state.divisions) {
      if (d.nationId !== p.id && isAtWar(state, p.id, d.nationId) && Math.hypot(d.x - wx, d.y - wy) < (kind === 'nuke' ? 42 : 24)) {
        targetAtWar = true;
        break;
      }
    }
  }
  if (!targetAtWar) {
    state.onNotify?.(nationId, 'Target must belong to an enemy nation you are at war with.');
    return false;
  }

  const origin = findBestLaunchOrigin(state, p.id, wx, wy);
  if (!origin) return false;
  const dist = Math.hypot(wx - origin.x, wy - origin.y);
  if (dist > b.missileRange) {
    state.onNotify?.(nationId, `Out of launch range (${Math.round(dist)}px > ${Math.round(b.missileRange)}px).`);
    return false;
  }

  if (kind === 'missile') p.missiles--;
  else p.nukes--;

  state.activeMissiles.push({
    nationId: p.id,
    kind,
    ax: origin.x,
    ay: origin.y,
    tx: wx,
    ty: wy,
    progress: 0,
    duration: Math.max(0.75, Math.min(2.8, dist / (kind === 'nuke' ? 280 : 240))),
    icbmUnstoppable: b.icbmUnstoppable,
  });
  state.onNotify?.(nationId, `${kind === 'nuke' ? 'THERMONUCLEAR ICBM' : 'Ballistic Missile'} launched!`, 'missile');
  return true;
}

export function improveRelationsFor(state: GameState, nationId: number, targetNationId: number): void {
  const p = state.nations[nationId];
  const target = state.nations[targetNationId];
  if (!p || !target || !target.alive || isAtWar(state, nationId, targetNationId)) return;
  const cd = p.relCooldowns ? (p.relCooldowns.get(targetNationId) || 0) : 0;
  if (cd > 0 || p.money < 60) return;
  p.money -= 60;
  p.relations.set(targetNationId, (p.relations.get(targetNationId) || 0) + 25);
  target.relations.set(nationId, (target.relations.get(nationId) || 0) + 25);
  p.relCooldowns.set(targetNationId, 8);
  state.onNotify?.(nationId, `Sent diplomatic aid to ${target.name} (+25 Relations).`, 'select');
}

export function offerAllianceFor(state: GameState, nationId: number, targetNationId: number): void {
  const p = state.nations[nationId];
  const target = state.nations[targetNationId];
  if (!p || !target || !target.alive || isAtWar(state, nationId, targetNationId) || areAllied(state, nationId, targetNationId)) return;
  if (p.money < 80) {
    state.onNotify?.(nationId, 'Need $80 to formalize an Alliance Treaty.');
    return;
  }
  const rel = getRelations(state, nationId, targetNationId);
  if (rel >= 35) {
    p.money -= 80;
    formAlliance(state, nationId, targetNationId);
  } else {
    state.onNotify?.(nationId, `${target.name} declined alliance (Relations ${rel}, need +35). Send Aid first.`);
  }
}

export function formNationFor(state: GameState, nationId: number, formableId: string): boolean {
  const f = FORMABLES.find(x => x.id === formableId);
  const p = state.nations[nationId];
  if (!f || !p || p.formedId === f.id) return false;

  let validCount = 0, ownedCount = 0, readyCount = 0;
  for (const cname of f.countries) {
    const cid = state.countryByName.get(cname);
    if (cid === undefined) continue;
    const c = state.countries[cid];
    if (!c) continue;
    validCount++;
    if (c.controller === p.id) { ownedCount++; readyCount++; }
    else if (areAllied(state, p.id, c.controller)) readyCount++;
  }
  if (validCount === 0 || ownedCount === 0 || readyCount < validCount) return false;

  p.name = f.name;
  const { r, g, b } = f.color;
  p.color = makeRgbColor(r, g, b);
  p.formedId = f.id;
  p.formedBonuses = f.bonuses;
  p._bonusesDirty = true;
  state.tilesDirty = true;
  state.buildingsDirty = true;
  state.labelDirtySet.add(p.id);
  state.onNotify?.(nationId, `Historic Proclamation: ${f.name} has been formed!`, 'annex');
  return true;
}

export function customizeNationFor(
  state: GameState,
  nationId: number,
  opts: { name?: string; r?: number; g?: number; b?: number; emblem?: string },
): boolean {
  const nation = state.nations[nationId];
  if (!nation || !nation.alive) return false;

  let changed = false;
  if (typeof opts.name === 'string') {
    const cleaned = opts.name
      .replace(/[<>]/g, '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 36);
    if (cleaned.length > 0 && cleaned !== nation.name) {
      nation.name = cleaned;
      changed = true;
    }
  }

  if (
    typeof opts.r === 'number' &&
    typeof opts.g === 'number' &&
    typeof opts.b === 'number' &&
    Number.isFinite(opts.r) &&
    Number.isFinite(opts.g) &&
    Number.isFinite(opts.b)
  ) {
    const r = Math.max(0, Math.min(255, Math.round(opts.r)));
    const g = Math.max(0, Math.min(255, Math.round(opts.g)));
    const b = Math.max(0, Math.min(255, Math.round(opts.b)));
    if (r !== nation.color.r || g !== nation.color.g || b !== nation.color.b) {
      nation.color = makeRgbColor(r, g, b);
      changed = true;
    }
  }

  if (typeof opts.emblem === 'string') {
    const valid = (NATION_EMBLEMS as readonly string[]).includes(opts.emblem);
    if (valid && (nation.emblem || '') !== opts.emblem) {
      nation.emblem = opts.emblem;
      changed = true;
    }
  }

  if (changed) {
    state.tilesDirty = true;
    state.labelDirtySet.add(nationId);
    const badge = nation.emblem ? `${nation.emblem} ` : '';
    state.onNotify?.(nationId, `National identity updated: ${badge}${nation.name}`, 'select');
  }
  return changed;
}

export function applyCommand(state: GameState, nationId: number, cmd: GameCommand): boolean {
  const nation = state.nations[nationId];
  if (!nation || !nation.alive) return false;

  switch (cmd.type) {
    case 'queue_unit': {
      const res = queueUnitTraining(state, nationId, cmd.provId, cmd.unitType);
      state.onNotify?.(nationId, res.msg, res.ok ? 'select' : undefined);
      return res.ok;
    }
    case 'place_building': {
      const check = canPlaceBuilding(state, nationId, cmd.buildingType, cmd.tileIdx);
      if (!check.ok) {
        state.onNotify?.(nationId, check.reason);
        return false;
      }
      const b = placeBuilding(state, nationId, cmd.buildingType, cmd.tileIdx, true);
      if (b) state.onNotify?.(nationId, `Started ${cmd.buildingType} construction.`, 'order');
      return !!b;
    }
    case 'move_units':
      issueMoveOrderFor(state, nationId, cmd.divIds, cmd.wx, cmd.wy);
      return true;
    case 'create_frontline':
      createFrontlineFor(state, nationId, cmd.divIds, cmd.points);
      return true;
    case 'clear_orders':
      clearOrdersFor(state, nationId, cmd.divIds);
      return true;
    case 'split_units': {
      const created = splitDivisionsFor(state, nationId, cmd.divIds);
      if (nationId === state.playerId) {
        for (const id of created) state.selectedDivIds.add(id);
      }
      return created.length > 0;
    }
    case 'merge_units': {
      const kept = mergeDivisionsFor(state, nationId, cmd.divIds);
      if (nationId === state.playerId && kept.length > 0) {
        state.selectedDivIds.clear();
        for (const id of kept) state.selectedDivIds.add(id);
      }
      return kept.length > 0;
    }
    case 'disband_unit':
      return disbandUnitFor(state, nationId, cmd.divId);
    case 'toggle_auto_capture': {
      nation.autoCapture = typeof cmd.enabled === 'boolean' ? cmd.enabled : !nation.autoCapture;
      if (nationId === state.playerId) state.autoCapture = nation.autoCapture;
      state.onNotify?.(
        nationId,
        nation.autoCapture
          ? 'Auto-Capture enabled: Idle divisions automatically push active war borders.'
          : 'Auto-Capture disabled: Divisions hold position until ordered.',
        'select',
      );
      return true;
    }
    case 'set_alloc':
      setFactoryAllocFor(state, nationId, cmd.changedKey, cmd.value);
      return true;
    case 'set_tank_share':
      nation.tankProdShare = Math.max(0, Math.min(100, Math.round(cmd.value)));
      return true;
    case 'enact_policy':
      enactPolicyFor(state, nationId, cmd.kind, cmd.policyId);
      return true;
    case 'switch_ideology':
      switchIdeologyFor(state, nationId, cmd.ideologyId);
      return true;
    case 'start_focus':
      startFocusFor(state, nationId, cmd.focusId);
      return true;
    case 'start_tech':
      startTechFor(state, nationId, cmd.techId);
      return true;
    case 'assemble_missile':
      assembleMissileFor(state, nationId);
      return true;
    case 'enrich_nuke':
      enrichNukeFor(state, nationId);
      return true;
    case 'launch_strike':
      return launchStrikeFor(state, nationId, cmd.kind, cmd.wx, cmd.wy);
    case 'improve_relations':
      improveRelationsFor(state, nationId, cmd.targetNationId);
      return true;
    case 'offer_alliance':
      offerAllianceFor(state, nationId, cmd.targetNationId);
      return true;
    case 'break_alliance':
      breakAlliance(state, nationId, cmd.targetNationId);
      return true;
    case 'declare_war':
      startWarJustification(state, nationId, cmd.targetNationId);
      return true;
    case 'form_nation':
      return formNationFor(state, nationId, cmd.formableId);
    case 'customize_nation':
      return customizeNationFor(state, nationId, cmd);
  }
}

function findNeighborNations(state: GameState, nationId: number, ownedCountries: CountryData[]): number[] {
  const neighbors = new Set<number>();
  for (let ci = 0; ci < ownedCountries.length; ci++) {
    const tiles = ownedCountries[ci].tilesList;
    for (let ti = 0; ti < tiles.length; ti++) {
      const idx = tiles[ti];
      if (state.tileOwner[idx] !== nationId) continue;
      const r = Math.floor(idx / GRID_W);
      const col = idx % GRID_W;
      if (col > 0) { const o = state.tileOwner[idx - 1]; if (o >= 0 && o !== nationId) neighbors.add(o); }
      if (col < GRID_W - 1) { const o = state.tileOwner[idx + 1]; if (o >= 0 && o !== nationId) neighbors.add(o); }
      if (r > 0) { const o = state.tileOwner[idx - GRID_W]; if (o >= 0 && o !== nationId) neighbors.add(o); }
      if (r < GRID_H - 1) { const o = state.tileOwner[idx + GRID_W]; if (o >= 0 && o !== nationId) neighbors.add(o); }
      const links = state.seaLinks.get(idx);
      if (links) {
        for (const l of links) {
          const o = state.tileOwner[l];
          if (o >= 0 && o !== nationId) neighbors.add(o);
        }
      }
    }
  }
  return Array.from(neighbors);
}

export function updateAI(state: GameState, dt: number): void {
  if (!state.peaceEraAnnounced && state.simTime >= PEACE_ERA_SECONDS) {
    state.peaceEraAnnounced = true;
    if (state.playerId >= 0) state.onNotify?.(state.playerId, 'Development Era concluded — nations have established cities and may pursue expansion.');
  }

  state.aiTimer += dt;
  if (state.aiTimer < 0.14) return;
  const sliceDt = state.aiTimer * 8.0;
  state.aiTimer = 0;

  const nLen = state.nations.length;
  if (nLen === 0) return;

  const batchSize = Math.max(12, Math.ceil(nLen / 8));
  const inPeaceEra = state.simTime < PEACE_ERA_SECONDS;
  const totalDivs = state.divisions.length + state.trainingQueue.length;

  const activeEnemies = new Map<number, number[]>();
  for (const wk of state.wars) {
    const [aStr, bStr] = wk.split(':');
    const a = Number(aStr), b = Number(bStr);
    if (!state.nations[a]?.alive || !state.nations[b]?.alive) continue;
    if (!activeEnemies.has(a)) activeEnemies.set(a, []);
    if (!activeEnemies.has(b)) activeEnemies.set(b, []);
    activeEnemies.get(a)!.push(b);
    activeEnemies.get(b)!.push(a);
  }

  const countriesByController = new Map<number, CountryData[]>();
  for (let i = 0; i < state.countries.length; i++) {
    const c = state.countries[i];
    if (c.totalTiles === 0) continue;
    let arr = countriesByController.get(c.controller);
    if (!arr) { arr = []; countriesByController.set(c.controller, arr); }
    arr.push(c);
  }

  const landByNation = new Map<number, Division[]>();
  const shipsByNation = new Map<number, Division[]>();
  const airByNation = new Map<number, Division[]>();
  for (let i = 0; i < state.divisions.length; i++) {
    const d = state.divisions[i];
    const map = isAirUnit(d) ? airByNation : isNavalUnit(d) ? shipsByNation : landByNation;
    let arr = map.get(d.nationId);
    if (!arr) { arr = []; map.set(d.nationId, arr); }
    arr.push(d);
  }

  const aiEraFacCap = 4 + Math.floor(state.simTime / 45);

  for (let step = 0; step < batchSize; step++) {
    const nid = (state.aiCursor++) % nLen;
    const n = state.nations[nid];
    if (!n || !n.alive || !n.isAI) continue;

    const b = getNationBonuses(n);
    const ownedCountries = countriesByController.get(n.id) || [];
    let totalCities = 0, totalFactories = 0, totalPorts = 0, totalAirbases = 0, totalSilos = 0;
    for (let i = 0; i < ownedCountries.length; i++) {
      const c = ownedCountries[i];
      totalCities += c.cities + (c.queuedCities || 0);
      totalFactories += c.factories + (c.queuedFactories || 0);
      totalPorts += c.ports + (c.queuedPorts || 0);
      totalAirbases += (c.airbases || 0) + (c.queuedAirbases || 0);
      totalSilos += (c.silos || 0) + (c.queuedSilos || 0);
    }

    const enemies = activeEnemies.get(n.id) || [];
    if (n.goods < 45) {
      n.allocGov = 35; n.allocGoods = 45; n.allocMil = 20;
    } else if (n.money < 140 || n.rates.money < 0) {
      n.allocGov = 55; n.allocGoods = 25; n.allocMil = 20;
    } else if (enemies.length > 0) {
      n.allocGov = 30; n.allocGoods = 25; n.allocMil = 45;
    } else {
      n.allocGov = 40; n.allocGoods = 30; n.allocMil = 30;
    }

    if (enemies.length > 0 && n.manpower < 1200 && n.draftPolicy !== 'panic') {
      n.draftPolicy = n.manpower < 500 ? 'panic' : 'mandatory';
      n._bonusesDirty = true;
    } else if (enemies.length === 0 && n.draftPolicy === 'panic') {
      n.draftPolicy = 'limited';
      n._bonusesDirty = true;
    }

    n.aiBuildCooldown = Math.max(0, (n.aiBuildCooldown || 0) - sliceDt);
    if (n.aiBuildCooldown <= 0 && ownedCountries.length > 0 && n.money >= 150) {
      const cityUpgradeable = ownedCountries.filter(c => (c.cities + (c.queuedCities || 0)) < c.maxCities);
      const needSlots = ownedCountries.some(c =>
        (c.factories + c.labs + (c.queuedFactories || 0)) >= c.maxFactories - 1 &&
        (c.cities + (c.queuedCities || 0)) < c.maxCities
      );
      const slotCountries = ownedCountries.filter(c => {
        const effCap = Math.min(c.maxFactories, aiEraFacCap);
        return (c.factories + c.labs + (c.queuedFactories || 0)) < effCap;
      });

      let builtOne = false;
      if (cityUpgradeable.length > 0 && n.money >= 165 && (totalCities < ownedCountries.length || needSlots) && Math.random() < 0.55) {
        const targetC = cityUpgradeable[Math.floor(Math.random() * cityUpgradeable.length)];
        const tile = pickTileForBuilding(state, targetC, n.id, state.buildings.length + n.id);
        if (tile >= 0) builtOne = !!placeBuilding(state, n.id, 'city', tile, true);
      } else if (slotCountries.length > 0 && n.money >= 160) {
        const c = slotCountries[Math.floor(Math.random() * slotCountries.length)];
        const tile = pickTileForBuilding(state, c, n.id, state.buildings.length + c.id);
        if (tile >= 0) {
          if (c.labs === 0 && c.factories >= 2 && n.money >= 190 && Math.random() < 0.35) {
            builtOne = !!placeBuilding(state, n.id, 'lab', tile, true);
          } else {
            builtOne = !!placeBuilding(state, n.id, 'factory', tile, true);
          }
        }
      } else if (b.airUnlocked && totalAirbases < Math.min(2, ownedCountries.length) && n.money >= 180 && Math.random() < 0.35) {
        const c = ownedCountries[Math.floor(Math.random() * ownedCountries.length)];
        const tile = pickTileForBuilding(state, c, n.id, state.buildings.length + 7);
        if (tile >= 0) builtOne = !!placeBuilding(state, n.id, 'airbase', tile, true);
      } else if (b.missilesUnlocked && totalSilos === 0 && n.money >= 240 && Math.random() < 0.30) {
        const c = ownedCountries[Math.floor(Math.random() * ownedCountries.length)];
        const tile = pickTileForBuilding(state, c, n.id, state.buildings.length + 11);
        if (tile >= 0) builtOne = !!placeBuilding(state, n.id, 'silo', tile, true);
      } else if (totalPorts === 0 && n.money >= 175 && Math.random() < 0.30) {
        const coastalProv = state.provinces.find(pr => pr.controller === n.id && pr.isCoastal);
        if (coastalProv) {
          const cTile = coastalProv.tilesList.find(t => state.tileOwner[t] === n.id && state.tileCoastal[t] && state.tileBuildingCount[t] === 0);
          if (cTile !== undefined) builtOne = !!placeBuilding(state, n.id, 'port', cTile, true);
        }
      } else if (!inPeaceEra && n.money >= 200 && Math.random() < 0.25) {
        const c = ownedCountries[Math.floor(Math.random() * ownedCountries.length)];
        if ((c.forts + (c.queuedForts || 0)) < Math.min(2, Math.max(1, Math.floor(c.totalTiles / 24)))) {
          const tile = pickTileForBuilding(state, c, n.id, state.buildings.length * 3 + n.id);
          if (tile >= 0) builtOne = !!placeBuilding(state, n.id, 'fort', tile, true);
        }
      }
      n.aiBuildCooldown = builtOne ? (6.5 + Math.random() * 5.0) : 2.5;
    }

    if (!n.activeTech) {
      const available = TECH_TREE.filter(t =>
        !n.unlockedTechs.has(t.id) &&
        t.reqs.every(r => n.unlockedTechs.has(r)) &&
        n.money >= t.cost &&
        n.researchPoints >= t.rpCost
      );
      if (available.length > 0) {
        const pick = available[Math.floor(Math.random() * available.length)];
        n.money -= pick.cost;
        n.researchPoints -= pick.rpCost;
        n.activeTech = pick.id;
        n.techProgress = 0;
      }
    }
    if (!n.activeFocus) {
      const tree = IDEOLOGY_FOCUS_TREES[n.ideology] || [];
      const availFocus = tree.filter(f => !n.completedFocuses.has(f.id) && f.reqs.every(r => n.completedFocuses.has(r)));
      if (availFocus.length > 0) {
        n.activeFocus = availFocus[Math.floor(Math.random() * availFocus.length)].id;
        n.focusProgress = 0;
      }
    }

    const myLandDivs = landByNation.get(n.id) || [];
    const myShips = shipsByNation.get(n.id) || [];
    const myAir = airByNation.get(n.id) || [];
    const myQueued = state.trainingQueue.filter(o => o.nationId === n.id);
    const divCap = Math.min(10, Math.max(2, totalCities * 2 + Math.round(Math.sqrt(n.totalOwnedTiles) * 0.30)));
    if (totalDivs < 320 && myLandDivs.length + myQueued.length < divCap && n.rates.money > -0.6) {
      const ownedProvs = ownedCountries.length > 0
        ? state.countries[ownedCountries[0].id].provinceIds.map(pid => state.provinces[pid]).filter(pr => pr && pr.controller === n.id && state.tileOwner[pr.hubTile] === n.id)
        : [];
      const spProv = ownedProvs.length > 0 ? ownedProvs[Math.floor(Math.random() * ownedProvs.length)] : null;
      if (spProv) {
        if (b.tanksUnlocked && n.tanks >= 60 && n.manpower >= 800 && n.infEquip >= 40) {
          queueUnitTraining(state, n.id, spProv.id, 'armor');
        } else if (n.manpower >= 1000 && n.infEquip >= 100) {
          queueUnitTraining(state, n.id, spProv.id, 'infantry');
        }
      }
    }

    const shipCap = Math.min(3, Math.max(0, totalPorts + (n.totalOwnedTiles > 40 ? 1 : 0)));
    if (totalDivs < 320 && myShips.length < shipCap && n.money >= 240 && n.rates.money > 0.6) {
      const cProv = ownedCountries.length > 0
        ? ownedCountries[0].provinceIds.map(pid => state.provinces[pid]).find(pr => pr && pr.controller === n.id && pr.isCoastal && pr.seaTile >= 0)
        : null;
      if (cProv) {
        queueUnitTraining(state, n.id, cProv.id, myShips.length % 2 === 0 ? 'warship' : 'submarine');
      }
    }

    if (b.airUnlocked && totalDivs < 320 && n.money >= 220 && n.rates.money > 0.5) {
      const airStats = getNationAirStats(state, n.id);
      if (myAir.length < Math.min(4, airStats.airCap)) {
        const spProv = ownedCountries.length > 0
          ? ownedCountries[0].provinceIds.map(pid => state.provinces[pid]).find(pr => pr && pr.controller === n.id)
          : null;
        if (spProv) {
          queueUnitTraining(state, n.id, spProv.id, myAir.length % 2 === 0 ? 'fighter' : 'bomber');
        }
      }
    }

    n.aiWarCooldown -= sliceDt;
    const isDeveloped = totalCities >= 2 && totalFactories >= 3 && myLandDivs.length >= 3;
    if (!inPeaceEra && isDeveloped && enemies.length === 0 && n.aiWarCooldown <= 0 && state.wars.size < 6) {
      n.aiWarCooldown = 55 + Math.random() * 55;
      const aggroChance = n.ideology === 'fascism' ? 0.35 : n.ideology === 'communism' ? 0.22 : 0.10;
      if (Math.random() < aggroChance) {
        const candidateNeighbors = findNeighborNations(state, n.id, ownedCountries).filter(tid => !areAllied(state, n.id, tid));
        if (candidateNeighbors.length > 0) {
          const targetId = candidateNeighbors[Math.floor(Math.random() * candidateNeighbors.length)];
          const targetDivCount = (landByNation.get(targetId) || []).length;
          if (myLandDivs.length >= targetDivCount * 1.15) {
            startWarJustification(state, n.id, targetId);
          }
        }
      }
    }

    n.aiStrikeCooldown = Math.max(0, (n.aiStrikeCooldown || 0) - sliceDt);
    if (enemies.length > 0) {
      if (myAir.length > 0) {
        const eCap = state.nations[enemies[0]];
        const eUnits = landByNation.get(enemies[0]) || [];
        for (let ai = 0; ai < myAir.length; ai++) {
          const aw = myAir[ai];
          const cand = eUnits.length > 0
            ? { x: eUnits[ai % eUnits.length].x, y: eUnits[ai % eUnits.length].y }
            : (eCap && eCap.alive ? { x: eCap.capitalX, y: eCap.capitalY } : null);
          if (cand && validateAirMoveTarget(state, n.id, aw.type, cand.x, cand.y).ok) {
            aw.target = cand;
          }
        }
      }

      if (totalSilos > 0 && b.missilesUnlocked && n.aiStrikeCooldown <= 0 && n.money >= 230) {
        const eUnits = landByNation.get(enemies[0]) || [];
        const eCap = state.nations[enemies[0]];
        const tgt = eUnits.length > 0 ? eUnits[0] : (eCap ? { x: eCap.capitalX, y: eCap.capitalY } : null);
        if (tgt) {
          const launchOrigin = findBestLaunchOrigin(state, n.id, tgt.x, tgt.y);
          if (launchOrigin && Math.hypot(tgt.x - launchOrigin.x, tgt.y - launchOrigin.y) <= b.missileRange) {
            n.money -= 110;
            state.activeMissiles.push({
              nationId: n.id,
              kind: 'missile',
              ax: launchOrigin.x,
              ay: launchOrigin.y,
              tx: tgt.x,
              ty: tgt.y,
              progress: 0,
              duration: Math.max(0.8, Math.min(2.8, Math.hypot(tgt.x - launchOrigin.x, tgt.y - launchOrigin.y) / 240)),
              icbmUnstoppable: false,
            });
            n.aiStrikeCooldown = 24 + Math.random() * 18;
          }
        }
      }

      if (myShips.length > 0) {
        const enemyTargets: Division[] = [];
        for (let ei = 0; ei < enemies.length; ei++) {
          const eid = enemies[ei];
          const eShips = shipsByNation.get(eid);
          if (eShips) for (const s of eShips) enemyTargets.push(s);
          const eLand = landByNation.get(eid);
          if (eLand) for (const l of eLand) if (l.isEmbarked) enemyTargets.push(l);
        }
        const eCap = state.nations[enemies[0]];
        for (const s of myShips) {
          if (enemyTargets.length > 0) {
            const et = enemyTargets[Math.floor(Math.random() * enemyTargets.length)];
            s.target = { x: et.x, y: et.y };
          } else if (eCap && eCap.alive) {
            const offCoast = findNearestOceanPoint(state, eCap.capitalX, eCap.capitalY, 16);
            if (offCoast) s.target = { x: offCoast.x, y: offCoast.y };
          }
        }
      }

      if (myLandDivs.length > 0) {
        const borderTiles: number[] = [];
        for (let ci = 0; ci < ownedCountries.length; ci++) {
          const tiles = ownedCountries[ci].tilesList;
          for (let ti = 0; ti < tiles.length; ti++) {
            const idx = tiles[ti];
            if (state.tileOwner[idx] !== n.id) continue;
            const r = Math.floor(idx / GRID_W);
            const col = idx % GRID_W;
            let touchesEnemy =
              (col > 0 && isAtWar(state, n.id, state.tileOwner[idx - 1])) ||
              (col < GRID_W - 1 && isAtWar(state, n.id, state.tileOwner[idx + 1])) ||
              (r > 0 && isAtWar(state, n.id, state.tileOwner[idx - GRID_W])) ||
              (r < GRID_H - 1 && isAtWar(state, n.id, state.tileOwner[idx + GRID_W]));
            if (!touchesEnemy) {
              const links = state.seaLinks.get(idx);
              if (links) {
                for (const l of links) {
                  if (isAtWar(state, n.id, state.tileOwner[l])) { touchesEnemy = true; break; }
                }
              }
            }
            if (touchesEnemy) borderTiles.push(idx);
          }
        }

        if (borderTiles.length > 0) {
          for (let i = 0; i < myLandDivs.length; i++) {
            const d = myLandDivs[i];
            if (d.inSeaTransit) continue;
            const bt = borderTiles[Math.floor((i * borderTiles.length) / myLandDivs.length)];
            const bx = (bt % GRID_W) * TILE_SIZE + 4;
            const by = Math.floor(bt / GRID_W) * TILE_SIZE + 4;
            const targetEnemy = findAttackableBorderTile(state, n.id, bx, by, bx, by, 60);
            if (targetEnemy >= 0) {
              d.target = {
                x: (targetEnemy % GRID_W) * TILE_SIZE + 4,
                y: Math.floor(targetEnemy / GRID_W) * TILE_SIZE + 4,
              };
            } else {
              const e = state.nations[enemies[0]];
              if (e) d.target = { x: e.capitalX, y: e.capitalY };
            }
          }
        } else {
          const e = state.nations[enemies[0]];
          if (e && e.alive) {
            for (const d of myLandDivs) {
              if (!d.target) d.target = { x: e.capitalX, y: e.capitalY };
            }
          }
        }
      }
    }
  }
}

export function stepSimulation(state: GameState, dt: number): void {
  if (state.phase !== 'PLAYING' || state.speed <= 0) return;
  const effDt = dt * state.speed;
  state.simTime += effDt;

  updateDivisionsAndCombat(state, effDt);
  updateEconomyAndTech(state, effDt);
  updateAI(state, effDt);

  if (state.buildingsDirty) {
    recomputeBuildingStats(state);
  }

  state.supplyTimer += effDt;
  if (state.supplyTimer >= 0.45) {
    state.supplyTimer = 0;
    recomputeAllSupply(state);
  }
}
