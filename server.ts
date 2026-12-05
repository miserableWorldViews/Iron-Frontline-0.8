import express from 'express';
import http from 'http';
import path from 'path';
import fs from 'fs';
import { createRequire } from 'module';
import { randomUUID } from 'crypto';
import { fileURLToPath } from 'url';
import { WebSocketServer, WebSocket } from 'ws';
import { createServer as createViteServer } from 'vite';
import * as topojson from 'topojson-client';
import {
  GameState,
  TOTAL_TILES,
} from './src/shared/gameData.ts';
import {
  buildBaseGeography,
  createInitialGameState,
} from './src/shared/mapGeometry.ts';
import {
  applyCommand,
  seedInitialNationSetup,
  stepSimulation,
} from './src/shared/gameCommands.ts';
import {
  ClientWsMessage,
  RoomPhase,
  RoomPlayerInfo,
  RoomPublicSummary,
  SerializedDelta,
  ServerWsMessage,
  serializeFullSnapshot,
  serializeNation,
} from './src/shared/protocol.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const require = createRequire(import.meta.url);

// Load world-atlas TopoJSON once at startup
const atlasPath = require.resolve('world-atlas/countries-110m.json');
const worldAtlas = JSON.parse(fs.readFileSync(atlasPath, 'utf-8'));
const geoFeatures = (topojson.feature(worldAtlas, worldAtlas.objects.countries) as any).features as any[];

interface ServerClient {
  id: string;
  ws: WebSocket;
  roomId: string | null;
}

interface RoomPlayer {
  clientId: string;
  name: string;
  nationId: number;
  isHost: boolean;
  connected: boolean;
  disconnectTimer: NodeJS.Timeout | null;
}

interface GameRoom {
  id: string;
  name: string;
  phase: RoomPhase;
  state: GameState;
  players: Map<string, RoomPlayer>;
  changedTiles: Map<number, number>;
  lastSupplied: Uint8Array;
  simInterval: NodeJS.Timeout | null;
  deltaInterval: NodeJS.Timeout | null;
  lastTickMs: number;
}

const clients = new Map<string, ServerClient>();
const rooms = new Map<string, GameRoom>();

function sendToClient(client: ServerClient | undefined, msg: ServerWsMessage): void {
  if (!client || client.ws.readyState !== WebSocket.OPEN) return;
  client.ws.send(JSON.stringify(msg));
}

function sendToNationInRoom(room: GameRoom, nationId: number, msg: ServerWsMessage): void {
  for (const p of room.players.values()) {
    if (p.connected && p.nationId === nationId) {
      sendToClient(clients.get(p.clientId), msg);
    }
  }
}

function broadcastRoom(room: GameRoom, msg: ServerWsMessage): void {
  const payload = JSON.stringify(msg);
  for (const p of room.players.values()) {
    if (!p.connected) continue;
    const c = clients.get(p.clientId);
    if (c && c.ws.readyState === WebSocket.OPEN) {
      c.ws.send(payload);
    }
  }
}

function getPublicRooms(): RoomPublicSummary[] {
  const list: RoomPublicSummary[] = [];
  for (const r of rooms.values()) {
    if (r.phase === 'GAME_OVER') continue;
    let hostName = 'Host';
    let connectedCount = 0;
    for (const p of r.players.values()) {
      if (p.isHost) hostName = p.name;
      if (p.connected) connectedCount++;
    }
    if (connectedCount === 0) continue;
    list.push({
      roomId: r.id,
      name: r.name,
      phase: r.phase,
      playerCount: connectedCount,
      maxPlayers: 18,
      speed: r.state.speed,
      hostName,
    });
  }
  return list;
}

function broadcastRoomListToLobbyClients(): void {
  const list = getPublicRooms();
  const payload = JSON.stringify({ type: 'room_list', rooms: list } satisfies ServerWsMessage);
  for (const c of clients.values()) {
    if (!c.roomId && c.ws.readyState === WebSocket.OPEN) {
      c.ws.send(payload);
    }
  }
}

function serializeRoomPlayers(room: GameRoom): RoomPlayerInfo[] {
  return Array.from(room.players.values()).map(p => ({
    clientId: p.clientId,
    name: p.name,
    nationId: p.nationId,
    isHost: p.isHost,
    connected: p.connected,
  }));
}

function broadcastRoomState(room: GameRoom): void {
  const players = serializeRoomPlayers(room);
  for (const p of room.players.values()) {
    if (!p.connected) continue;
    sendToClient(clients.get(p.clientId), {
      type: 'room_state',
      roomId: room.id,
      roomName: room.name,
      phase: room.phase,
      players,
      yourNationId: p.nationId,
      isHost: p.isHost,
      speed: room.state.speed,
    });
  }
}

function generateRoomCode(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  for (let attempt = 0; attempt < 25; attempt++) {
    let code = '';
    for (let i = 0; i < 5; i++) code += chars[Math.floor(Math.random() * chars.length)];
    if (!rooms.has(code)) return code;
  }
  return Math.random().toString(36).substring(2, 7).toUpperCase();
}

function createRoomGameState(room: GameRoom): GameState {
  const state = createInitialGameState(true);
  buildBaseGeography(state, geoFeatures, seedInitialNationSetup);
  state.phase = 'SELECT_COUNTRY';
  state.speed = 1;
  state.onSyncTile = (tileIdx: number, newOwnerId: number) => {
    room.changedTiles.set(tileIdx, newOwnerId);
  };
  state.onNotify = (nationId: number, text: string, sound?: string) => {
    if (nationId >= 0) {
      sendToNationInRoom(room, nationId, { type: 'notify', text, sound });
    }
  };
  state.onGameOverForNation = (nationId: number, won: boolean, message: string) => {
    if (won) {
      room.phase = 'GAME_OVER';
      room.state.phase = 'GAME_OVER';
      room.state.speed = 0;
      stopRoomLoops(room);
      for (const p of room.players.values()) {
        if (!p.connected) continue;
        sendToClient(clients.get(p.clientId), {
          type: 'game_over',
          won: p.nationId === nationId,
          message,
        });
      }
      broadcastRoomState(room);
    } else {
      sendToNationInRoom(room, nationId, { type: 'game_over', won: false, message });
    }
  };
  return state;
}

function stopRoomLoops(room: GameRoom): void {
  if (room.simInterval) {
    clearInterval(room.simInterval);
    room.simInterval = null;
  }
  if (room.deltaInterval) {
    clearInterval(room.deltaInterval);
    room.deltaInterval = null;
  }
}

function broadcastDelta(room: GameRoom): void {
  if (room.phase !== 'PLAYING') return;
  const st = room.state;

  const changedTiles = Array.from(room.changedTiles.entries());
  room.changedTiles.clear();

  const tileSuppliedChanged: [number, number][] = [];
  for (let i = 0; i < TOTAL_TILES; i++) {
    if (room.lastSupplied[i] !== st.tileSupplied[i]) {
      room.lastSupplied[i] = st.tileSupplied[i];
      tileSuppliedChanged.push([i, st.tileSupplied[i]]);
    }
  }

  const flashes = st.blastFlashes.splice(0, st.blastFlashes.length);
  const tracers = st.navalTracers.splice(0, st.navalTracers.length);

  const delta: SerializedDelta = {
    simTime: st.simTime,
    speed: st.speed,
    peaceEraAnnounced: st.peaceEraAnnounced,
    changedTiles,
    tileSuppliedChanged,
    nations: st.nations.map(serializeNation),
    countryControllers: st.countries.map(c => c.controller),
    provinceControllers: st.provinces.map(p => p.controller),
    divisions: st.divisions,
    nextDivId: st.nextDivId,
    trainingQueue: st.trainingQueue,
    nextTrainId: st.nextTrainId,
    frontlines: st.frontlines,
    buildings: st.buildings,
    wars: Array.from(st.wars),
    allies: Array.from(st.allies),
    justifications: Array.from(st.justifications.entries()).map(([key, j]) => ({ key, ...j })),
    activeMissiles: st.activeMissiles,
    nukeZones: st.nukeZones,
    blastFlashes: flashes,
    navalTracers: tracers,
  };

  broadcastRoom(room, { type: 'delta', delta });
}

function startRoomLoops(room: GameRoom): void {
  stopRoomLoops(room);
  room.lastTickMs = Date.now();
  room.simInterval = setInterval(() => {
    const now = Date.now();
    const dt = Math.min(0.1, (now - room.lastTickMs) / 1000);
    room.lastTickMs = now;
    if (room.phase === 'PLAYING' && room.state.speed > 0) {
      stepSimulation(room.state, dt);
    }
  }, 50);

  room.deltaInterval = setInterval(() => {
    broadcastDelta(room);
  }, 150);
}

function cleanupEmptyOrLeave(client: ServerClient, isDisconnect: boolean): void {
  if (!client.roomId) return;
  const room = rooms.get(client.roomId);
  client.roomId = null;
  if (!room) return;

  const player = room.players.get(client.id);
  if (!player) return;

  const releasePlayer = () => {
    room.players.delete(client.id);
    if (player.nationId >= 0 && room.state.nations[player.nationId]) {
      const n = room.state.nations[player.nationId];
      n.isAI = true;
      n.autoCapture = false;
      n.playerName = null;
    }
    if (player.isHost) {
      const nextHost = Array.from(room.players.values()).find(p => p.connected);
      if (nextHost) nextHost.isHost = true;
    }
    const anyConnected = Array.from(room.players.values()).some(p => p.connected);
    if (!anyConnected) {
      stopRoomLoops(room);
      for (const p of room.players.values()) {
        if (p.disconnectTimer) clearTimeout(p.disconnectTimer);
      }
      rooms.delete(room.id);
    } else {
      broadcastRoomState(room);
    }
    broadcastRoomListToLobbyClients();
  };

  if (!isDisconnect || room.phase === 'LOBBY') {
    if (player.disconnectTimer) clearTimeout(player.disconnectTimer);
    releasePlayer();
  } else {
    player.connected = false;
    player.disconnectTimer = setTimeout(releasePlayer, 10000);
    if (player.isHost) {
      player.isHost = false;
      const nextHost = Array.from(room.players.values()).find(p => p.connected);
      if (nextHost) nextHost.isHost = true;
    }
    broadcastRoomState(room);
    broadcastRoomListToLobbyClients();
  }
}

function handleClientMessage(client: ServerClient, raw: string): void {
  let msg: ClientWsMessage;
  try {
    msg = JSON.parse(raw);
  } catch {
    return;
  }
  if (!msg || typeof msg.type !== 'string') return;

  if (msg.type === 'list_rooms') {
    sendToClient(client, { type: 'room_list', rooms: getPublicRooms() });
    return;
  }

  if (msg.type === 'create_room') {
    cleanupEmptyOrLeave(client, false);
    const playerName = String(msg.playerName || 'Commander').trim().slice(0, 22) || 'Commander';
    const roomId = generateRoomCode();
    const roomName = String(msg.roomName || `${playerName}'s Front`).trim().slice(0, 28) || `${playerName}'s Front`;
    const room: GameRoom = {
      id: roomId,
      name: roomName,
      phase: 'LOBBY',
      state: null as any,
      players: new Map(),
      changedTiles: new Map(),
      lastSupplied: new Uint8Array(TOTAL_TILES),
      simInterval: null,
      deltaInterval: null,
      lastTickMs: Date.now(),
    };
    room.state = createRoomGameState(room);
    room.lastSupplied.set(room.state.tileSupplied);
    rooms.set(roomId, room);

    room.players.set(client.id, {
      clientId: client.id,
      name: playerName,
      nationId: -1,
      isHost: true,
      connected: true,
      disconnectTimer: null,
    });
    client.roomId = roomId;

    broadcastRoomState(room);
    sendToClient(client, { type: 'snapshot', snapshot: serializeFullSnapshot(room.state) });
    broadcastRoomListToLobbyClients();
    return;
  }

  if (msg.type === 'join_room') {
    cleanupEmptyOrLeave(client, false);
    const code = String(msg.roomId || '').trim().toUpperCase();
    const playerName = String(msg.playerName || 'Commander').trim().slice(0, 22) || 'Commander';
    const room = rooms.get(code);
    if (!room) {
      sendToClient(client, { type: 'error', message: `Room "${code}" not found.` });
      return;
    }
    if (room.phase === 'GAME_OVER') {
      sendToClient(client, { type: 'error', message: 'That match has already ended.' });
      return;
    }
    if (room.players.size >= 18) {
      sendToClient(client, { type: 'error', message: 'Room is full.' });
      return;
    }

    room.players.set(client.id, {
      clientId: client.id,
      name: playerName,
      nationId: -1,
      isHost: false,
      connected: true,
      disconnectTimer: null,
    });
    client.roomId = room.id;

    broadcastRoomState(room);
    sendToClient(client, { type: 'snapshot', snapshot: serializeFullSnapshot(room.state) });
    broadcastRoomListToLobbyClients();
    return;
  }

  if (msg.type === 'leave_room') {
    cleanupEmptyOrLeave(client, false);
    sendToClient(client, { type: 'room_list', rooms: getPublicRooms() });
    return;
  }

  const room = client.roomId ? rooms.get(client.roomId) : undefined;
  if (!room) return;
  const player = room.players.get(client.id);
  if (!player) return;

  if (msg.type === 'claim_nation') {
    const nid = Number(msg.nationId);
    const target = room.state.nations[nid];
    if (!target || !target.alive) {
      sendToClient(client, { type: 'error', message: 'Selected nation is not available.' });
      return;
    }
    for (const other of room.players.values()) {
      if (other.clientId !== player.clientId && other.nationId === nid) {
        sendToClient(client, { type: 'error', message: `${target.name} is already claimed by ${other.name}.` });
        return;
      }
    }
    if (player.nationId >= 0 && room.state.nations[player.nationId]) {
      const prev = room.state.nations[player.nationId];
      prev.isAI = true;
      prev.autoCapture = false;
      prev.playerName = null;
    }
    player.nationId = nid;
    target.isAI = false;
    target.playerName = player.name;
    broadcastRoomState(room);
    if (room.phase === 'LOBBY') {
      broadcastRoom(room, { type: 'snapshot', snapshot: serializeFullSnapshot(room.state) });
    }
    return;
  }

  if (msg.type === 'start_match') {
    if (!player.isHost) {
      sendToClient(client, { type: 'error', message: 'Only the host can start the match.' });
      return;
    }
    if (room.phase !== 'LOBBY') return;
    const claimedCount = Array.from(room.players.values()).filter(p => p.nationId >= 0).length;
    if (claimedCount === 0) {
      sendToClient(client, { type: 'error', message: 'Select a nation on the map before starting!' });
      return;
    }
    room.phase = 'PLAYING';
    room.state.phase = 'PLAYING';
    room.state.speed = 1;
    room.changedTiles.clear();
    room.lastSupplied.set(room.state.tileSupplied);
    startRoomLoops(room);
    broadcastRoomState(room);
    broadcastRoom(room, { type: 'snapshot', snapshot: serializeFullSnapshot(room.state) });
    broadcastRoomListToLobbyClients();
    return;
  }

  if (msg.type === 'set_speed') {
    if (!player.isHost) {
      sendToClient(client, { type: 'notify', text: 'Only the room host controls match speed.' });
      return;
    }
    const spd = Number(msg.speed);
    if (spd === 0 || spd === 1 || spd === 2 || spd === 4) {
      room.state.speed = spd;
      broadcastRoomState(room);
    }
    return;
  }

  if (msg.type === 'cmd') {
    if (room.phase !== 'PLAYING' || player.nationId < 0 || !msg.cmd || typeof msg.cmd.type !== 'string') return;
    applyCommand(room.state, player.nationId, msg.cmd);
  }
}

async function startServer() {
  const app = express();
  const server = http.createServer(app);
  const wss = new WebSocketServer({ server, path: '/ws' });

  wss.on('connection', (ws) => {
    const clientId = randomUUID();
    const client: ServerClient = { id: clientId, ws, roomId: null };
    clients.set(clientId, client);
    sendToClient(client, { type: 'welcome', clientId, rooms: getPublicRooms() });

    ws.on('message', (data) => {
      handleClientMessage(client, data.toString());
    });
    ws.on('close', () => {
      cleanupEmptyOrLeave(client, true);
      clients.delete(clientId);
    });
    ws.on('error', () => {
      cleanupEmptyOrLeave(client, true);
      clients.delete(clientId);
    });
  });

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, rooms: rooms.size, clients: clients.size });
  });

  if (process.env.NODE_ENV === 'production') {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  const PORT = Number(process.env.PORT) || 3000;
  server.listen(PORT, '0.0.0.0', () => {
    console.log(`Iron Frontline server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
