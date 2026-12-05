import {
  ClientWsMessage,
  GameCommand,
  RoomPhase,
  RoomPlayerInfo,
  RoomPublicSummary,
  SerializedDelta,
  SerializedSnapshot,
  ServerWsMessage,
} from '../shared/protocol.ts';

export interface MpState {
  connected: boolean;
  connecting: boolean;
  clientId: string | null;
  playerName: string;
  roomId: string | null;
  roomName: string;
  phase: RoomPhase | null;
  isHost: boolean;
  yourNationId: number;
  players: RoomPlayerInfo[];
  rooms: RoomPublicSummary[];
  speed: number;
  browsingMap: boolean;
  lastError: string | null;
}

export interface MpCallbacks {
  onStatusChange?: () => void;
  onRoomList?: (rooms: RoomPublicSummary[]) => void;
  onRoomState?: (msg: Extract<ServerWsMessage, { type: 'room_state' }>) => void;
  onSnapshot?: (snapshot: SerializedSnapshot) => void;
  onDelta?: (delta: SerializedDelta) => void;
  onNotify?: (text: string, sound?: string) => void;
  onGameOver?: (won: boolean, message: string) => void;
  onError?: (message: string) => void;
}

function loadSavedName(): string {
  try {
    const saved = localStorage.getItem('iron_frontline_callsign');
    if (saved && saved.trim()) return saved.trim().slice(0, 20);
  } catch {
    // ignore
  }
  return `Commander-${Math.floor(100 + Math.random() * 899)}`;
}

export class MultiplayerClient {
  public ws: WebSocket | null = null;
  public callbacks: MpCallbacks = {};
  public state: MpState = {
    connected: false,
    connecting: false,
    clientId: null,
    playerName: loadSavedName(),
    roomId: null,
    roomName: '',
    phase: null,
    isHost: false,
    yourNationId: -1,
    players: [],
    rooms: [],
    speed: 1,
    browsingMap: false,
    lastError: null,
  };

  private pendingConnectResolvers: Array<() => void> = [];

  public isInRoom(): boolean {
    return !!this.state.roomId;
  }

  public isOnlineMatch(): boolean {
    return !!this.state.roomId && (this.state.phase === 'PLAYING' || this.state.phase === 'GAME_OVER');
  }

  public setPlayerName(name: string): void {
    const cleaned = name.trim().slice(0, 20) || 'Commander';
    this.state.playerName = cleaned;
    try {
      localStorage.setItem('iron_frontline_callsign', cleaned);
    } catch {
      // ignore
    }
  }

  public connect(): Promise<void> {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      return Promise.resolve();
    }
    if (this.ws && this.ws.readyState === WebSocket.CONNECTING) {
      return new Promise((resolve) => {
        this.pendingConnectResolvers.push(resolve);
      });
    }

    this.state.connecting = true;
    this.state.lastError = null;
    this.callbacks.onStatusChange?.();

    const proto = window.location.protocol === 'https:' ? 'wss' : 'ws';
    const url = `${proto}://${window.location.host}/ws`;
    const ws = new WebSocket(url);
    this.ws = ws;

    return new Promise((resolve, reject) => {
      let settled = false;
      this.pendingConnectResolvers.push(() => {
        if (!settled) {
          settled = true;
          resolve();
        }
      });

      ws.onopen = () => {
        this.state.connected = true;
        this.state.connecting = false;
        const resolvers = this.pendingConnectResolvers.splice(0, this.pendingConnectResolvers.length);
        for (const r of resolvers) r();
        this.callbacks.onStatusChange?.();
      };

      ws.onmessage = (ev) => {
        try {
          const msg = JSON.parse(String(ev.data)) as ServerWsMessage;
          this.handleMessage(msg);
        } catch {
          // ignore malformed messages
        }
      };

      ws.onerror = () => {
        this.state.connecting = false;
        this.state.lastError = 'Unable to connect to multiplayer server.';
        this.callbacks.onStatusChange?.();
        if (!settled) {
          settled = true;
          reject(new Error('WebSocket connection failed'));
        }
      };

      ws.onclose = () => {
        const wasConnected = this.state.connected;
        this.state.connected = false;
        this.state.connecting = false;
        this.ws = null;
        if (this.state.roomId && wasConnected) {
          this.callbacks.onError?.('Disconnected from game server.');
        }
        this.callbacks.onStatusChange?.();
      };
    });
  }

  private handleMessage(msg: ServerWsMessage): void {
    switch (msg.type) {
      case 'welcome':
        this.state.clientId = msg.clientId;
        this.state.rooms = msg.rooms;
        this.callbacks.onRoomList?.(msg.rooms);
        this.callbacks.onStatusChange?.();
        break;
      case 'room_list':
        this.state.rooms = msg.rooms;
        this.callbacks.onRoomList?.(msg.rooms);
        this.callbacks.onStatusChange?.();
        break;
      case 'room_state':
        this.state.roomId = msg.roomId;
        this.state.roomName = msg.roomName;
        this.state.phase = msg.phase;
        this.state.players = msg.players;
        this.state.yourNationId = msg.yourNationId;
        this.state.isHost = msg.isHost;
        this.state.speed = msg.speed;
        this.callbacks.onRoomState?.(msg);
        this.callbacks.onStatusChange?.();
        break;
      case 'snapshot':
        this.callbacks.onSnapshot?.(msg.snapshot);
        break;
      case 'delta':
        this.callbacks.onDelta?.(msg.delta);
        break;
      case 'notify':
        this.callbacks.onNotify?.(msg.text, msg.sound);
        break;
      case 'game_over':
        this.callbacks.onGameOver?.(msg.won, msg.message);
        break;
      case 'error':
        this.state.lastError = msg.message;
        this.callbacks.onError?.(msg.message);
        this.callbacks.onStatusChange?.();
        break;
    }
  }

  public send(msg: ClientWsMessage): void {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    this.ws.send(JSON.stringify(msg));
  }

  public async refreshRooms(): Promise<void> {
    await this.connect();
    this.send({ type: 'list_rooms' });
  }

  public async createRoom(roomName?: string): Promise<void> {
    await this.connect();
    this.state.browsingMap = false;
    this.send({
      type: 'create_room',
      playerName: this.state.playerName,
      roomName: roomName?.trim() || undefined,
    });
  }

  public async joinRoom(roomId: string): Promise<void> {
    const code = roomId.trim().toUpperCase();
    if (!code) return;
    await this.connect();
    this.state.browsingMap = false;
    this.send({
      type: 'join_room',
      roomId: code,
      playerName: this.state.playerName,
    });
  }

  public leaveRoom(): void {
    if (this.state.roomId && this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.send({ type: 'leave_room' });
    }
    this.state.roomId = null;
    this.state.roomName = '';
    this.state.phase = null;
    this.state.isHost = false;
    this.state.yourNationId = -1;
    this.state.players = [];
    this.state.browsingMap = false;
    this.callbacks.onStatusChange?.();
  }

  public claimNation(nationId: number): void {
    this.send({ type: 'claim_nation', nationId });
  }

  public startMatch(): void {
    this.send({ type: 'start_match' });
  }

  public setSpeed(speed: number): void {
    this.send({ type: 'set_speed', speed });
  }

  public sendCommand(cmd: GameCommand): void {
    this.send({ type: 'cmd', cmd });
  }
}
