import {
  BUILDING_DEFS,
  Division,
  FORMABLES,
  FORT_RADIUS,
  GameState,
  GRID_H,
  GRID_W,
  MAP_H,
  MAP_W,
  TILE_SIZE,
  TOTAL_TILES,
} from '../shared/gameData.ts';
import {
  findBestLaunchOrigin,
  projectLonLat,
  worldToTile,
} from '../shared/mapGeometry.ts';
import {
  areAllied,
  canPlaceBuilding,
  getAirOperationalRange,
  getFriendlyAirOrigins,
  getNationBonuses,
  isAirUnit,
  isNavalUnit,
  validateAirMoveTarget,
} from '../shared/gameSim.ts';

interface ViewBounds {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
}

export class MapRenderer {
  public mainCanvas: HTMLCanvasElement;
  public ctx: CanvasRenderingContext2D;
  private oceanCanvas: HTMLCanvasElement;
  private oceanCtx: CanvasRenderingContext2D;
  private landMaskCanvas: HTMLCanvasElement;
  private landMaskCtx: CanvasRenderingContext2D;
  private bordersCanvas: HTMLCanvasElement;
  private bordersCtx: CanvasRenderingContext2D;
  private microGridCanvas: HTMLCanvasElement;
  private microGridCtx: CanvasRenderingContext2D;
  private microImgData: ImageData;
  private territoryCanvas: HTMLCanvasElement;
  private territoryCtx: CanvasRenderingContext2D;

  constructor(canvas: HTMLCanvasElement) {
    this.mainCanvas = canvas;
    this.ctx = canvas.getContext('2d')!;

    this.oceanCanvas = document.createElement('canvas');
    this.oceanCanvas.width = MAP_W;
    this.oceanCanvas.height = MAP_H;
    this.oceanCtx = this.oceanCanvas.getContext('2d')!;

    this.landMaskCanvas = document.createElement('canvas');
    this.landMaskCanvas.width = MAP_W;
    this.landMaskCanvas.height = MAP_H;
    this.landMaskCtx = this.landMaskCanvas.getContext('2d')!;

    this.bordersCanvas = document.createElement('canvas');
    this.bordersCanvas.width = MAP_W;
    this.bordersCanvas.height = MAP_H;
    this.bordersCtx = this.bordersCanvas.getContext('2d')!;

    this.microGridCanvas = document.createElement('canvas');
    this.microGridCanvas.width = GRID_W;
    this.microGridCanvas.height = GRID_H;
    this.microGridCtx = this.microGridCanvas.getContext('2d')!;
    this.microImgData = this.microGridCtx.createImageData(GRID_W, GRID_H);

    this.territoryCanvas = document.createElement('canvas');
    this.territoryCanvas.width = MAP_W;
    this.territoryCanvas.height = MAP_H;
    this.territoryCtx = this.territoryCanvas.getContext('2d')!;
  }

  public resizeMainCanvas(): void {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.mainCanvas.width = Math.floor(window.innerWidth * dpr);
    this.mainCanvas.height = Math.floor(window.innerHeight * dpr);
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  public screenToWorld(state: GameState, sx: number, sy: number): { x: number; y: number } {
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    return {
      x: (sx - vw / 2) / state.cam.zoom + state.cam.x,
      y: (sy - vh / 2) / state.cam.zoom + state.cam.y,
    };
  }

  public worldToScreen(state: GameState, wx: number, wy: number): { x: number; y: number } {
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    return {
      x: (wx - state.cam.x) * state.cam.zoom + vw / 2,
      y: (wy - state.cam.y) * state.cam.zoom + vh / 2,
    };
  }

  public renderStaticMapLayers(state: GameState): void {
    const oGrad = this.oceanCtx.createRadialGradient(MAP_W * 0.5, MAP_H * 0.45, 100, MAP_W * 0.5, MAP_H * 0.5, MAP_W * 0.72);
    oGrad.addColorStop(0, '#18222c');
    oGrad.addColorStop(1, '#111820');
    this.oceanCtx.fillStyle = oGrad;
    this.oceanCtx.fillRect(0, 0, MAP_W, MAP_H);

    this.oceanCtx.lineWidth = 1;
    for (let lon = -165; lon <= 165; lon += 15) {
      const [x] = projectLonLat(lon, 0);
      this.oceanCtx.strokeStyle = lon === 0 ? 'rgba(148, 175, 204, 0.14)' : 'rgba(148, 175, 204, 0.06)';
      this.oceanCtx.beginPath();
      this.oceanCtx.moveTo(x, 0);
      this.oceanCtx.lineTo(x, MAP_H);
      this.oceanCtx.stroke();
    }
    for (let lat = -45; lat <= 75; lat += 15) {
      const [, y] = projectLonLat(0, lat);
      this.oceanCtx.strokeStyle = lat === 0 ? 'rgba(148, 175, 204, 0.14)' : 'rgba(148, 175, 204, 0.06)';
      this.oceanCtx.beginPath();
      this.oceanCtx.moveTo(0, y);
      this.oceanCtx.lineTo(MAP_W, y);
      this.oceanCtx.stroke();
    }

    this.oceanCtx.save();
    this.oceanCtx.shadowColor = 'rgba(72, 128, 178, 0.25)';
    this.oceanCtx.shadowBlur = 16;
    this.oceanCtx.fillStyle = '#141c24';
    for (const c of state.countries) {
      if (c.path2d) this.oceanCtx.fill(c.path2d);
    }
    this.oceanCtx.restore();

    this.landMaskCtx.clearRect(0, 0, MAP_W, MAP_H);
    this.landMaskCtx.fillStyle = '#ffffff';
    for (const c of state.countries) {
      if (c.path2d) this.landMaskCtx.fill(c.path2d);
    }

    this.bordersCtx.clearRect(0, 0, MAP_W, MAP_H);
    this.bordersCtx.lineJoin = 'round';
    this.bordersCtx.lineCap = 'round';

    this.bordersCtx.strokeStyle = 'rgba(9, 14, 19, 0.34)';
    this.bordersCtx.lineWidth = 0.7;
    this.bordersCtx.beginPath();
    for (let r = 0; r < GRID_H; r++) {
      for (let col = 0; col < GRID_W; col++) {
        const idx = r * GRID_W + col;
        const cA = state.tileCountry[idx];
        const pA = state.tileProvince[idx];
        if (cA < 0 || pA < 0) continue;
        if (col + 1 < GRID_W && state.tileCountry[idx + 1] === cA && state.tileProvince[idx + 1] !== pA) {
          const x = (col + 1) * TILE_SIZE;
          const y = r * TILE_SIZE;
          this.bordersCtx.moveTo(x, y);
          this.bordersCtx.lineTo(x, y + TILE_SIZE);
        }
        if (r + 1 < GRID_H && state.tileCountry[idx + GRID_W] === cA && state.tileProvince[idx + GRID_W] !== pA) {
          const x = col * TILE_SIZE;
          const y = (r + 1) * TILE_SIZE;
          this.bordersCtx.moveTo(x, y);
          this.bordersCtx.lineTo(x + TILE_SIZE, y);
        }
      }
    }
    this.bordersCtx.stroke();

    for (const c of state.countries) {
      if (!c.path2d) continue;
      this.bordersCtx.strokeStyle = 'rgba(255, 255, 255, 0.10)';
      this.bordersCtx.lineWidth = 3.2;
      this.bordersCtx.stroke(c.path2d);
    }
    for (const c of state.countries) {
      if (!c.path2d) continue;
      this.bordersCtx.strokeStyle = '#090e13';
      this.bordersCtx.lineWidth = 1.15;
      this.bordersCtx.stroke(c.path2d);
    }
  }

  public rebuildTerritoryCanvas(state: GameState): void {
    const data = this.microImgData.data;
    for (let r = 0; r < GRID_H; r++) {
      for (let col = 0; col < GRID_W; col++) {
        const idx = r * GRID_W + col;
        const p = idx * 4;
        const owner = state.tileOwner[idx];
        if (owner < 0) {
          data[p] = 0; data[p + 1] = 0; data[p + 2] = 0; data[p + 3] = 0;
          continue;
        }
        const nation = state.nations[owner];
        if (!nation) continue;
        let { r: cr, g: cg, b: cb } = nation.color;

        const isFrontEdge =
          (col > 0 && state.tileOwner[idx - 1] >= 0 && state.tileOwner[idx - 1] !== owner) ||
          (col < GRID_W - 1 && state.tileOwner[idx + 1] >= 0 && state.tileOwner[idx + 1] !== owner) ||
          (r > 0 && state.tileOwner[idx - GRID_W] >= 0 && state.tileOwner[idx - GRID_W] !== owner) ||
          (r < GRID_H - 1 && state.tileOwner[idx + GRID_W] >= 0 && state.tileOwner[idx + GRID_W] !== owner);

        const supplied = state.tileSupplied[idx] === 1;
        if (!supplied) {
          const hatch = ((col + r) & 1) === 0 ? 0.44 : 0.62;
          cr = Math.round(cr * hatch);
          cg = Math.round(cg * hatch);
          cb = Math.round(cb * hatch);
        } else if (isFrontEdge) {
          cr = Math.min(255, Math.round(cr * 1.18 + 10));
          cg = Math.min(255, Math.round(cg * 1.18 + 10));
          cb = Math.min(255, Math.round(cb * 1.18 + 10));
        }

        data[p] = cr;
        data[p + 1] = cg;
        data[p + 2] = cb;
        data[p + 3] = 228;
      }
    }
    this.microGridCtx.putImageData(this.microImgData, 0, 0);

    this.territoryCtx.clearRect(0, 0, MAP_W, MAP_H);
    this.territoryCtx.imageSmoothingEnabled = false;
    this.territoryCtx.drawImage(this.microGridCanvas, 0, 0, MAP_W, MAP_H);

    this.territoryCtx.globalCompositeOperation = 'destination-in';
    this.territoryCtx.drawImage(this.landMaskCanvas, 0, 0);
    this.territoryCtx.globalCompositeOperation = 'source-over';

    this.territoryCtx.strokeStyle = 'rgba(10, 14, 20, 0.72)';
    this.territoryCtx.lineWidth = 1.25;
    this.territoryCtx.beginPath();
    for (let r = 0; r < GRID_H; r++) {
      for (let col = 0; col < GRID_W; col++) {
        const idx = r * GRID_W + col;
        const o = state.tileOwner[idx];
        if (o < 0) continue;
        if (col + 1 < GRID_W) {
          const oRight = state.tileOwner[idx + 1];
          if (oRight >= 0 && oRight !== o) {
            const x = (col + 1) * TILE_SIZE;
            const y = r * TILE_SIZE;
            this.territoryCtx.moveTo(x, y);
            this.territoryCtx.lineTo(x, y + TILE_SIZE);
          }
        }
        if (r + 1 < GRID_H) {
          const oDown = state.tileOwner[idx + GRID_W];
          if (oDown >= 0 && oDown !== o) {
            const x = col * TILE_SIZE;
            const y = (r + 1) * TILE_SIZE;
            this.territoryCtx.moveTo(x, y);
            this.territoryCtx.lineTo(x + TILE_SIZE, y);
          }
        }
      }
    }
    this.territoryCtx.stroke();
    this.territoryCtx.drawImage(this.bordersCanvas, 0, 0);
    state.tilesDirty = false;
  }

  public recomputeNationLabel(state: GameState, nationId: number): void {
    const nation = state.nations[nationId];
    if (!nation || nation.totalOwnedTiles === 0) {
      if (nation) nation.labelCache = null;
      return;
    }
    const visited = new Uint8Array(TOTAL_TILES);
    let bestCluster: number[] = [];
    const queue: number[] = [];

    for (let i = 0; i < TOTAL_TILES; i++) {
      if (state.tileOwner[i] === nationId && !visited[i]) {
        const cluster: number[] = [];
        let qHead = 0;
        queue.length = 0;
        queue.push(i);
        visited[i] = 1;
        while (qHead < queue.length) {
          const curr = queue[qHead++];
          cluster.push(curr);
          const r = Math.floor(curr / GRID_W);
          const col = curr % GRID_W;
          if (col > 0 && !visited[curr - 1] && state.tileOwner[curr - 1] === nationId) {
            visited[curr - 1] = 1; queue.push(curr - 1);
          }
          if (col < GRID_W - 1 && !visited[curr + 1] && state.tileOwner[curr + 1] === nationId) {
            visited[curr + 1] = 1; queue.push(curr + 1);
          }
          if (r > 0 && !visited[curr - GRID_W] && state.tileOwner[curr - GRID_W] === nationId) {
            visited[curr - GRID_W] = 1; queue.push(curr - GRID_W);
          }
          if (r < GRID_H - 1 && !visited[curr + GRID_W] && state.tileOwner[curr + GRID_W] === nationId) {
            visited[curr + GRID_W] = 1; queue.push(curr + GRID_W);
          }
        }
        if (cluster.length > bestCluster.length) bestCluster = cluster;
      }
    }

    if (bestCluster.length === 0) {
      nation.labelCache = null;
      return;
    }

    let sumX = 0, sumY = 0;
    for (const t of bestCluster) {
      sumX += (t % GRID_W) * TILE_SIZE + 4;
      sumY += Math.floor(t / GRID_W) * TILE_SIZE + 4;
    }
    const cx = sumX / bestCluster.length;
    const cy = sumY / bestCluster.length;

    let cxx = 0, cyy = 0, cxy = 0;
    for (const t of bestCluster) {
      const dx = ((t % GRID_W) * TILE_SIZE + 4) - cx;
      const dy = (Math.floor(t / GRID_W) * TILE_SIZE + 4) - cy;
      cxx += dx * dx;
      cyy += dy * dy;
      cxy += dx * dy;
    }
    cxx = cxx / bestCluster.length + 16;
    cyy = cyy / bestCluster.length + 16;
    cxy = cxy / bestCluster.length;

    let angle = 0.5 * Math.atan2(2 * cxy, cxx - cyy);
    if (angle > Math.PI / 2) angle -= Math.PI;
    if (angle < -Math.PI / 2) angle += Math.PI;
    if (angle > 1.05) angle = 1.05;
    if (angle < -1.05) angle = -1.05;

    const trace = cxx + cyy;
    const det = cxx * cyy - cxy * cxy;
    const disc = Math.sqrt(Math.max(0, trace * trace * 0.25 - det));
    const lambda1 = trace * 0.5 + disc;
    const lambda2 = Math.max(16, trace * 0.5 - disc);

    const majorSpan = Math.max(24, 3.1 * Math.sqrt(lambda1));
    const minorSpan = Math.max(14, 2.7 * Math.sqrt(lambda2));

    const rawName = nation.name.toUpperCase()
      .replace('UNITED STATES OF AMERICA', 'UNITED STATES')
      .replace('DEMOCRATIC REPUBLIC OF THE CONGO', 'DR CONGO');
    const text = nation.emblem ? `${nation.emblem} ${rawName}` : rawName;

    const charCount = Math.max(4, text.length);
    let fontSize = Math.min(majorSpan / (charCount * 0.72), minorSpan * 0.62);
    fontSize = Math.max(4.5, Math.min(34, fontSize));
    const letterSpacing = Math.max(0.5, Math.min(8, (majorSpan - fontSize * charCount * 0.62) / charCount));

    nation.labelCache = {
      text, cx, cy, angle, fontSize, letterSpacing,
      tileCount: bestCluster.length,
    };
  }

  public renderScene(state: GameState, now: number, claimedNations?: Set<number>): void {
    const ctx = this.ctx;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const shakeAmt = state.screenShake > 0.01 ? state.screenShake * 6.5 : 0;
    const shakeX = shakeAmt > 0 ? (Math.random() - 0.5) * shakeAmt : 0;
    const shakeY = shakeAmt > 0 ? (Math.random() - 0.5) * shakeAmt : 0;
    const halfWorldW = (vw * 0.5) / state.cam.zoom + 32;
    const halfWorldH = (vh * 0.5) / state.cam.zoom + 32;
    const viewBounds: ViewBounds = {
      minX: state.cam.x - halfWorldW,
      maxX: state.cam.x + halfWorldW,
      minY: state.cam.y - halfWorldH,
      maxY: state.cam.y + halfWorldH,
    };
    ctx.clearRect(0, 0, vw, vh);

    ctx.fillStyle = '#0e141a';
    ctx.fillRect(0, 0, vw, vh);

    ctx.save();
    ctx.translate(vw / 2 + shakeX, vh / 2 + shakeY);
    ctx.scale(state.cam.zoom, state.cam.zoom);
    ctx.translate(-state.cam.x, -state.cam.y);

    ctx.drawImage(this.oceanCanvas, 0, 0);
    ctx.drawImage(this.territoryCanvas, 0, 0);

    // Highlight nations claimed by human players during country select
    if (state.phase === 'SELECT_COUNTRY' && claimedNations && claimedNations.size > 0) {
      ctx.save();
      for (const nid of claimedNations) {
        const c = state.countries[nid];
        if (!c || !c.path2d) continue;
        ctx.fillStyle = 'rgba(46, 168, 115, 0.22)';
        ctx.fill(c.path2d);
        ctx.strokeStyle = '#34d399';
        ctx.lineWidth = 2.0 / state.cam.zoom;
        ctx.stroke(c.path2d);
      }
      ctx.restore();
    }

    // Hovered / Selected Country Highlight
    const highlightIds = [state.hoveredCountryId, state.selectedCountryId];
    for (let i = 0; i < highlightIds.length; i++) {
      const cid = highlightIds[i];
      if (cid >= 0 && state.countries[cid] && state.countries[cid].path2d) {
        const c = state.countries[cid];
        ctx.save();
        ctx.fillStyle = i === 1 ? 'rgba(217, 155, 56, 0.14)' : 'rgba(255, 255, 255, 0.08)';
        ctx.fill(c.path2d!);
        ctx.strokeStyle = i === 1 ? '#d99b38' : 'rgba(255, 255, 255, 0.45)';
        ctx.lineWidth = (i === 1 ? 2.0 : 1.2) / state.cam.zoom;
        ctx.stroke(c.path2d!);
        ctx.restore();
      }
    }

    // Formable preview overlay
    if (state.previewFormableId && state.playerId >= 0) {
      const f = FORMABLES.find(x => x.id === state.previewFormableId);
      if (f) {
        const pulse = 0.24 + 0.10 * Math.sin(now * 0.005);
        ctx.save();
        for (const cname of f.countries) {
          const cid = state.countryByName.get(cname);
          if (cid === undefined) continue;
          const c = state.countries[cid];
          if (!c || !c.path2d) continue;
          const owned = c.controller === state.playerId;
          const allied = !owned && areAllied(state, state.playerId, c.controller);
          ctx.fillStyle = owned
            ? `rgba(46, 168, 115, ${(pulse + 0.06).toFixed(3)})`
            : allied
              ? `rgba(56, 189, 248, ${(pulse + 0.06).toFixed(3)})`
              : `rgba(239, 68, 68, ${(pulse + 0.10).toFixed(3)})`;
          ctx.fill(c.path2d);
          ctx.strokeStyle = owned ? '#34d399' : allied ? '#38bdf8' : '#f87171';
          ctx.lineWidth = 2.0 / state.cam.zoom;
          ctx.stroke(c.path2d);
        }
        ctx.restore();
      }
    }

    // Naval Sea Lanes
    ctx.save();
    ctx.strokeStyle = 'rgba(130, 185, 235, 0.34)';
    ctx.lineWidth = Math.max(0.8, 1.3 / Math.pow(state.cam.zoom, 0.6));
    ctx.setLineDash([5 / Math.sqrt(state.cam.zoom), 5 / Math.sqrt(state.cam.zoom)]);
    ctx.lineDashOffset = -(now * 0.008);
    ctx.beginPath();
    for (const sl of state.seaLanes) {
      ctx.moveTo(sl.ax, sl.ay);
      ctx.lineTo(sl.bx, sl.by);
    }
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = 'rgba(160, 210, 255, 0.55)';
    const portR = Math.max(1.2, 2.0 / Math.sqrt(state.cam.zoom));
    for (const sl of state.seaLanes) {
      ctx.beginPath();
      ctx.arc(sl.ax, sl.ay, portR, 0, Math.PI * 2);
      ctx.arc(sl.bx, sl.by, portR, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();

    this.renderCountryNames(state, viewBounds);
    this.renderFrontlinesAndOrders(state);
    this.renderMapBuildings(state, viewBounds);

    if (state.navalTracers.length > 0) {
      ctx.save();
      ctx.lineCap = 'round';
      for (const tr of state.navalTracers) {
        ctx.globalAlpha = Math.max(0.15, Math.min(1, tr.life / 0.18));
        ctx.strokeStyle = tr.color;
        ctx.lineWidth = 1.6 / Math.sqrt(state.cam.zoom);
        ctx.beginPath();
        ctx.moveTo(tr.ax, tr.ay);
        ctx.lineTo(tr.bx, tr.by);
        ctx.stroke();
      }
      ctx.restore();
    }

    if (state.nukeZones.length > 0) {
      ctx.save();
      const pulse = 0.5 + 0.5 * Math.sin(now * 0.008);
      for (const nz of state.nukeZones) {
        const alpha = Math.min(1, nz.life / Math.max(1, nz.maxLife)) * (0.18 + pulse * 0.10);
        ctx.fillStyle = `rgba(244, 63, 94, ${alpha.toFixed(3)})`;
        ctx.strokeStyle = `rgba(251, 146, 60, ${(alpha * 2.2).toFixed(3)})`;
        ctx.lineWidth = 1.4 / state.cam.zoom;
        ctx.setLineDash([4 / state.cam.zoom, 3 / state.cam.zoom]);
        ctx.beginPath();
        ctx.arc(nz.x, nz.y, nz.radius, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }
      ctx.restore();
    }

    if (state.activeMissiles.length > 0) {
      ctx.save();
      for (const m of state.activeMissiles) {
        const p = Math.min(1, m.progress);
        const dist = Math.hypot(m.tx - m.ax, m.ty - m.ay);
        const arcLift = Math.min(140, Math.max(24, dist * 0.26));
        const ctrlX = (m.ax + m.tx) * 0.5;
        const ctrlY = (m.ay + m.ty) * 0.5 - arcLift;
        const u = 1 - p;
        const mx = u * u * m.ax + 2 * u * p * ctrlX + p * p * m.tx;
        const my = u * u * m.ay + 2 * u * p * ctrlY + p * p * m.ty;

        ctx.strokeStyle = m.kind === 'nuke' ? 'rgba(244, 63, 94, 0.72)' : 'rgba(251, 146, 60, 0.72)';
        ctx.lineWidth = (m.kind === 'nuke' ? 2.2 : 1.5) / state.cam.zoom;
        ctx.setLineDash([4 / state.cam.zoom, 3 / state.cam.zoom]);
        ctx.beginPath();
        ctx.moveTo(m.ax, m.ay);
        ctx.quadraticCurveTo(ctrlX, ctrlY, mx, my);
        ctx.stroke();
        ctx.setLineDash([]);

        ctx.fillStyle = m.kind === 'nuke' ? '#fef08a' : '#fdba74';
        ctx.beginPath();
        ctx.arc(mx, my, (m.kind === 'nuke' ? 3.8 : 2.6) / Math.sqrt(state.cam.zoom), 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }

    if (state.blastFlashes.length > 0) {
      ctx.save();
      for (const bf of state.blastFlashes) {
        const t = 1 - Math.max(0, bf.life / Math.max(0.01, bf.maxLife));
        const curR = bf.maxR * (0.25 + 0.75 * t);
        const a = Math.max(0, 1 - t);
        ctx.fillStyle = bf.isNuke
          ? `rgba(254, 240, 138, ${(a * 0.55).toFixed(3)})`
          : `rgba(251, 146, 60, ${(a * 0.45).toFixed(3)})`;
        ctx.strokeStyle = bf.isNuke
          ? `rgba(244, 63, 94, ${(a * 0.9).toFixed(3)})`
          : `rgba(251, 191, 36, ${(a * 0.85).toFixed(3)})`;
        ctx.lineWidth = (bf.isNuke ? 2.5 : 1.5) / state.cam.zoom;
        ctx.beginPath();
        ctx.arc(bf.x, bf.y, curR, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }
      ctx.restore();
    }

    for (const n of state.nations) {
      if (!n.alive || n.totalOwnedTiles === 0) continue;
      const homeC = state.countries[n.id];
      const cityTier = homeC ? homeC.cities : 1;
      const r = Math.max(1.8, (2.4 + Math.min(2.0, cityTier * 0.25)) / Math.sqrt(state.cam.zoom));
      ctx.fillStyle = n.id === state.playerId ? '#d99b38' : !n.isAI ? '#34d399' : 'rgba(255,255,255,0.72)';
      ctx.strokeStyle = '#090e13';
      ctx.lineWidth = 0.85 / state.cam.zoom;
      ctx.beginPath();
      ctx.arc(n.capitalX, n.capitalY, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      if (cityTier >= 3 && state.cam.zoom > 0.9) {
        ctx.strokeStyle = n.id === state.playerId ? 'rgba(217,155,56,0.55)' : 'rgba(255,255,255,0.35)';
        ctx.lineWidth = 0.8 / state.cam.zoom;
        ctx.beginPath();
        ctx.arc(n.capitalX, n.capitalY, r + 2.2 / state.cam.zoom, 0, Math.PI * 2);
        ctx.stroke();
      }
    }

    ctx.restore();

    if (state.phase === 'PLAYING') {
      this.renderProvinceDots(state);
    }
    if (state.phase === 'PLAYING' || state.phase === 'GAME_OVER') {
      this.renderCompactDivisions(state);
    }

    if (state.pointer.isBoxSelect) {
      const x = Math.min(state.pointer.dragStartX, state.pointer.x);
      const y = Math.min(state.pointer.dragStartY, state.pointer.y);
      const w = Math.abs(state.pointer.x - state.pointer.dragStartX);
      const h = Math.abs(state.pointer.y - state.pointer.dragStartY);
      ctx.fillStyle = 'rgba(217, 155, 56, 0.14)';
      ctx.strokeStyle = '#d99b38';
      ctx.lineWidth = 1.5;
      ctx.fillRect(x, y, w, h);
      ctx.strokeRect(x, y, w, h);
    }

    if (state.frontlineDrawMode && state.frontlineDraft.length > 1) {
      ctx.save();
      ctx.strokeStyle = '#d99b38';
      ctx.lineWidth = 3;
      ctx.setLineDash([7, 5]);
      ctx.beginPath();
      for (let i = 0; i < state.frontlineDraft.length; i++) {
        const sp = this.worldToScreen(state, state.frontlineDraft[i].x, state.frontlineDraft[i].y);
        if (i === 0) ctx.moveTo(sp.x, sp.y);
        else ctx.lineTo(sp.x, sp.y);
      }
      ctx.stroke();
      ctx.restore();
    }

    if (state.phase === 'PLAYING' && !state.buildMode && !state.strikeMode) {
      this.renderAirRangeOverlay(state);
    }
    if (state.phase === 'PLAYING' && state.buildMode) {
      this.renderBuildingBlueprintPreview(state);
    }
    if (state.phase === 'PLAYING' && state.strikeMode) {
      this.renderStrikeTargetPreview(state);
    }
  }

  private renderProvinceDots(state: GameState): void {
    if (state.playerId < 0) return;
    const vw = window.innerWidth;
    const vh = window.innerHeight;

    const queueByProv = new Map<number, { count: number; pct: number }>();
    for (const o of state.trainingQueue) {
      if (o.nationId !== state.playerId) continue;
      const pct = Math.max(0, Math.min(1, o.prog / Math.max(0.1, o.total)));
      const prev = queueByProv.get(o.provId);
      if (!prev) {
        queueByProv.set(o.provId, { count: 1, pct });
      } else {
        prev.count++;
        if (pct > prev.pct) prev.pct = pct;
      }
    }

    const ctx = this.ctx;
    ctx.save();
    for (const prov of state.provinces) {
      if (prov.controller !== state.playerId || state.tileOwner[prov.hubTile] !== state.playerId) continue;
      const sp = this.worldToScreen(state, prov.x, prov.y);
      if (sp.x < -16 || sp.x > vw + 16 || sp.y < 30 || sp.y > vh + 16) continue;

      const isSelected = state.selectedProvinceId === prov.id;
      const isHovered = state.hoveredProvinceId === prov.id;
      const r = isSelected ? 5.6 : isHovered ? 5.2 : 4.2;

      if (prov.isCoastal) {
        ctx.strokeStyle = isSelected || isHovered ? 'rgba(56, 189, 248, 0.92)' : 'rgba(56, 189, 248, 0.55)';
        ctx.lineWidth = 1.25;
        ctx.beginPath();
        ctx.arc(sp.x, sp.y, r + 2.1, 0, Math.PI * 2);
        ctx.stroke();
      }

      const qInfo = queueByProv.get(prov.id);
      if (qInfo) {
        ctx.strokeStyle = '#fbbf24';
        ctx.lineWidth = 2.0;
        ctx.beginPath();
        ctx.arc(sp.x, sp.y, r + 3.4, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * Math.max(0.08, qInfo.pct));
        ctx.stroke();
      } else if (isSelected || isHovered) {
        ctx.strokeStyle = 'rgba(243, 210, 122, 0.72)';
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        ctx.arc(sp.x, sp.y, r + 3.8, 0, Math.PI * 2);
        ctx.stroke();
      }

      ctx.fillStyle = isSelected ? '#f3d27a' : isHovered ? '#fde68a' : '#e6edf3';
      ctx.strokeStyle = '#090e13';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.arc(sp.x, sp.y, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = isSelected ? '#090e13' : prov.isCoastal ? '#38bdf8' : '#d99b38';
      ctx.beginPath();
      ctx.arc(sp.x, sp.y, 1.5, 0, Math.PI * 2);
      ctx.fill();

      if (qInfo && qInfo.count > 0) {
        ctx.font = '700 8px "JetBrains Mono", monospace';
        ctx.fillStyle = '#fbbf24';
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.fillText(`+${qInfo.count}`, sp.x + r + 3, sp.y - r);
      }

      if (isHovered && !isSelected) {
        ctx.font = '600 10px "Plus Jakarta Sans", sans-serif';
        const label = prov.isCoastal ? `${prov.name} (Coastal · Troops & Fleet)` : `${prov.name} (Click to Spawn)`;
        const tw = ctx.measureText(label).width;
        const lx = Math.min(vw - tw - 12, Math.max(8, sp.x + 9));
        const ly = Math.max(46, sp.y - 10);
        ctx.fillStyle = 'rgba(13, 19, 26, 0.9)';
        ctx.beginPath();
        ctx.roundRect(lx, ly - 9, tw + 10, 18, 4);
        ctx.fill();
        ctx.fillStyle = '#f3d27a';
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.fillText(label, lx + 5, ly);
      }
    }
    ctx.restore();
  }

  private renderMapBuildings(state: GameState, viewBounds: ViewBounds): void {
    if (state.cam.zoom < 0.55) return;
    const s = Math.max(1.3, 2.3 / Math.pow(state.cam.zoom, 0.55));
    const lw = 0.65 / state.cam.zoom;
    const ctx = this.ctx;

    ctx.save();
    for (let i = 0; i < state.buildings.length; i++) {
      const b = state.buildings[i];
      if (b.x < viewBounds.minX || b.x > viewBounds.maxX || b.y < viewBounds.minY || b.y > viewBounds.maxY) continue;
      const ownerId = state.tileOwner[b.tileIdx];
      if (ownerId < 0) continue;
      if (ownerId !== state.playerId && state.cam.zoom < 0.95) continue;

      if (b.type === 'fort' && b.built && (ownerId === state.playerId || state.cam.zoom >= 1.05)) {
        ctx.save();
        ctx.strokeStyle = ownerId === state.playerId ? 'rgba(52, 211, 153, 0.36)' : 'rgba(200, 215, 228, 0.22)';
        ctx.fillStyle = ownerId === state.playerId ? 'rgba(52, 211, 153, 0.05)' : 'rgba(200, 215, 228, 0.03)';
        ctx.lineWidth = 0.85 / state.cam.zoom;
        ctx.setLineDash([2.8 / state.cam.zoom, 2.8 / state.cam.zoom]);
        ctx.beginPath();
        ctx.arc(b.x, b.y, FORT_RADIUS, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        ctx.restore();
      }

      ctx.save();
      if (!b.built) ctx.globalAlpha = 0.52;
      ctx.lineWidth = lw;
      ctx.strokeStyle = '#090e13';

      if (b.type === 'city') {
        ctx.fillStyle = '#f3d27a';
        ctx.fillRect(b.x - s * 0.95, b.y - s * 0.95, s * 1.9, s * 1.9);
        ctx.strokeRect(b.x - s * 0.95, b.y - s * 0.95, s * 1.9, s * 1.9);
      } else if (b.type === 'factory') {
        ctx.fillStyle = '#4ea8de';
        ctx.beginPath();
        ctx.moveTo(b.x - s, b.y + s * 0.85);
        ctx.lineTo(b.x - s, b.y - s * 0.3);
        ctx.lineTo(b.x - s * 0.1, b.y - s * 0.85);
        ctx.lineTo(b.x - s * 0.1, b.y - s * 0.25);
        ctx.lineTo(b.x + s, b.y - s * 0.85);
        ctx.lineTo(b.x + s, b.y + s * 0.85);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
      } else if (b.type === 'lab') {
        ctx.fillStyle = '#a78bfa';
        ctx.beginPath();
        ctx.moveTo(b.x, b.y - s * 1.05);
        ctx.lineTo(b.x + s, b.y);
        ctx.lineTo(b.x, b.y + s * 1.05);
        ctx.lineTo(b.x - s, b.y);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
      } else if (b.type === 'fort') {
        ctx.fillStyle = '#34d399';
        ctx.beginPath();
        for (let k = 0; k < 5; k++) {
          const ang = -Math.PI / 2 + (k * Math.PI * 2) / 5;
          const px = b.x + Math.cos(ang) * s * 1.15;
          const py = b.y + Math.sin(ang) * s * 1.15;
          if (k === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        }
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
      } else if (b.type === 'port') {
        ctx.fillStyle = '#38bdf8';
        ctx.beginPath();
        ctx.arc(b.x, b.y, s * 1.05, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        ctx.strokeStyle = '#090e13';
        ctx.lineWidth = lw * 1.1;
        ctx.beginPath();
        ctx.moveTo(b.x, b.y - s * 0.55);
        ctx.lineTo(b.x, b.y + s * 0.55);
        ctx.moveTo(b.x - s * 0.45, b.y - s * 0.2);
        ctx.lineTo(b.x + s * 0.45, b.y - s * 0.2);
        ctx.stroke();
      } else if (b.type === 'airbase') {
        ctx.fillStyle = '#fb923c';
        ctx.beginPath();
        ctx.moveTo(b.x, b.y - s * 1.15);
        ctx.lineTo(b.x + s * 1.1, b.y + s * 0.8);
        ctx.lineTo(b.x, b.y + s * 0.35);
        ctx.lineTo(b.x - s * 1.1, b.y + s * 0.8);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
      } else if (b.type === 'silo') {
        ctx.fillStyle = '#f43f5e';
        ctx.beginPath();
        ctx.moveTo(b.x, b.y - s * 1.2);
        ctx.lineTo(b.x + s * 1.05, b.y + s * 0.95);
        ctx.lineTo(b.x - s * 1.05, b.y + s * 0.95);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = '#fef08a';
        ctx.beginPath();
        ctx.arc(b.x, b.y + s * 0.25, s * 0.32, 0, Math.PI * 2);
        ctx.fill();
      }

      if (!b.built) {
        ctx.globalAlpha = 0.95;
        const pct = Math.max(0, Math.min(1, b.buildProg / Math.max(0.1, b.buildTime)));
        const bw = s * 2.4;
        const bh = Math.max(0.7, 1.3 / Math.pow(state.cam.zoom, 0.55));
        const bx = b.x - bw * 0.5;
        const by = b.y + s * 1.25;
        ctx.fillStyle = 'rgba(8, 12, 17, 0.9)';
        ctx.fillRect(bx, by, bw, bh);
        ctx.fillStyle = BUILDING_DEFS[b.type].color;
        ctx.fillRect(bx, by, bw * pct, bh);
      } else if (b.hp < b.maxHp) {
        const pct = Math.max(0, Math.min(1, b.hp / Math.max(1, b.maxHp)));
        const bw = s * 2.4;
        const bh = Math.max(0.7, 1.2 / Math.pow(state.cam.zoom, 0.55));
        const bx = b.x - bw * 0.5;
        const by = b.y + s * 1.25;
        ctx.fillStyle = 'rgba(8, 12, 17, 0.9)';
        ctx.fillRect(bx, by, bw, bh);
        ctx.fillStyle = pct > 0.45 ? '#fbbf24' : '#ef4444';
        ctx.fillRect(bx, by, bw * pct, bh);
      }
      ctx.restore();
    }
    ctx.restore();
  }

  private renderStrikeTargetPreview(state: GameState): void {
    const p = state.nations[state.playerId];
    if (!p) return;
    const b = getNationBonuses(p);
    const w = this.screenToWorld(state, state.pointer.x, state.pointer.y);
    const origin = findBestLaunchOrigin(state, p.id, w.x, w.y);
    const dist = origin ? Math.hypot(w.x - origin.x, w.y - origin.y) : Infinity;
    const inRange = dist <= b.missileRange;
    const isNuke = state.strikeMode === 'nuke';
    const blastR = (isNuke ? 58 * b.nukeRadiusMult : 28) * state.cam.zoom;
    const ctx = this.ctx;

    ctx.save();
    if (origin) {
      const osp = this.worldToScreen(state, origin.x, origin.y);
      ctx.strokeStyle = isNuke ? 'rgba(244, 63, 94, 0.40)' : 'rgba(251, 146, 60, 0.40)';
      ctx.lineWidth = 1.2;
      ctx.setLineDash([6, 5]);
      ctx.beginPath();
      ctx.arc(osp.x, osp.y, b.missileRange * state.cam.zoom, 0, Math.PI * 2);
      ctx.stroke();

      ctx.strokeStyle = inRange ? (isNuke ? 'rgba(244, 63, 94, 0.72)' : 'rgba(251, 146, 60, 0.72)') : 'rgba(220, 76, 76, 0.4)';
      ctx.beginPath();
      ctx.moveTo(osp.x, osp.y);
      ctx.lineTo(state.pointer.x, state.pointer.y);
      ctx.stroke();
    }
    ctx.setLineDash([]);
    ctx.fillStyle = inRange ? (isNuke ? 'rgba(244, 63, 94, 0.16)' : 'rgba(251, 146, 60, 0.16)') : 'rgba(220, 76, 76, 0.12)';
    ctx.strokeStyle = inRange ? (isNuke ? '#f43f5e' : '#fb923c') : '#dc4c4c';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.arc(state.pointer.x, state.pointer.y, blastR, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    const msg = inRange
      ? `Click to launch ${isNuke ? 'NUCLEAR WARHEAD' : 'Tactical Missile'} · Right-click/Esc cancel`
      : `Out of Silo range (${Math.round(dist)}/${Math.round(b.missileRange)})`;
    ctx.font = '600 11px "Plus Jakarta Sans", sans-serif';
    const tw = ctx.measureText(msg).width;
    const px = Math.min(window.innerWidth - tw - 18, Math.max(8, state.pointer.x + 12));
    const py = Math.max(46, state.pointer.y - 26);
    ctx.fillStyle = 'rgba(13, 19, 26, 0.92)';
    ctx.beginPath();
    ctx.roundRect(px, py, tw + 12, 20, 4);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = inRange ? '#fef08a' : '#f48c8c';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(msg, px + 6, py + 10);
    ctx.restore();
  }

  private renderAirRangeOverlay(state: GameState): void {
    if (state.playerId < 0 || state.selectedDivIds.size === 0) return;
    const p = state.nations[state.playerId];
    if (!p || !p.alive) return;

    const selectedAir: Division[] = [];
    let hasBomber = false;
    for (const d of state.divisions) {
      if (d.nationId === p.id && state.selectedDivIds.has(d.id) && isAirUnit(d)) {
        selectedAir.push(d);
        if (d.type === 'bomber') hasBomber = true;
      }
    }
    if (selectedAir.length === 0) return;

    const modeType = hasBomber ? 'bomber' : 'fighter';
    const range = getAirOperationalRange(p, modeType);
    const origins = getFriendlyAirOrigins(state, p.id);
    const ctx = this.ctx;

    ctx.save();
    for (let i = 0; i < origins.length; i++) {
      const o = origins[i];
      const sp = this.worldToScreen(state, o.x, o.y);
      const radPx = range * state.cam.zoom;

      ctx.fillStyle = hasBomber ? 'rgba(251, 113, 133, 0.045)' : 'rgba(251, 146, 60, 0.04)';
      ctx.strokeStyle = hasBomber ? 'rgba(251, 113, 133, 0.50)' : 'rgba(251, 146, 60, 0.46)';
      ctx.lineWidth = 1.35;
      ctx.setLineDash([7, 5]);
      ctx.beginPath();
      ctx.arc(sp.x, sp.y, radPx, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      if (i === 0 || o.isAirbase) {
        ctx.setLineDash([]);
        ctx.font = '600 10px "JetBrains Mono", monospace';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'bottom';
        ctx.fillStyle = hasBomber ? 'rgba(253, 164, 175, 0.88)' : 'rgba(253, 186, 116, 0.88)';
        ctx.fillText(
          `${hasBomber ? 'Bomber' : 'Fighter'} Range (${o.isAirbase ? 'Airbase' : 'Capital'})`,
          sp.x,
          sp.y - radPx - 4,
        );
      }
    }

    ctx.setLineDash([3, 3]);
    const effectR = (hasBomber ? 40 : 34) * state.cam.zoom;
    for (const a of selectedAir) {
      const cx = a.target ? a.target.x : a.x;
      const cy = a.target ? a.target.y : a.y;
      const sp = this.worldToScreen(state, cx, cy);
      ctx.strokeStyle = a.type === 'bomber' ? 'rgba(251, 113, 133, 0.45)' : 'rgba(251, 146, 60, 0.40)';
      ctx.lineWidth = 1.1;
      ctx.beginPath();
      ctx.arc(sp.x, sp.y, effectR, 0, Math.PI * 2);
      ctx.stroke();
    }

    if (!state.frontlineDrawMode && !state.pointer.down && !state.settings.mobileMode && state.pointer.x > 0 && state.pointer.y > 0) {
      const w = this.screenToWorld(state, state.pointer.x, state.pointer.y);
      const check = validateAirMoveTarget(state, p.id, modeType, w.x, w.y);
      ctx.setLineDash([]);
      ctx.fillStyle = check.ok ? 'rgba(46, 168, 115, 0.12)' : 'rgba(220, 76, 76, 0.12)';
      ctx.strokeStyle = check.ok ? 'rgba(52, 211, 153, 0.84)' : 'rgba(220, 76, 76, 0.84)';
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.arc(state.pointer.x, state.pointer.y, effectR, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      const tile = worldToTile(w.x, w.y);
      const isOcean = tile < 0 || state.tileCountry[tile] === -1;
      const owner = tile >= 0 ? state.tileOwner[tile] : -1;
      const tip = check.ok
        ? (hasBomber
          ? `Right-Click: Bomb ${owner >= 0 && state.nations[owner] ? state.nations[owner].name : 'Target'}`
          : 'Right-Click: Patrol Airspace')
        : (!isOcean && owner >= 0 && check.reason.startsWith('Restricted')
          ? `Restricted: ${state.nations[owner]?.name ?? 'Neutral'} (Need Ally/War)`
          : isOcean && hasBomber
            ? 'Bombers require Own, Allied, or War Land'
            : 'Outside Operational Air Range');

      ctx.font = '600 10.5px "Plus Jakarta Sans", sans-serif';
      const tw = ctx.measureText(tip).width;
      const px = Math.min(window.innerWidth - tw - 18, Math.max(8, state.pointer.x + 12));
      const py = Math.max(46, state.pointer.y - 24);
      ctx.fillStyle = 'rgba(13, 19, 26, 0.90)';
      ctx.strokeStyle = check.ok ? 'rgba(46, 168, 115, 0.65)' : 'rgba(220, 76, 76, 0.65)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.roundRect(px, py, tw + 12, 19, 4);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = check.ok ? '#a7f3d0' : '#fca5a5';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(tip, px + 6, py + 9.5);
    }

    ctx.restore();
  }

  private renderBuildingBlueprintPreview(state: GameState): void {
    if (!state.buildMode) return;
    const w = this.screenToWorld(state, state.pointer.x, state.pointer.y);
    const tileIdx = worldToTile(w.x, w.y);
    if (tileIdx < 0) return;

    const col = tileIdx % GRID_W;
    const row = Math.floor(tileIdx / GRID_W);
    const p0 = this.worldToScreen(state, col * TILE_SIZE, row * TILE_SIZE);
    const p1 = this.worldToScreen(state, (col + 1) * TILE_SIZE, (row + 1) * TILE_SIZE);
    const check = canPlaceBuilding(state, state.playerId, state.buildMode, tileIdx);
    const def = BUILDING_DEFS[state.buildMode];
    const ctx = this.ctx;

    ctx.save();
    if (state.buildMode === 'fort') {
      const centerScreen = this.worldToScreen(state, col * TILE_SIZE + 4, row * TILE_SIZE + 4);
      const radScreen = FORT_RADIUS * state.cam.zoom;
      ctx.fillStyle = check.ok ? 'rgba(52, 211, 153, 0.12)' : 'rgba(220, 76, 76, 0.08)';
      ctx.strokeStyle = check.ok ? 'rgba(52, 211, 153, 0.72)' : 'rgba(220, 76, 76, 0.55)';
      ctx.lineWidth = 1.4;
      ctx.setLineDash([5, 4]);
      ctx.beginPath();
      ctx.arc(centerScreen.x, centerScreen.y, radScreen, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.setLineDash([]);
    }

    ctx.fillStyle = check.ok ? 'rgba(46, 168, 115, 0.30)' : 'rgba(220, 76, 76, 0.30)';
    ctx.strokeStyle = check.ok ? def.color : '#dc4c4c';
    ctx.lineWidth = 2;
    const bw = Math.max(8, p1.x - p0.x);
    const bh = Math.max(8, p1.y - p0.y);
    ctx.fillRect(p0.x, p0.y, bw, bh);
    ctx.strokeRect(p0.x, p0.y, bw, bh);

    const label = check.ok && check.country ? `${check.country.name}: ${check.reason}` : check.reason;
    ctx.font = '600 11px "Plus Jakarta Sans", sans-serif';
    const tw = ctx.measureText(label).width;
    const px = Math.min(window.innerWidth - tw - 18, Math.max(8, state.pointer.x + 12));
    const py = Math.max(46, state.pointer.y - 26);

    ctx.fillStyle = 'rgba(13, 19, 26, 0.92)';
    ctx.strokeStyle = check.ok ? 'rgba(46, 168, 115, 0.7)' : 'rgba(220, 76, 76, 0.7)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.roundRect(px, py, tw + 12, 20, 4);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = check.ok ? '#e6edf3' : '#f48c8c';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, px + 6, py + 10);
    ctx.restore();
  }

  private renderCountryNames(state: GameState, viewBounds: ViewBounds): void {
    const ctx = this.ctx;
    ctx.save();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';
    ctx.strokeStyle = 'rgba(8, 12, 16, 0.88)';
    ctx.fillStyle = 'rgba(255, 255, 255, 0.78)';

    for (let i = 0; i < state.nations.length; i++) {
      const n = state.nations[i];
      if (!n.alive) continue;
      if (!n.labelCache) this.recomputeNationLabel(state, n.id);
      const lc = n.labelCache;
      if (!lc) continue;
      if (lc.fontSize * state.cam.zoom < 4.5) continue;
      if (lc.cx < viewBounds.minX - 180 || lc.cx > viewBounds.maxX + 180 || lc.cy < viewBounds.minY - 120 || lc.cy > viewBounds.maxY + 120) continue;

      ctx.save();
      ctx.translate(lc.cx, lc.cy);
      ctx.rotate(lc.angle);
      ctx.font = `700 ${lc.fontSize.toFixed(2)}px "Cinzel", Georgia, serif`;
      if ('letterSpacing' in ctx) {
        (ctx as unknown as { letterSpacing: string }).letterSpacing = `${lc.letterSpacing.toFixed(1)}px`;
      }
      ctx.lineWidth = Math.max(1.4, Math.min(3.2, lc.fontSize * 0.18));
      ctx.strokeText(lc.text, 0, 0);
      ctx.fillText(lc.text, 0, 0);
      ctx.restore();
    }
    ctx.restore();
  }

  private renderFrontlinesAndOrders(state: GameState): void {
    const ctx = this.ctx;
    for (const fl of state.frontlines) {
      if (fl.nationId !== state.playerId || fl.points.length < 2) continue;
      ctx.save();
      ctx.strokeStyle = '#f59e0b';
      ctx.lineWidth = 2.4 / state.cam.zoom;
      ctx.setLineDash([6 / state.cam.zoom, 4 / state.cam.zoom]);
      ctx.beginPath();
      for (let i = 0; i < fl.points.length; i++) {
        const p = fl.points[i];
        if (i === 0) ctx.moveTo(p.x, p.y);
        else ctx.lineTo(p.x, p.y);
      }
      ctx.stroke();

      ctx.setLineDash([]);
      ctx.fillStyle = '#f59e0b';
      const dotR = 2.2 / state.cam.zoom;
      for (const p of fl.points) {
        ctx.beginPath();
        ctx.arc(p.x, p.y, dotR, 0, Math.PI * 2);
        ctx.fill();
      }

      const mid = fl.points[Math.floor(fl.points.length / 2)];
      const arrowLen = 24 / Math.sqrt(state.cam.zoom);
      const ax = mid.x + fl.dirX * arrowLen;
      const ay = mid.y + fl.dirY * arrowLen;
      ctx.strokeStyle = '#fbbf24';
      ctx.lineWidth = 2.0 / state.cam.zoom;
      ctx.beginPath();
      ctx.moveTo(mid.x, mid.y);
      ctx.lineTo(ax, ay);
      ctx.stroke();

      const headLen = 6 / Math.sqrt(state.cam.zoom);
      const angle = Math.atan2(fl.dirY, fl.dirX);
      ctx.fillStyle = '#fbbf24';
      ctx.beginPath();
      ctx.moveTo(ax, ay);
      ctx.lineTo(ax - headLen * Math.cos(angle - 0.5), ay - headLen * Math.sin(angle - 0.5));
      ctx.lineTo(ax - headLen * Math.cos(angle + 0.5), ay - headLen * Math.sin(angle + 0.5));
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }

    for (const div of state.divisions) {
      if (div.nationId === state.playerId && state.selectedDivIds.has(div.id) && div.target) {
        ctx.save();
        ctx.strokeStyle = 'rgba(234, 176, 77, 0.72)';
        ctx.lineWidth = 1.4 / state.cam.zoom;
        ctx.setLineDash([4 / state.cam.zoom, 4 / state.cam.zoom]);
        ctx.beginPath();
        ctx.moveTo(div.x, div.y);
        ctx.lineTo(div.target.x, div.target.y);
        ctx.stroke();
        ctx.restore();
      }
    }
  }

  private isEnemySubDetected(state: GameState, subDiv: Division, playerDetectors: Division[], detR2: number): boolean {
    if (state.playerId < 0) return false;
    for (let i = 0; i < playerDetectors.length; i++) {
      const u = playerDetectors[i];
      const mult = u.type === 'warship' ? 1.35 : 0.75;
      if ((u.x - subDiv.x) ** 2 + (u.y - subDiv.y) ** 2 <= detR2 * mult) return true;
    }
    const subTile = worldToTile(subDiv.x, subDiv.y);
    if (subTile >= 0) {
      const r0 = Math.floor(subTile / GRID_W);
      const c0 = subTile % GRID_W;
      for (let dr = -2; dr <= 2; dr++) {
        const rr = r0 + dr;
        if (rr < 0 || rr >= GRID_H) continue;
        const rowBase = rr * GRID_W;
        for (let dc = -2; dc <= 2; dc++) {
          const cc = c0 + dc;
          if (cc >= 0 && cc < GRID_W && state.tileOwner[rowBase + cc] === state.playerId) return true;
        }
      }
    }
    return false;
  }

  private renderCompactDivisions(state: GameState): void {
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const playerNation = state.playerId >= 0 ? state.nations[state.playerId] : null;
    const detR2 = playerNation && playerNation.alive ? Math.pow(22 * getNationBonuses(playerNation).aswDetectMult, 2) : 0;
    const playerDetectors: Division[] = [];
    if (state.phase === 'PLAYING' && state.playerId >= 0) {
      for (let i = 0; i < state.divisions.length; i++) {
        const d = state.divisions[i];
        if (d.nationId === state.playerId && d.hp > 0) playerDetectors.push(d);
      }
    }

    const screenDivs: { div: Division; sx: number; sy: number; clustered: boolean }[] = [];
    for (let i = 0; i < state.divisions.length; i++) {
      const div = state.divisions[i];
      if (div.type === 'submarine' && div.nationId !== state.playerId && state.phase === 'PLAYING') {
        if (!this.isEnemySubDetected(state, div, playerDetectors, detR2)) continue;
      }
      const sp = this.worldToScreen(state, div.x, div.y);
      if (sp.x < -30 || sp.x > vw + 30 || sp.y < -30 || sp.y > vh + 30) continue;
      screenDivs.push({ div, sx: sp.x, sy: sp.y, clustered: false });
    }

    const scale = Math.max(0.95, Math.min(1.28, 0.82 + state.cam.zoom * 0.22));
    const cw = Math.round(14 * scale);
    const ch = Math.round(10 * scale);
    const clusterDist2 = Math.pow(cw * 0.48, 2);

    const clusters: typeof screenDivs[] = [];
    for (let i = 0; i < screenDivs.length; i++) {
      const a = screenDivs[i];
      if (a.clustered) continue;
      a.clustered = true;
      const group = [a];
      for (let j = i + 1; j < screenDivs.length; j++) {
        const b = screenDivs[j];
        if (b.clustered || b.div.nationId !== a.div.nationId) continue;
        if ((a.sx - b.sx) ** 2 + (a.sy - b.sy) ** 2 <= clusterDist2) {
          b.clustered = true;
          group.push(b);
        }
      }
      clusters.push(group);
    }

    const ctx = this.ctx;
    ctx.save();
    for (const group of clusters) {
      group.sort((p, q) => {
        const ps = state.selectedDivIds.has(p.div.id) ? 1 : 0;
        const qs = state.selectedDivIds.has(q.div.id) ? 1 : 0;
        if (ps !== qs) return qs - ps;
        const rank = (t: string) => (t === 'fighter' || t === 'bomber') ? 4 : t === 'warship' ? 3 : t === 'submarine' ? 2 : t === 'armor' ? 1 : 0;
        const pr = rank(p.div.type);
        const qr = rank(q.div.type);
        if (pr !== qr) return qr - pr;
        return q.div.hp - p.div.hp;
      });

      const rep = group[0];
      const div = rep.div;
      const nation = state.nations[div.nationId];
      if (!nation) continue;

      const x = Math.round(rep.sx - cw / 2);
      const y = Math.round(rep.sy - ch / 2);
      const isSelected = group.some(g => state.selectedDivIds.has(g.div.id));
      const anyEncircled = group.some(g => g.div.encircled && !isNavalUnit(g.div) && !isAirUnit(g.div) && !g.div.isEmbarked);
      const seaMode = isNavalUnit(div) || div.isEmbarked;
      const airMode = isAirUnit(div);

      if (group.length > 1) {
        ctx.fillStyle = '#0c1117';
        ctx.strokeStyle = 'rgba(255,255,255,0.28)';
        ctx.lineWidth = 1;
        ctx.fillRect(x + 2, y - 2, cw, ch);
        ctx.strokeRect(x + 2, y - 2, cw, ch);
      }

      if (airMode) {
        ctx.fillStyle = 'rgba(0,0,0,0.42)';
        ctx.fillRect(x + 2, y + 3, cw, ch);
        ctx.fillStyle = '#1d1512';
        ctx.fillRect(x, y, cw, ch);
        ctx.fillStyle = nation.color.brightHex;
        ctx.fillRect(x, y, 3, ch);
        ctx.strokeStyle = isSelected ? '#f59e0b' : div.type === 'bomber' ? '#fb7185' : '#fb923c';
        ctx.lineWidth = isSelected ? 1.6 : 1.05;
        ctx.strokeRect(x, y, cw, ch);

        ctx.fillStyle = div.type === 'bomber' ? '#fda4af' : '#fdba74';
        ctx.beginPath();
        if (div.type === 'fighter') {
          ctx.moveTo(x + cw * 0.62, y + 2);
          ctx.lineTo(x + cw - 2, y + ch - 3);
          ctx.lineTo(x + cw * 0.62, y + ch - 4.5);
          ctx.lineTo(x + 4, y + ch - 3);
        } else {
          ctx.moveTo(x + 4, y + ch * 0.45);
          ctx.lineTo(x + cw * 0.6, y + 2.2);
          ctx.lineTo(x + cw - 2, y + ch * 0.45);
          ctx.lineTo(x + cw * 0.6, y + ch - 3);
        }
        ctx.closePath();
        ctx.fill();
      } else if (div.type === 'warship') {
        ctx.fillStyle = '#0f1c2b';
        ctx.fillRect(x, y, cw, ch);
        ctx.fillStyle = nation.color.brightHex;
        ctx.fillRect(x, y, 3, ch);
        ctx.strokeStyle = isSelected ? '#f59e0b' : '#38bdf8';
        ctx.lineWidth = isSelected ? 1.6 : 1.05;
        ctx.strokeRect(x, y, cw, ch);

        ctx.fillStyle = '#7dd3fc';
        ctx.beginPath();
        ctx.moveTo(x + 4, y + ch - 4);
        ctx.lineTo(x + cw - 2, y + ch - 4);
        ctx.lineTo(x + cw - 3.5, y + ch - 6.5);
        ctx.lineTo(x + 5.5, y + ch - 6.5);
        ctx.closePath();
        ctx.fill();
        ctx.fillRect(x + cw * 0.45, y + 2, 3, ch - 6);
      } else if (div.type === 'submarine') {
        ctx.fillStyle = '#0c141d';
        ctx.fillRect(x, y, cw, ch);
        ctx.fillStyle = nation.color.brightHex;
        ctx.fillRect(x, y, 3, ch);
        ctx.strokeStyle = isSelected ? '#f59e0b' : 'rgba(56, 189, 248, 0.72)';
        ctx.lineWidth = isSelected ? 1.6 : 1;
        ctx.strokeRect(x, y, cw, ch);

        ctx.fillStyle = '#38bdf8';
        ctx.beginPath();
        ctx.ellipse(x + cw * 0.56, y + ch * 0.52, Math.max(3, cw * 0.3), 1.8, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillRect(x + cw * 0.52, y + 2, 2, 3);
      } else {
        ctx.fillStyle = div.isEmbarked ? '#122233' : '#151d26';
        ctx.fillRect(x, y, cw, ch);
        ctx.fillStyle = nation.color.brightHex;
        ctx.fillRect(x, y, 3, ch);
        ctx.strokeStyle = isSelected ? '#f59e0b' : anyEncircled ? '#dc4c4c' : div.isEmbarked ? '#38bdf8' : 'rgba(230, 237, 243, 0.55)';
        ctx.lineWidth = isSelected ? 1.6 : 1;
        ctx.strokeRect(x, y, cw, ch);

        if (div.isEmbarked) {
          ctx.fillStyle = 'rgba(56, 189, 248, 0.45)';
          ctx.fillRect(x + 3, y + ch - 4, cw - 4, 1.5);
        }

        ctx.strokeStyle = div.isEmbarked ? '#bae6fd' : '#e6edf3';
        ctx.lineWidth = 1.1;
        const sx0 = x + 4.5;
        const sy0 = y + 2;
        const sw = cw - 6;
        const sh = ch - (div.isEmbarked ? 6 : 5);

        ctx.beginPath();
        if (div.type === 'armor') {
          ctx.ellipse(sx0 + sw / 2, sy0 + sh / 2, Math.max(2.5, sw * 0.42), Math.max(1.8, sh * 0.42), 0, 0, Math.PI * 2);
        } else {
          ctx.moveTo(sx0, sy0);
          ctx.lineTo(sx0 + sw, sy0 + sh);
          ctx.moveTo(sx0 + sw, sy0);
          ctx.lineTo(sx0, sy0 + sh);
        }
        ctx.stroke();
      }

      const totalHp = group.reduce((s, g) => s + g.div.hp, 0);
      const totalMax = group.reduce((s, g) => s + g.div.maxHp, 0);
      const hpPct = Math.max(0, Math.min(1, totalHp / Math.max(1, totalMax)));
      ctx.fillStyle = 'rgba(0,0,0,0.6)';
      ctx.fillRect(x + 1, y + ch - 2, cw - 2, 1.5);
      ctx.fillStyle = seaMode && hpPct > 0.5 ? '#38bdf8' : hpPct > 0.5 ? '#2ea873' : hpPct > 0.25 ? '#d99b38' : '#dc4c4c';
      ctx.fillRect(x + 1, y + ch - 2, (cw - 2) * hpPct, 1.5);

      if (isSelected || div.nationId === state.playerId || state.cam.zoom > 1.05) {
        ctx.font = '600 8px "JetBrains Mono", monospace';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'top';
        const strText = group.length > 1 ? `${Math.round(totalHp)} (x${group.length})` : `${Math.round(div.hp)}`;
        ctx.fillStyle = 'rgba(8, 12, 17, 0.85)';
        ctx.fillText(strText, rep.sx + 0.6, y + ch + 2);
        ctx.fillStyle = isSelected ? '#f59e0b' : seaMode ? '#bae6fd' : '#d5dee8';
        ctx.fillText(strText, rep.sx, y + ch + 1.4);
      }

      if (anyEncircled) {
        ctx.fillStyle = '#dc4c4c';
        ctx.fillRect(rep.sx - 4, y - 9, 8, 8);
        ctx.fillStyle = '#ffffff';
        ctx.font = '700 7px "JetBrains Mono", monospace';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('!', rep.sx, y - 5);
      }
    }
    ctx.restore();
  }
}
