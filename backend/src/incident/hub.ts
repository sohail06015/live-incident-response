import { randomBytes, randomUUID } from 'node:crypto';
import { join } from 'node:path';
import type { Namespace, Server, Socket } from 'socket.io';
import {
  MARK_KINDS,
  ROLES,
  applyEvent,
  canSee,
  emptyIncident,
  freshness,
  inside,
  isSample,
  metres,
} from '@cockpit/protocol';
import type {
  Action,
  ActionAck,
  ActionData,
  ActionType,
  EventData,
  EventType,
  IncidentEvent,
  IncidentState,
  LatLng,
  LiveFrame,
  Position,
  Ref,
  Role,
  Sample,
  Welcome,
} from '@cockpit/protocol';
import { bug } from './lab.js';
import { IncidentLog, sha256 } from './log.js';
import type { TelemetryTap } from './telemetry-tap.js';

const SILENT_AFTER_MS = 15_000;
const STILL_RADIUS_M = 15;
const LOW_BATTERY = 25;
const SLOW_FANOUT_MS = 8000;
/** Roles for whom not moving is a warning sign. Someone at a desk is expected to sit still. */
const FIELD_ROLES: Role[] = ['Fire', 'Search team', 'Utility / hazmat'];

export class Refused extends Error {
  constructor(
    message: string,
    readonly status = 400,
  ) {
    super(message);
  }
}

const text = (v: unknown, max: number, what: string): string => {
  const s = typeof v === 'string' ? v.trim() : '';
  if (!s) throw new Refused(`${what} is required`);
  if (s.length > max) throw new Refused(`${what} is too long`);
  return s;
};
const optional = (v: unknown, max: number): string => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const point = (v: unknown): LatLng => {
  const p = v as LatLng | undefined;
  if (!p || !Number.isFinite(p.lat) || !Number.isFinite(p.lng) || Math.abs(p.lat) > 90 || Math.abs(p.lng) > 180) {
    throw new Refused('a valid position is required');
  }
  return { lat: p.lat, lng: p.lng };
};
const REF_KINDS = ['place', 'mark', 'person', 'drone'];
const ref = (v: unknown): Ref | undefined => {
  if (!v) return undefined;
  const r = v as Ref;
  if (!REF_KINDS.includes(r.kind)) throw new Refused('unknown reference');
  return { kind: r.kind, id: optional(r.id, 80) || undefined, label: text(r.label, 80, 'a place name'), at: r.at ? point(r.at) : undefined };
};

export interface HubOptions {
  dataDir: string;
  tap: TelemetryTap;
  refused: () => boolean;
  /** Closes video sessions opened through the incident. */
  dropVideo: (incidentId: string, droneId?: string) => void;
  stillAfterMs: number;
  /** 0: never. Otherwise an incident nobody is connected to ends by itself after this long. */
  closeEmptyAfterMs?: number;
}

export class Incident {
  state: IncidentState = emptyIncident();
  readonly sockets = new Map<string, Set<Socket>>();
  private emptySince = Date.now();
  readonly positions = new Map<string, Sample<Position>>();
  private readonly doneActions = new Set<string>();
  private readonly recorded = new Map<string, { p: LatLng; at: number }>();
  private readonly still = new Map<string, { p: LatLng; since: number }>();
  private readonly droneLink = new Map<string, { state: string; candidate: string; ticks: number }>();
  private readonly held: Array<{ socket: Socket; event: IncidentEvent }> = [];
  private lastFlush = Date.now();

  constructor(
    readonly log: IncidentLog,
    private readonly opts: HubOptions,
  ) {
    for (const e of log.events) {
      this.state = applyEvent(this.state, e);
      if (e.actionId) this.doneActions.add(e.actionId);
    }
  }

  get id(): string {
    return this.log.meta.id;
  }
  get active(): boolean {
    return this.state.status === 'active';
  }

  record<K extends EventType>(type: K, actor: string, data: EventData[K], extra: { audience?: string[]; actionId?: string } = {}): IncidentEvent {
    const e = this.log.append({ type, actor, data, ...extra } as never);
    this.state = applyEvent(this.state, e);
    if (e.actionId) this.doneActions.add(e.actionId);
    this.fanOut(e);
    return e;
  }

  private fanOut(e: IncidentEvent): void {
    if (isSample(e)) return;
    for (const [pid, sockets] of this.sockets) {
      if (!canSee(e, pid) && !(bug('private-to-all') && e.audience?.length)) continue;
      if (e.type === 'incident.ended' && bug('live-after-end') && pid !== this.state.ownerId) continue;
      for (const socket of sockets) {
        if (bug('slow-fanout') && pid !== e.actor) this.held.push({ socket, event: e });
        else socket.emit('event', e);
      }
    }
  }

  // --- People -------------------------------------------------------------

  join(input: { name?: unknown; org?: unknown; role?: unknown; joinKey?: unknown }): { session: string; participantId: string } {
    if (!this.active) throw new Refused('This incident has ended.', 410);
    const name = text(input.name, 60, 'your name');
    const org = optional(input.org, 60);
    const role = ROLES.includes(input.role as Role) ? (input.role as Role) : 'Other';
    const joinKey = text(input.joinKey, 80, 'a join key');

    let id = this.log.meta.joinKeys[joinKey];
    if (!id) {
      id = `p-${randomBytes(6).toString('hex')}`;
      this.log.meta.joinKeys[joinKey] = id;
      this.record('person.joined', id, { id, name, org, role });
    }
    const session = randomBytes(32).toString('base64url');
    this.log.meta.sessions[sha256(session)] = id;
    this.log.saveMeta();
    return { session, participantId: id };
  }

  attach(socket: Socket, pid: string, since: number): void {
    const known = since > 0 && since <= this.log.events.length;
    const missed = bug('reconnect-gap') && known ? [] : this.log.events.filter((e) => e.seq > (known ? since : 0) && canSee(e, pid) && !isSample(e));
    const welcome: Welcome = {
      now: Date.now(),
      me: pid,
      incidentId: this.id,
      invite: this.log.meta.invite,
      resumed: known,
      events: missed,
      frame: this.frame(),
    };
    socket.emit('welcome', welcome);
    let set = this.sockets.get(pid);
    if (!set) this.sockets.set(pid, (set = new Set()));
    set.add(socket);
    if (!this.state.people[pid].connected) this.record('person.connected', pid, { id: pid });

    socket.on('act', (a: Action, ack?: (r: ActionAck) => void) => {
      let reply: ActionAck;
      try {
        this.act(pid, a);
        reply = { ok: true };
      } catch (e) {
        if (!(e instanceof Refused)) console.error('[incident] action failed', e);
        reply = { ok: false, error: e instanceof Refused ? e.message : 'That did not work. Try again.' };
      }
      if (typeof ack === 'function') ack(reply);
    });
    socket.on('here', (m: { lat?: number; lng?: number; accuracy?: number; manual?: boolean }) => {
      try {
        this.moved(pid, { ...point(m), accuracy: Number.isFinite(m.accuracy) ? m.accuracy : undefined, manual: m.manual === true });
      } catch {
        /* a malformed position is not worth an answer */
      }
    });
    socket.on('disconnect', () => {
      set.delete(socket);
      if (set.size > 0) return;
      this.sockets.delete(pid);
      const p = this.state.people[pid];
      if (this.active && p?.connected) this.record('person.disconnected', pid, { id: pid });
    });
  }

  private moved(pid: string, v: Position): void {
    if (!this.active || this.state.people[pid]?.leftAt !== null) return;
    const now = Date.now();
    this.positions.set(pid, { v, at: now, rx: now });
    const s = this.still.get(pid);
    if (!s || metres(s.p, v) > STILL_RADIUS_M) this.still.set(pid, { p: v, since: now });
    if (this.worthRecording(`p:${pid}`, v, 5, 2000)) this.record('person.moved', pid, { id: pid, lat: v.lat, lng: v.lng });
  }

  private worthRecording(key: string, p: LatLng, minMetres: number, minMs: number): boolean {
    const last = this.recorded.get(key);
    const now = Date.now();
    if (last && (metres(last.p, p) < minMetres || now - last.at < minMs)) return false;
    this.recorded.set(key, { p, at: now });
    return true;
  }

  // --- Actions ------------------------------------------------------------

  act(pid: string, a: Action): void {
    if (!this.active) throw new Refused('This incident has ended.');
    if (typeof a?.actionId !== 'string' || a.actionId.length > 80) throw new Refused('invalid action');
    // Seen before: the reply was lost, not the action. Say yes again and change nothing.
    if (this.doneActions.has(a.actionId) && !bug('retry-duplicates')) return;
    const handler = this.handlers[a.type] as ((pid: string, d: never, actionId: string) => void) | undefined;
    if (!handler) throw new Refused('unknown action');
    handler(pid, (a.data ?? {}) as never, a.actionId);
  }

  private ownerOnly(pid: string): void {
    if (pid !== this.state.ownerId) throw new Refused('Only the incident owner can do that.', 403);
  }
  private present(): string[] {
    return Object.values(this.state.people)
      .filter((p) => p.leftAt === null)
      .map((p) => p.id);
  }
  private ownMark(pid: string, id: string) {
    const m = this.state.marks[id];
    if (!m) throw new Refused('That mark no longer exists.');
    if (m.by !== pid && pid !== this.state.ownerId) throw new Refused(`Only ${this.state.people[m.by]?.name ?? 'its author'} or the owner can change this.`);
    return m;
  }
  private points(v: unknown, shape: string): LatLng[] {
    const min = shape === 'area' ? 3 : shape === 'line' ? 2 : 1;
    if (!Array.isArray(v) || v.length < min || v.length > 200) throw new Refused(`a ${shape} needs at least ${min} point${min > 1 ? 's' : ''}`);
    return (shape === 'point' ? v.slice(0, 1) : v).map(point);
  }

  private readonly handlers: { [K in ActionType]: (pid: string, d: ActionData[K], actionId: string) => void } = {
    'message.send': (pid, d, actionId) => {
      const everyone = this.present().filter((p) => p !== pid);
      const to = d.to === 'all' ? 'all' : [...new Set((Array.isArray(d.to) ? d.to : []).filter((p) => everyone.includes(p)))];
      if (to !== 'all' && to.length === 0) throw new Refused('Nobody in that group is in the incident right now.');
      this.record(
        'message.sent',
        pid,
        {
          id: `m-${randomUUID()}`,
          to,
          toLabel: optional(d.toLabel, 80) || 'Everyone',
          text: text(d.text, 500, 'a message'),
          urgent: d.urgent === true,
          ref: ref(d.ref),
          expected: to === 'all' ? everyone : to,
        },
        { actionId, audience: to === 'all' ? undefined : [pid, ...to] },
      );
    },
    'message.got': (pid, d, actionId) => {
      const mine = this.state.messages.filter((m) => d.ids?.includes(m.id) && m.expected.includes(pid) && !m.delivered[pid]);
      const shared = mine.filter((m) => m.to === 'all');
      if (shared.length) this.record('message.delivered', pid, { ids: shared.map((m) => m.id) }, { actionId });
      for (const m of mine) {
        if (m.to !== 'all') this.record('message.delivered', pid, { ids: [m.id] }, { actionId, audience: [m.from, ...m.to] });
      }
    },
    'message.ack': (pid, d, actionId) => {
      const m = this.state.messages.find((x) => x.id === d.id);
      if (!m || !m.expected.includes(pid)) throw new Refused('That message was not sent to you.');
      if (m.acked[pid]) return;
      this.record('message.acked', pid, { id: m.id }, { actionId, audience: m.to === 'all' ? undefined : [m.from, ...m.to] });
    },
    'mark.add': (pid, d, actionId) => {
      if (!(d.kind in MARK_KINDS) || !['point', 'line', 'area'].includes(d.shape)) throw new Refused('unknown kind of mark');
      this.record(
        'mark.added',
        pid,
        { id: `k-${randomUUID()}`, kind: d.kind, shape: d.shape, points: this.points(d.points, d.shape), label: text(d.label, 60, 'a name') },
        { actionId },
      );
    },
    'mark.change': (pid, d, actionId) => {
      const m = this.ownMark(pid, d.id);
      this.record('mark.changed', pid, { id: m.id, points: this.points(d.points, m.shape), label: text(d.label, 60, 'a name') }, { actionId });
    },
    'mark.remove': (pid, d, actionId) => {
      this.record('mark.removed', pid, { id: this.ownMark(pid, d.id).id }, { actionId });
    },
    'scene.set': (pid, d, actionId) => {
      const radius = Math.min(5000, Math.max(10, Number(d.radius) || 100));
      this.record('scene.set', pid, { center: point(d.center), radius, note: optional(d.note, 120) }, { actionId });
    },
    'request.make': (pid, d, actionId) => {
      const about = ref(d.ref);
      if (!about?.at && about?.kind !== 'person') throw new Refused('Point out where the drone should look.');
      this.record(
        'request.made',
        pid,
        { id: `r-${randomUUID()}`, kind: d.kind === 'follow' ? 'follow' : 'look', text: text(d.text, 200, 'a request'), ref: about },
        { actionId },
      );
    },
    'request.update': (pid, d, actionId) => {
      const r = this.state.requests[d.id];
      if (!r) throw new Refused('That request no longer exists.');
      if (!['accepted', 'done', 'declined'].includes(d.status)) throw new Refused('unknown status');
      if (this.state.people[pid].role !== 'Drone team' && pid !== this.state.ownerId) throw new Refused('Only the drone team can answer this.', 403);
      if (r.status !== d.status) this.record('request.updated', pid, { id: r.id, status: d.status }, { actionId });
    },
    'owner.handover': (pid, d, actionId) => {
      this.ownerOnly(pid);
      if (!this.present().includes(d.to) || d.to === pid) throw new Refused('Choose someone who is in the incident.');
      this.record('owner.changed', pid, { from: pid, to: d.to }, { actionId });
    },
    'drone.add': (pid, d, actionId) => {
      this.ownerOnly(pid);
      this.addDrone(d.id, pid, actionId);
    },
    'drone.remove': (pid, d, actionId) => {
      this.ownerOnly(pid);
      if (!this.hasDrone(d.id)) return;
      this.record('drone.removed', pid, { id: d.id }, { actionId });
      this.opts.dropVideo(this.id, d.id);
    },
    leave: (pid) => {
      if (pid === this.state.ownerId) throw new Refused('Hand the incident over or end it before you leave.');
      this.record('person.left', pid, { id: pid });
      this.revoke(pid);
    },
    'incident.end': (pid, _d, actionId) => {
      this.ownerOnly(pid);
      this.end(pid, actionId);
    },
  };

  addDrone(id: string, by: string, actionId?: string): void {
    const info = this.opts.tap.devices.get(id);
    if (!info || info.type !== 'drone') throw new Refused('That drone is not available.');
    if (!this.hasDrone(id)) this.record('drone.added', by, { id, name: info.name }, { actionId });
  }

  hasDrone(id: string): boolean {
    const d = this.state.drones[id];
    return !!d && d.detachedAt === null;
  }

  private revoke(pid: string): void {
    const { sessions } = this.log.meta;
    const { readers = (this.log.meta.readers = {}) } = this.log.meta;
    for (const [hash, id] of Object.entries(sessions)) if (id === pid) readers[hash] = id;
    for (const [hash, id] of Object.entries(sessions)) if (id === pid) delete sessions[hash];
    this.log.saveMeta();
    this.positions.delete(pid);
    for (const s of [...(this.sockets.get(pid) ?? [])]) {
      s.emit('closed', { reason: 'left' });
      setTimeout(() => s.disconnect(true), 200);
    }
  }

  private end(by: string, actionId: string): void {
    this.record('incident.ended', by, {}, { actionId });
    const leaky = bug('live-after-end');
    this.log.meta.readers = { ...this.log.meta.readers, ...this.log.meta.sessions };
    if (!leaky) this.log.meta.sessions = {};
    this.log.saveMeta();
    for (const [pid, sockets] of [...this.sockets]) {
      if (leaky && pid !== by) continue;
      for (const s of [...sockets]) {
        s.emit('closed', { reason: 'ended' });
        // Let the acknowledgement and the last event out first.
        setTimeout(() => s.disconnect(true), 200);
      }
    }
    this.opts.dropVideo(this.id);
  }

  // --- Live ---------------------------------------------------------------

  frame(): LiveFrame {
    const { tap } = this.opts;
    const drones: LiveFrame['drones'] = {};
    for (const d of Object.values(this.state.drones)) {
      if (d.detachedAt !== null) continue;
      const attrs: Record<string, Sample> = {};
      for (const [name, s] of tap.attrs(d.id)) {
        // The raw stream address opens the operator's whole video server, so it stays here.
        attrs[name] = name === 'video' ? { ...s, v: { enabled: (s.v as { enabled?: boolean })?.enabled === true } } : s;
      }
      drones[d.id] = { exists: tap.exists(d.id), attrs };
    }
    const people: LiveFrame['people'] = {};
    for (const [pid, s] of this.positions) if (this.state.people[pid]?.leftAt === null) people[pid] = s;
    return { now: Date.now(), simUp: tap.simUp, drones, people };
  }

  tick(): void {
    const leaking = !this.active && bug('live-after-end');
    if (!this.active && !leaking) return;
    if (this.active) this.watch();
    if ([...this.sockets.values()].some((s) => s.size)) this.emptySince = Date.now();
    else if (this.active && this.opts.closeEmptyAfterMs && Date.now() - this.emptySince > this.opts.closeEmptyAfterMs) return this.end('system', randomUUID());
    const frame = this.frame();
    // Volatile: on a weak link an old frame is dropped, never queued ahead of messages.
    for (const set of this.sockets.values()) for (const s of set) s.volatile.emit('live', frame);
    if (this.held.length && Date.now() - this.lastFlush > SLOW_FANOUT_MS) {
      this.lastFlush = Date.now();
      for (const { socket, event } of this.held.splice(0)) socket.emit('event', event);
    }
  }

  private attention(key: string, on: boolean, level: 'warning' | 'critical', message: () => string, subject: { kind: 'person' | 'drone'; id: string }): void {
    const raised = key in this.state.attention;
    if (on && !raised) this.record('attention.raised', 'system', { key, level, text: message(), subject });
    else if (!on && raised) this.record('attention.cleared', 'system', { key });
  }

  /** What people should be told without having to look for it. */
  private watch(): void {
    const now = Date.now();
    const { tap, stillAfterMs } = this.opts;

    for (const p of Object.values(this.state.people)) {
      const subject = { kind: 'person' as const, id: p.id };
      const here = p.leftAt === null;
      const pos = this.positions.get(p.id);
      this.attention(`silent:${p.id}`, here && !p.connected && now - p.connectionAt > SILENT_AFTER_MS, 'warning', () => `${p.name} has gone silent. Check on them.`, subject);
      const s = this.still.get(p.id);
      const still = here && p.connected && FIELD_ROLES.includes(p.role) && !!s && now - s.since > stillAfterMs;
      this.attention(`still:${p.id}`, still, 'warning', () => `${p.name} has not moved for ${Math.round(stillAfterMs / 60000)} minutes.`, subject);
      const zone = here && p.connected && pos ? Object.values(this.state.marks).find((m) => m.kind === 'nogo' && m.shape === 'area' && inside(pos.v, m.points)) : undefined;
      this.attention(`nogo:${p.id}`, !!zone, 'critical', () => `${p.name} is inside the no-go area “${zone?.label}”.`, subject);
    }

    for (const d of Object.values(this.state.drones)) {
      const subject = { kind: 'drone' as const, id: d.id };
      const on = d.detachedAt === null;
      const attrs = tap.attrs(d.id);
      const battery = tap.get<{ percent?: number; remaining_flight_time?: number }>(d.id, 'battery');
      const pct = battery?.v.percent;
      const status = tap.get<{ flight_status?: string }>(d.id, 'flight_status')?.v.flight_status;
      if (on && status && status !== d.status) this.record('drone.status', 'system', { id: d.id, status });
      const flying = !!status && status !== 'standby';
      const left = battery?.v.remaining_flight_time;
      this.attention(
        `battery:${d.id}`,
        on && flying && typeof pct === 'number' && pct <= LOW_BATTERY,
        'critical',
        () => `${d.name} battery is at ${Math.round(pct ?? 0)}%. Its view will end${typeof left === 'number' ? ` in about ${Math.max(1, Math.round(left / 60))} min` : ' soon'}.`,
        subject,
      );
      this.attention(`landing:${d.id}`, on && status === 'landing', 'warning', () => `${d.name} is returning to its dock. Its view is about to end.`, subject);

      const newest = [...attrs.entries()].filter(([k]) => k !== 'video').map(([, s]) => s).sort((a, b) => b.rx - a.rx)[0];
      const link = freshness({ now, sample: newest, viewerUp: true, sourceUp: tap.simUp, exists: on && tap.exists(d.id) });
      const seen = this.droneLink.get(d.id) ?? { state: '', candidate: '', ticks: 0 };
      if (link !== seen.candidate) this.droneLink.set(d.id, { ...seen, candidate: link, ticks: 1 });
      else if (link !== seen.state && ++seen.ticks >= 2) {
        if (on && (seen.state || link !== 'live')) this.record('drone.link', 'system', { id: d.id, state: link });
        this.droneLink.set(d.id, { state: link, candidate: link, ticks: seen.ticks });
      }

      const gp = tap.get<{ position?: { latitude?: number; longitude?: number; height?: number } }>(d.id, 'global_position')?.v.position;
      if (on && gp && Number.isFinite(gp.latitude) && Number.isFinite(gp.longitude)) {
        const p = { lat: gp.latitude as number, lng: gp.longitude as number };
        const heading = tap.get<{ yaw?: number }>(d.id, 'attitude')?.v.yaw;
        if (this.worthRecording(`d:${d.id}`, p, 15, 2000)) this.record('drone.moved', 'system', { id: d.id, ...p, heading, height: gp.height });
      }
    }
  }
}

export class IncidentHub {
  readonly incidents = new Map<string, Incident>();
  private readonly ns: Namespace;
  private readonly timer: ReturnType<typeof setInterval>;

  constructor(
    io: Server,
    private readonly opts: HubOptions,
  ) {
    for (const log of IncidentLog.loadAll(join(opts.dataDir, 'incidents'))) {
      const inc = new Incident(log, opts);
      this.incidents.set(inc.id, inc);
      // Nobody is connected right after a restart; the record should say so.
      if (inc.active) for (const p of Object.values(inc.state.people)) if (p.connected) inc.record('person.disconnected', p.id, { id: p.id });
    }

    this.ns = io.of('/incident');
    this.ns.use((socket, next) => {
      if (opts.refused()) return next(new Error('unavailable'));
      const found = this.bySession(socket.handshake.auth?.session);
      if (!found) return next(new Error('closed'));
      socket.data = found;
      next();
    });
    this.ns.on('connection', (socket) => {
      const { incident, pid } = socket.data as { incident: Incident; pid: string };
      incident.attach(socket, pid, Number(socket.handshake.auth?.since) || 0);
    });

    opts.tap.onAlert = (deviceId, a) => {
      for (const inc of this.incidents.values()) {
        if (inc.active && inc.hasDrone(deviceId)) {
          inc.record('drone.alert', 'system', { id: deviceId, level: a.level ?? 'info', code: a.code ?? '', message: a.message ?? '' });
        }
      }
    };
    this.timer = setInterval(() => {
      for (const inc of this.incidents.values()) inc.tick();
    }, 1000);
    this.timer.unref();
  }

  close(): void {
    clearInterval(this.timer);
  }

  kick(): void {
    this.ns.disconnectSockets(true);
  }

  create(input: { name?: unknown; kind?: unknown; center?: unknown; radius?: unknown; ownerName?: unknown; ownerRole?: unknown; ownerOrg?: unknown; drones?: unknown; joinKey?: unknown }) {
    const name = text(input.name, 80, 'a name for the incident');
    const ownerName = text(input.ownerName, 60, 'your name');
    const center = point(input.center);
    const id = randomBytes(8).toString('hex');
    const log = new IncidentLog(join(this.opts.dataDir, 'incidents', id), {
      id,
      invite: randomBytes(16).toString('base64url'),
      sessions: {},
      joinKeys: {},
    });
    const inc = new Incident(log, this.opts);
    const ownerId = `p-${randomBytes(6).toString('hex')}`;
    const joinKey = optional(input.joinKey, 80) || randomUUID();
    log.meta.joinKeys[joinKey] = ownerId;
    inc.record('incident.started', ownerId, { id, name, kind: optional(input.kind, 40) || 'Incident', ownerId });
    inc.record('person.joined', ownerId, { id: ownerId, name: ownerName, org: optional(input.ownerOrg, 60), role: ROLES.includes(input.ownerRole as Role) ? (input.ownerRole as Role) : 'Drone team' });
    inc.record('scene.set', ownerId, { center, radius: Math.min(5000, Math.max(10, Number(input.radius) || 80)), note: '' });
    for (const d of Array.isArray(input.drones) ? input.drones : []) inc.addDrone(String(d), ownerId);
    this.incidents.set(id, inc);
    return { incidentId: id, invite: log.meta.invite, ...inc.join({ name: ownerName, joinKey }) };
  }

  bySession(session: unknown): { incident: Incident; pid: string } | null {
    if (typeof session !== 'string' || !session) return null;
    const hash = sha256(session);
    for (const incident of this.incidents.values()) {
      const pid = incident.log.meta.sessions[hash];
      if (pid && (incident.active || bug('live-after-end'))) return { incident, pid };
    }
    return null;
  }

  byInvite(invite: unknown): Incident | null {
    if (typeof invite !== 'string' || invite.length < 16) return null;
    for (const incident of this.incidents.values()) if (incident.log.meta.invite === invite) return incident;
    return null;
  }

  /** Simulator control and fault events belong in the record, but are noise to people responding. */
  simEvent(what: string, detail: string, deviceId?: string): void {
    for (const inc of this.incidents.values()) {
      if (inc.active && (!deviceId || inc.hasDrone(deviceId))) inc.record('sim.event', 'system', { what, detail }, { audience: [] });
    }
  }
}

