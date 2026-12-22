/**
 * Keeps one practice incident running on the online copy, with simulated people in it,
 * so that a visitor who comes alone sees how it works. They are ordinary participants:
 * they join, move, confirm and answer through the same doors as everybody else, and
 * their organisation says "Simulated".
 */
import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Action, ActionAck, ActionData, ActionType, IncidentEvent, LatLng, Role, Welcome } from '@cockpit/protocol';
import { io } from 'socket.io-client';
import type { Socket } from 'socket.io-client';

const API = process.env.BACKEND_URL ?? 'http://127.0.0.1:4000';
const SIM = process.env.SIM_URL ?? 'http://127.0.0.1:4100';
const KEEP = join(process.env.DATA_DIR ?? './data', 'practice.json');
const HOME: LatLng = { lat: Number(process.env.SIM_HOME_LAT ?? 18.5613), lng: Number(process.env.SIM_HOME_LON ?? 73.6944) };
/** A practice this old starts over once no visitor is in it, so its record stays readable. */
const RENEW_MS = 6 * 3600_000;

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const at = (east: number, north: number): LatLng => ({ lat: HOME.lat + north / 111_320, lng: HOME.lng + east / (111_320 * Math.cos((HOME.lat * Math.PI) / 180)) });
const key = process.env.OPERATOR_KEY ? { 'x-operator-key': process.env.OPERATOR_KEY } : undefined;

async function call<T>(path: string, body?: unknown): Promise<T> {
  const r = await fetch(API + path, { method: body ? 'POST' : 'GET', headers: { 'content-type': 'application/json', ...key }, body: body ? JSON.stringify(body) : undefined });
  if (!r.ok) throw new Error(`${path}: ${r.status} ${await r.text()}`);
  return (await r.json()) as T;
}
const fly = (type: 'takeoff' | 'land') =>
  fetch(`${SIM}/command`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ deviceId: 'drone-1', type }) }).catch(() => undefined);

type Heard = (e: IncidentEvent) => void;

class Actor {
  id = '';
  closed = false;
  private readonly socket: Socket;
  private readonly seen = new Set<number>();

  constructor(session: string, private readonly place: LatLng | null, heard: Heard) {
    this.socket = io(`${API}/incident`, { auth: { session, since: 0 }, transports: ['websocket'], reconnectionDelayMax: 3000 });
    this.socket.on('welcome', (w: Welcome) => {
      this.id = w.me;
      for (const e of w.events) this.seen.add(e.seq);
    });
    this.socket.on('event', (e: IncidentEvent) => {
      if (this.seen.has(e.seq)) return;
      this.seen.add(e.seq);
      if (e.type === 'message.sent' && e.data.expected.includes(this.id)) {
        void this.act('message.got', { ids: [e.data.id] });
        if (e.data.urgent) setTimeout(() => void this.act('message.ack', { id: e.data.id }), 3000 + Math.random() * 6000);
      }
      heard(e);
    });
    this.socket.on('closed', () => this.stop());
    const walk = setInterval(() => {
      if (this.closed) return clearInterval(walk);
      if (!this.place || !this.socket.connected) return;
      const t = Date.now() / 20_000;
      this.socket.emit('here', { lat: this.place.lat + 0.00007 * Math.sin(t), lng: this.place.lng + 0.00007 * Math.cos(t * 0.8), accuracy: 6 });
    }, 3000);
  }
  async ready(): Promise<this> {
    for (let i = 0; i < 100 && !this.id; i++) await sleep(100);
    if (!this.id) throw new Error('could not get in');
    return this;
  }
  async act<K extends ActionType>(type: K, data: ActionData[K]): Promise<void> {
    const action: Action<K> = { actionId: randomUUID(), type, data };
    const reply = await (this.socket.timeout(5000).emitWithAck('act', action) as Promise<ActionAck>).catch(() => null);
    if (reply && !reply.ok) console.warn(`[practice] ${type}: ${reply.error}`);
  }
  say(text: string, to: 'all' | { id: string; name: string } = 'all', urgent = false): Promise<void> {
    return this.act('message.send', { to: to === 'all' ? 'all' : [to.id], toLabel: to === 'all' ? 'Everyone' : to.name, text, urgent });
  }
  stop(): void {
    this.closed = true;
    this.socket.disconnect();
  }
}

interface Crew {
  boss: Actor;
  pilot: Actor;
  fire: Actor;
  medic: Actor;
  /** Everybody who is not simulated and here now. */
  visitors: Map<string, string>;
}

async function gather(name: string, kind: string, drones: string[], heard: (c: Crew, e: IncidentEvent) => void): Promise<Crew> {
  const mine = new Set<string>();
  const visitors = new Map<string, string>();
  let crew: Crew | null = null;
  const track: Heard = (e) => {
    if (e.type === 'person.joined' && !/simulated/i.test(e.data.org)) visitors.set(e.data.id, e.data.name);
    if (e.type === 'person.left') visitors.delete(e.data.id);
    if (crew && !mine.has(e.actor)) heard(crew, e);
  };
  const made = await call<{ incidentId: string; invite: string; session: string }>('/api/operator/incidents', { name, kind, ownerName: 'Asha Rao', ownerRole: 'Management', ownerOrg: 'Simulated', center: HOME, drones, joinKey: randomUUID() });
  writeFileSync(KEEP, JSON.stringify({ session: made.session }));
  const enter = async (who: string, role: Role, place: LatLng): Promise<Actor> => {
    const r = await call<{ session: string }>('/api/incident/join', { invite: made.invite, name: who, org: 'Simulated', role, joinKey: randomUUID() });
    return new Actor(r.session, place, () => undefined).ready();
  };
  const boss = await new Actor(made.session, at(-150, -110), track).ready();
  const pilot = await enter('Kabir Sen', 'Drone team', at(20, -90));
  const fire = await enter('Priya Nair', 'Fire', at(95, -40));
  const medic = await enter('Dev Shah', 'Medical', at(-100, -45));
  crew = { boss, pilot, fire, medic, visitors };
  for (const a of [boss, pilot, fire, medic]) mine.add(a.id);
  for (const id of mine) visitors.delete(id);
  return crew;
}

/** A short one that is over, so that there is a closed record to look at. */
async function rehearsal(): Promise<void> {
  const c = await gather('Practice: child missing near the canal', 'Search', ['drone-2'], () => undefined);
  await c.boss.act('mark.add', { kind: 'search', shape: 'area', points: [at(-120, 40), at(-20, 40), at(-20, 110), at(-120, 110)], label: 'Search first' });
  await sleep(4000);
  await c.boss.say('Boy, 6, red jacket, last seen at the canal bridge. Priya takes the north bank, Dev the south.', 'all', true);
  await sleep(12_000);
  await c.fire.act('request.make', { kind: 'look', text: 'Can you see anyone behind the pump house?', ref: { kind: 'place', label: 'Pump house', at: at(-60, 90) } });
  await sleep(6000);
  await c.fire.act('mark.add', { kind: 'person', shape: 'point', points: [at(-55, 85)], label: 'Found, awake' });
  await c.fire.say('Found him behind the pump house. Cold but awake.');
  await sleep(5000);
  await c.medic.say('With him now. No injuries, bringing him to the bridge.');
  await sleep(5000);
  await c.boss.act('incident.end', {});
  await sleep(1000);
  for (const a of [c.boss, c.pilot, c.fire, c.medic]) a.stop();
}

async function practice(): Promise<void> {
  const began = Date.now();
  const greeted = new Set<string>();
  let lastAnswer = 0;
  const heard = (c: Crew, e: IncidentEvent): void => {
    if (e.type === 'person.joined' && !greeted.has(e.data.id)) {
      greeted.add(e.data.id);
      const { id, name } = e.data;
      setTimeout(() => void c.boss.say(`Welcome ${name}. This is a practice, the people in it are simulated. The roof is unsafe, stay out of the red area. Open Brief to catch up, then send us a message.`, { id, name }), 2500);
    }
    if (e.type === 'message.sent' && c.visitors.has(e.actor) && Date.now() - lastAnswer > 8000) {
      lastAnswer = Date.now();
      const said = e.data.text;
      const forMedic = e.data.to !== 'all' && e.data.to.includes(c.medic.id);
      const who = /help|hurt|injur|medic/i.test(said) || forMedic ? c.medic : c.fire;
      const words = /pull back|get out|leave/i.test(said) ? 'Understood, pulling back to the east gate.' : /help|hurt|injur|medic/i.test(said) ? 'On my way to you with the first aid kit.' : /clear/i.test(said) ? 'Good. Marking it as checked.' : 'Got your message, thank you.';
      const name = c.visitors.get(e.actor) ?? '';
      setTimeout(() => void who.say(words, e.data.to === 'all' ? 'all' : { id: e.actor, name }), 5000);
    }
    if (e.type === 'request.made') {
      const { id } = e.data;
      setTimeout(() => void c.pilot.act('request.update', { id, status: 'accepted' }), 5000);
      setTimeout(() => void fly('takeoff'), 7000);
      setTimeout(() => void c.pilot.act('request.update', { id, status: 'done' }), 45_000);
    }
  };
  const c = await gather('Practice: fire in warehouse 4', 'Fire', ['drone-1', 'drone-2', 'drone-3', 'drone-4'], heard);
  await c.boss.act('mark.add', { kind: 'nogo', shape: 'area', points: [at(-20, 15), at(40, 15), at(40, 65), at(-20, 65)], label: 'Roof unsafe' });
  await c.medic.act('mark.add', { kind: 'staging', shape: 'point', points: [at(-85, 30)], label: 'First aid point' });
  await c.fire.act('mark.add', { kind: 'hazard', shape: 'point', points: [at(70, 60)], label: 'Gas bottles' });
  await c.fire.say('Fire is on the north side. Two people came out.');
  await sleep(2000);
  await c.boss.say('Nobody goes inside. The roof can come down.', 'all', true);
  await sleep(4000);
  await c.medic.say('I am treating them at the first aid point.');

  // The drone circles between the dock and the fire side: up for half a minute, back, and a rest.
  let round = 0;
  while (!c.boss.closed && (Date.now() - began < RENEW_MS || c.visitors.size > 0) && Date.now() - began < 2 * RENEW_MS) {
    if (round++ % 9 === 0) await fly('takeoff');
    else if (round % 9 === 4) await fly('land');
    await sleep(10_000);
  }
  await fly('land');
  await c.boss.act('incident.end', {});
  await sleep(1000);
  for (const a of [c.boss, c.pilot, c.fire, c.medic]) a.stop();
}

/** One left over from before a restart has nobody in it any more. */
async function endLeftover(): Promise<void> {
  if (!existsSync(KEEP)) return;
  const { session } = JSON.parse(readFileSync(KEEP, 'utf8')) as { session: string };
  const old = new Actor(session, null, () => undefined);
  await old.ready().then(() => old.act('incident.end', {}), () => undefined);
  old.stop();
}

for (let i = 0; i < 120; i++) {
  const up = await call<{ drones: unknown[] }>('/api/operator/drones').then((r) => r.drones.length >= 4, () => false);
  if (up) break;
  await sleep(1000);
}
await endLeftover().catch((e: Error) => console.warn('[practice]', e.message));
void rehearsal().catch((e: Error) => console.warn('[practice] rehearsal:', e.message));
for (;;) {
  await practice().catch((e: Error) => console.warn('[practice]', e.message));
  await sleep(5000);
}
