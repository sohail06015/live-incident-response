import type { Sample } from './freshness.js';

/** Live Incident Response: the shared vocabulary of the server, the app and the review page. */

export interface LatLng {
  lat: number;
  lng: number;
}

export const ROLES = [
  'Drone team',
  'Fire',
  'Police',
  'Medical',
  'Site staff',
  'Utility / hazmat',
  'Search team',
  'Management',
  'Other',
] as const;
export type Role = (typeof ROLES)[number];

export const MARK_KINDS = {
  hazard: 'Hazard',
  nogo: 'No-go',
  staging: 'Staging',
  person: 'Person found',
  search: 'Search section',
  place: 'Place',
} as const;
export type MarkKind = keyof typeof MARK_KINDS;
export type Shape = 'point' | 'line' | 'area';

export interface Mark {
  id: string;
  kind: MarkKind;
  shape: Shape;
  points: LatLng[];
  label: string;
  by: string;
  at: number;
  version: number;
  changedBy?: string;
  changedAt?: number;
}

/** What a message, request or photo is about. The label and position are frozen in, so it reads on its own later. */
export interface Ref {
  kind: 'place' | 'mark' | 'person' | 'drone';
  id?: string;
  label: string;
  at?: LatLng;
}

export interface Message {
  id: string;
  from: string;
  /** Participant ids, or 'all'. */
  to: 'all' | string[];
  /** How the audience was chosen: "Everyone", "Fire", "Near Tank 3", "Priya". */
  toLabel: string;
  text: string;
  urgent: boolean;
  ref?: Ref;
  at: number;
  /** Everyone who was in the incident and addressed when it was sent. */
  expected: string[];
  delivered: Record<string, number>;
  acked: Record<string, number>;
}

export interface Photo {
  id: string;
  from: string;
  caption: string;
  thumb: string;
  where?: LatLng;
  at: number;
}

export type RequestStatus = 'open' | 'accepted' | 'done' | 'declined';
export interface DroneRequest {
  id: string;
  from: string;
  kind: 'look' | 'follow';
  text: string;
  ref: Ref;
  at: number;
  status: RequestStatus;
  handledBy?: string;
  handledAt?: number;
}

export interface Person {
  id: string;
  name: string;
  org: string;
  role: Role;
  joinedAt: number;
  leftAt: number | null;
  connected: boolean;
  connectionAt: number;
  last?: LatLng & { at: number };
}

export interface IncidentDrone {
  id: string;
  name: string;
  attachedAt: number;
  detachedAt: number | null;
  status?: string;
  last?: LatLng & { at: number; heading?: number; height?: number };
}

export interface Scene {
  center: LatLng;
  radius: number;
  note: string;
  by: string;
  at: number;
}

export interface Attention {
  key: string;
  level: 'warning' | 'critical';
  text: string;
  subject?: { kind: 'person' | 'drone'; id: string };
  at: number;
}

export interface IncidentState {
  id: string;
  name: string;
  kind: string;
  status: 'active' | 'ended';
  startedAt: number;
  endedAt: number | null;
  ownerId: string;
  scene: Scene | null;
  people: Record<string, Person>;
  drones: Record<string, IncidentDrone>;
  marks: Record<string, Mark>;
  messages: Message[];
  photos: Photo[];
  requests: Record<string, DroneRequest>;
  attention: Record<string, Attention>;
  /** Names of what was removed or resolved, so that the record can still say what it was. */
  gone: Record<string, string>;
}

/** Everything that can happen, and what each event carries. */
export interface EventData {
  'incident.started': { id: string; name: string; kind: string; ownerId: string };
  'incident.ended': Record<string, never>;
  'scene.set': { center: LatLng; radius: number; note: string };
  'person.joined': { id: string; name: string; org: string; role: Role };
  'person.left': { id: string };
  'person.connected': { id: string };
  'person.disconnected': { id: string };
  'person.moved': { id: string; lat: number; lng: number };
  'owner.changed': { from: string; to: string };
  'drone.added': { id: string; name: string };
  'drone.removed': { id: string };
  'drone.status': { id: string; status: string };
  'drone.moved': { id: string; lat: number; lng: number; heading?: number; height?: number };
  'drone.link': { id: string; state: string };
  'drone.alert': { id: string; level: string; code: string; message: string };
  'message.sent': { id: string; to: 'all' | string[]; toLabel: string; text: string; urgent: boolean; ref?: Ref; expected: string[] };
  'message.delivered': { ids: string[] };
  'message.acked': { id: string };
  'mark.added': { id: string; kind: MarkKind; shape: Shape; points: LatLng[]; label: string };
  'mark.changed': { id: string; points: LatLng[]; label: string };
  'mark.removed': { id: string };
  'photo.shared': { id: string; caption: string; thumb: string; where?: LatLng };
  'request.made': { id: string; kind: 'look' | 'follow'; text: string; ref: Ref };
  'request.updated': { id: string; status: RequestStatus };
  'attention.raised': { key: string; level: 'warning' | 'critical'; text: string; subject?: { kind: 'person' | 'drone'; id: string } };
  'attention.cleared': { key: string };
  'sim.event': { what: string; detail: string };
}
export type EventType = keyof EventData;

export type IncidentEvent = {
  [K in EventType]: {
    seq: number;
    at: number;
    type: K;
    /** Participant id, or 'system'. */
    actor: string;
    data: EventData[K];
    /** Present on private events: only these participants may see it while the incident is live. */
    audience?: string[];
    /** The client action that caused it; makes retries harmless. */
    actionId?: string;
    prev: string;
    hash: string;
  };
}[EventType];

/** What participants can ask for. The server validates, attributes, timestamps and records. */
export interface ActionData {
  'message.send': { to: 'all' | string[]; toLabel: string; text: string; urgent: boolean; ref?: Ref };
  'message.got': { ids: string[] };
  'message.ack': { id: string };
  'mark.add': { kind: MarkKind; shape: Shape; points: LatLng[]; label: string };
  'mark.change': { id: string; points: LatLng[]; label: string };
  'mark.remove': { id: string };
  'scene.set': { center: LatLng; radius: number; note: string };
  'request.make': { kind: 'look' | 'follow'; text: string; ref: Ref };
  'request.update': { id: string; status: RequestStatus };
  'owner.handover': { to: string };
  'drone.add': { id: string };
  'drone.remove': { id: string };
  leave: Record<string, never>;
  'incident.end': Record<string, never>;
}
export type ActionType = keyof ActionData;
export interface Action<K extends ActionType = ActionType> {
  actionId: string;
  type: K;
  data: ActionData[K];
}
export interface ActionAck {
  ok: boolean;
  error?: string;
}

/** `manual`: placed by hand on the map, not measured. */
export type Position = LatLng & { accuracy?: number; manual?: boolean };

/** Sent to every participant once a second. Droppable: the next one replaces it. */
export interface LiveFrame {
  now: number;
  simUp: boolean;
  /** Per drone, per telemetry attribute, whatever the drone reports. */
  drones: Record<string, { exists: boolean; attrs: Record<string, Sample> }>;
  people: Record<string, Sample<Position>>;
}

export interface Welcome {
  now: number;
  me: string;
  incidentId: string;
  invite: string;
  /** True when `events` continues from the `since` the client sent. */
  resumed: boolean;
  events: IncidentEvent[];
  frame: LiveFrame;
}

const EMPTY: IncidentState = {
  id: '',
  name: '',
  kind: '',
  status: 'active',
  startedAt: 0,
  endedAt: null,
  ownerId: '',
  scene: null,
  people: {},
  drones: {},
  marks: {},
  messages: [],
  photos: [],
  requests: {},
  attention: {},
  gone: {},
};
export const emptyIncident = (): IncidentState => structuredClone(EMPTY);

const without = <T>(rec: Record<string, T>, key: string): Record<string, T> => {
  const { [key]: _gone, ...rest } = rec;
  return rest;
};

/**
 * The only place incident state is computed. The server, every participant, a
 * late joiner and the reviewer's replay all fold the same events through it, so
 * they cannot disagree about what an event means.
 */
export function applyEvent(s: IncidentState, e: IncidentEvent): IncidentState {
  const person = (id: string, patch: Partial<Person>): IncidentState =>
    s.people[id] ? { ...s, people: { ...s.people, [id]: { ...s.people[id], ...patch } } } : s;
  const drone = (id: string, patch: Partial<IncidentDrone>): IncidentState =>
    s.drones[id] ? { ...s, drones: { ...s.drones, [id]: { ...s.drones[id], ...patch } } } : s;
  const receipt = (ids: string[], field: 'delivered' | 'acked'): IncidentState => ({
    ...s,
    messages: s.messages.map((m) => (ids.includes(m.id) && !m[field][e.actor] ? { ...m, [field]: { ...m[field], [e.actor]: e.at } } : m)),
  });

  switch (e.type) {
    case 'incident.started':
      return { ...s, id: e.data.id, name: e.data.name, kind: e.data.kind, ownerId: e.data.ownerId, startedAt: e.at };
    case 'incident.ended':
      return { ...s, status: 'ended', endedAt: e.at };
    case 'scene.set':
      return { ...s, scene: { ...e.data, by: e.actor, at: e.at } };
    case 'person.joined':
      return {
        ...s,
        people: { ...s.people, [e.data.id]: { ...e.data, joinedAt: e.at, leftAt: null, connected: false, connectionAt: e.at } },
      };
    case 'person.left':
      return person(e.data.id, { leftAt: e.at, connected: false, connectionAt: e.at });
    case 'person.connected':
      return person(e.data.id, { connected: true, connectionAt: e.at, leftAt: null });
    case 'person.disconnected':
      return person(e.data.id, { connected: false, connectionAt: e.at });
    case 'person.moved':
      return person(e.data.id, { last: { lat: e.data.lat, lng: e.data.lng, at: e.at } });
    case 'owner.changed':
      return { ...s, ownerId: e.data.to };
    case 'drone.added':
      return { ...s, drones: { ...s.drones, [e.data.id]: { ...s.drones[e.data.id], ...e.data, attachedAt: e.at, detachedAt: null } } };
    case 'drone.removed':
      return drone(e.data.id, { detachedAt: e.at });
    case 'drone.status':
      return drone(e.data.id, { status: e.data.status });
    case 'drone.moved':
      return drone(e.data.id, { last: { ...e.data, at: e.at } });
    case 'message.sent':
      return { ...s, messages: [...s.messages, { ...e.data, from: e.actor, at: e.at, delivered: {}, acked: {} }] };
    case 'message.delivered':
      return receipt(e.data.ids, 'delivered');
    case 'message.acked':
      return receipt([e.data.id], 'acked');
    case 'mark.added':
      return { ...s, marks: { ...s.marks, [e.data.id]: { ...e.data, by: e.actor, at: e.at, version: 1 } } };
    case 'mark.changed': {
      const m = s.marks[e.data.id];
      if (!m) return s;
      return {
        ...s,
        marks: { ...s.marks, [m.id]: { ...m, points: e.data.points, label: e.data.label, version: m.version + 1, changedBy: e.actor, changedAt: e.at } },
      };
    }
    case 'mark.removed':
      return { ...s, marks: without(s.marks, e.data.id), gone: { ...s.gone, [e.data.id]: s.marks[e.data.id]?.label ?? '' } };
    case 'photo.shared':
      return { ...s, photos: [...s.photos, { ...e.data, from: e.actor, at: e.at }] };
    case 'request.made':
      return { ...s, requests: { ...s.requests, [e.data.id]: { ...e.data, from: e.actor, at: e.at, status: 'open' } } };
    case 'request.updated': {
      const r = s.requests[e.data.id];
      return r ? { ...s, requests: { ...s.requests, [r.id]: { ...r, status: e.data.status, handledBy: e.actor, handledAt: e.at } } } : s;
    }
    case 'attention.raised':
      return { ...s, attention: { ...s.attention, [e.data.key]: { ...e.data, at: e.at } } };
    case 'attention.cleared':
      return { ...s, attention: without(s.attention, e.data.key), gone: { ...s.gone, [e.data.key]: s.attention[e.data.key]?.text ?? '' } };
    default:
      return s;
  }
}

export const replay = (events: IncidentEvent[], until = Infinity): IncidentState => {
  let s = emptyIncident();
  for (const e of events) {
    if (e.at > until) break;
    s = applyEvent(s, e);
  }
  return s;
};

export const canSee = (e: IncidentEvent, participantId: string): boolean => !e.audience || e.audience.includes(participantId);

/** High-rate position samples: kept for the review, not sent to people joining live. */
export const isSample = (e: IncidentEvent): boolean => e.type === 'person.moved' || e.type === 'drone.moved';

const REQUEST_VERB: Record<RequestStatus, string> = { open: 'reopened', accepted: 'accepted', done: 'completed', declined: 'declined' };

/** One plain sentence per event, for the timeline, the review and the report. `s` is any state that knows the names. */
export function describe(e: IncidentEvent, s: IncidentState): string {
  const who = (id: string) => (id === 'system' ? 'System' : (s.people[id]?.name ?? 'Someone'));
  const drone = (id: string) => s.drones[id]?.name ?? id;
  const actor = who(e.actor);
  const msg = (id: string) => s.messages.find((m) => m.id === id);
  const quote = (id: string) => {
    const m = msg(id);
    return m ? `“${m.text}” from ${who(m.from)}` : 'a message';
  };
  switch (e.type) {
    case 'incident.started':
      return `${actor} started the incident “${e.data.name}”`;
    case 'incident.ended':
      return `${actor} ended the incident`;
    case 'scene.set':
      return `${actor} set the incident area to ${Math.round(e.data.radius)} m${e.data.note ? `: ${e.data.note}` : ''}`;
    case 'person.joined':
      return `${e.data.name} joined (${[e.data.role, e.data.org].filter(Boolean).join(', ')})`;
    case 'person.left':
      return `${who(e.data.id)} left`;
    case 'person.connected':
      return `${who(e.data.id)} connected`;
    case 'person.disconnected':
      return `${who(e.data.id)} lost connection`;
    case 'person.moved':
      return `${who(e.data.id)} moved to ${coord(e.data)}`;
    case 'owner.changed':
      return `${who(e.data.from)} handed the incident over to ${who(e.data.to)}`;
    case 'drone.added':
      return `${e.data.name} was added to the incident`;
    case 'drone.removed':
      return `${drone(e.data.id)} was removed from the incident`;
    case 'drone.status':
      return `${drone(e.data.id)} is now ${e.data.status.replace(/_/g, ' ')}`;
    case 'drone.moved':
      return `${drone(e.data.id)} at ${coord(e.data)}`;
    case 'drone.link':
      return `${drone(e.data.id)} telemetry became ${e.data.state}`;
    case 'drone.alert':
      return `${drone(e.data.id)}: ${e.data.message}`;
    case 'message.sent':
      return `${actor} to ${e.data.toLabel}: “${e.data.text}”${e.data.ref ? ` (about ${e.data.ref.label})` : ''}`;
    case 'message.delivered':
      return `${actor} received ${e.data.ids.length === 1 ? quote(e.data.ids[0]) : `${e.data.ids.length} messages`}`;
    case 'message.acked':
      return `${actor} confirmed ${quote(e.data.id)}`;
    case 'mark.added':
      return `${actor} marked ${MARK_KINDS[e.data.kind].toLowerCase()} ${e.data.shape} “${e.data.label}”`;
    case 'mark.changed':
      return `${actor} changed “${e.data.label}”; the old position no longer applies`;
    case 'mark.removed':
      return `${actor} removed “${s.marks[e.data.id]?.label || s.gone[e.data.id] || 'a mark'}”`;
    case 'photo.shared':
      return `${actor} shared a photo${e.data.caption ? `: ${e.data.caption}` : ''}`;
    case 'request.made':
      return `${actor} asked the drone team: “${e.data.text}” (${e.data.ref.label})`;
    case 'request.updated':
      return `${actor} ${REQUEST_VERB[e.data.status]} the drone request “${s.requests[e.data.id]?.text ?? ''}”`;
    case 'attention.raised':
      return e.data.text;
    case 'attention.cleared':
      return `Resolved: ${s.attention[e.data.key]?.text || s.gone[e.data.key] || 'warning'}`;
    case 'sim.event':
      return `Simulator: ${e.data.what}${e.data.detail ? ` (${e.data.detail})` : ''}`;
  }
}

export const coord = (p: LatLng): string => `${p.lat.toFixed(5)}, ${p.lng.toFixed(5)}`;

const R = 6371000;
const rad = (d: number) => (d * Math.PI) / 180;
export function metres(a: LatLng, b: LatLng): number {
  const h =
    Math.sin(rad(b.lat - a.lat) / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(rad(b.lng - a.lng) / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}
export function offset(from: LatLng, bearing: number, dist: number): LatLng {
  const dLat = (dist * Math.cos(rad(bearing))) / R;
  const dLng = (dist * Math.sin(rad(bearing))) / (R * Math.cos(rad(from.lat)));
  return { lat: from.lat + (dLat * 180) / Math.PI, lng: from.lng + (dLng * 180) / Math.PI };
}
export function inside(p: LatLng, poly: LatLng[]): boolean {
  let hit = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i];
    const b = poly[j];
    if (a.lat > p.lat !== b.lat > p.lat && p.lng < ((b.lng - a.lng) * (p.lat - a.lat)) / (b.lat - a.lat) + a.lng) hit = !hit;
  }
  return hit;
}
export function centre(points: LatLng[]): LatLng {
  return {
    lat: points.reduce((n, p) => n + p.lat, 0) / points.length,
    lng: points.reduce((n, p) => n + p.lng, 0) / points.length,
  };
}
