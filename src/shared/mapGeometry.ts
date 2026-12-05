import {
  CountryData,
  GameState,
  GRID_H,
  GRID_W,
  HISTORICAL_IDEOLOGIES,
  LAT_MAX,
  LAT_SPAN,
  LAT_MIN,
  MAP_H,
  MAP_W,
  NationState,
  PEACE_ERA_SECONDS,
  ProvinceData,
  RGBColor,
  TILE_SIZE,
  TOTAL_TILES,
} from './gameData.ts';

export function createInitialGameState(isHeadless = false): GameState {
  return {
    phase: 'LOADING',
    countries: [],
    countryByName: new Map(),
    provinces: [],
    nations: [],
    playerId: -1,
    selectedCountryId: -1,
    hoveredCountryId: -1,
    selectedProvinceId: -1,
    hoveredProvinceId: -1,
    provinceSpawnSeq: 0,
    speed: 1,
    simTime: 0,
    peaceEraAnnounced: false,

    tileCountry: new Int16Array(TOTAL_TILES).fill(-1),
    tileProvince: new Int32Array(TOTAL_TILES).fill(-1),
    tileOwner: new Int16Array(TOTAL_TILES).fill(-1),
    tileSupplied: new Uint8Array(TOTAL_TILES),
    tileCaptureOwner: new Int16Array(TOTAL_TILES).fill(-1),
    tileCaptureProg: new Float32Array(TOTAL_TILES),
    tileCoastal: new Uint8Array(TOTAL_TILES),
    tileBuildingCount: new Uint8Array(TOTAL_TILES),
    seaLanes: [],
    seaLinks: new Map(),

    divisions: [],
    nextDivId: 1,
    trainingQueue: [],
    nextTrainId: 1,
    selectedDivIds: new Set(),
    frontlines: [],
    nextFrontlineId: 1,
    frontlineDrawMode: false,
    frontlineDraft: [],
    autoCapture: false,
    buildings: [],
    builtForts: [],
    builtPorts: [],
    nextBuildingId: 1,
    buildMenuOpen: false,
    buildMode: null,
    strikeMenuOpen: false,
    strikeMode: null,
    previewFormableId: null,
    navalTracers: [],
    activeMissiles: [],
    blastFlashes: [],
    nukeZones: [],
    screenShake: 0,
    activeTechSector: 'military',
    militaryFilter: 'all',
    pendingDisbandId: -1,
    pendingDisbandTimer: 0,
    skipMainMenuOnce: false,

    settings: {
      mobileMode: false,
      edgePan: true,
    },
    touchMode: 'pan',
    touchState: {
      activeCount: 0,
      pinchDist: 0,
      pinchMidX: 0,
      pinchMidY: 0,
    },

    wars: new Set(),
    allies: new Set(),
    justifications: new Map(),

    cam: { x: MAP_W / 2, y: MAP_H / 2, zoom: 0.65 },
    keys: new Set(),
    pointer: {
      x: 0, y: 0,
      down: false,
      button: -1,
      dragStartX: 0, dragStartY: 0,
      panStartCamX: 0, panStartCamY: 0,
      isPanning: false,
      isBoxSelect: false,
      movedDist: 0,
    },

    tilesDirty: true,
    buildingsDirty: true,
    supplyDirty: true,
    lastTileRenderTime: 0,
    supplyTimer: 0,
    econTimer: 0,
    aiTimer: 0,
    aiCursor: 0,
    hudTimer: 0,
    autoBorderCacheTime: -1,
    autoBorderCache: [],
    autoBorderCacheByNation: new Map(),
    labelDirtySet: new Set(),
    events: [],
    stats: { warsWon: 0, annexed: 0, peakDivs: 0 },
    isHeadless,
  };
}

export function projectLonLat(lon: number, lat: number): [number, number] {
  const clampedLat = Math.max(LAT_MIN, Math.min(LAT_MAX, lat));
  const x = ((lon + 180) / 360) * MAP_W;
  const y = ((LAT_MAX - clampedLat) / LAT_SPAN) * MAP_H;
  return [x, y];
}

export function unwrapRingToProjectedRings(rawRing: number[][]): [number, number][][] {
  if (!rawRing || rawRing.length < 3) return [];
  const unwrapped: [number, number][] = [];
  let prevLon = rawRing[0][0];
  let minLon = prevLon;
  let maxLon = prevLon;
  for (let i = 0; i < rawRing.length; i++) {
    let lon = rawRing[i][0];
    const lat = rawRing[i][1];
    while (lon - prevLon > 180) lon -= 360;
    while (lon - prevLon < -180) lon += 360;
    prevLon = lon;
    if (lon < minLon) minLon = lon;
    if (lon > maxLon) maxLon = lon;
    unwrapped.push([lon, lat]);
  }
  const results: [number, number][][] = [];
  const shifts = [0];
  if (maxLon > 180) shifts.push(-360);
  if (minLon < -180) shifts.push(360);
  for (const shift of shifts) {
    results.push(unwrapped.map(([lon, lat]) => projectLonLat(lon + shift, lat)));
  }
  return results;
}

export function pointInRing(px: number, py: number, ring: [number, number][]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i][0], yi = ring[i][1];
    const xj = ring[j][0], yj = ring[j][1];
    const intersect = ((yi > py) !== (yj > py)) &&
      (px < (xj - xi) * (py - yi) / ((yj - yi) || 1e-9) + xi);
    if (intersect) inside = !inside;
  }
  return inside;
}

export function pointInCountryPolygons(px: number, py: number, country: CountryData): boolean {
  if (px < country.minX - 2 || px > country.maxX + 2 || py < country.minY - 2 || py > country.maxY + 2) {
    return false;
  }
  for (const poly of country.polygons) {
    if (!pointInRing(px, py, poly.outer)) continue;
    let inHole = false;
    for (const hole of poly.holes) {
      if (pointInRing(px, py, hole)) {
        inHole = true;
        break;
      }
    }
    if (!inHole) return true;
  }
  return false;
}

export function hslToRgb(h: number, s: number, l: number): [number, number, number] {
  h = ((h % 360) + 360) % 360;
  s /= 100;
  l /= 100;
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = l - c / 2;
  let r = 0, g = 0, b = 0;
  if (h < 60) [r, g, b] = [c, x, 0];
  else if (h < 120) [r, g, b] = [x, c, 0];
  else if (h < 180) [r, g, b] = [0, c, x];
  else if (h < 240) [r, g, b] = [0, x, c];
  else if (h < 300) [r, g, b] = [x, 0, c];
  else [r, g, b] = [c, 0, x];
  return [
    Math.round((r + m) * 255),
    Math.round((g + m) * 255),
    Math.round((b + m) * 255),
  ];
}

export function hashString(str: string): number {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export function makeRgbColor(r: number, g: number, b: number): RGBColor {
  return {
    r, g, b,
    hex: `rgb(${r},${g},${b})`,
    darkHex: `rgb(${Math.round(r * 0.6)},${Math.round(g * 0.6)},${Math.round(b * 0.6)})`,
    brightHex: `rgb(${Math.min(255, Math.round(r * 1.25))},${Math.min(255, Math.round(g * 1.25))},${Math.min(255, Math.round(b * 1.25))})`,
  };
}

export function getNationColor(name: string, idx: number): RGBColor {
  const presets: Record<string, [number, number, number]> = {
    'United States of America': [210, 48, 44],
    'Russia': [135, 34, 34],
    'Germany': [212, 16, 36],
    'France': [215, 58, 48],
    'United Kingdom': [356, 52, 47],
    'China': [32, 62, 46],
    'Japan': [350, 46, 54],
    'Italy': [124, 36, 42],
    'Brazil': [118, 44, 38],
    'Philippines': [46, 58, 48],
    'Canada': [4, 48, 52],
    'Australia': [192, 42, 44],
    'Spain': [40, 62, 48],
    'India': [24, 58, 48],
    'Poland': [334, 42, 52],
    'Turkey': [8, 48, 44],
  };
  const p = presets[name];
  const h = p ? p[0] : (idx * 137.508 + (hashString(name) % 40)) % 360;
  const s = p ? p[1] : 34 + (hashString(name + 's') % 22);
  const l = p ? p[2] : 36 + (hashString(name + 'l') % 14);
  const [r, g, b] = hslToRgb(h, s, l);
  return makeRgbColor(r, g, b);
}

export function formatShort(n: number): string {
  const abs = Math.abs(n);
  if (abs >= 1e6) return (n / 1e6).toFixed(2) + 'M';
  if (abs >= 1e4) return (n / 1e3).toFixed(1) + 'k';
  return Math.round(n).toLocaleString();
}

export function formatOrdinal(n: number): string {
  const v = n % 100;
  if (v >= 11 && v <= 13) return `${n}th`;
  const last = n % 10;
  if (last === 1) return `${n}st`;
  if (last === 2) return `${n}nd`;
  if (last === 3) return `${n}rd`;
  return `${n}th`;
}

export function worldToTile(wx: number, wy: number): number {
  const col = Math.floor(wx / TILE_SIZE);
  const row = Math.floor(wy / TILE_SIZE);
  if (col < 0 || col >= GRID_W || row < 0 || row >= GRID_H) return -1;
  return row * GRID_W + col;
}

export function findCountryAtWorld(state: GameState, wx: number, wy: number): number {
  const tIdx = worldToTile(wx, wy);
  if (tIdx >= 0 && state.tileCountry[tIdx] >= 0) {
    return state.tileCountry[tIdx];
  }
  for (const c of state.countries) {
    if (pointInCountryPolygons(wx, wy, c)) return c.id;
  }
  return -1;
}

export function findNearestOceanPoint(state: GameState, wx: number, wy: number, maxTileRadius = 10): { x: number; y: number; tile: number } | null {
  const t0 = worldToTile(wx, wy);
  if (t0 >= 0 && state.tileCountry[t0] === -1) return { x: wx, y: wy, tile: t0 };
  const r0 = Math.max(0, Math.min(GRID_H - 1, Math.floor(wy / TILE_SIZE)));
  const c0 = Math.max(0, Math.min(GRID_W - 1, Math.floor(wx / TILE_SIZE)));
  let bestTile = -1, bestD = Infinity;
  for (let rad = 1; rad <= maxTileRadius; rad++) {
    for (let dr = -rad; dr <= rad; dr++) {
      for (let dc = -rad; dc <= rad; dc++) {
        const rr = r0 + dr, cc = c0 + dc;
        if (rr < 0 || rr >= GRID_H || cc < 0 || cc >= GRID_W) continue;
        const idx = rr * GRID_W + cc;
        if (state.tileCountry[idx] === -1) {
          const tx = cc * TILE_SIZE + 4;
          const ty = rr * TILE_SIZE + 4;
          const d = (tx - wx) ** 2 + (ty - wy) ** 2;
          if (d < bestD) { bestD = d; bestTile = idx; }
        }
      }
    }
    if (bestTile >= 0) break;
  }
  if (bestTile < 0) return null;
  return {
    x: (bestTile % GRID_W) * TILE_SIZE + 4,
    y: Math.floor(bestTile / GRID_W) * TILE_SIZE + 4,
    tile: bestTile,
  };
}

export function isNearFriendlyPort(state: GameState, wx: number, wy: number, nationId: number, radius = 22): boolean {
  if (state.builtPorts.length === 0) return false;
  const r2 = radius * radius;
  for (let i = 0; i < state.builtPorts.length; i++) {
    const b = state.builtPorts[i];
    if (state.tileOwner[b.tileIdx] !== nationId) continue;
    if ((b.x - wx) ** 2 + (b.y - wy) ** 2 <= r2) return true;
  }
  return false;
}

export function findBestLaunchOrigin(state: GameState, nationId: number, tx: number, ty: number): { x: number; y: number; isSilo: boolean } | null {
  const nation = state.nations[nationId];
  if (!nation || !nation.alive) return null;
  let best: { x: number; y: number; isSilo: boolean } | null = null;
  let bestD2 = Infinity;
  for (const b of state.buildings) {
    if (!b.built || b.type !== 'silo' || state.tileOwner[b.tileIdx] !== nationId) continue;
    const d2 = (b.x - tx) ** 2 + (b.y - ty) ** 2;
    if (d2 < bestD2) { bestD2 = d2; best = { x: b.x, y: b.y, isSilo: true }; }
  }
  return best || { x: nation.capitalX, y: nation.capitalY, isSilo: false };
}

export function buildBaseGeography(
  state: GameState,
  features: any[],
  seedSetupFn?: (state: GameState) => void,
): void {
  state.countries = [];
  state.countryByName.clear();
  state.nations = [];
  state.tileCountry.fill(-1);
  state.tileOwner.fill(-1);
  state.tileCoastal.fill(0);

  const hasPath2D = typeof Path2D !== 'undefined';
  let cid = 0;
  for (const feat of features) {
    const name = (feat.properties && feat.properties.name) || `Territory ${feat.id}`;
    if (feat.id === '010' || name === 'Antarctica') continue;
    if (!feat.geometry) continue;

    const rawPolys = feat.geometry.type === 'Polygon'
      ? [feat.geometry.coordinates]
      : feat.geometry.type === 'MultiPolygon'
        ? feat.geometry.coordinates
        : [];

    const polygons: { outer: [number, number][]; holes: [number, number][][] }[] = [];
    const path2d = hasPath2D ? new Path2D() : null;
    let minX = MAP_W, minY = MAP_H, maxX = 0, maxY = 0;
    let areaSum = 0, cxSum = 0, cySum = 0;

    for (const polyCoords of rawPolys) {
      const outerRings = unwrapRingToProjectedRings(polyCoords[0]);
      const holeRingsAll: [number, number][][] = [];
      for (let h = 1; h < polyCoords.length; h++) {
        for (const hr of unwrapRingToProjectedRings(polyCoords[h])) {
          holeRingsAll.push(hr);
        }
      }
      for (const outer of outerRings) {
        if (outer.length < 3) continue;
        polygons.push({ outer, holes: holeRingsAll });

        if (path2d) {
          path2d.moveTo(outer[0][0], outer[0][1]);
          for (let i = 1; i < outer.length; i++) {
            path2d.lineTo(outer[i][0], outer[i][1]);
          }
          path2d.closePath();

          for (const hr of holeRingsAll) {
            path2d.moveTo(hr[0][0], hr[0][1]);
            for (let i = 1; i < hr.length; i++) {
              path2d.lineTo(hr[i][0], hr[i][1]);
            }
            path2d.closePath();
          }
        }

        let pArea = 0, pxC = 0, pyC = 0;
        for (let i = 0; i < outer.length; i++) {
          const [x0, y0] = outer[i];
          const [x1, y1] = outer[(i + 1) % outer.length];
          const cross = x0 * y1 - x1 * y0;
          pArea += cross;
          pxC += (x0 + x1) * cross;
          pyC += (y0 + y1) * cross;
          if (x0 >= -10 && x0 <= MAP_W + 10) {
            if (x0 < minX) minX = x0;
            if (x0 > maxX) maxX = x0;
          }
          if (y0 < minY) minY = y0;
          if (y0 > maxY) maxY = y0;
        }
        pArea *= 0.5;
        const absA = Math.abs(pArea);
        if (absA > 0.01) {
          areaSum += absA;
          cxSum += (pxC / (6 * pArea)) * absA;
          cySum += (pyC / (6 * pArea)) * absA;
        }
      }
    }

    if (polygons.length === 0) continue;
    minX = Math.max(0, minX);
    minY = Math.max(0, minY);
    maxX = Math.min(MAP_W, maxX);
    maxY = Math.min(MAP_H, maxY);

    const cx = areaSum > 0 ? Math.max(4, Math.min(MAP_W - 4, cxSum / areaSum)) : (minX + maxX) * 0.5;
    const cy = areaSum > 0 ? Math.max(4, Math.min(MAP_H - 4, cySum / areaSum)) : (minY + maxY) * 0.5;

    const color = getNationColor(name, cid);
    const country: CountryData = {
      id: cid,
      isoId: feat.id,
      name,
      polygons,
      path2d,
      minX, minY, maxX, maxY,
      cx, cy,
      totalTiles: 0,
      ownerTileCounts: new Map(),
      controller: cid,
      cities: 0,
      maxCities: 5,
      baseMaxCities: 5,
      factories: 0,
      labs: 0,
      forts: 0,
      ports: 0,
      airbases: 0,
      silos: 0,
      maxFactories: 2,
      tilesList: [],
      provinceIds: [],
    };

    const nation: NationState = {
      id: cid,
      name,
      emblem: '',
      color,
      alive: true,
      isAI: true,
      autoCapture: false,
      playerName: null,
      ideology: HISTORICAL_IDEOLOGIES[name] || 'non_aligned',
      ideologyCooldown: 0,
      draftPolicy: 'volunteer',
      econPolicy: 'balanced',
      statePolicy: 'civil_rule',
      draftSurgeCooldown: 0,
      econSurgeCooldown: 0,
      capitalTile: -1,
      capitalX: cx,
      capitalY: cy,
      money: 200,
      manpower: 2600,
      goods: 85,
      infEquip: 200,
      tanks: 0,
      researchPoints: 0,
      missiles: 0,
      nukes: 0,
      enrichmentProg: 0,
      allocGov: 40,
      allocGoods: 30,
      allocMil: 30,
      tankProdShare: 0,
      rates: { money: 0, manpower: 0, goods: 0, inf: 0, tanks: 0, rp: 0, armyUpkeep: 0 },
      lowFunding: false,
      unitSerials: { infantry: 0, armor: 0, warship: 0, submarine: 0, fighter: 0, bomber: 0 },
      relations: new Map(),
      relCooldowns: new Map(),
      formedId: null,
      formedBonuses: null,
      unlockedTechs: new Set(),
      activeTech: null,
      techProgress: 0,
      completedFocuses: new Set(),
      activeFocus: null,
      focusProgress: 0,
      totalOwnedTiles: 0,
      labelCache: null,
      _bonuses: null,
      _bonusesDirty: true,
      aiWarCooldown: PEACE_ERA_SECONDS + 15 + ((cid * 37) % 55),
      aiBuildCooldown: 4 + ((cid * 19) % 8),
      aiPlanCooldown: 1 + ((cid * 13) % 3),
      aiStrikeCooldown: 20 + ((cid * 23) % 20),
    };

    state.countries.push(country);
    state.nations.push(nation);
    state.countryByName.set(name, cid);
    cid++;
  }

  const tileBestScore = new Uint8Array(TOTAL_TILES);
  const sampleOffsets: [number, number][] = [
    [4, 4], [2, 2], [6, 2], [2, 6], [6, 6],
  ];

  for (const c of state.countries) {
    const c0 = Math.max(0, Math.floor(c.minX / TILE_SIZE));
    const c1 = Math.min(GRID_W - 1, Math.floor(c.maxX / TILE_SIZE));
    const r0 = Math.max(0, Math.floor(c.minY / TILE_SIZE));
    const r1 = Math.min(GRID_H - 1, Math.floor(c.maxY / TILE_SIZE));

    for (let r = r0; r <= r1; r++) {
      for (let col = c0; col <= c1; col++) {
        const idx = r * GRID_W + col;
        let hits = 0;
        for (let s = 0; s < sampleOffsets.length; s++) {
          const px = col * TILE_SIZE + sampleOffsets[s][0];
          const py = r * TILE_SIZE + sampleOffsets[s][1];
          if (pointInCountryPolygons(px, py, c)) {
            hits++;
          }
        }
        if (hits > 0 && hits > tileBestScore[idx]) {
          tileBestScore[idx] = hits;
          state.tileCountry[idx] = c.id;
        }
      }
    }
  }

  for (const c of state.countries) {
    let count = 0;
    for (let i = 0; i < TOTAL_TILES; i++) {
      if (state.tileCountry[i] === c.id) count++;
    }
    if (count === 0) {
      const col = Math.max(0, Math.min(GRID_W - 1, Math.floor(c.cx / TILE_SIZE)));
      const row = Math.max(0, Math.min(GRID_H - 1, Math.floor(c.cy / TILE_SIZE)));
      const idx = row * GRID_W + col;
      if (state.tileCountry[idx] === -1) {
        state.tileCountry[idx] = c.id;
      } else {
        outerSearch:
        for (let rad = 1; rad <= 3; rad++) {
          for (let dr = -rad; dr <= rad; dr++) {
            for (let dc = -rad; dc <= rad; dc++) {
              const rr = row + dr, cc = col + dc;
              if (rr >= 0 && rr < GRID_H && cc >= 0 && cc < GRID_W) {
                const nIdx = rr * GRID_W + cc;
                if (state.tileCountry[nIdx] === -1) {
                  state.tileCountry[nIdx] = c.id;
                  break outerSearch;
                }
              }
            }
          }
        }
      }
    }
  }

  for (let i = 0; i < TOTAL_TILES; i++) {
    const cId = state.tileCountry[i];
    if (cId >= 0) {
      state.tileOwner[i] = cId;
      const c = state.countries[cId];
      c.totalTiles++;
      c.tilesList.push(i);
      const n = state.nations[cId];
      n.totalOwnedTiles++;
    }
  }

  for (let r = 0; r < GRID_H; r++) {
    for (let col = 0; col < GRID_W; col++) {
      const idx = r * GRID_W + col;
      if (state.tileCountry[idx] < 0) continue;
      const neighbors = [
        r > 0 ? idx - GRID_W : -1,
        r < GRID_H - 1 ? idx + GRID_W : -1,
        col > 0 ? idx - 1 : -1,
        col < GRID_W - 1 ? idx + 1 : -1,
      ];
      for (const nIdx of neighbors) {
        if (nIdx === -1 || state.tileCountry[nIdx] === -1) {
          state.tileCoastal[idx] = 1;
          break;
        }
      }
    }
  }

  for (const c of state.countries) {
    c.ownerTileCounts.set(c.id, c.totalTiles);
    const n = state.nations[c.id];
    if (c.totalTiles === 0) {
      n.alive = false;
      continue;
    }
    let bestTile = c.tilesList[0];
    let bestDist = Infinity;
    for (const t of c.tilesList) {
      const tx = (t % GRID_W) * TILE_SIZE + 4;
      const ty = Math.floor(t / GRID_W) * TILE_SIZE + 4;
      const d = (tx - c.cx) ** 2 + (ty - c.cy) ** 2;
      if (d < bestDist) {
        bestDist = d;
        bestTile = t;
      }
    }
    n.capitalTile = bestTile;
    n.capitalX = (bestTile % GRID_W) * TILE_SIZE + 4;
    n.capitalY = Math.floor(bestTile / GRID_W) * TILE_SIZE + 4;
  }

  buildProvinces(state);
  buildSeaLanes(state);
  if (seedSetupFn) seedSetupFn(state);
}

export function buildProvinces(state: GameState): void {
  state.provinces = [];
  state.tileProvince.fill(-1);
  let pid = 0;

  for (const c of state.countries) {
    c.provinceIds = [];
    const tiles = c.tilesList;
    if (tiles.length === 0) continue;

    let k = 1;
    if (tiles.length >= 240) k = 9;
    else if (tiles.length >= 140) k = 7;
    else if (tiles.length >= 75) k = 5;
    else if (tiles.length >= 36) k = 4;
    else if (tiles.length >= 16) k = 3;
    else if (tiles.length >= 6) k = 2;
    k = Math.min(k, tiles.length);

    const pts = tiles.map(t => ({
      t,
      x: (t % GRID_W) * TILE_SIZE + 4,
      y: Math.floor(t / GRID_W) * TILE_SIZE + 4,
    }));

    const capTile = state.nations[c.id]?.capitalTile ?? tiles[0];
    const capPt = pts.find(p => p.t === capTile) || pts[0];
    const seeds = [{ x: capPt.x, y: capPt.y }];

    while (seeds.length < k) {
      let bestPt = pts[0];
      let bestMinD = -1;
      for (const p of pts) {
        let minD = Infinity;
        for (const s of seeds) {
          const d = (p.x - s.x) ** 2 + (p.y - s.y) ** 2;
          if (d < minD) minD = d;
        }
        if (minD > bestMinD) {
          bestMinD = minD;
          bestPt = p;
        }
      }
      seeds.push({ x: bestPt.x, y: bestPt.y });
    }

    const assign = new Int16Array(pts.length);
    for (let iter = 0; iter < 4; iter++) {
      const sumX = new Float64Array(k);
      const sumY = new Float64Array(k);
      const cnt = new Int32Array(k);
      for (let i = 0; i < pts.length; i++) {
        let bestS = 0, bestD = Infinity;
        for (let s = 0; s < k; s++) {
          const d = (pts[i].x - seeds[s].x) ** 2 + (pts[i].y - seeds[s].y) ** 2;
          if (d < bestD) { bestD = d; bestS = s; }
        }
        assign[i] = bestS;
        sumX[bestS] += pts[i].x;
        sumY[bestS] += pts[i].y;
        cnt[bestS]++;
      }
      for (let s = 0; s < k; s++) {
        if (cnt[s] > 0) {
          seeds[s].x = sumX[s] / cnt[s];
          seeds[s].y = sumY[s] / cnt[s];
        }
      }
    }

    const shortCountry = c.name
      .replace('United States of America', 'US')
      .replace('United Kingdom', 'UK')
      .replace('Democratic Republic of the Congo', 'Congo');
    const spanX = Math.max(12, c.maxX - c.minX);
    const spanY = Math.max(12, c.maxY - c.minY);
    const usedNames = new Set<string>();

    for (let s = 0; s < k; s++) {
      const groupTiles: { t: number; x: number; y: number }[] = [];
      for (let i = 0; i < pts.length; i++) {
        if (assign[i] === s) groupTiles.push(pts[i]);
      }
      if (groupTiles.length === 0) continue;

      let hub = groupTiles[0];
      let bestDist = Infinity;
      let avgX = 0, avgY = 0;
      for (const g of groupTiles) { avgX += g.x; avgY += g.y; }
      avgX /= groupTiles.length;
      avgY /= groupTiles.length;
      for (const g of groupTiles) {
        const d = (g.x - avgX) ** 2 + (g.y - avgY) ** 2;
        if (d < bestDist) { bestDist = d; hub = g; }
      }

      const hasCapital = groupTiles.some(g => g.t === capTile);
      let provName: string;
      if (k === 1) {
        provName = `${shortCountry} Core`;
      } else if (hasCapital) {
        provName = `${shortCountry} Capital`;
      } else {
        const dxNorm = (hub.x - c.cx) / (spanX * 0.5);
        const dyNorm = (hub.y - c.cy) / (spanY * 0.5);
        let dir = '';
        if (dyNorm < -0.26) dir += 'North ';
        else if (dyNorm > 0.26) dir += 'South ';
        if (dxNorm < -0.26) dir += 'West';
        else if (dxNorm > 0.26) dir += 'East';
        dir = dir.trim() || 'Central';
        provName = `${dir} ${shortCountry}`;
      }
      if (usedNames.has(provName)) {
        let idx = 2;
        while (usedNames.has(`${provName} ${idx}`)) idx++;
        provName = `${provName} ${idx}`;
      }
      usedNames.add(provName);

      const tileIds = groupTiles.map(g => g.t);
      const ownerCounts = new Map<number, number>();
      ownerCounts.set(c.id, tileIds.length);
      let seaTile = -1;
      for (const t of tileIds) {
        state.tileProvince[t] = pid;
        if (seaTile < 0 && state.tileCoastal[t]) {
          const tr = Math.floor(t / GRID_W);
          const tc = t % GRID_W;
          const adjWater = [
            tc > 0 ? t - 1 : -1,
            tc < GRID_W - 1 ? t + 1 : -1,
            tr > 0 ? t - GRID_W : -1,
            tr < GRID_H - 1 ? t + GRID_W : -1,
          ];
          for (const wt of adjWater) {
            if (wt >= 0 && state.tileCountry[wt] === -1) {
              seaTile = wt;
              break;
            }
          }
        }
      }

      const prov: ProvinceData = {
        id: pid,
        countryId: c.id,
        name: provName,
        tilesList: tileIds,
        totalTiles: tileIds.length,
        ownerTileCounts: ownerCounts,
        controller: c.id,
        hubTile: hub.t,
        x: hub.x,
        y: hub.y,
        isCoastal: seaTile >= 0,
        seaTile,
      };
      state.provinces.push(prov);
      c.provinceIds.push(pid);
      pid++;
    }
  }
}

export function buildSeaLanes(state: GameState): void {
  state.seaLanes = [];
  state.seaLinks.clear();
  const connectedPairs = new Set<string>();

  function findNearestCoastalPair(cA: CountryData, cB: CountryData) {
    const listA = cA.tilesList.filter(t => state.tileCoastal[t]);
    const listB = cB.tilesList.filter(t => state.tileCoastal[t]);
    const poolA = listA.length > 0 ? listA : cA.tilesList;
    const poolB = listB.length > 0 ? listB : cB.tilesList;
    if (poolA.length === 0 || poolB.length === 0) return null;
    let bestA = poolA[0], bestB = poolB[0], bestD = Infinity;
    for (let i = 0; i < poolA.length; i++) {
      const ta = poolA[i];
      const ax = (ta % GRID_W) * TILE_SIZE + 4;
      const ay = Math.floor(ta / GRID_W) * TILE_SIZE + 4;
      for (let j = 0; j < poolB.length; j++) {
        const tb = poolB[j];
        const bx = (tb % GRID_W) * TILE_SIZE + 4;
        const by = Math.floor(tb / GRID_W) * TILE_SIZE + 4;
        const d = (ax - bx) ** 2 + (ay - by) ** 2;
        if (d < bestD) { bestD = d; bestA = ta; bestB = tb; }
      }
    }
    return {
      aTile: bestA,
      bTile: bestB,
      ax: (bestA % GRID_W) * TILE_SIZE + 4,
      ay: Math.floor(bestA / GRID_W) * TILE_SIZE + 4,
      bx: (bestB % GRID_W) * TILE_SIZE + 4,
      by: Math.floor(bestB / GRID_W) * TILE_SIZE + 4,
      aCountry: cA.id,
      bCountry: cB.id,
      dist: Math.sqrt(bestD),
    };
  }

  function addLane(cIdA: number, cIdB: number) {
    if (cIdA === undefined || cIdB === undefined || cIdA === cIdB) return;
    const key = cIdA < cIdB ? `${cIdA}:${cIdB}` : `${cIdB}:${cIdA}`;
    if (connectedPairs.has(key)) return;
    const cA = state.countries[cIdA];
    const cB = state.countries[cIdB];
    if (!cA || !cB || cA.totalTiles === 0 || cB.totalTiles === 0) return;
    const lane = findNearestCoastalPair(cA, cB);
    if (!lane) return;
    connectedPairs.add(key);
    state.seaLanes.push(lane);
    if (!state.seaLinks.has(lane.aTile)) state.seaLinks.set(lane.aTile, []);
    if (!state.seaLinks.has(lane.bTile)) state.seaLinks.set(lane.bTile, []);
    state.seaLinks.get(lane.aTile)!.push(lane.bTile);
    state.seaLinks.get(lane.bTile)!.push(lane.aTile);
  }

  const strategicPairs: [string, string][] = [
    ['United Kingdom', 'France'],
    ['United Kingdom', 'Ireland'],
    ['United Kingdom', 'Norway'],
    ['United Kingdom', 'United States of America'],
    ['Spain', 'Morocco'],
    ['Italy', 'Tunisia'],
    ['Italy', 'Greece'],
    ['Greece', 'Turkey'],
    ['Russia', 'United States of America'],
    ['China', 'Japan'],
    ['South Korea', 'Japan'],
    ['China', 'Philippines'],
    ['Philippines', 'Indonesia'],
    ['Philippines', 'Japan'],
    ['Indonesia', 'Australia'],
    ['Indonesia', 'Malaysia'],
    ['Australia', 'New Zealand'],
    ['United States of America', 'Japan'],
    ['United States of America', 'Cuba'],
    ['Cuba', 'Mexico'],
    ['India', 'Sri Lanka'],
    ['India', 'Madagascar'],
    ['Madagascar', 'Mozambique'],
    ['Saudi Arabia', 'Egypt'],
    ['Yemen', 'Somalia'],
    ['Brazil', 'Senegal'],
    ['Canada', 'Greenland'],
    ['Greenland', 'Iceland'],
    ['Iceland', 'United Kingdom'],
    ['Denmark', 'Sweden'],
    ['Finland', 'Estonia'],
  ];

  for (const [nA, nB] of strategicPairs) {
    const idA = state.countryByName.get(nA);
    const idB = state.countryByName.get(nB);
    if (idA !== undefined && idB !== undefined) addLane(idA, idB);
  }

  const landNeighbors = new Map<number, Set<number>>();
  for (const c of state.countries) landNeighbors.set(c.id, new Set());
  for (let r = 0; r < GRID_H; r++) {
    for (let col = 0; col < GRID_W; col++) {
      const idx = r * GRID_W + col;
      const cA = state.tileCountry[idx];
      if (cA < 0) continue;
      if (col + 1 < GRID_W) {
        const cB = state.tileCountry[idx + 1];
        if (cB >= 0 && cB !== cA) {
          landNeighbors.get(cA)!.add(cB);
          landNeighbors.get(cB)!.add(cA);
        }
      }
      if (r + 1 < GRID_H) {
        const cB = state.tileCountry[idx + GRID_W];
        if (cB >= 0 && cB !== cA) {
          landNeighbors.get(cA)!.add(cB);
          landNeighbors.get(cB)!.add(cA);
        }
      }
    }
  }

  for (const c of state.countries) {
    if (c.totalTiles === 0) continue;
    const hasLand = landNeighbors.get(c.id)!.size > 0;
    let seaCount = 0;
    for (const sl of state.seaLanes) {
      if (sl.aCountry === c.id || sl.bCountry === c.id) seaCount++;
    }
    if (!hasLand && seaCount === 0) {
      const sorted = state.countries
        .filter(o => o.id !== c.id && o.totalTiles > 0)
        .map(o => ({ id: o.id, d: (o.cx - c.cx) ** 2 + (o.cy - c.cy) ** 2 }))
        .sort((a, b) => a.d - b.d);
      if (sorted[0]) addLane(c.id, sorted[0].id);
      if (sorted[1]) addLane(c.id, sorted[1].id);
    }
  }

  const compSeen = new Uint8Array(TOTAL_TILES);
  for (const c of state.countries) {
    if (c.totalTiles === 0) continue;
    const capTile = state.nations[c.id]?.capitalTile ?? c.tilesList[0];
    const components: number[][] = [];
    let capCompIdx = 0;
    for (const startT of c.tilesList) {
      if (compSeen[startT]) continue;
      const comp: number[] = [];
      const q = [startT];
      compSeen[startT] = 1;
      let qh = 0;
      while (qh < q.length) {
        const cur = q[qh++];
        comp.push(cur);
        if (cur === capTile) capCompIdx = components.length;
        const cr = Math.floor(cur / GRID_W);
        const cc = cur % GRID_W;
        const left = cc > 0 ? cur - 1 : (cr * GRID_W + GRID_W - 1);
        const right = cc < GRID_W - 1 ? cur + 1 : (cr * GRID_W);
        if (state.tileCountry[left] === c.id && !compSeen[left]) { compSeen[left] = 1; q.push(left); }
        if (state.tileCountry[right] === c.id && !compSeen[right]) { compSeen[right] = 1; q.push(right); }
        if (cr > 0 && state.tileCountry[cur - GRID_W] === c.id && !compSeen[cur - GRID_W]) { compSeen[cur - GRID_W] = 1; q.push(cur - GRID_W); }
        if (cr < GRID_H - 1 && state.tileCountry[cur + GRID_W] === c.id && !compSeen[cur + GRID_W]) { compSeen[cur + GRID_W] = 1; q.push(cur + GRID_W); }
      }
      components.push(comp);
    }
    if (components.length > 1) {
      const mainComp = components[capCompIdx] || components[0];
      for (let ci = 0; ci < components.length; ci++) {
        if (ci === capCompIdx) continue;
        const sub = components[ci];
        let bestA = mainComp[0], bestB = sub[0], bestD = Infinity;
        for (let i = 0; i < mainComp.length; i++) {
          const ta = mainComp[i];
          const ax = (ta % GRID_W) * TILE_SIZE + 4;
          const ay = Math.floor(ta / GRID_W) * TILE_SIZE + 4;
          for (let j = 0; j < sub.length; j++) {
            const tb = sub[j];
            const bx = (tb % GRID_W) * TILE_SIZE + 4;
            const by = Math.floor(tb / GRID_W) * TILE_SIZE + 4;
            const d = (ax - bx) ** 2 + (ay - by) ** 2;
            if (d < bestD) { bestD = d; bestA = ta; bestB = tb; }
          }
        }
        if (!state.seaLinks.has(bestA)) state.seaLinks.set(bestA, []);
        if (!state.seaLinks.has(bestB)) state.seaLinks.set(bestB, []);
        state.seaLinks.get(bestA)!.push(bestB);
        state.seaLinks.get(bestB)!.push(bestA);
      }
    }
  }
}
