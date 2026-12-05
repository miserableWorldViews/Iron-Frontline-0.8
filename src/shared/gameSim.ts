import {
  AIR_RANGE_BASE,
  Building,
  BUILDING_DEFS,
  BuildingType,
  CONSCRIPTION_POLICIES,
  CountryData,
  Division,
  ECON_POLICIES,
  FORT_RADIUS,
  GameState,
  GRID_H,
  GRID_W,
  IDEOLOGIES,
  NationBonuses,
  NationState,
  ProvinceData,
  STATE_POLICIES,
  TECH_TREE,
  IDEOLOGY_FOCUS_TREES,
  TILE_SIZE,
  TOTAL_TILES,
  UNIT_DEFS,
  UnitType,
} from './gameData.ts';
import {
  findBestLaunchOrigin,
  findNearestOceanPoint,
  formatOrdinal,
  isNearFriendlyPort,
  worldToTile,
} from './mapGeometry.ts';

const _emptySet = new Set<string>();
const _prevSupplied = new Uint8Array(TOTAL_TILES);

export function isNavalUnit(div: { type: UnitType | string }): boolean {
  return div.type === 'warship' || div.type === 'submarine';
}

export function isAirUnit(div: { type: UnitType | string }): boolean {
  return div.type === 'fighter' || div.type === 'bomber';
}

export function warKey(a: number, b: number): string {
  return a < b ? `${a}:${b}` : `${b}:${a}`;
}

export function isAtWar(state: GameState, a: number, b: number): boolean {
  if (a < 0 || b < 0 || a === b) return false;
  return state.wars.has(warKey(a, b));
}

export function areAllied(state: GameState, a: number, b: number): boolean {
  if (a < 0 || b < 0 || a === b) return false;
  return state.allies.has(warKey(a, b));
}

export function getRelations(state: GameState, aId: number, bId: number): number {
  if (aId < 0 || bId < 0 || aId === bId) return 100;
  const a = state.nations[aId];
  const b = state.nations[bId];
  if (!a || !b) return 0;
  let score = a.relations ? (a.relations.get(bId) || 0) : 0;
  if (a.ideology === b.ideology) score += 28;
  else if (a.ideology === 'non_aligned' || b.ideology === 'non_aligned') score += 6;
  else score -= 14;
  for (const n of state.nations) {
    if (n.alive && isAtWar(state, aId, n.id) && isAtWar(state, bId, n.id)) {
      score += 30;
      break;
    }
  }
  if (a.totalOwnedTiles > b.totalOwnedTiles * 1.4) score += 12;
  if (isAtWar(state, aId, bId)) score -= 100;
  return Math.max(-100, Math.min(100, Math.round(score)));
}

export function formAlliance(state: GameState, aId: number, bId: number): void {
  if (aId < 0 || bId < 0 || aId === bId || isAtWar(state, aId, bId)) return;
  state.allies.add(warKey(aId, bId));
  state.justifications.delete(`${aId}:${bId}`);
  state.justifications.delete(`${bId}:${aId}`);
  const na = state.nations[aId];
  const nb = state.nations[bId];
  if (na && nb) {
    state.onNotify?.(aId, `Alliance formed with ${nb.name}!`, 'annex');
    state.onNotify?.(bId, `Alliance formed with ${na.name}!`, 'annex');
  }
}

export function breakAlliance(state: GameState, aId: number, bId: number): void {
  if (!areAllied(state, aId, bId)) return;
  state.allies.delete(warKey(aId, bId));
  const a = state.nations[aId];
  const b = state.nations[bId];
  if (a && a.relations) a.relations.set(bId, (a.relations.get(bId) || 0) - 25);
  if (a && b) {
    state.onNotify?.(aId, `Alliance with ${b.name} dissolved.`);
    state.onNotify?.(bId, `Alliance with ${a.name} dissolved.`);
  }
}

export function declareWar(state: GameState, attackerId: number, targetId: number): void {
  if (attackerId === targetId || isAtWar(state, attackerId, targetId)) return;
  const a = state.nations[attackerId];
  const b = state.nations[targetId];
  if (!a || !b || !a.alive || !b.alive) return;
  if (areAllied(state, attackerId, targetId)) breakAlliance(state, attackerId, targetId);
  state.wars.add(warKey(attackerId, targetId));
  state.onNotify?.(attackerId, `${a.name} declared war on ${b.name}!`, 'war');
  state.onNotify?.(targetId, `${a.name} declared war on ${b.name}!`, 'war');
}

export function startWarJustification(state: GameState, attackerId: number, targetId: number): void {
  if (isAtWar(state, attackerId, targetId)) return;
  if (areAllied(state, attackerId, targetId)) breakAlliance(state, attackerId, targetId);
  const attacker = state.nations[attackerId];
  if (!attacker) return;
  const ideo = IDEOLOGIES[attacker.ideology];
  if (ideo.justifyTime <= 0) {
    declareWar(state, attackerId, targetId);
    return;
  }
  const key = `${attackerId}:${targetId}`;
  if (state.justifications.has(key)) return;
  state.justifications.set(key, {
    attackerId,
    targetId,
    remaining: ideo.justifyTime,
    total: ideo.justifyTime,
  });
  state.onNotify?.(attackerId, `Justifying war goal against ${state.nations[targetId]?.name ?? 'target'} (${ideo.justifyTime}s)...`);
}

export function getNationBonuses(nation: NationState): NationBonuses {
  if (nation._bonuses && !nation._bonusesDirty) return nation._bonuses;
  const ideo = IDEOLOGIES[nation.ideology] || IDEOLOGIES.non_aligned;
  const draft: any = CONSCRIPTION_POLICIES.find(p => p.id === nation.draftPolicy) || CONSCRIPTION_POLICIES[0];
  const econ: any = ECON_POLICIES.find(p => p.id === nation.econPolicy) || ECON_POLICIES[0];
  const stPol: any = STATE_POLICIES.find(p => p.id === nation.statePolicy) || STATE_POLICIES[0];
  const t = nation.unlockedTechs;
  const f = nation.completedFocuses || _emptySet;

  let atk = ideo.attackMult * (nation.lowFunding ? 0.80 : 1.0) + (stPol.atkBonus || 0);
  let def = ideo.defenseMult + (stPol.defBonus || 0);
  let infAtk = draft.infAtkMult;
  let infDef = draft.infDefMult;
  let armAtk = 1.0 + (draft.armAtkBonus || 0);
  let armHp = 1.0;
  let speed = 1.0 + (stPol.speedBonus || 0);
  let factory = ideo.factoryMult * draft.factoryMult + (econ.factoryBonus || 0);
  let upkeep = ideo.upkeepMult * draft.upkeepMult * (stPol.upkeepBonus || 1.0);
  let armyUpkeepMult = draft.armyUpkeepMult || 1.0;
  let moneyMult = ideo.moneyMult + (stPol.moneyBonus || 0);
  let goodsMult = econ.goodsMult * (stPol.goodsPenalty || 1.0);
  let milMult = econ.milMult;
  let govMult = econ.govMult;
  let manpowerMult = (ideo.manpowerMult * draft.manpowerMult + (stPol.manpowerBonus || 0)) * (econ.manpowerPenalty || 1.0);
  let encBonus = 1.0;
  let reinfRate = draft.reinfMult * (nation.lowFunding ? 0.35 : 1.0);
  let frontlineBonus = 1.0;
  let fortPowerMult = 1.0 + (stPol.fortBonus || 0);
  let fortSiegeMult = 1.0;
  let aaDefenseMult = 1.0;

  let slotsPerCity = 0;
  let bonusMaxCities = 0;
  let factoryBuildTimeMult = 1.0;

  let baseRpRate = stPol.baseRpBonus || 0;
  let labRpMult = 1.0 + (stPol.labRpBonus || 0);
  let researchSpeedBonus = stPol.researchSpeedBonus || 0;

  let transportSpeedMult = 1.0;
  let portSpeedMult = 1.0;
  let amphibPenaltyMult = 0.65;
  let transportArmorMult = 1.0;
  let navalHpMult = 1.0;
  let navalAtkMult = 1.0;
  let navalSpeedMult = 1.0;
  let subAtkMult = 1.0;
  let aswDetectMult = 1.0;
  let shoreBombardMult = 1.0;

  let airSpeedMult = 1.0;
  let airAtkMult = 1.0;
  let airHpMult = 1.0;
  let bomberGroundMult = 1.0;
  let aaResistMult = 1.0;
  let missileRange = 540;
  let missileDmgMult = 1.0;
  let nukeRadiusMult = 1.0;

  // Military Techs
  if (t.has('mil_inf1')) { atk += 0.15; def += 0.15; }
  if (t.has('mil_arm2')) { armAtk += 0.20; armHp += 0.25; }
  if (t.has('mil_comb')) { atk += 0.15; def += 0.15; }
  if (t.has('mil_mbt')) { armAtk += 0.30; armHp += 0.25; speed += 0.15; }
  if (t.has('mil_reactive')) { armAtk += 0.25; armHp += 0.25; }
  if (t.has('mil_mob')) { speed += 0.20; }
  if (t.has('mil_front')) { frontlineBonus += 0.20; }
  if (t.has('mil_enc')) { encBonus += 0.50; atk += 0.15; }
  if (t.has('mil_log')) { armyUpkeepMult *= 0.80; reinfRate += 0.25; }
  if (t.has('mil_shock')) { atk += 0.20; frontlineBonus += 0.25; }
  if (t.has('mil_blitz_doc')) { speed += 0.20; atk += 0.20; }
  if (t.has('mil_arty')) { infAtk += 0.15; fortSiegeMult += 0.25; }
  if (t.has('mil_elite')) { infDef += 0.20; reinfRate += 0.25; }
  if (t.has('mil_anti_tank')) { infAtk += 0.20; infDef += 0.20; }
  if (t.has('mil_exo')) { infAtk += 0.25; infDef += 0.25; speed += 0.15; }
  if (t.has('mil_bunker')) { def += 0.15; fortPowerMult += 0.25; }
  if (t.has('mil_aa')) { def += 0.15; aaDefenseMult *= 0.65; }
  if (t.has('mil_citadel')) { def += 0.20; armyUpkeepMult *= 0.80; }

  // Airforce, Missiles & Nuclear Techs
  if (t.has('air_2')) { airSpeedMult += 0.35; airAtkMult += 0.25; }
  if (t.has('air_3')) { bomberGroundMult += 0.40; fortSiegeMult += 0.30; }
  if (t.has('air_4')) { airHpMult += 0.35; airAtkMult += 0.25; aaResistMult *= 0.50; }
  if (t.has('air_5')) { airAtkMult += 0.35; airSpeedMult += 0.30; airHpMult += 0.30; }
  if (t.has('mis_2')) { missileRange = 980; missileDmgMult += 0.30; }
  if (t.has('nuk_2')) { missileRange = 3000; nukeRadiusMult += 0.50; missileDmgMult += 0.35; }
  if (t.has('nuk_3')) { missileDmgMult += 0.50; nukeRadiusMult += 0.40; airAtkMult += 0.20; }
  if (t.has('air_radar')) { airAtkMult += 0.20; aaResistMult *= 0.75; }
  if (t.has('air_airlift')) { reinfRate += 0.25; speed += 0.15; }
  if (t.has('air_drone')) { bomberGroundMult += 0.25; frontlineBonus += 0.15; }

  // Naval & Port Techs
  if (t.has('nav_embark')) { transportSpeedMult += 0.30; portSpeedMult += 0.35; }
  if (t.has('nav_port')) { portSpeedMult += 0.35; transportSpeedMult += 0.15; amphibPenaltyMult = Math.min(1.0, amphibPenaltyMult + 0.20); }
  if (t.has('nav_amp')) { amphibPenaltyMult = 1.0; transportArmorMult += 0.40; }
  if (t.has('nav_carrier')) { shoreBombardMult += 0.25; navalAtkMult += 0.15; airAtkMult += 0.15; }
  if (t.has('nav_supercarrier')) { navalAtkMult += 0.30; navalHpMult += 0.30; airAtkMult += 0.25; }
  if (t.has('nav_hull')) { navalHpMult += 0.20; navalSpeedMult += 0.15; }
  if (t.has('nav_sub')) { subAtkMult += 0.35; }
  if (t.has('nav_asw')) { aswDetectMult += 0.45; navalAtkMult += 0.25; shoreBombardMult += 0.15; }
  if (t.has('nav_blue')) { navalAtkMult += 0.25; navalHpMult += 0.25; }
  if (t.has('nav_nucsub')) { subAtkMult += 0.40; navalSpeedMult += 0.30; }
  if (t.has('nav_convoy')) { moneyMult += 0.15; transportSpeedMult += 0.25; }
  if (t.has('nav_blockade')) { navalAtkMult += 0.25; goodsMult += 0.20; }
  if (t.has('nav_deepport')) { portSpeedMult += 0.35; navalHpMult += 0.25; }

  // Factory & Industry Techs
  if (t.has('fac_zone1')) { slotsPerCity += 1; factory += 0.10; }
  if (t.has('fac_zone2')) { slotsPerCity += 2; bonusMaxCities += 1; }
  if (t.has('fac_mega')) { slotsPerCity += 3; bonusMaxCities += 2; }
  if (t.has('fac_auto')) { factory += 0.35; factoryBuildTimeMult *= 0.75; }
  if (t.has('fac_cyber')) { factory += 0.40; slotsPerCity += 3; }
  if (t.has('fac_conc')) { factory += 0.20; }
  if (t.has('fac_mass')) { milMult += 0.20; upkeep *= 0.85; }
  if (t.has('fac_synth')) { factory += 0.25; reinfRate += 0.20; }
  if (t.has('fac_grid')) { manpowerMult += 0.30; milMult += 0.20; }
  if (t.has('fac_steel')) { milMult += 0.15; armHp += 0.15; }
  if (t.has('fac_power')) { factory += 0.20; slotsPerCity += 1; }
  if (t.has('fac_fusion')) { factory += 0.35; bonusMaxCities += 2; }
  if (t.has('fac_nano')) { milMult += 0.30; factoryBuildTimeMult *= 0.75; }

  // Economic & Research Techs
  if (t.has('eco_tax')) { moneyMult += 0.20; }
  if (t.has('eco_bank')) { govMult += 0.25; upkeep *= 0.85; armyUpkeepMult *= 0.85; }
  if (t.has('eco_trade')) { moneyMult += 0.25; goodsMult += 0.25; }
  if (t.has('eco_sovereign')) { moneyMult += 0.30; armyUpkeepMult *= 0.80; }
  if (t.has('eco_acad')) { baseRpRate += 0.6; researchSpeedBonus += 0.15; }
  if (t.has('eco_labs')) { labRpMult += 0.50; researchSpeedBonus += 0.20; }
  if (t.has('eco_comp')) { labRpMult += 1.0; researchSpeedBonus += 0.35; }
  if (t.has('eco_quantum')) { labRpMult += 1.25; researchSpeedBonus += 0.45; }
  if (t.has('eco_bonds')) { govMult += 0.15; moneyMult += 0.15; }
  if (t.has('eco_central')) { moneyMult += 0.25; upkeep *= 0.85; armyUpkeepMult *= 0.85; }
  if (t.has('eco_ai')) { researchSpeedBonus += 0.30; baseRpRate += 0.8; }
  if (t.has('eco_singularity')) { baseRpRate += 2.0; labRpMult += 0.40; }

  // Ideology Focus Trees
  if (f.has('dem_charter')) { moneyMult += 0.15; factory += 0.10; }
  if (f.has('dem_arsenal')) { milMult += 0.25; armAtk += 0.15; }
  if (f.has('dem_allied')) { atk += 0.12; baseRpRate += 1.0; }
  if (f.has('dem_convoys')) { transportSpeedMult += 0.30; portSpeedMult += 0.25; navalHpMult += 0.15; }
  if (f.has('dem_gi')) { manpowerMult += 0.30; def += 0.10; }
  if (f.has('dem_super')) { slotsPerCity += 2; goodsMult += 0.20; }

  if (f.has('fas_rearm')) { milMult += 0.20; }
  if (f.has('fas_blitz')) { armAtk += 0.20; speed += 0.15; }
  if (f.has('fas_hegem')) { atk += 0.20; }
  if (f.has('fas_wolf')) { subAtkMult += 0.35; transportSpeedMult += 0.20; }
  if (f.has('fas_total')) { manpowerMult += 0.40; factory += 0.15; }
  if (f.has('fas_bastion')) { def += 0.25; slotsPerCity += 1; }

  if (f.has('com_fiveyr')) { factory += 0.25; }
  if (f.has('com_mech')) { slotsPerCity += 2; armHp += 0.20; }
  if (f.has('com_deep')) { frontlineBonus += 0.20; atk += 0.15; }
  if (f.has('com_commissar')) { manpowerMult += 0.35; armyUpkeepMult *= 0.80; }
  if (f.has('com_redfleet')) { navalHpMult += 0.25; transportSpeedMult += 0.25; }
  if (f.has('com_science')) { labRpMult += 0.40; researchSpeedBonus += 0.20; }

  if (f.has('non_crown')) { moneyMult += 0.20; upkeep *= 0.80; armyUpkeepMult *= 0.80; }
  if (f.has('non_urban')) { bonusMaxCities += 2; slotsPerCity += 1; }
  if (f.has('non_acad')) { labRpMult += 0.40; baseRpRate += 0.8; }
  if (f.has('non_guard')) { def += 0.25; infDef += 0.15; }
  if (f.has('non_marine')) { navalAtkMult += 0.25; portSpeedMult += 0.30; transportSpeedMult += 0.25; }
  if (f.has('non_imperium')) { atk += 0.15; factory += 0.15; }

  if (nation.formedBonuses) {
    const fb = nation.formedBonuses;
    if (fb.atk) atk += fb.atk;
    if (fb.def) def += fb.def;
    if (fb.manpower) manpowerMult += fb.manpower;
    if (fb.factory) factory += fb.factory;
    if (fb.money) moneyMult += fb.money;
    if (fb.slotsPerCity) slotsPerCity += fb.slotsPerCity;
    if (fb.maxCities) bonusMaxCities += fb.maxCities;
    if (fb.navalAtk) navalAtkMult += fb.navalAtk;
    if (fb.navalHp) navalHpMult += fb.navalHp;
    if (fb.airAtk) airAtkMult += fb.airAtk;
    if (fb.armAtk) armAtk += fb.armAtk;
    if (fb.researchSpeed) researchSpeedBonus += fb.researchSpeed;
  }

  nation._bonuses = {
    atk: Math.max(0.35, atk),
    def: Math.max(0.4, def),
    infAtk,
    infDef,
    armAtk,
    armHp,
    speed: Math.max(0.5, speed),
    factory,
    upkeep,
    armyUpkeepMult,
    encBonus,
    reinfRate,
    frontlineBonus,
    fortPowerMult,
    fortSiegeMult,
    aaDefenseMult,
    slotsPerCity,
    bonusMaxCities,
    factoryBuildTimeMult,
    baseRpRate,
    labRpMult,
    researchSpeedBonus: Math.max(-0.5, researchSpeedBonus),
    transportSpeedMult,
    portSpeedMult,
    amphibPenaltyMult,
    transportArmorMult,
    navalHpMult,
    navalAtkMult,
    navalSpeedMult,
    subAtkMult,
    aswDetectMult,
    shoreBombardMult,
    airSpeedMult,
    airAtkMult,
    airHpMult,
    bomberGroundMult,
    aaResistMult,
    missileRange,
    missileDmgMult,
    nukeRadiusMult,
    moneyMult,
    manpowerMult: Math.max(0.35, manpowerMult),
    infCostMult: ideo.infCostMult,
    govMult,
    goodsMult,
    milMult,
    tanksUnlocked: t.has('mil_mech'),
    airUnlocked: t.has('air_1'),
    missilesUnlocked: t.has('mis_1'),
    nukesUnlocked: t.has('nuk_1'),
    icbmUnstoppable: t.has('nuk_2'),
  };
  nation._bonusesDirty = false;
  return nation._bonuses;
}

export function getNationAirStats(state: GameState, nationId: number) {
  let airbases = 0, silos = 0, airCount = 0;
  for (let i = 0; i < state.buildings.length; i++) {
    const b = state.buildings[i];
    if (!b.built || state.tileOwner[b.tileIdx] !== nationId) continue;
    if (b.type === 'airbase') airbases++;
    else if (b.type === 'silo') silos++;
  }
  for (let i = 0; i < state.divisions.length; i++) {
    const d = state.divisions[i];
    if (d.nationId === nationId && isAirUnit(d)) airCount++;
  }
  for (let i = 0; i < state.trainingQueue.length; i++) {
    const o = state.trainingQueue[i];
    if (o.nationId === nationId && (o.type === 'fighter' || o.type === 'bomber')) airCount++;
  }
  const nation = state.nations[nationId];
  const unlocked = !!(nation && nation.unlockedTechs.has('air_1'));
  return { airbases, silos, airCount, airCap: unlocked ? 2 + airbases * 4 : 0 };
}

export function getAirOperationalRange(nation: NationState, unitType: UnitType | string): number {
  const b = getNationBonuses(nation);
  const base = unitType === 'bomber' ? AIR_RANGE_BASE.bomber : AIR_RANGE_BASE.fighter;
  return Math.round(base * (1 + Math.max(0, b.airSpeedMult - 1) * 0.65));
}

export function getFriendlyAirOrigins(state: GameState, nationId: number): { x: number; y: number; isAirbase: boolean }[] {
  const origins: { x: number; y: number; isAirbase: boolean }[] = [];
  const nation = state.nations[nationId];
  if (nation && nation.alive) {
    origins.push({ x: nation.capitalX, y: nation.capitalY, isAirbase: false });
  }
  for (let i = 0; i < state.buildings.length; i++) {
    const bld = state.buildings[i];
    if (!bld.built || bld.type !== 'airbase') continue;
    const owner = state.tileOwner[bld.tileIdx];
    if (owner === nationId || areAllied(state, nationId, owner)) {
      origins.push({ x: bld.x, y: bld.y, isAirbase: true });
    }
  }
  for (let i = 0; i < state.nations.length; i++) {
    const other = state.nations[i];
    if (other.alive && other.id !== nationId && areAllied(state, nationId, other.id)) {
      origins.push({ x: other.capitalX, y: other.capitalY, isAirbase: false });
    }
  }
  return origins;
}

export function isWithinAirRange(state: GameState, nationId: number, unitType: UnitType | string, wx: number, wy: number): boolean {
  const nation = state.nations[nationId];
  if (!nation || !nation.alive) return false;
  const range = getAirOperationalRange(nation, unitType);
  const range2 = range * range;
  const origins = getFriendlyAirOrigins(state, nationId);
  for (let i = 0; i < origins.length; i++) {
    const o = origins[i];
    if ((wx - o.x) ** 2 + (wy - o.y) ** 2 <= range2) return true;
  }
  return false;
}

export function isAirspaceOwnerAllowed(state: GameState, nationId: number, tileOwner: number): boolean {
  if (tileOwner < 0) return false;
  return (
    tileOwner === nationId ||
    areAllied(state, nationId, tileOwner) ||
    isAtWar(state, nationId, tileOwner) ||
    state.justifications.has(`${nationId}:${tileOwner}`)
  );
}

export function validateAirMoveTarget(
  state: GameState,
  nationId: number,
  unitType: UnitType | string,
  wx: number,
  wy: number,
): { ok: boolean; reason: string } {
  if (!isWithinAirRange(state, nationId, unitType, wx, wy)) {
    return {
      ok: false,
      reason: unitType === 'bomber'
        ? 'Target is outside bomber operational range. Build an Airbase closer to the front!'
        : 'Target is outside fighter operational range. Build an Airbase closer to the front!',
    };
  }
  const tile = worldToTile(wx, wy);
  const isOcean = tile < 0 || state.tileCountry[tile] === -1;
  const owner = tile >= 0 ? state.tileOwner[tile] : -1;

  if (unitType === 'bomber') {
    if (isOcean || owner < 0) {
      return {
        ok: false,
        reason: 'Bombers can only fly over your land, allied land, or war/justified-war territory.',
      };
    }
    if (!isAirspaceOwnerAllowed(state, nationId, owner)) {
      return {
        ok: false,
        reason: `Restricted airspace: ${state.nations[owner]?.name ?? 'Neutral'} is not an ally or justified war target.`,
      };
    }
  } else if (!isOcean && owner >= 0 && !isAirspaceOwnerAllowed(state, nationId, owner)) {
    return {
      ok: false,
      reason: `Restricted airspace: ${state.nations[owner]?.name ?? 'Neutral'} is not an ally or justified war target.`,
    };
  }
  return { ok: true, reason: '' };
}

export function getNationPolicyMetrics(state: GameState, nation: NationState) {
  let cities = 0, factories = 0, labs = 0, forts = 0;
  for (const bld of state.buildings) {
    if (!bld.built || state.tileOwner[bld.tileIdx] !== nation.id) continue;
    if (bld.type === 'city') cities++;
    else if (bld.type === 'factory') factories++;
    else if (bld.type === 'lab') labs++;
    else if (bld.type === 'fort') forts++;
  }
  let warsCount = 0;
  let alliesCount = 0;
  for (const other of state.nations) {
    if (!other.alive || other.id === nation.id) continue;
    if (isAtWar(state, nation.id, other.id)) warsCount++;
    if (areAllied(state, nation.id, other.id)) alliesCount++;
  }
  let divCount = 0;
  for (const d of state.divisions) {
    if (d.nationId === nation.id) divCount++;
  }
  return { cities, factories, labs, forts, warsCount, alliesCount, divCount };
}

export function checkPolicyCondition(
  state: GameState,
  nation: NationState,
  kind: 'draft' | 'econ' | 'state',
  pol: { id: string },
  metrics?: ReturnType<typeof getNationPolicyMetrics>,
): boolean {
  const m = metrics || getNationPolicyMetrics(state, nation);
  const atWar = m.warsCount > 0;
  if (kind === 'draft') {
    if (pol.id === 'volunteer') return true;
    if (pol.id === 'limited') return m.cities >= 2 || atWar;
    if (pol.id === 'mandatory') return atWar || nation.manpower < 3000;
    if (pol.id === 'panic') return atWar && nation.manpower < 2500;
    if (pol.id === 'elite_cadre') return m.factories >= 4 && nation.unlockedTechs.size >= 3;
  } else if (kind === 'econ') {
    if (pol.id === 'balanced') return true;
    if (pol.id === 'civ_focus') return !atWar;
    if (pol.id === 'war_econ') return atWar || nation.ideology === 'fascism' || nation.ideology === 'communism';
    if (pol.id === 'war_taxes') return atWar && nation.money < 350;
    if (pol.id === 'total_mob') return atWar && m.factories >= 5;
  } else if (kind === 'state') {
    if (pol.id === 'civil_rule') return true;
    if (pol.id === 'science_charter') return m.labs >= 1 && nation.money >= 100;
    if (pol.id === 'bastion_act') return m.forts >= 2 || nation.ideology === 'non_aligned';
    if (pol.id === 'diplo_corps') return nation.ideology === 'democracy' || m.alliesCount >= 1;
    if (pol.id === 'martial_law') return atWar && (nation.ideology === 'fascism' || nation.ideology === 'communism' || m.divCount >= 4);
  }
  return true;
}

export function pickTileForBuilding(state: GameState, country: CountryData, nationId: number, seed = 0): number {
  const tiles = country.tilesList;
  const len = tiles.length;
  if (len === 0) return -1;
  const emptyOwned: number[] = [];
  const owned: number[] = [];
  for (let i = 0; i < len; i++) {
    const t = tiles[i];
    if (state.tileOwner[t] === nationId) {
      owned.push(t);
      if (state.tileBuildingCount[t] === 0) emptyOwned.push(t);
    }
  }
  if (emptyOwned.length === 0) {
    if (country.totalTiles <= 1 && owned.length > 0) return owned[0];
    return -1;
  }
  const idx = Math.floor(((seed * 0.61803398875) % 1) * emptyOwned.length);
  return emptyOwned[Math.max(0, Math.min(emptyOwned.length - 1, idx))];
}

export function canPlaceBuilding(
  state: GameState,
  nationId: number,
  type: BuildingType,
  tileIdx: number,
): { ok: boolean; reason: string; country?: CountryData; onThisTile?: number } {
  const def = BUILDING_DEFS[type];
  if (!def) return { ok: false, reason: 'Invalid building' };
  const nation = state.nations[nationId];
  if (!nation || !nation.alive) return { ok: false, reason: 'Invalid nation' };
  if (tileIdx < 0 || state.tileCountry[tileIdx] < 0) return { ok: false, reason: 'Ocean — place on land' };
  if (state.tileOwner[tileIdx] !== nationId) return { ok: false, reason: 'Must place on owned land' };

  const country = state.countries[state.tileCountry[tileIdx]];
  if (!country) return { ok: false, reason: 'Invalid territory' };
  const bonuses = getNationBonuses(nation);
  const onThisTile = state.tileBuildingCount[tileIdx];

  // Strict 1 building per tile rule (allow up to 2 only on 1-tile microstates)
  if (onThisTile >= 1 && country.totalTiles > 1) {
    return { ok: false, reason: 'Tile already has a building — choose an empty tile', country };
  }
  if (onThisTile >= 2 && country.totalTiles <= 1) {
    return { ok: false, reason: 'Microstate tile full', country };
  }

  const ownedCities = (country.cities || 0) + (country.queuedCities || 0);
  const ownedFactories = (country.factories || 0) + (country.labs || 0) + (country.queuedFactories || 0);
  const maxCitiesAllowed = (country.baseMaxCities || 5) + bonuses.bonusMaxCities;
  const maxFac = ownedCities * (3 + bonuses.slotsPerCity) + 2;

  if (type === 'port') {
    if (!state.tileCoastal[tileIdx]) {
      return { ok: false, reason: 'Must place Port on coastal tile', country };
    }
  } else if (type === 'airbase') {
    if (!bonuses.airUnlocked) {
      return { ok: false, reason: 'Research Propeller Fighters first', country };
    }
  } else if (type === 'silo') {
    if (!bonuses.missilesUnlocked) {
      return { ok: false, reason: 'Research Ballistic Rocketry first', country };
    }
    if ((country.silos || 0) + (country.queuedSilos || 0) >= 3) {
      return { ok: false, reason: `Max 3 Silos in ${country.name}`, country };
    }
  } else if (type === 'city') {
    if (ownedCities >= maxCitiesAllowed) {
      return { ok: false, reason: `Max cities (${maxCitiesAllowed}) in ${country.name}`, country };
    }
  } else if (type !== 'fort') {
    if (ownedFactories >= maxFac) {
      return { ok: false, reason: `Slots full (${ownedFactories}/${maxFac}) — build City or research Factory tree`, country };
    }
  }

  if (nation.money < def.cost) {
    return { ok: false, reason: `Need $${def.cost}`, country };
  }
  const effTime = Math.max(2, Math.round(def.buildTime * (type === 'factory' ? bonuses.factoryBuildTimeMult : 1)));
  return { ok: true, reason: `Build ${def.name} (-$${def.cost}, ${effTime}s)`, country, onThisTile };
}

export function placeBuilding(
  state: GameState,
  nationId: number,
  type: BuildingType,
  tileIdx: number,
  deductCost = true,
  deferStats = false,
): Building | null {
  const def = BUILDING_DEFS[type];
  if (!def || tileIdx < 0) return null;
  const nation = state.nations[nationId];
  if (deductCost) {
    const check = canPlaceBuilding(state, nationId, type, tileIdx);
    if (!check.ok) return null;
    nation.money -= def.cost;
  } else {
    const c = state.countries[state.tileCountry[tileIdx]];
    if (c && c.totalTiles > 1 && state.tileBuildingCount[tileIdx] >= 1) return null;
  }

  const existingOnTile = state.tileBuildingCount[tileIdx];
  const tx = (tileIdx % GRID_W) * TILE_SIZE + 4 + (existingOnTile > 0 ? 1.8 : 0);
  const ty = Math.floor(tileIdx / GRID_W) * TILE_SIZE + 4 + (existingOnTile > 0 ? 1.8 : 0);

  const bonuses = nation ? getNationBonuses(nation) : null;
  const effBuildTime = (type === 'factory' && bonuses) ? Math.max(2, def.buildTime * bonuses.factoryBuildTimeMult) : def.buildTime;
  const isInstant = !deductCost;
  const maxHp = type === 'fort' ? 175 : type === 'city' ? 140 : 100;
  const b: Building = {
    id: state.nextBuildingId++,
    type,
    tileIdx,
    x: tx,
    y: ty,
    countryId: state.tileCountry[tileIdx],
    built: isInstant,
    buildProg: isInstant ? effBuildTime : 0,
    buildTime: effBuildTime,
    hp: maxHp,
    maxHp,
  };
  state.buildings.push(b);
  state.tileBuildingCount[tileIdx] = Math.min(255, existingOnTile + 1);
  if (deferStats) {
    state.buildingsDirty = true;
  } else {
    recomputeBuildingStats(state);
  }
  return b;
}

export function recomputeBuildingStats(state: GameState): void {
  state.buildingsDirty = false;
  state.builtForts.length = 0;
  state.builtPorts.length = 0;
  for (let i = 0; i < state.countries.length; i++) {
    const c = state.countries[i];
    c.cities = 0;
    c.factories = 0;
    c.labs = 0;
    c.forts = 0;
    c.ports = 0;
    c.airbases = 0;
    c.silos = 0;
    c.queuedCities = 0;
    c.queuedFactories = 0;
    c.queuedForts = 0;
    c.queuedPorts = 0;
    c.queuedAirbases = 0;
    c.queuedSilos = 0;
  }
  for (let i = 0; i < state.buildings.length; i++) {
    const b = state.buildings[i];
    const c = state.countries[b.countryId];
    if (!c) continue;
    if (state.tileOwner[b.tileIdx] !== c.controller) continue;
    if (!b.built) {
      if (b.type === 'city') c.queuedCities = (c.queuedCities || 0) + 1;
      else if (b.type === 'fort') c.queuedForts = (c.queuedForts || 0) + 1;
      else if (b.type === 'port') c.queuedPorts = (c.queuedPorts || 0) + 1;
      else if (b.type === 'airbase') c.queuedAirbases = (c.queuedAirbases || 0) + 1;
      else if (b.type === 'silo') c.queuedSilos = (c.queuedSilos || 0) + 1;
      else c.queuedFactories = (c.queuedFactories || 0) + 1;
      continue;
    }
    if (b.type === 'city') c.cities++;
    else if (b.type === 'factory') c.factories++;
    else if (b.type === 'lab') c.labs++;
    else if (b.type === 'fort') {
      c.forts++;
      state.builtForts.push(b);
    } else if (b.type === 'port') {
      c.ports++;
      state.builtPorts.push(b);
    } else if (b.type === 'airbase') {
      c.airbases++;
    } else if (b.type === 'silo') {
      c.silos++;
    }
  }
  for (let i = 0; i < state.countries.length; i++) {
    const c = state.countries[i];
    const ctrlNation = state.nations[c.controller];
    const bonuses = ctrlNation ? getNationBonuses(ctrlNation) : { slotsPerCity: 0, bonusMaxCities: 0 };
    c.maxCities = (c.baseMaxCities || 5) + bonuses.bonusMaxCities;
    c.maxFactories = c.cities * (3 + bonuses.slotsPerCity) + 2;
  }
}

export function getTileFortDefenseFactor(state: GameState, tileIdx: number, defenderNationId: number) {
  if (tileIdx < 0 || defenderNationId < 0 || state.builtForts.length === 0) {
    return { fortified: false, direct: false, captureMult: 1.0, defMult: 1.0, atkDmgMult: 1.0 };
  }
  const tx = (tileIdx % GRID_W) * TILE_SIZE + 4;
  const ty = Math.floor(tileIdx / GRID_W) * TILE_SIZE + 4;
  const r2 = FORT_RADIUS * FORT_RADIUS;
  let direct = false;
  let aura = false;

  for (let i = 0; i < state.builtForts.length; i++) {
    const b = state.builtForts[i];
    if (state.tileOwner[b.tileIdx] !== defenderNationId) continue;
    if (b.tileIdx === tileIdx) {
      direct = true;
      break;
    }
    const d2 = (b.x - tx) ** 2 + (b.y - ty) ** 2;
    if (d2 <= r2) aura = true;
  }

  if (direct) return { fortified: true, direct: true, captureMult: 0.24, defMult: 1.85, atkDmgMult: 1.35 };
  if (aura) return { fortified: true, direct: false, captureMult: 0.45, defMult: 1.45, atkDmgMult: 1.20 };
  return { fortified: false, direct: false, captureMult: 1.0, defMult: 1.0, atkDmgMult: 1.0 };
}

export function recomputeAllSupply(state: GameState, force = false): void {
  if (!force && !state.supplyDirty) return;
  state.supplyDirty = false;
  _prevSupplied.set(state.tileSupplied);
  state.tileSupplied.fill(0);
  const queue: number[] = [];

  const portsByNation = new Map<number, number[]>();
  for (let i = 0; i < state.builtPorts.length; i++) {
    const b = state.builtPorts[i];
    const o = state.tileOwner[b.tileIdx];
    if (o >= 0) {
      let arr = portsByNation.get(o);
      if (!arr) { arr = []; portsByNation.set(o, arr); }
      arr.push(b.tileIdx);
    }
  }

  for (const n of state.nations) {
    if (!n.alive || n.totalOwnedTiles === 0) continue;

    if (n.capitalTile < 0 || state.tileOwner[n.capitalTile] !== n.id) {
      let bestTile = -1;
      for (let i = 0; i < TOTAL_TILES; i++) {
        if (state.tileOwner[i] === n.id) {
          bestTile = i;
          break;
        }
      }
      if (bestTile >= 0) {
        n.capitalTile = bestTile;
        n.capitalX = (bestTile % GRID_W) * TILE_SIZE + 4;
        n.capitalY = Math.floor(bestTile / GRID_W) * TILE_SIZE + 4;
      } else {
        n.alive = false;
        continue;
      }
    }

    let qHead = 0;
    queue.length = 0;
    queue.push(n.capitalTile);
    state.tileSupplied[n.capitalTile] = 1;

    while (qHead < queue.length) {
      const curr = queue[qHead++];
      const r = Math.floor(curr / GRID_W);
      const col = curr % GRID_W;

      const left = col > 0 ? curr - 1 : (r * GRID_W + GRID_W - 1);
      const right = col < GRID_W - 1 ? curr + 1 : (r * GRID_W);
      if (state.tileOwner[left] === n.id && state.tileSupplied[left] === 0) {
        state.tileSupplied[left] = 1; queue.push(left);
      }
      if (state.tileOwner[right] === n.id && state.tileSupplied[right] === 0) {
        state.tileSupplied[right] = 1; queue.push(right);
      }
      if (r > 0 && state.tileOwner[curr - GRID_W] === n.id && state.tileSupplied[curr - GRID_W] === 0) {
        state.tileSupplied[curr - GRID_W] = 1; queue.push(curr - GRID_W);
      }
      if (r < GRID_H - 1 && state.tileOwner[curr + GRID_W] === n.id && state.tileSupplied[curr + GRID_W] === 0) {
        state.tileSupplied[curr + GRID_W] = 1; queue.push(curr + GRID_W);
      }

      const links = state.seaLinks.get(curr);
      if (links) {
        for (const linked of links) {
          if (state.tileOwner[linked] === n.id && state.tileSupplied[linked] === 0) {
            state.tileSupplied[linked] = 1;
            queue.push(linked);
          }
        }
      }
    }

    let homelandHasPortOrCoast = state.tileCoastal[n.capitalTile] === 1;
    const ownedPorts = portsByNation.get(n.id) || [];
    for (let i = 0; i < ownedPorts.length; i++) {
      if (state.tileSupplied[ownedPorts[i]] === 1) {
        homelandHasPortOrCoast = true;
        break;
      }
    }
    if (homelandHasPortOrCoast || n.unlockedTechs.has('nav_blue')) {
      const extraSeeds: number[] = [];
      for (let i = 0; i < ownedPorts.length; i++) {
        const pt = ownedPorts[i];
        if (state.tileSupplied[pt] === 0) {
          state.tileSupplied[pt] = 1;
          extraSeeds.push(pt);
        }
      }
      for (let i = 0; i < state.divisions.length; i++) {
        const w = state.divisions[i];
        if (w.nationId !== n.id || w.type !== 'warship') continue;
        const wc = Math.floor(w.x / TILE_SIZE);
        const wr = Math.floor(w.y / TILE_SIZE);
        for (let dr = -3; dr <= 3; dr++) {
          for (let dc = -3; dc <= 3; dc++) {
            const nr = wr + dr, nc = wc + dc;
            if (nr < 0 || nr >= GRID_H || nc < 0 || nc >= GRID_W) continue;
            const nt = nr * GRID_W + nc;
            if (state.tileOwner[nt] === n.id && state.tileCoastal[nt] && state.tileSupplied[nt] === 0) {
              state.tileSupplied[nt] = 1;
              extraSeeds.push(nt);
            }
          }
        }
      }
      let eHead = 0;
      while (eHead < extraSeeds.length) {
        const curr = extraSeeds[eHead++];
        const er = Math.floor(curr / GRID_W);
        const ecol = curr % GRID_W;
        const eLeft = ecol > 0 ? curr - 1 : (er * GRID_W + GRID_W - 1);
        const eRight = ecol < GRID_W - 1 ? curr + 1 : (er * GRID_W);
        if (state.tileOwner[eLeft] === n.id && state.tileSupplied[eLeft] === 0) {
          state.tileSupplied[eLeft] = 1; extraSeeds.push(eLeft);
        }
        if (state.tileOwner[eRight] === n.id && state.tileSupplied[eRight] === 0) {
          state.tileSupplied[eRight] = 1; extraSeeds.push(eRight);
        }
        if (er > 0 && state.tileOwner[curr - GRID_W] === n.id && state.tileSupplied[curr - GRID_W] === 0) {
          state.tileSupplied[curr - GRID_W] = 1; extraSeeds.push(curr - GRID_W);
        }
        if (er < GRID_H - 1 && state.tileOwner[curr + GRID_W] === n.id && state.tileSupplied[curr + GRID_W] === 0) {
          state.tileSupplied[curr + GRID_W] = 1; extraSeeds.push(curr + GRID_W);
        }
      }
    }
  }

  for (const div of state.divisions) {
    if (isNavalUnit(div) || isAirUnit(div) || div.isEmbarked) {
      div.encircled = false;
      continue;
    }
    const tIdx = worldToTile(div.x, div.y);
    const owner = tIdx >= 0 ? state.tileOwner[tIdx] : -1;
    div.encircled = (tIdx >= 0 && (owner === div.nationId || areAllied(state, div.nationId, owner)) && state.tileSupplied[tIdx] === 0);
  }

  if (!state.tilesDirty) {
    for (let i = 0; i < TOTAL_TILES; i++) {
      if (_prevSupplied[i] !== state.tileSupplied[i]) {
        state.tilesDirty = true;
        break;
      }
    }
  }
}

export function transferTileOwner(
  state: GameState,
  tileIdx: number,
  newOwnerId: number,
  skipAnnexCheck = false,
  skipProvCheck = false,
): void {
  const oldOwnerId = state.tileOwner[tileIdx];
  if (oldOwnerId === newOwnerId || oldOwnerId < 0) return;

  const origCountryId = state.tileCountry[tileIdx];
  const country = state.countries[origCountryId];
  const provId = state.tileProvince[tileIdx];
  const prov = provId >= 0 ? state.provinces[provId] : null;

  state.tileOwner[tileIdx] = newOwnerId;
  state.tileCaptureOwner[tileIdx] = -1;
  state.tileCaptureProg[tileIdx] = 0;
  state.onSyncTile?.(tileIdx, newOwnerId);

  state.nations[oldOwnerId].totalOwnedTiles = Math.max(0, state.nations[oldOwnerId].totalOwnedTiles - 1);
  state.nations[newOwnerId].totalOwnedTiles++;

  country.ownerTileCounts.set(oldOwnerId, Math.max(0, (country.ownerTileCounts.get(oldOwnerId) || 0) - 1));
  country.ownerTileCounts.set(newOwnerId, (country.ownerTileCounts.get(newOwnerId) || 0) + 1);

  if (prov) {
    prov.ownerTileCounts.set(oldOwnerId, Math.max(0, (prov.ownerTileCounts.get(oldOwnerId) || 0) - 1));
    prov.ownerTileCounts.set(newOwnerId, (prov.ownerTileCounts.get(newOwnerId) || 0) + 1);
  }

  state.labelDirtySet.add(oldOwnerId);
  state.labelDirtySet.add(newOwnerId);
  state.tilesDirty = true;
  state.supplyDirty = true;

  if (!skipProvCheck && !skipAnnexCheck && prov && prov.totalTiles > 0) {
    const pHeld = prov.ownerTileCounts.get(newOwnerId) || 0;
    if (pHeld / prov.totalTiles >= 0.85 && prov.controller !== newOwnerId) {
      autoFillProvince(state, prov, newOwnerId);
    }
  }

  if (!skipAnnexCheck) {
    state.buildingsDirty = true;
  }

  if (!skipAnnexCheck && country.totalTiles > 0) {
    const held = country.ownerTileCounts.get(newOwnerId) || 0;
    if (held / country.totalTiles >= 0.85 && country.controller !== newOwnerId) {
      autoAnnexCountry(state, country, newOwnerId);
    }
  }

  if (state.nations[oldOwnerId].totalOwnedTiles === 0) {
    handleNationCapitulated(state, oldOwnerId, newOwnerId);
  }
}

export function autoFillProvince(state: GameState, prov: ProvinceData, conquerorId: number): void {
  const prevController = prov.controller;
  for (const t of prov.tilesList) {
    if (state.tileOwner[t] !== conquerorId) {
      transferTileOwner(state, t, conquerorId, true, true);
    }
  }
  prov.controller = conquerorId;
  state.supplyDirty = true;
  const msg = `${state.nations[conquerorId].name} secured ${prov.name} (85% province threshold).`;
  state.onNotify?.(conquerorId, msg);
  if (prevController >= 0 && prevController !== conquerorId) state.onNotify?.(prevController, msg);
}

export function autoAnnexCountry(state: GameState, country: CountryData, conquerorId: number): void {
  const prevController = country.controller;
  for (const t of country.tilesList) {
    if (state.tileOwner[t] !== conquerorId) {
      transferTileOwner(state, t, conquerorId, true, true);
    }
  }
  country.controller = conquerorId;
  for (const pid of country.provinceIds) {
    if (state.provinces[pid]) state.provinces[pid].controller = conquerorId;
  }
  state.buildingsDirty = true;
  state.supplyDirty = true;

  const conqueror = state.nations[conquerorId];
  conqueror.money += 45 + country.factories * 10;
  conqueror.infEquip += 70 + country.factories * 12;

  if (conquerorId === state.playerId) state.stats.annexed++;
  const msg = `${conqueror.name} annexed ${country.name} (85% threshold reached).`;
  state.onNotify?.(conquerorId, msg, 'annex');
  if (prevController >= 0 && prevController !== conquerorId) state.onNotify?.(prevController, msg, 'annex');

  recomputeAllSupply(state, true);
  checkVictoryConditions(state);
}

export function handleNationCapitulated(state: GameState, loserId: number, winnerId: number): void {
  const loser = state.nations[loserId];
  if (!loser || !loser.alive) return;
  loser.alive = false;
  loser.labelCache = null;

  state.divisions = state.divisions.filter(d => d.nationId !== loserId);
  state.trainingQueue = state.trainingQueue.filter(o => o.nationId !== loserId);
  state.frontlines = state.frontlines.filter(f => f.nationId !== loserId);

  if (winnerId === state.playerId) state.stats.warsWon++;
  state.onNotify?.(winnerId, `${loser.name} has capitulated to our forces!`);
  state.onGameOverForNation?.(loserId, false, `${loser.name} fell to ${state.nations[winnerId]?.name ?? 'enemy forces'}.`);
  checkVictoryConditions(state);
}

export function checkVictoryConditions(state: GameState): void {
  if (state.phase !== 'PLAYING') return;
  const aliveNations = state.nations.filter(n => n.alive);
  if (aliveNations.length === 1) {
    const winner = aliveNations[0];
    state.onGameOverForNation?.(winner.id, true, `${winner.name} achieved total global hegemony!`);
    return;
  }
  const totalPlayable = state.countries.reduce((s, c) => s + c.totalTiles, 0);
  if (totalPlayable <= 0) return;
  for (const n of aliveNations) {
    if (!n.isAI || n.id === state.playerId) {
      if (n.totalOwnedTiles / totalPlayable >= 0.70) {
        state.onGameOverForNation?.(n.id, true, `${n.name} controls over 70% of the globe!`);
      }
    }
  }
}

export function spawnDivision(
  state: GameState,
  nationId: number,
  type: UnitType,
  x: number,
  y: number,
  deductCost = true,
): Division | null {
  const nation = state.nations[nationId];
  if (!nation || !nation.alive) return null;
  const b = getNationBonuses(nation);
  const nearPort = isNearFriendlyPort(state, x, y, nationId, 34);
  const navalCostMult = nearPort ? 0.85 : 1.0;

  if (deductCost) {
    if (type === 'infantry') {
      const infCost = Math.round(100 * b.infCostMult);
      if (nation.manpower < 1000 || nation.infEquip < infCost) return null;
      nation.manpower -= 1000;
      nation.infEquip -= infCost;
    } else if (type === 'armor') {
      if (!b.tanksUnlocked) return null;
      if (nation.manpower < 800 || nation.tanks < 60 || nation.infEquip < 40) return null;
      nation.manpower -= 800;
      nation.tanks -= 60;
      nation.infEquip -= 40;
    } else if (type === 'warship') {
      const u = UNIT_DEFS.warship;
      const cMoney = Math.round((u.costMoney || 150) * navalCostMult);
      const cEq = Math.round((u.costEq || 30) * navalCostMult);
      if (nation.manpower < (u.costMP || 400) || nation.money < cMoney || nation.infEquip < cEq) return null;
      nation.manpower -= u.costMP || 400;
      nation.money -= cMoney;
      nation.infEquip -= cEq;
    } else if (type === 'submarine') {
      const u = UNIT_DEFS.submarine;
      const cMoney = Math.round((u.costMoney || 115) * navalCostMult);
      const cEq = Math.round((u.costEq || 20) * navalCostMult);
      if (nation.manpower < (u.costMP || 250) || nation.money < cMoney || nation.infEquip < cEq) return null;
      nation.manpower -= u.costMP || 250;
      nation.money -= cMoney;
      nation.infEquip -= cEq;
    } else if (type === 'fighter' || type === 'bomber') {
      if (!b.airUnlocked) return null;
      const airStats = getNationAirStats(state, nationId);
      if (airStats.airCount >= airStats.airCap) return null;
      const u = UNIT_DEFS[type];
      if (nation.manpower < (u.costMP || 350) || nation.money < (u.costMoney || 135) || nation.infEquip < (u.costEq || 35)) return null;
      nation.manpower -= u.costMP || 350;
      nation.money -= u.costMoney || 135;
      nation.infEquip -= u.costEq || 35;
    }
  }

  const def = UNIT_DEFS[type] || UNIT_DEFS.infantry;
  let maxHp = def.baseHp;
  if (type === 'armor') maxHp = Math.round(def.baseHp * b.armHp);
  else if (type === 'warship' || type === 'submarine') maxHp = Math.round(def.baseHp * b.navalHpMult);
  else if (type === 'fighter' || type === 'bomber') maxHp = Math.round(def.baseHp * b.airHpMult);

  if (!nation.unitSerials) nation.unitSerials = { infantry: 0, armor: 0, warship: 0, submarine: 0, fighter: 0, bomber: 0 };
  nation.unitSerials[type] = (nation.unitSerials[type] || 0) + 1;
  const unitLabel = `${formatOrdinal(nation.unitSerials[type])} ${def.name}`;

  const st = worldToTile(x, y);
  const isUnsuppliedLand =
    type !== 'warship' && type !== 'submarine' && type !== 'fighter' && type !== 'bomber' &&
    st >= 0 && state.tileOwner[st] === nationId && state.tileSupplied[st] === 0;

  const div: Division = {
    id: state.nextDivId++,
    nationId,
    type,
    name: unitLabel,
    x,
    y,
    hp: maxHp,
    maxHp,
    target: null,
    frontlineId: null,
    frontlineSlot: 0,
    encircled: isUnsuppliedLand,
    isEmbarked: false,
    inSeaTransit: false,
    seaDest: null,
    sortieCd: 0,
  };
  state.divisions.push(div);
  if (nationId === state.playerId) {
    const pCount = state.divisions.filter(d => d.nationId === state.playerId).length;
    if (pCount > state.stats.peakDivs) state.stats.peakDivs = pCount;
  }
  return div;
}

export function isAdjacentToOwner(state: GameState, tileIdx: number, nationId: number): boolean {
  const r = Math.floor(tileIdx / GRID_W);
  const col = tileIdx % GRID_W;
  if (col > 0 && state.tileOwner[tileIdx - 1] === nationId) return true;
  if (col < GRID_W - 1 && state.tileOwner[tileIdx + 1] === nationId) return true;
  if (r > 0 && state.tileOwner[tileIdx - GRID_W] === nationId) return true;
  if (r < GRID_H - 1 && state.tileOwner[tileIdx + GRID_W] === nationId) return true;
  const links = state.seaLinks.get(tileIdx);
  if (links) {
    for (const linked of links) {
      if (state.tileOwner[linked] === nationId) return true;
    }
  }
  return false;
}

export function findAttackableBorderTile(
  state: GameState,
  nationId: number,
  gx: number,
  gy: number,
  fromX: number,
  fromY: number,
  maxRange = 220,
): number {
  if (state.wars.size === 0) return -1;
  let bestTile = -1;
  let bestScore = Infinity;
  const maxR2 = maxRange * maxRange;
  const rMin = Math.max(0, Math.floor((fromY - maxRange) / TILE_SIZE));
  const rMax = Math.min(GRID_H - 1, Math.floor((fromY + maxRange) / TILE_SIZE));
  const cMin = Math.max(0, Math.floor((fromX - maxRange) / TILE_SIZE));
  const cMax = Math.min(GRID_W - 1, Math.floor((fromX + maxRange) / TILE_SIZE));

  for (let r = rMin; r <= rMax; r++) {
    const rowBase = r * GRID_W;
    for (let col = cMin; col <= cMax; col++) {
      const idx = rowBase + col;
      const owner = state.tileOwner[idx];
      if (owner < 0 || owner === nationId || !isAtWar(state, nationId, owner)) continue;
      if (!isAdjacentToOwner(state, idx, nationId)) continue;

      const tx = col * TILE_SIZE + 4;
      const ty = r * TILE_SIZE + 4;
      const distFromDiv2 = (tx - fromX) ** 2 + (ty - fromY) ** 2;
      if (distFromDiv2 > maxR2) continue;

      const distToGoal = Math.hypot(tx - gx, ty - gy);
      const score = distToGoal + Math.sqrt(distFromDiv2) * 0.32;
      if (score < bestScore) {
        bestScore = score;
        bestTile = idx;
      }
    }
  }
  return bestTile;
}

export function findSeaRouteStep(state: GameState, startTile: number, goalX: number, goalY: number, nationId: number): number | null {
  const goalTile = worldToTile(goalX, goalY);
  if (startTile < 0 || goalTile < 0) return null;
  const parent = new Int32Array(TOTAL_TILES).fill(-1);
  const visited = new Uint8Array(TOTAL_TILES);
  const queue = [startTile];
  visited[startTile] = 1;
  let qHead = 0;
  let bestReached = startTile;
  let bestGoalDist = Infinity;

  while (qHead < queue.length && qHead < 3500) {
    const curr = queue[qHead++];
    const cx = (curr % GRID_W) * TILE_SIZE + 4;
    const cy = Math.floor(curr / GRID_W) * TILE_SIZE + 4;
    const gd = (cx - goalX) ** 2 + (cy - goalY) ** 2;
    if (gd < bestGoalDist) {
      bestGoalDist = gd;
      bestReached = curr;
    }
    if (curr === goalTile) break;

    const r = Math.floor(curr / GRID_W);
    const col = curr % GRID_W;
    const nexts: number[] = [];
    if (col > 0) nexts.push(curr - 1);
    if (col < GRID_W - 1) nexts.push(curr + 1);
    if (r > 0) nexts.push(curr - GRID_W);
    if (r < GRID_H - 1) nexts.push(curr + GRID_W);
    const links = state.seaLinks.get(curr);
    if (links) {
      for (const l of links) nexts.push(l);
    }

    for (const nxt of nexts) {
      if (visited[nxt]) continue;
      const o = state.tileOwner[nxt];
      if (o < 0) continue;
      const canEnter = (o === nationId) || areAllied(state, nationId, o) || (isAtWar(state, nationId, o) && state.tileOwner[curr] === nationId);
      if (!canEnter) continue;
      visited[nxt] = 1;
      parent[nxt] = curr;
      queue.push(nxt);
    }
  }

  if (bestReached === startTile) return null;
  let step = bestReached;
  while (parent[step] !== -1 && parent[step] !== startTile) {
    step = parent[step];
  }
  return step;
}

function hasFriendlyWarshipSupport(state: GameState, wx: number, wy: number, nationId: number): boolean {
  const r2 = 30 * 30;
  for (const w of state.divisions) {
    if (w.nationId === nationId && w.type === 'warship' && w.hp > 0) {
      if ((w.x - wx) ** 2 + (w.y - wy) ** 2 <= r2) return true;
    }
  }
  return false;
}

function advanceTileCapture(state: GameState, tileIdx: number, attackerId: number, amount: number, div: Division): void {
  if (state.tileCaptureOwner[tileIdx] !== attackerId) {
    state.tileCaptureOwner[tileIdx] = attackerId;
    state.tileCaptureProg[tileIdx] = 0;
  }
  state.tileCaptureProg[tileIdx] += amount;
  if (state.tileCaptureProg[tileIdx] >= 1.0) {
    transferTileOwner(state, tileIdx, attackerId);
    const tx = (tileIdx % GRID_W) * TILE_SIZE + 4;
    const ty = Math.floor(tileIdx / GRID_W) * TILE_SIZE + 4;
    div.x += (tx - div.x) * 0.65;
    div.y += (ty - div.y) * 0.65;
    div.isEmbarked = false;
  }
}

function engageEnemyTile(
  state: GameState,
  div: Division,
  nation: NationState,
  b: NationBonuses,
  tileIdx: number,
  tileDivs: Map<number, Division[]>,
  dt: number,
  isFrontlineOrder: boolean,
  deadIds: Set<number>,
  isAmphibious = false,
): void {
  const defenderNationId = state.tileOwner[tileIdx];
  if (defenderNationId < 0 || !isAtWar(state, div.nationId, defenderNationId)) return;

  const tc = tileIdx % GRID_W;
  const tr = Math.floor(tileIdx / GRID_W);
  const tx = tc * TILE_SIZE + 4;
  const ty = tr * TILE_SIZE + 4;

  const defenders: Division[] = [];
  for (let dr = -2; dr <= 2; dr++) {
    const rr = tr + dr;
    if (rr < 0 || rr >= GRID_H) continue;
    const rowBase = rr * GRID_W;
    for (let dc = -2; dc <= 2; dc++) {
      const cc = tc + dc;
      if (cc < 0 || cc >= GRID_W) continue;
      const bucket = tileDivs.get(rowBase + cc);
      if (!bucket) continue;
      for (let k = 0; k < bucket.length; k++) {
        const d = bucket[k];
        if (d.nationId === defenderNationId && !isNavalUnit(d) && !isAirUnit(d) && d.hp > 0 && !deadIds.has(d.id)) {
          if ((d.x - tx) ** 2 + (d.y - ty) ** 2 <= 18 * 18) defenders.push(d);
        }
      }
    }
  }

  const fort = getTileFortDefenseFactor(state, tileIdx, defenderNationId);
  const defBPre = state.nations[defenderNationId] ? getNationBonuses(state.nations[defenderNationId]) : null;
  const fortPowerScale = defBPre ? defBPre.fortPowerMult : 1.0;
  const fortSiegeScale = b.fortSiegeMult || 1.0;

  const isArmor = div.type === 'armor';
  const baseAtk = isArmor ? 26.4 * b.armAtk : 12.0 * b.infAtk;
  const encPenalty = div.encircled ? 0.25 : 1.0;
  const amphibMult = isAmphibious ? b.amphibPenaltyMult : 1.0;
  const shoreBombard = (state.tileCoastal[tileIdx] && hasFriendlyWarshipSupport(state, tx, ty, div.nationId)) ? b.shoreBombardMult : 1.0;
  const hpRatio = Math.max(0.25, div.hp / Math.max(1, div.maxHp));
  // Merged heavy stacks project additional combat weight (scaled smoothly with square root of stack size)
  const stackWeight = Math.min(2.6, Math.sqrt(Math.max(1, div.maxHp / (isArmor ? 140 : 100))));
  const flMult = isFrontlineOrder ? b.frontlineBonus : 1.0;
  const attackPower = baseAtk * stackWeight * b.atk * encPenalty * amphibMult * shoreBombard * hpRatio * flMult * (fort.fortified ? fortSiegeScale : 1.0);

  if (defenders.length > 0) {
    const defNation = state.nations[defenderNationId];
    const db = getNationBonuses(defNation);
    let totalDefPower = 0;

    for (const defDiv of defenders) {
      const defBase = defDiv.type === 'armor' ? 18.0 : 14.0 * db.infDef;
      const defStackWeight = Math.min(2.6, Math.sqrt(Math.max(1, defDiv.maxHp / (defDiv.type === 'armor' ? 140 : 100))));
      const defEncPenalty = defDiv.encircled ? 0.25 : 1.0;
      const coreBonus = (state.tileCountry[tileIdx] === defenderNationId && defNation.ideology === 'non_aligned') ? 1.25 : 1.0;
      const dPower = defBase * defStackWeight * db.def * defEncPenalty * coreBonus * (1 + (fort.defMult - 1) * fortPowerScale) * Math.max(0.25, defDiv.hp / Math.max(1, defDiv.maxHp));
      totalDefPower += dPower;

      const fortMitigation = fort.direct ? 0.60 : fort.fortified ? 0.78 : 1.0;
      const dmgToDef = (attackPower / defenders.length) * (defDiv.encircled ? 1.45 * b.encBonus : 0.50) * fortMitigation * dt;
      defDiv.hp -= dmgToDef;
      if (defDiv.hp <= 0) deadIds.add(defDiv.id);
    }

    const dmgToAtk = (totalDefPower * 0.38 * fort.atkDmgMult * (isAmphibious ? 1.15 : 1.0)) * dt;
    div.hp -= dmgToAtk;
    if (div.hp <= 0) {
      deadIds.add(div.id);
      return;
    }

    if (attackPower > totalDefPower * 0.55) {
      advanceTileCapture(state, tileIdx, div.nationId, (attackPower / (totalDefPower + 12)) * 0.85 * fort.captureMult * (fort.fortified ? fortSiegeScale : 1.0) * dt, div);
    }
  } else {
    const armorFortPierce = (fort.fortified && isArmor) ? 1.35 : 1.0;
    const captureSpeed = (isArmor ? 1.75 : 1.10) * (div.encircled ? 0.35 : 1.0) * amphibMult * shoreBombard * fort.captureMult * armorFortPierce * dt;
    if (fort.fortified) {
      div.hp -= (fort.direct ? 2.4 : 1.1) * (isArmor ? 0.45 : 1.0) * dt;
      if (div.hp <= 0) {
        deadIds.add(div.id);
        return;
      }
    }
    advanceTileCapture(state, tileIdx, div.nationId, captureSpeed, div);
  }
}

function stepWaterSteering(
  state: GameState,
  div: Division,
  goalX: number,
  goalY: number,
  moveSpeed: number,
  dt: number,
  allowLandLanding: boolean,
  nation: NationState,
  b: NationBonuses,
  tileDivs: Map<number, Division[]>,
  deadIds: Set<number>,
): boolean {
  const dx = goalX - div.x;
  const dy = goalY - div.y;
  const dist = Math.hypot(dx, dy);
  if (dist < 2.2) {
    if (isNavalUnit(div)) div.target = null;
    return true;
  }
  const baseAng = Math.atan2(dy, dx);
  const stepDist = Math.min(dist, moveSpeed * dt);
  const angles = [0, 0.45, -0.45, 0.9, -0.9, 1.45, -1.45];

  for (const off of angles) {
    const ang = baseAng + off;
    const sx = Math.max(4, Math.min(2400 - 4, div.x + Math.cos(ang) * stepDist));
    const sy = Math.max(4, Math.min(1200 - 4, div.y + Math.sin(ang) * stepDist));
    const nt = worldToTile(sx, sy);
    if (nt < 0) continue;
    const nCountry = state.tileCountry[nt];
    const nOwner = state.tileOwner[nt];

    if (nCountry < 0) {
      div.x = sx;
      div.y = sy;
      return true;
    }
    if (allowLandLanding) {
      if (nOwner === div.nationId || areAllied(state, div.nationId, nOwner)) {
        div.x = sx;
        div.y = sy;
        div.isEmbarked = false;
        return true;
      }
      if (nOwner >= 0 && isAtWar(state, div.nationId, nOwner)) {
        if (off === 0 || Math.abs(off) <= 0.5) {
          engageEnemyTile(state, div, nation, b, nt, tileDivs, dt, false, deadIds, true);
          if (state.tileOwner[nt] === div.nationId) {
            div.isEmbarked = false;
          }
          return true;
        }
      }
    }
  }
  return false;
}

function tryRouteStep(state: GameState, div: Division, currTile: number, goalX: number, goalY: number, moveSpeed: number, dt: number): void {
  const nextRouteTile = findSeaRouteStep(state, currTile, goalX, goalY, div.nationId);
  if (nextRouteTile !== null && nextRouteTile >= 0) {
    const links = state.seaLinks.get(currTile);
    if (links && links.includes(nextRouteTile)) {
      div.inSeaTransit = true;
      div.seaDest = {
        x: (nextRouteTile % GRID_W) * TILE_SIZE + 4,
        y: Math.floor(nextRouteTile / GRID_W) * TILE_SIZE + 4,
      };
      return;
    }
    const tx = (nextRouteTile % GRID_W) * TILE_SIZE + 4;
    const ty = Math.floor(nextRouteTile / GRID_W) * TILE_SIZE + 4;
    const d = Math.hypot(tx - div.x, ty - div.y);
    if (d > 0.1) {
      div.x += ((tx - div.x) / d) * Math.min(d, moveSpeed * dt);
      div.y += ((ty - div.y) / d) * Math.min(d, moveSpeed * dt);
      return;
    }
  }
  const goalTile = worldToTile(goalX, goalY);
  if (goalTile >= 0 && (state.tileCountry[goalTile] === -1 || state.tileOwner[goalTile] !== div.nationId)) {
    const baseAng = Math.atan2(goalY - div.y, goalX - div.x);
    for (const off of [0.65, -0.65, 1.25, -1.25]) {
      const ang = baseAng + off;
      const sx = div.x + Math.cos(ang) * moveSpeed * dt;
      const sy = div.y + Math.sin(ang) * moveSpeed * dt;
      const st = worldToTile(sx, sy);
      const sOwner = st >= 0 ? state.tileOwner[st] : -1;
      if (st >= 0 && (sOwner === div.nationId || areAllied(state, div.nationId, sOwner) || state.tileCountry[st] === -1)) {
        div.x = sx;
        div.y = sy;
        if (state.tileCountry[st] === -1) div.isEmbarked = true;
        return;
      }
    }
  }
}

function findAutoCaptureTarget(state: GameState, nationId: number, fromX: number, fromY: number, claimedSet: Set<number>): number {
  if (state.wars.size === 0) return -1;
  if (!state.autoBorderCacheByNation) state.autoBorderCacheByNation = new Map();
  let cached = state.autoBorderCacheByNation.get(nationId);
  if (!cached || state.simTime - cached.time > 0.25 || cached.time > state.simTime) {
    const list: number[] = [];
    for (let r = 0; r < GRID_H; r++) {
      const rowBase = r * GRID_W;
      for (let col = 0; col < GRID_W; col++) {
        const idx = rowBase + col;
        const owner = state.tileOwner[idx];
        if (owner < 0 || owner === nationId || !isAtWar(state, nationId, owner)) continue;
        if (!isAdjacentToOwner(state, idx, nationId)) continue;
        list.push(idx);
      }
    }
    cached = { time: state.simTime, tiles: list };
    state.autoBorderCacheByNation.set(nationId, cached);
  }

  let bestTile = -1;
  let bestScore = Infinity;
  for (let i = 0; i < cached.tiles.length; i++) {
    const idx = cached.tiles[i];
    const owner = state.tileOwner[idx];
    if (owner < 0 || owner === nationId || !isAtWar(state, nationId, owner)) continue;
    const tx = (idx % GRID_W) * TILE_SIZE + 4;
    const ty = Math.floor(idx / GRID_W) * TILE_SIZE + 4;
    let score = Math.hypot(tx - fromX, ty - fromY);
    if (claimedSet.has(idx)) score += 90;
    if (score < bestScore) {
      bestScore = score;
      bestTile = idx;
    }
  }
  return bestTile;
}

export function detonateStrategicStrike(
  state: GameState,
  m: GameState['activeMissiles'][number],
  deadIds: Set<number>,
): void {
  const attacker = state.nations[m.nationId];
  const ab = attacker ? getNationBonuses(attacker) : null;
  const dmgMult = ab ? ab.missileDmgMult : 1.0;
  const isNuke = m.kind === 'nuke';
  const radius = isNuke ? 58 * (ab ? ab.nukeRadiusMult : 1.0) : 28;
  const r2 = radius * radius;
  const baseDmg = isNuke ? 240 * dmgMult : 78 * dmgMult;

  state.blastFlashes.push({
    x: m.tx,
    y: m.ty,
    maxR: radius * 1.15,
    life: isNuke ? 1.45 : 0.65,
    maxLife: isNuke ? 1.45 : 0.65,
    color: isNuke ? '#fef08a' : '#fb923c',
    isNuke,
  });
  if (isNuke) {
    state.screenShake = Math.min(1.0, state.screenShake + 0.85);
    state.nukeZones.push({
      x: m.tx,
      y: m.ty,
      radius: radius * 0.92,
      life: 24,
      maxLife: 24,
      nationId: m.nationId,
    });
  } else {
    state.screenShake = Math.min(1.0, state.screenShake + 0.25);
  }

  let hits = 0;
  for (const div of state.divisions) {
    if (div.hp <= 0 || deadIds.has(div.id)) continue;
    if (div.nationId === m.nationId || areAllied(state, m.nationId, div.nationId)) continue;
    if (!isAtWar(state, m.nationId, div.nationId)) continue;
    const d2 = (div.x - m.tx) ** 2 + (div.y - m.ty) ** 2;
    if (d2 <= r2) {
      const defB = state.nations[div.nationId] ? getNationBonuses(state.nations[div.nationId]) : null;
      const aaMit = defB ? defB.aaDefenseMult : 1.0;
      const falloff = 1 - 0.55 * (Math.sqrt(d2) / Math.max(1, radius));
      div.hp -= baseDmg * falloff * aaMit;
      hits++;
      if (div.hp <= 0) deadIds.add(div.id);
    }
  }

  const bRad2 = Math.pow(isNuke ? radius * 0.65 : 14, 2);
  let destroyedBlds = 0;
  for (let i = state.buildings.length - 1; i >= 0; i--) {
    const bld = state.buildings[i];
    const bOwner = state.tileOwner[bld.tileIdx];
    if (bOwner < 0 || !isAtWar(state, m.nationId, bOwner)) continue;
    if ((bld.x - m.tx) ** 2 + (bld.y - m.ty) ** 2 <= bRad2) {
      if (isNuke || bld.type === 'fort' || bld.type === 'silo' || bld.type === 'airbase') {
        state.tileBuildingCount[bld.tileIdx] = Math.max(0, state.tileBuildingCount[bld.tileIdx] - 1);
        state.buildings.splice(i, 1);
        destroyedBlds++;
      }
    }
  }
  if (destroyedBlds > 0) state.buildingsDirty = true;

  const targetTile = worldToTile(m.tx, m.ty);
  const targetOwner = targetTile >= 0 ? state.tileOwner[targetTile] : -1;
  const targetName = targetOwner >= 0 && state.nations[targetOwner] ? state.nations[targetOwner].name : 'target zone';
  const msg = `${isNuke ? 'NUCLEAR STRIKE' : 'Missile strike'} hit ${targetName}: ${hits} unit(s) damaged${destroyedBlds > 0 ? `, ${destroyedBlds} structure(s) destroyed` : ''}.`;
  state.onNotify?.(m.nationId, msg, isNuke ? 'nuke' : 'missile');
  if (targetOwner >= 0 && targetOwner !== m.nationId) {
    state.onNotify?.(targetOwner, msg, isNuke ? 'nuke' : 'missile');
  }
}

export function stepTrainingQueue(state: GameState, dt: number): void {
  if (state.trainingQueue.length === 0) return;
  for (let i = state.trainingQueue.length - 1; i >= 0; i--) {
    const ord = state.trainingQueue[i];
    const nation = state.nations[ord.nationId];
    const prov = state.provinces[ord.provId];
    if (!nation || !nation.alive) {
      state.trainingQueue.splice(i, 1);
      continue;
    }
    if (!prov || prov.controller !== ord.nationId) {
      // Province fell while training — refund 60% of cost
      const def = UNIT_DEFS[ord.type];
      if (ord.type === 'infantry') {
        nation.manpower += 600;
        nation.infEquip += 60;
      } else if (ord.type === 'armor') {
        nation.manpower += 480;
        nation.tanks += 36;
        nation.infEquip += 24;
      } else if (def) {
        nation.manpower += Math.round((def.costMP || 300) * 0.6);
        nation.money += Math.round((def.costMoney || 120) * 0.6);
        nation.infEquip += Math.round((def.costEq || 25) * 0.6);
      }
      state.trainingQueue.splice(i, 1);
      state.onNotify?.(ord.nationId, `${def?.name ?? 'Unit'} training in ${prov?.name ?? 'province'} cancelled (territory lost, 60% refunded).`);
      continue;
    }

    ord.prog += dt;
    if (ord.prog >= ord.total) {
      state.trainingQueue.splice(i, 1);
      state.provinceSpawnSeq++;
      const ang = state.provinceSpawnSeq * 2.39996;
      let sx = ord.x;
      let sy = ord.y;
      if (ord.type === 'warship' || ord.type === 'submarine') {
        const seaOrigin = prov.seaTile >= 0
          ? { x: (prov.seaTile % GRID_W) * TILE_SIZE + 4, y: Math.floor(prov.seaTile / GRID_W) * TILE_SIZE + 4 }
          : findNearestOceanPoint(state, prov.x, prov.y, 12);
        if (seaOrigin) {
          const tryX = seaOrigin.x + Math.cos(ang) * 5.0;
          const tryY = seaOrigin.y + Math.sin(ang) * 5.0;
          const tryTile = worldToTile(tryX, tryY);
          const validSea = tryTile >= 0 && state.tileCountry[tryTile] === -1;
          sx = validSea ? tryX : seaOrigin.x;
          sy = validSea ? tryY : seaOrigin.y;
        }
      } else if (ord.type === 'fighter' || ord.type === 'bomber') {
        sx = prov.x + Math.cos(ang) * 4.5;
        sy = prov.y + Math.sin(ang) * 4.5;
      } else {
        // Ensure land units spawn on a supplied owned tile inside the province
        let anchorX = prov.x;
        let anchorY = prov.y;
        const hubSupplied = prov.hubTile >= 0 && state.tileOwner[prov.hubTile] === nation.id && state.tileSupplied[prov.hubTile] === 1;
        if (!hubSupplied && prov.tilesList.length > 0) {
          let bestSupTile = -1, bestSupD = Infinity;
          let bestOwnTile = -1, bestOwnD = Infinity;
          for (let k = 0; k < prov.tilesList.length; k++) {
            const t = prov.tilesList[k];
            if (state.tileOwner[t] !== nation.id) continue;
            const tx = (t % GRID_W) * TILE_SIZE + 4;
            const ty = Math.floor(t / GRID_W) * TILE_SIZE + 4;
            const d = (tx - prov.x) ** 2 + (ty - prov.y) ** 2;
            if (state.tileSupplied[t] === 1) {
              if (d < bestSupD) { bestSupD = d; bestSupTile = t; }
            } else if (d < bestOwnD) {
              bestOwnD = d; bestOwnTile = t;
            }
          }
          const chosenTile = bestSupTile >= 0 ? bestSupTile : bestOwnTile;
          if (chosenTile >= 0) {
            anchorX = (chosenTile % GRID_W) * TILE_SIZE + 4;
            anchorY = Math.floor(chosenTile / GRID_W) * TILE_SIZE + 4;
          }
        }
        const tryX = anchorX + Math.cos(ang) * 6.5;
        const tryY = anchorY + Math.sin(ang) * 6.5;
        const tryTile = worldToTile(tryX, tryY);
        const anchorTile = worldToTile(anchorX, anchorY);
        const anchorIsSupplied = anchorTile >= 0 && state.tileSupplied[anchorTile] === 1;
        const tryValid = tryTile >= 0 && state.tileOwner[tryTile] === nation.id && (!anchorIsSupplied || state.tileSupplied[tryTile] === 1);
        sx = tryValid ? tryX : anchorX;
        sy = tryValid ? tryY : anchorY;
      }

      const div = spawnDivision(state, ord.nationId, ord.type, sx, sy, false);
      if (div) {
        state.onNotify?.(ord.nationId, `${div.name} deployed in ${prov.name}.`, 'select');
      }
    }
  }
}

export function updateDivisionsAndCombat(state: GameState, dt: number): void {
  state.screenShake = Math.max(0, state.screenShake - dt * 2.2);

  for (let i = state.navalTracers.length - 1; i >= 0; i--) {
    state.navalTracers[i].life -= dt;
    if (state.navalTracers[i].life <= 0) state.navalTracers.splice(i, 1);
  }
  for (let i = state.blastFlashes.length - 1; i >= 0; i--) {
    state.blastFlashes[i].life -= dt;
    if (state.blastFlashes[i].life <= 0) state.blastFlashes.splice(i, 1);
  }

  stepTrainingQueue(state, dt);

  const tileDivs = new Map<number, Division[]>();
  const waterUnits: Division[] = [];
  const airUnits: Division[] = [];
  for (const div of state.divisions) {
    const t = worldToTile(div.x, div.y);
    if (t >= 0) {
      let arr = tileDivs.get(t);
      if (!arr) { arr = []; tileDivs.set(t, arr); }
      arr.push(div);
    }
    if (isNavalUnit(div) || div.isEmbarked) waterUnits.push(div);
    else if (isAirUnit(div)) airUnits.push(div);
  }

  for (const fl of state.frontlines) {
    fl.divisionIds = fl.divisionIds.filter(id => state.divisions.some(d => d.id === id));
  }
  state.frontlines = state.frontlines.filter(fl => fl.divisionIds.length > 0 && state.nations[fl.nationId]?.alive);

  const deadIds = new Set<number>();

  // Nuclear Fallout Zones
  for (let i = state.nukeZones.length - 1; i >= 0; i--) {
    const nz = state.nukeZones[i];
    nz.life -= dt;
    const nr2 = nz.radius * nz.radius;
    for (const div of state.divisions) {
      if (div.hp <= 0 || deadIds.has(div.id) || isAirUnit(div)) continue;
      if ((div.x - nz.x) ** 2 + (div.y - nz.y) ** 2 <= nr2) {
        div.hp -= 6.5 * dt;
        if (div.hp <= 0) deadIds.add(div.id);
      }
    }
    if (nz.life <= 0) state.nukeZones.splice(i, 1);
  }

  // Active Ballistic Missiles & Nukes
  for (let i = state.activeMissiles.length - 1; i >= 0; i--) {
    const m = state.activeMissiles[i];
    m.progress += dt / Math.max(0.25, m.duration);
    const mx = m.ax + (m.tx - m.ax) * Math.min(1, m.progress);
    const my = m.ay + (m.ty - m.ay) * Math.min(1, m.progress);

    let intercepted = false;
    if (!m.icbmUnstoppable && m.progress > 0.15 && m.progress < 0.95) {
      for (const f of airUnits) {
        if (f.type !== 'fighter' || f.hp <= 0 || deadIds.has(f.id)) continue;
        if (!isAtWar(state, m.nationId, f.nationId)) continue;
        if ((f.x - mx) ** 2 + (f.y - my) ** 2 <= 44 * 44) {
          if (Math.random() < dt * 1.45) {
            intercepted = true;
            state.navalTracers.push({ ax: f.x, ay: f.y, bx: mx, by: my, color: '#fb923c', life: 0.22 });
            state.blastFlashes.push({ x: mx, y: my, maxR: 12, life: 0.35, maxLife: 0.35, color: '#38bdf8', isNuke: false });
            state.onNotify?.(f.nationId, `${state.nations[f.nationId].name} Fighters intercepted an incoming ${m.kind}!`);
            state.onNotify?.(m.nationId, `${state.nations[f.nationId].name} Fighters intercepted an incoming ${m.kind}!`);
            break;
          }
        }
      }
    }
    if (intercepted) {
      state.activeMissiles.splice(i, 1);
      continue;
    }
    if (m.progress >= 1) {
      detonateStrategicStrike(state, m, deadIds);
      state.activeMissiles.splice(i, 1);
    }
  }

  // Airforce Combat Pass (Fighters shoot down enemy Fighters & Bombers while stationed OR moving; Bombers bomb units AND buildings!)
  let buildingsDestroyedByAir = false;
  for (let i = 0; i < airUnits.length; i++) {
    const u = airUnits[i];
    if (u.hp <= 0 || deadIds.has(u.id)) continue;
    const uNation = state.nations[u.nationId];
    if (!uNation || !uNation.alive) continue;
    const ub = getNationBonuses(uNation);

    if (u.type === 'fighter') {
      let bestAir: Division | null = null;
      let bestD2 = 62 * 62;
      for (let j = 0; j < airUnits.length; j++) {
        if (i === j) continue;
        const e = airUnits[j];
        if (e.hp <= 0 || deadIds.has(e.id) || !isAtWar(state, u.nationId, e.nationId)) continue;
        const d2 = (e.x - u.x) ** 2 + (e.y - u.y) ** 2;
        if (d2 <= bestD2) { bestD2 = d2; bestAir = e; }
      }
      if (bestAir) {
        const wingScale = Math.min(3.0, Math.sqrt(Math.max(0.4, u.hp / 110)));
        const dmg = 30.0 * ub.airAtkMult * wingScale * (bestAir.type === 'bomber' ? 1.45 : 1.0);
        bestAir.hp -= dmg * dt;
        if (Math.random() < dt * 5.0 && state.navalTracers.length < 48) {
          state.navalTracers.push({ ax: u.x, ay: u.y, bx: bestAir.x, by: bestAir.y, color: '#fb923c', life: 0.16 });
        }
        if (bestAir.hp <= 0) {
          deadIds.add(bestAir.id);
          const msg = `${uNation.name} Fighter Wing shot down ${bestAir.name}!`;
          state.onNotify?.(u.nationId, msg);
          state.onNotify?.(bestAir.nationId, msg);
        }
      }
    } else if (u.type === 'bomber') {
      u.sortieCd = Math.max(0, (u.sortieCd || 0) - dt);
      if (u.sortieCd <= 0) {
        const unitR2 = 40 * 40;
        const bldR2 = 34 * 34;
        const unitTargets: Division[] = [];
        for (const e of state.divisions) {
          if (e.hp <= 0 || deadIds.has(e.id) || isAirUnit(e)) continue;
          if (!isAtWar(state, u.nationId, e.nationId)) continue;
          if ((e.x - u.x) ** 2 + (e.y - u.y) ** 2 <= unitR2) unitTargets.push(e);
        }
        const bldTargets: Building[] = [];
        for (const bld of state.buildings) {
          const bOwner = state.tileOwner[bld.tileIdx];
          if (bOwner < 0 || !isAtWar(state, u.nationId, bOwner)) continue;
          if ((bld.x - u.x) ** 2 + (bld.y - u.y) ** 2 <= bldR2) bldTargets.push(bld);
        }

        if (unitTargets.length > 0 || bldTargets.length > 0) {
          u.sortieCd = 1.45;
          const wingScale = Math.min(3.2, Math.sqrt(Math.max(0.5, u.hp / 135)));
          let totalAA = 0;

          if (unitTargets.length > 0) {
            const dmgPerTarget = (20.0 * ub.airAtkMult * ub.bomberGroundMult * wingScale) / Math.min(3, unitTargets.length);
            for (let k = 0; k < Math.min(4, unitTargets.length); k++) {
              const tgt = unitTargets[k];
              tgt.hp -= dmgPerTarget;
              totalAA += 2.0;
              if (tgt.hp <= 0) deadIds.add(tgt.id);
            }
          }

          if (bldTargets.length > 0) {
            const bldDmg = 34 * ub.bomberGroundMult * wingScale;
            for (let k = 0; k < Math.min(2, bldTargets.length); k++) {
              const bld = bldTargets[k];
              if (typeof bld.hp !== 'number') bld.hp = 100;
              bld.hp -= bldDmg;
              totalAA += bld.type === 'fort' ? 3.5 : 1.5;
              state.blastFlashes.push({
                x: bld.x,
                y: bld.y,
                maxR: 15,
                life: 0.38,
                maxLife: 0.38,
                color: '#f97316',
                isNuke: false,
              });
              if (bld.hp <= 0) {
                const bOwner = state.tileOwner[bld.tileIdx];
                const bIdx = state.buildings.indexOf(bld);
                if (bIdx >= 0) {
                  state.tileBuildingCount[bld.tileIdx] = Math.max(0, state.tileBuildingCount[bld.tileIdx] - 1);
                  state.buildings.splice(bIdx, 1);
                  buildingsDestroyedByAir = true;
                  const bName = BUILDING_DEFS[bld.type]?.name || 'Structure';
                  state.onNotify?.(u.nationId, `${u.name} bombed and destroyed an enemy ${bName}!`);
                  if (bOwner >= 0) state.onNotify?.(bOwner, `Enemy ${u.name} destroyed a ${bName}!`);
                }
              }
            }
          }

          const blastAnchor = unitTargets[0] || bldTargets[0];
          state.blastFlashes.push({
            x: blastAnchor.x,
            y: blastAnchor.y,
            maxR: 16,
            life: 0.40,
            maxLife: 0.40,
            color: '#fb923c',
            isNuke: false,
          });
          u.hp -= totalAA * ub.aaResistMult;
          if (u.hp <= 0) deadIds.add(u.id);
        }
      }
    }
  }
  if (buildingsDestroyedByAir) state.buildingsDirty = true;

  // Naval Combat Pass
  for (let i = 0; i < waterUnits.length; i++) {
    const u = waterUnits[i];
    if (u.hp <= 0 || deadIds.has(u.id)) continue;
    const uNation = state.nations[u.nationId];
    if (!uNation || !uNation.alive) continue;
    const ub = getNationBonuses(uNation);

    let bestTarget: Division | null = null;
    let bestDist2 = Infinity;
    const baseRange = u.type === 'warship' ? 28 : u.type === 'submarine' ? 24 : 14;
    const r2 = baseRange * baseRange;

    for (let j = 0; j < waterUnits.length; j++) {
      if (i === j) continue;
      const e = waterUnits[j];
      if (e.hp <= 0 || deadIds.has(e.id)) continue;
      if (!isAtWar(state, u.nationId, e.nationId)) continue;
      const d2 = (e.x - u.x) ** 2 + (e.y - u.y) ** 2;
      if (d2 > r2) continue;
      if (e.type === 'submarine' && u.type !== 'submarine') {
        const detectRange = 16 * ub.aswDetectMult;
        if (d2 > detectRange * detectRange) continue;
      }
      if (d2 < bestDist2) { bestDist2 = d2; bestTarget = e; }
    }

    if (bestTarget) {
      let dmg = 0;
      if (u.type === 'warship') {
        dmg = 22.0 * ub.navalAtkMult * (bestTarget.type === 'submarine' ? 1.15 * ub.aswDetectMult : bestTarget.isEmbarked ? 1.55 : 1.0);
      } else if (u.type === 'submarine') {
        dmg = 19.5 * ub.subAtkMult * (bestTarget.isEmbarked ? 2.45 : bestTarget.type === 'warship' ? 1.45 : 0.85);
      } else if (u.isEmbarked) {
        dmg = 4.2 * ub.transportArmorMult;
      }
      const eb = getNationBonuses(state.nations[bestTarget.nationId]);
      if (bestTarget.isEmbarked) dmg /= eb.transportArmorMult;
      bestTarget.hp -= dmg * (0.35 + 0.65 * (u.hp / Math.max(1, u.maxHp))) * dt;
      if (Math.random() < dt * 4.5 && state.navalTracers.length < 40) {
        state.navalTracers.push({
          ax: u.x, ay: u.y, bx: bestTarget.x, by: bestTarget.y,
          color: u.type === 'submarine' ? '#38bdf8' : '#fbbf24',
          life: 0.18,
        });
      }
      if (bestTarget.hp <= 0) {
        deadIds.add(bestTarget.id);
        if (bestTarget.isEmbarked) {
          state.onNotify?.(u.nationId, `${uNation.name} ${u.type} sunk an enemy troop transport at sea!`);
          state.onNotify?.(bestTarget.nationId, `${uNation.name} ${u.type} sunk our troop transport at sea!`);
        }
      }
    }
  }

  const claimedAutoByNation = new Map<number, Set<number>>();

  for (const div of state.divisions) {
    if (div.hp <= 0) { deadIds.add(div.id); continue; }
    const nation = state.nations[div.nationId];
    if (!nation || !nation.alive) { deadIds.add(div.id); continue; }
    const b = getNationBonuses(nation);
    const isSeaUnit = isNavalUnit(div);
    const isAir = isAirUnit(div);

    if (div.encircled && !isSeaUnit && !isAir && !div.isEmbarked) {
      div.hp -= 2.8 * dt;
      if (div.hp <= 0) { deadIds.add(div.id); continue; }
    } else if (div.hp < div.maxHp) {
      if (isAir) {
        const nearBase = Math.hypot(div.x - nation.capitalX, div.y - nation.capitalY) < 36 ||
          state.buildings.some(bld => bld.built && bld.type === 'airbase' && state.tileOwner[bld.tileIdx] === div.nationId && (bld.x - div.x) ** 2 + (bld.y - div.y) ** 2 < 46 * 46);
        const airHeal = (nearBase ? 8.5 : 2.2) * b.reinfRate * dt;
        if (nation.money >= airHeal * 0.35) {
          nation.money -= airHeal * 0.35;
          div.hp = Math.min(div.maxHp, div.hp + airHeal);
        }
      } else if (isSeaUnit) {
        const nearPort = isNearFriendlyPort(state, div.x, div.y, div.nationId, 30);
        if (nearPort || Math.random() < 0.5) {
          const shipHeal = (nearPort ? 7.5 : 1.4) * b.reinfRate * dt;
          if (nation.money >= shipHeal * 0.4) {
            nation.money -= shipHeal * 0.4;
            div.hp = Math.min(div.maxHp, div.hp + shipHeal);
          }
        }
      } else if (!div.isEmbarked) {
        const healAmt = 5.0 * b.reinfRate * dt;
        const eqNeeded = healAmt * (div.type === 'armor' ? 0.5 : 0.9);
        const tankNeeded = div.type === 'armor' ? healAmt * 0.45 : 0;
        const mpNeeded = healAmt * 8;
        if (nation.manpower >= mpNeeded && nation.infEquip >= eqNeeded && nation.tanks >= tankNeeded) {
          nation.manpower -= mpNeeded;
          nation.infEquip -= eqNeeded;
          nation.tanks -= tankNeeded;
          div.hp = Math.min(div.maxHp, div.hp + healAmt);
        }
      }
    }

    if (isAir) {
      const currTile = worldToTile(div.x, div.y);
      const currIsLand = currTile >= 0 && state.tileCountry[currTile] !== -1;
      const currOwner = currTile >= 0 ? state.tileOwner[currTile] : -1;
      const currAllowed = !currIsLand || (currOwner >= 0 && isAirspaceOwnerAllowed(state, div.nationId, currOwner));

      if (div.target) {
        const dx = div.target.x - div.x;
        const dy = div.target.y - div.y;
        const dist = Math.hypot(dx, dy);
        const airSpeed = (UNIT_DEFS[div.type] || UNIT_DEFS.fighter).speed * b.airSpeedMult;
        const nextX = dist <= airSpeed * dt + 2 ? div.target.x : Math.max(4, Math.min(2400 - 4, div.x + (dx / dist) * airSpeed * dt));
        const nextY = dist <= airSpeed * dt + 2 ? div.target.y : Math.max(4, Math.min(1200 - 4, div.y + (dy / dist) * airSpeed * dt));

        const nextTile = worldToTile(nextX, nextY);
        const nextIsLand = nextTile >= 0 && state.tileCountry[nextTile] !== -1;
        const nextOwner = nextTile >= 0 ? state.tileOwner[nextTile] : -1;
        const enteringNeutralLand = nextIsLand && nextOwner >= 0 && !isAirspaceOwnerAllowed(state, div.nationId, nextOwner);

        if (enteringNeutralLand && currAllowed) {
          div.target = null;
          state.onNotify?.(div.nationId, `${div.name} halted at border: neutral airspace is restricted.`);
        } else if (dist <= airSpeed * dt + 2) {
          div.x = div.target.x;
          div.y = div.target.y;
          div.target = null;
        } else {
          div.x = nextX;
          div.y = nextY;
        }
      } else {
        const inRange = isWithinAirRange(state, div.nationId, div.type, div.x, div.y);
        const bomberStrandedAtSea = div.type === 'bomber' && !currIsLand;
        if ((currIsLand && !currAllowed) || bomberStrandedAtSea || !inRange) {
          const origins = getFriendlyAirOrigins(state, div.nationId);
          if (origins.length > 0) {
            let bestO = origins[0];
            let bestD2 = (bestO.x - div.x) ** 2 + (bestO.y - div.y) ** 2;
            for (let oi = 1; oi < origins.length; oi++) {
              const o = origins[oi];
              const d2 = (o.x - div.x) ** 2 + (o.y - div.y) ** 2;
              if (d2 < bestD2) { bestD2 = d2; bestO = o; }
            }
            if (bestD2 > 144) {
              div.target = { x: bestO.x, y: bestO.y };
            }
          }
        }
      }
      continue;
    }

    let goalX: number | null = null;
    let goalY: number | null = null;
    let isFrontlineOrder = false;

    if (div.frontlineId !== null && !isSeaUnit) {
      const fl = state.frontlines.find(f => f.id === div.frontlineId);
      if (fl && fl.points.length > 0) {
        const idxInFl = fl.divisionIds.indexOf(div.id);
        const ptIdx = Math.min(fl.points.length - 1, Math.floor(((idxInFl + 0.5) * fl.points.length) / fl.divisionIds.length));
        const anchor = fl.points[ptIdx];
        const distToAnchor = Math.hypot(anchor.x - div.x, anchor.y - div.y);
        const immediateEnemy = findAttackableBorderTile(state, div.nationId, anchor.x + fl.dirX * 36, anchor.y + fl.dirY * 36, div.x, div.y, 32);
        const anchorEnemy = findAttackableBorderTile(state, div.nationId, anchor.x + fl.dirX * 42, anchor.y + fl.dirY * 42, anchor.x, anchor.y, 240);

        if (distToAnchor > 28 && immediateEnemy < 0) {
          goalX = anchor.x;
          goalY = anchor.y;
        } else if (anchorEnemy >= 0) {
          goalX = (anchorEnemy % GRID_W) * TILE_SIZE + 4;
          goalY = Math.floor(anchorEnemy / GRID_W) * TILE_SIZE + 4;
          anchor.x += (goalX - anchor.x) * 0.38 * dt;
          anchor.y += (goalY - anchor.y) * 0.38 * dt;
        } else {
          goalX = anchor.x;
          goalY = anchor.y;
        }
        isFrontlineOrder = true;
      } else {
        div.frontlineId = null;
      }
    } else if (div.target) {
      goalX = div.target.x;
      goalY = div.target.y;
    } else if (!nation.isAI && nation.autoCapture && !isSeaUnit) {
      let claimed = claimedAutoByNation.get(nation.id);
      if (!claimed) { claimed = new Set(); claimedAutoByNation.set(nation.id, claimed); }
      const autoTile = findAutoCaptureTarget(state, div.nationId, div.x, div.y, claimed);
      if (autoTile >= 0) {
        claimed.add(autoTile);
        goalX = (autoTile % GRID_W) * TILE_SIZE + 4;
        goalY = Math.floor(autoTile / GRID_W) * TILE_SIZE + 4;
      } else {
        for (const wk of state.wars) {
          const [aStr, bStr] = wk.split(':');
          const a = Number(aStr), cId = Number(bStr);
          const enemyId = a === div.nationId ? cId : (cId === div.nationId ? a : -1);
          if (enemyId >= 0 && state.nations[enemyId]?.alive) {
            goalX = state.nations[enemyId].capitalX;
            goalY = state.nations[enemyId].capitalY;
            break;
          }
        }
      }
    }

    if (goalX === null || goalY === null) continue;

    if (isSeaUnit) {
      const shipDef = UNIT_DEFS[div.type];
      const shipSpeed = shipDef.speed * b.navalSpeedMult;
      stepWaterSteering(state, div, goalX, goalY, shipSpeed, dt, false, nation, b, tileDivs, deadIds);
      continue;
    }

    if (div.inSeaTransit && div.seaDest) {
      const dx = div.seaDest.x - div.x;
      const dy = div.seaDest.y - div.y;
      const dist = Math.hypot(dx, dy);
      const navalSpeed = 32.0 * b.speed * b.transportSpeedMult;
      if (dist <= navalSpeed * dt + 2) {
        div.x = div.seaDest.x;
        div.y = div.seaDest.y;
        div.inSeaTransit = false;
        div.isEmbarked = false;
        const destTile = worldToTile(div.x, div.y);
        if (destTile >= 0) {
          const owner = state.tileOwner[destTile];
          if (owner >= 0 && owner !== div.nationId && isAtWar(state, div.nationId, owner) && isAdjacentToOwner(state, destTile, div.nationId)) {
            transferTileOwner(state, destTile, div.nationId);
          }
        }
        div.seaDest = null;
      } else {
        div.x += (dx / dist) * navalSpeed * dt;
        div.y += (dy / dist) * navalSpeed * dt;
      }
      continue;
    }

    const currTile = worldToTile(div.x, div.y);
    const distToGoal = Math.hypot(goalX - div.x, goalY - div.y);
    if (distToGoal < 2.5 && !isFrontlineOrder) {
      const currOwner = currTile >= 0 ? state.tileOwner[currTile] : -1;
      if (currTile >= 0 && (currOwner === div.nationId || areAllied(state, div.nationId, currOwner) || (div.isEmbarked && state.tileCountry[currTile] === -1))) {
        div.target = null;
        continue;
      }
    }

    if (div.isEmbarked || (currTile >= 0 && state.tileCountry[currTile] === -1)) {
      div.isEmbarked = true;
      const nearPort = isNearFriendlyPort(state, div.x, div.y, div.nationId, 24);
      const transportSpeed = 19.0 * b.transportSpeedMult * (nearPort ? 1.25 * b.portSpeedMult : 1.0) * (div.type === 'armor' ? 0.92 : 1.0);
      stepWaterSteering(state, div, goalX, goalY, transportSpeed, dt, true, nation, b, tileDivs, deadIds);
      continue;
    }

    const baseSpeed = div.type === 'armor' ? UNIT_DEFS.armor.speed : UNIT_DEFS.infantry.speed;
    const moveSpeed = baseSpeed * b.speed * (div.encircled ? 0.55 : 1.0);

    const dirX = (goalX - div.x) / Math.max(1, distToGoal);
    const dirY = (goalY - div.y) / Math.max(1, distToGoal);
    const stepX = div.x + dirX * Math.min(distToGoal, moveSpeed * dt);
    const stepY = div.y + dirY * Math.min(distToGoal, moveSpeed * dt);
    const nextTile = worldToTile(stepX, stepY);
    const nextOwner = nextTile >= 0 ? state.tileOwner[nextTile] : -1;
    const nextIsOcean = nextTile >= 0 && state.tileCountry[nextTile] === -1;

    if (nextOwner === div.nationId || areAllied(state, div.nationId, nextOwner)) {
      div.x = stepX;
      div.y = stepY;
    } else if (nextIsOcean) {
      const nearPort = isNearFriendlyPort(state, div.x, div.y, div.nationId, 24);
      const embarkSpeed = moveSpeed * (nearPort ? 1.15 * b.portSpeedMult : 0.62 * b.portSpeedMult);
      const ex = div.x + dirX * Math.min(distToGoal, embarkSpeed * dt);
      const ey = div.y + dirY * Math.min(distToGoal, embarkSpeed * dt);
      const et = worldToTile(ex, ey);
      div.x = ex;
      div.y = ey;
      if (et >= 0 && state.tileCountry[et] === -1) div.isEmbarked = true;
    } else if (nextOwner >= 0 && isAtWar(state, div.nationId, nextOwner) && isAdjacentToOwner(state, nextTile, div.nationId)) {
      engageEnemyTile(state, div, nation, b, nextTile, tileDivs, dt, isFrontlineOrder, deadIds, false);
    } else {
      const altAttackTile = findAttackableBorderTile(state, div.nationId, goalX, goalY, div.x, div.y, 140);
      if (altAttackTile >= 0 && currTile >= 0) {
        const ax = (altAttackTile % GRID_W) * TILE_SIZE + 4;
        const ay = Math.floor(altAttackTile / GRID_W) * TILE_SIZE + 4;
        const ad = Math.hypot(ax - div.x, ay - div.y);
        if (ad < 12) {
          engageEnemyTile(state, div, nation, b, altAttackTile, tileDivs, dt, isFrontlineOrder, deadIds, false);
        } else {
          const mx = div.x + ((ax - div.x) / ad) * moveSpeed * dt;
          const my = div.y + ((ay - div.y) / ad) * moveSpeed * dt;
          const mt = worldToTile(mx, my);
          const mOwner = mt >= 0 ? state.tileOwner[mt] : -1;
          if (mt >= 0 && (mOwner === div.nationId || areAllied(state, div.nationId, mOwner))) {
            div.x = mx;
            div.y = my;
          } else {
            tryRouteStep(state, div, currTile, goalX, goalY, moveSpeed, dt);
          }
        }
      } else if (currTile >= 0) {
        tryRouteStep(state, div, currTile, goalX, goalY, moveSpeed, dt);
      }
    }
  }

  if (deadIds.size > 0) {
    state.divisions = state.divisions.filter(d => !deadIds.has(d.id));
    for (const id of deadIds) state.selectedDivIds.delete(id);
  }
}

export function updateEconomyAndTech(state: GameState, dt: number): void {
  if (state.pendingDisbandTimer > 0) {
    state.pendingDisbandTimer = Math.max(0, state.pendingDisbandTimer - dt);
    if (state.pendingDisbandTimer === 0 && state.pendingDisbandId >= 0) {
      state.pendingDisbandId = -1;
    }
  }

  let anyCompleted = false;
  for (const b of state.buildings) {
    if (b.built) continue;
    const ownerId = state.tileOwner[b.tileIdx];
    if (ownerId < 0 || !state.nations[ownerId]?.alive) continue;
    b.buildProg += dt;
    if (b.buildProg >= b.buildTime) {
      b.buildProg = b.buildTime;
      b.built = true;
      anyCompleted = true;
      if (b.type === 'port') state.supplyDirty = true;
      const def = BUILDING_DEFS[b.type];
      state.onNotify?.(ownerId, `${def.name} construction completed.`, 'order');
    }
  }
  if (anyCompleted) {
    recomputeBuildingStats(state);
  }

  for (const [key, j] of state.justifications.entries()) {
    j.remaining -= dt;
    if (j.remaining <= 0) {
      state.justifications.delete(key);
      declareWar(state, j.attackerId, j.targetId);
    }
  }

  state.econTimer += dt;
  if (state.econTimer >= 0.5) {
    const step = state.econTimer;
    state.econTimer = 0;

    const cityCounts = new Int32Array(state.nations.length);
    const factoryCounts = new Int32Array(state.nations.length);
    const labCounts = new Int32Array(state.nations.length);
    const portCounts = new Int32Array(state.nations.length);
    const airbaseCounts = new Int32Array(state.nations.length);
    const siloCounts = new Int32Array(state.nations.length);

    for (const b of state.buildings) {
      if (!b.built) continue;
      const ownerId = state.tileOwner[b.tileIdx];
      if (ownerId >= 0 && state.nations[ownerId]?.alive) {
        if (b.type === 'city') cityCounts[ownerId]++;
        else if (b.type === 'factory') factoryCounts[ownerId]++;
        else if (b.type === 'lab') labCounts[ownerId]++;
        else if (b.type === 'port') portCounts[ownerId]++;
        else if (b.type === 'airbase') airbaseCounts[ownerId]++;
        else if (b.type === 'silo') siloCounts[ownerId]++;
      }
    }

    const rawArmyUpkeep = new Float64Array(state.nations.length);
    for (const div of state.divisions) {
      if (div.nationId >= 0 && div.nationId < rawArmyUpkeep.length) {
        const u = UNIT_DEFS[div.type] || UNIT_DEFS.infantry;
        rawArmyUpkeep[div.nationId] += u.upkeep;
      }
    }

    for (const n of state.nations) {
      if (!n.alive) continue;
      const b = getNationBonuses(n);
      const cities = cityCounts[n.id];
      const factories = factoryCounts[n.id];
      const labs = labCounts[n.id];
      const ports = portCounts[n.id];
      const airbases = airbaseCounts[n.id];
      const silos = siloCounts[n.id];

      const govFac = factories * (n.allocGov / 100);
      const goodsFac = factories * (n.allocGoods / 100);
      const milFac = factories * (n.allocMil / 100);

      // Balanced slow-paced economy (prevents runaway infinite cash)
      const moneyFromCities = cities * 0.72 * b.moneyMult;
      const moneyFromGov = govFac * 1.85 * b.factory * b.govMult * b.moneyMult;
      const moneyFromTax = n.totalOwnedTiles * 0.045 * b.moneyMult;
      const buildingUpkeep = (labs * 0.52 + factories * 0.30 + ports * 0.24 + airbases * 0.36 + silos * 0.58) * b.upkeep;
      const armyUpkeep = rawArmyUpkeep[n.id] * b.armyUpkeepMult;

      const goodsProduced = goodsFac * 2.1 * b.factory * b.goodsMult;
      const goodsConsumed = (n.totalOwnedTiles * 0.02 + milFac * 0.60) * b.upkeep;

      const netMoney = moneyFromCities + moneyFromGov + moneyFromTax - buildingUpkeep - armyUpkeep;
      const netGoods = goodsProduced - goodsConsumed;

      n.money = Math.max(0, n.money + netMoney * step);
      const newLowFunding = n.money <= 0.1 && netMoney < -0.1;
      if (newLowFunding !== n.lowFunding) {
        n.lowFunding = newLowFunding;
        n._bonusesDirty = true;
      }
      n.goods = Math.max(0, n.goods + netGoods * step);

      const mpRate = (20 + cities * 18 + n.totalOwnedTiles * 1.4) * b.manpowerMult;
      n.manpower += mpRate * step;

      const rpRate = labs * 1.5 * b.labRpMult + b.baseRpRate;
      n.researchPoints += rpRate * step;

      if (silos > 0 && b.nukesUnlocked) {
        n.enrichmentProg += silos * 0.032 * step;
        if (n.enrichmentProg >= 1.0) {
          n.enrichmentProg -= 1.0;
          n.nukes++;
          state.onNotify?.(n.id, 'Missile Silos enriched a new Nuclear Warhead!', 'tech');
        }
      }

      const goodsEfficiency = n.goods > 2 ? 1.0 : 0.45;
      const moneyEfficiency = n.money > 2 ? 1.0 : 0.50;
      const prodEfficiency = goodsEfficiency * moneyEfficiency * b.factory * b.milMult;

      const tankShare = b.tanksUnlocked ? (n.tankProdShare / 100) : 0;
      const infShare = 1 - tankShare;

      const infRate = milFac * 4.2 * infShare * prodEfficiency / b.infCostMult;
      const tankRate = milFac * 1.8 * tankShare * prodEfficiency;

      n.infEquip += infRate * step;
      n.tanks += tankRate * step;

      n.rates = {
        money: netMoney,
        manpower: mpRate,
        goods: netGoods,
        inf: infRate,
        tanks: tankRate,
        rp: rpRate,
        armyUpkeep,
      };

      const researchMult = 1 + labs * 0.20 + b.researchSpeedBonus;
      n.researchSpeedMult = researchMult;
      n.labCount = labs;
      if (n.activeTech) {
        const tech = TECH_TREE.find(t => t.id === n.activeTech);
        if (tech) {
          n.techProgress += step * researchMult;
          if (n.techProgress >= tech.time) {
            n.unlockedTechs.add(tech.id);
            n.activeTech = null;
            n.techProgress = 0;
            n._bonusesDirty = true;
            state.buildingsDirty = true;
            if (tech.id === 'mil_mech' && n.tankProdShare === 0) n.tankProdShare = 30;
            state.onNotify?.(n.id, `Research completed: ${tech.name}.`, 'tech');
            if (tech.id === 'air_1') {
              state.onNotify?.(n.id, 'Airbases, Fighter Wings & Bomber Wings unlocked! Click Province dots to deploy.');
            } else if (tech.id === 'mis_1') {
              state.onNotify?.(n.id, 'Missile Silos & Tactical Missiles unlocked! Press (N) for Strategic Arsenal.');
            } else if (tech.id === 'nuk_1') {
              state.onNotify?.(n.id, 'Nuclear Warheads unlocked in the Strategic Arsenal (N)!');
            }
          }
        }
      }

      if (n.activeFocus) {
        const tree = IDEOLOGY_FOCUS_TREES[n.ideology] || [];
        const focus = tree.find(f => f.id === n.activeFocus);
        if (!focus) {
          n.activeFocus = null;
          n.focusProgress = 0;
        } else {
          n.focusProgress += step;
          if (n.focusProgress >= focus.time) {
            n.completedFocuses.add(focus.id);
            n.activeFocus = null;
            n.focusProgress = 0;
            n._bonusesDirty = true;
            if (focus.id === 'fas_rearm') n.infEquip += 200;
            if (focus.id === 'com_fiveyr') n.goods += 120;
            state.buildingsDirty = true;
            state.onNotify?.(n.id, `National Focus completed: ${focus.name}!`, 'tech');
          }
        }
      }

      if (n.relCooldowns && n.relCooldowns.size > 0) {
        for (const [tid, rem] of n.relCooldowns.entries()) {
          if (rem - step <= 0) n.relCooldowns.delete(tid);
          else n.relCooldowns.set(tid, rem - step);
        }
      }
      if (n.ideologyCooldown > 0) n.ideologyCooldown = Math.max(0, n.ideologyCooldown - step);
      if (n.draftSurgeCooldown > 0) n.draftSurgeCooldown = Math.max(0, n.draftSurgeCooldown - step);
      if (n.econSurgeCooldown > 0) n.econSurgeCooldown = Math.max(0, n.econSurgeCooldown - step);
    }
  }
}

export { findBestLaunchOrigin };
