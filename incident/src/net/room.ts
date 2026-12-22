import { io, type Socket } from 'socket.io-client';
import { create } from 'zustand';
import { FRESHNESS, applyEvent, emptyIncident } from '@cockpit/protocol';
import type { Action, ActionAck, ActionData, ActionType, IncidentEvent, IncidentState, LatLng, LiveFrame, Position, Ref, Welcome } from '@cockpit/protocol';
import { store, uid } from './api';
import { bug } from './flags';

export type Phase = 'connecting' | 'in' | 'ended' | 'left' | 'closed';
export interface Pending extends Action {
  createdAt: number;
  error?: string;
  /** Only with the injected bug: shown as sent although it never was. */
  ghost?: boolean;
}
export type Tool =
  | { mode: 'none' }
  | { mode: 'point' | 'line' | 'area'; points: LatLng[]; editing?: string }
  | { mode: 'me' | 'look' | 'scene' };
export type Sheet =
  | { type: 'place'; at: LatLng }
  | { type: 'mark'; shape: 'point' | 'line' | 'area'; points: LatLng[]; editing?: string }
  | { type: 'request'; ref: Ref; kind: 'look' | 'follow' }
  | { type: 'person' | 'markinfo'; id: string }
  | { type: 'photo' | 'invite' | 'end' | 'leave' | 'handover' | 'help' }
  | { type: 'scene'; at: LatLng };
export type Tab = 'map' | 'talk' | 'drones' | 'people' | 'brief' | 'timeline';

export interface RoomState {
  phase: Phase;
  me: string;
  incidentId: string;
  invite: string;
  events: IncidentEvent[];
  incident: IncidentState;
  frame: LiveFrame | null;
  /** Device time when the last frame arrived. */
  frameAt: number;
  /** Server clock minus device clock. */
  skew: number;
  socketUp: boolean;
  /** Times the link dropped, for deciding when to save bandwidth. */
  drops: number[];
  outbox: Pending[];
  now: number;
  tool: Tool;
  sheet: Sheet | null;
  tab: Tab;
  droneId: string | null;
  focus: { at: LatLng; seq: number } | null;
  about: Ref | null;
  to: string;
  location: 'asking' | 'gps' | 'manual' | 'off';
  /** Short confirmation, shown for a moment. */
  toast: { text: string; seq: number } | null;
  set: (patch: Partial<RoomState>) => void;
}

const initial = {
  phase: 'connecting' as Phase,
  me: '',
  incidentId: '',
  invite: '',
  events: [] as IncidentEvent[],
  incident: emptyIncident(),
  frame: null,
  frameAt: 0,
  skew: 0,
  socketUp: false,
  drops: [] as number[],
  outbox: [] as Pending[],
  now: Date.now(),
  tool: { mode: 'none' } as Tool,
  sheet: null,
  tab: 'map' as Tab,
  droneId: null,
  focus: null,
  about: null,
  to: 'all',
  location: 'asking' as const,
  toast: null,
};

export const useRoom = create<RoomState>((set) => ({ ...initial, set }));

/** The viewer's own link is up only while frames keep arriving, whatever the socket believes. */
export const viewerUp = (s: RoomState): boolean => s.socketUp && Date.now() - s.frameAt < FRESHNESS.linkLostAfterMs;
export const serverNow = (s: RoomState): number => s.now + s.skew;

let socket: Socket | null = null;
let session = '';
let clock: ReturnType<typeof setInterval> | null = null;
let flushing = false;

const lastSeq = (): number => useRoom.getState().events.at(-1)?.seq ?? 0;

function takeEvents(events: IncidentEvent[], fresh: boolean): void {
  const s = useRoom.getState();
  let incident = fresh ? emptyIncident() : s.incident;
  const seen = fresh ? 0 : lastSeq();
  const added = events.filter((e) => e.seq > seen);
  if (!added.length && !fresh) return;
  for (const e of added) incident = applyEvent(incident, e);
  s.set({ incident, events: fresh ? added : [...s.events, ...added] });
}

function takeFrame(frame: LiveFrame): void {
  const s = useRoom.getState();
  const offset = frame.now - Date.now();
  if (bug('old-telemetry-live')) {
    for (const d of Object.values(frame.drones)) for (const a of Object.values(d.attrs)) a.at = a.rx = frame.now;
  }
  // The least-delayed frame gives the best estimate of the clock difference.
  s.set({ frame, frameAt: Date.now(), skew: s.frameAt === 0 ? offset : Math.max(s.skew, offset) });
}

function close(phase: Phase): void {
  const { incidentId } = useRoom.getState();
  leaveRoom();
  const mine = store.get(`session:${incidentId}`);
  // It opens nothing live any more, only their own private messages in the closed record.
  if (mine) store.set(`reader:${incidentId}`, mine);
  store.del(`session:${incidentId}`);
  store.del(`outbox:${incidentId}`);
  // Nothing of the incident stays on the device.
  useRoom.setState({ ...initial, incidentId, phase });
}

export function enterRoom(incidentId: string): boolean {
  const saved = store.get<{ session: string }>(`session:${incidentId}`);
  if (!saved) return false;
  leaveRoom();
  session = saved.session;
  useRoom.setState({ ...initial, incidentId, outbox: store.get<Pending[]>(`outbox:${incidentId}`) ?? [] });

  const s = io('/incident', {
    auth: (cb) => cb({ session, since: lastSeq() }),
    transports: ['websocket', 'polling'],
    tryAllTransports: true,
    reconnectionDelay: 500,
    reconnectionDelayMax: 3000,
    timeout: 6000,
  });
  socket = s;

  s.on('welcome', (w: Welcome) => {
    useRoom.setState({ me: w.me, invite: w.invite, phase: 'in', socketUp: true });
    takeEvents(w.events, !w.resumed);
    takeFrame(w.frame);
    if (mine && Date.now() - mine.at < 5000) s.emit('here', mine.p);
    confirmReceipt();
    void flush();
  });
  s.on('event', (e: IncidentEvent) => {
    takeEvents([e], false);
    confirmReceipt();
  });
  s.on('live', takeFrame);
  s.on('closed', ({ reason }: { reason: string }) => close(reason === 'left' ? 'left' : 'ended'));
  s.on('disconnect', (reason) => {
    const st = useRoom.getState();
    st.set({ socketUp: false, drops: [...st.drops, Date.now()].slice(-5) });
    // The client library does not retry after the server closes the connection; we do.
    if (reason === 'io server disconnect') setTimeout(() => socket === s && s.connect(), 800);
  });
  s.on('connect_error', (err) => {
    useRoom.setState({ socketUp: false });
    if (err.message === 'closed') return close('closed');
    if (!s.active) setTimeout(() => socket === s && !s.connected && s.connect(), 1500);
  });

  clock = setInterval(() => {
    const st = useRoom.getState();
    st.set({ now: Date.now() });
    // A half-open connection looks connected for a long time on mobile networks. Start over.
    if (s.connected && st.frameAt && Date.now() - st.frameAt > 2 * FRESHNESS.linkLostAfterMs) {
      st.set({ frameAt: Date.now() - FRESHNESS.linkLostAfterMs, socketUp: false });
      s.disconnect().connect();
    }
    if (st.outbox.some((p) => !p.error && !p.ghost)) void flush();
  }, 500);
  window.addEventListener('online', backOnline);
  return true;
}

/** The phone has signal again: do not sit out the pause between two tries. */
function backOnline(): void {
  if (socket && !socket.connected) socket.disconnect().connect();
}

export function leaveRoom(): void {
  window.removeEventListener('online', backOnline);
  if (clock) clearInterval(clock);
  clock = null;
  socket?.removeAllListeners();
  socket?.disconnect();
  socket = null;
}

/** Tell the sender their message reached this device. */
function confirmReceipt(): void {
  const { incident, me } = useRoom.getState();
  const ids = incident.messages.filter((m) => m.expected.includes(me) && !m.delivered[me] && !receipted.has(m.id)).map((m) => m.id);
  if (!ids.length || !socket?.connected) return;
  for (const id of ids) receipted.add(id);
  socket.timeout(5000).emit('act', { actionId: uid(), type: 'message.got', data: { ids } } satisfies Action<'message.got'>, (err: Error | null) => {
    if (err) for (const id of ids) receipted.delete(id);
  });
}
const receipted = new Set<string>();

function saveOutbox(outbox: Pending[]): void {
  const { incidentId, set } = useRoom.getState();
  set({ outbox });
  store.set(`outbox:${incidentId}`, outbox);
}

/**
 * Every action goes through the outbox. It is shown as waiting until the server
 * has recorded it, survives a reload, and is retried with the same id, so a lost
 * reply cannot make it happen twice.
 */
export function act<K extends ActionType>(type: K, data: ActionData[K]): void {
  const s = useRoom.getState();
  const ghost = type === 'message.send' && !viewerUp(s) && bug('sent-while-offline');
  saveOutbox([...s.outbox, { actionId: uid(), type, data, createdAt: Date.now(), ghost }]);
  if (!ghost) void flush();
}

export function dropPending(actionId: string): void {
  saveOutbox(useRoom.getState().outbox.filter((p) => p.actionId !== actionId));
}

/** Said only after the server has recorded it, so it is never a promise. */
const DONE: Partial<Record<ActionType, string>> = {
  'mark.add': 'On the shared map now',
  'mark.change': 'Moved on the shared map',
  'mark.remove': 'Removed from the shared map',
  'scene.set': 'Incident area updated',
  'request.make': 'Your request is in the drone team’s list',
  'message.ack': 'Your answer is recorded',
  'owner.handover': 'Handed over',
};
export const notify = (text: string): void => {
  const s = useRoom.getState();
  s.set({ toast: { text, seq: (s.toast?.seq ?? 0) + 1 } });
};

async function flush(): Promise<void> {
  if (flushing) return;
  flushing = true;
  try {
    for (;;) {
      const next = useRoom.getState().outbox.find((p) => !p.error && !p.ghost);
      const s = socket;
      if (!next || !s?.connected) return;
      let reply: ActionAck;
      try {
        // A connection that dropped will never answer. Stop waiting then, so the next one can send it again at once.
        let dropped = (): void => undefined;
        const gone = new Promise<never>((_, no) => s.once('disconnect', (dropped = () => no(new Error('dropped')))));
        const answer = s.timeout(5000).emitWithAck('act', { actionId: next.actionId, type: next.type, data: next.data }) as Promise<ActionAck>;
        reply = await Promise.race([answer, gone]).finally(() => s.off('disconnect', dropped));
      } catch {
        return; // No answer. It stays in the outbox and is tried again.
      }
      const { outbox } = useRoom.getState();
      if (reply.ok) {
        saveOutbox(outbox.filter((p) => p.actionId !== next.actionId));
        const done = DONE[next.type];
        if (done) notify(done);
      } else saveOutbox(outbox.map((p) => (p.actionId === next.actionId ? { ...p, error: reply.error ?? 'Not accepted' } : p)));
    }
  } finally {
    flushing = false;
  }
}

export const sessionHeader = (): Record<string, string> => ({ 'x-session': session });

// --- Where I am -------------------------------------------------------------

let locator: ReturnType<typeof setInterval> | null = null;
let manual: LatLng | null = null;

/** Newest position this device knows of itself, with the time. Kept, because the first one often comes before the connection. */
let mine: { p: Position; at: number } | null = null;
export const myPosition = (): Position | undefined => (mine && Date.now() - mine.at < 30_000 ? mine.p : undefined);

const send = (p: Position): void => {
  mine = { p, at: Date.now() };
  if (socket?.connected) socket.volatile.emit('here', p);
};

/**
 * Asks the device for a new fix every time instead of repeating the last one, so
 * a phone that loses GPS goes stale for others rather than standing still "live".
 */
export function startLocation(): void {
  stopLocation();
  const { set } = useRoom.getState();
  let busy = false;
  const tick = () => {
    if (manual) return send({ ...manual, manual: true });
    if (busy || !navigator.geolocation) return;
    busy = true;
    navigator.geolocation.getCurrentPosition(
      (p) => {
        busy = false;
        if (useRoom.getState().location !== 'gps') set({ location: 'gps' });
        send({ lat: p.coords.latitude, lng: p.coords.longitude, accuracy: p.coords.accuracy });
      },
      (e) => {
        busy = false;
        if (e.code === e.PERMISSION_DENIED) set({ location: 'off' });
      },
      { enableHighAccuracy: true, maximumAge: 1000, timeout: 8000 },
    );
  };
  if (!navigator.geolocation || !window.isSecureContext) set({ location: 'off' });
  tick();
  locator = setInterval(tick, 2000);
}
export function stopLocation(): void {
  if (locator) clearInterval(locator);
  locator = null;
  manual = null;
  mine = null;
}
export function placeMe(at: LatLng): void {
  manual = at;
  send({ ...at, manual: true });
  useRoom.getState().set({ location: 'manual', tool: { mode: 'none' } });
}

export const show = (at: LatLng): void => {
  const s = useRoom.getState();
  s.set({ focus: { at, seq: (s.focus?.seq ?? 0) + 1 }, tab: 'map', sheet: null });
};
