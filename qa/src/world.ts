import { io } from 'socket.io-client';
import { WORLD, sleep } from './env.js';
import type { Pt } from './env.js';

export interface DroneTruth {
  id: string;
  status: string;
  latitude: number;
  longitude: number;
  height: number;
  heading: number;
  battery: number;
}
export interface NewDrone {
  name: string;
  at: Pt;
  battery?: number;
  extras?: Record<string, unknown>;
  omit?: string[];
  /** Its camera is on. */
  camera?: boolean;
}
type Fault = { kind: string; deviceId?: string; seconds?: number; value?: number };

async function api<T>(method: string, path: string, body?: unknown): Promise<T> {
  const r = await fetch(`${WORLD}/api/control${path}`, {
    method,
    headers: { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(10_000),
  });
  if (!r.ok) throw new Error(`simulator said ${r.status} to ${method} ${path}: ${await r.text()}`);
  return (await r.json()) as T;
}

/** One queue, so drones added together get neighbouring numbers and therefore different video clips. */
let turnstile: Promise<unknown> = Promise.resolve();

/** The simulated world. What it says is true; what the product shows is compared with it. */
export class World {
  private mine: string[] = [];

  async addDrones(...list: NewDrone[]): Promise<string[]> {
    const job = turnstile.then(async () => {
      const ids: string[] = [];
      for (const d of list) {
        const before = new Set(Object.keys((await this.state()).drones));
        await api('POST', '/drones', { name: d.name, latitude: d.at.lat, longitude: d.at.lng, battery: d.battery, extras: d.extras, omit: d.omit });
        const id = Object.keys((await this.state()).drones).find((x) => !before.has(x));
        if (!id) throw new Error(`the simulator did not add ${d.name}`);
        ids.push(id);
        this.mine.push(id);
        if (d.camera) await api('POST', '/video', { action: 'start', deviceId: id });
      }
      return ids;
    });
    turnstile = job.catch(() => undefined);
    return job;
  }
  state = () => api<{ drones: Record<string, DroneTruth> }>('GET', '/state');
  async drone(id: string): Promise<DroneTruth> {
    const d = (await this.state()).drones[id];
    if (!d) throw new Error(`the simulator has no ${id}`);
    return d;
  }
  command = (deviceId: string, type: 'takeoff' | 'land') => api('POST', '/command', { deviceId, type });
  async flying(id: string): Promise<void> {
    await this.command(id, 'takeoff');
    for (let i = 0; i < 60; i++) {
      if ((await this.drone(id)).height > 20) return;
      await sleep(300);
    }
    throw new Error(`${id} did not take off`);
  }
  break = (f: Fault) => api('POST', '/fault', f);
  repair = (kind: string, deviceId?: string) => api('DELETE', `/fault/${kind}${deviceId ? `?deviceId=${deviceId}` : ''}`);

  /** Listens to what a drone itself reports for a moment: for every number, the lowest and highest value heard. */
  async feed(id: string, attribute: string, ms = 2500): Promise<Array<{ key: string; low: number; high: number }>> {
    const { orgId } = (await (await fetch(`${WORLD}/api/devices`)).json()) as { orgId: string };
    const seen = new Map<string, { low: number; high: number }>();
    const walk = (v: unknown, key: string): void => {
      if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) walk(x, key ? `${key}.${k}` : k);
      else if (typeof v === 'number') {
        const e = seen.get(key) ?? { low: v, high: v };
        seen.set(key, { low: Math.min(e.low, v), high: Math.max(e.high, v) });
      }
    };
    const topic = `${orgId}/${id}/telemetry/${attribute}`;
    const s = io(WORLD, { transports: ['websocket'], forceNew: true });
    s.on('connect', () => s.emit('Subscribe', { topic }));
    s.on(topic, (v: unknown) => walk(v, ''));
    await sleep(ms);
    s.disconnect();
    return [...seen].map(([key, e]) => ({ key, ...e }));
  }

  /** Leave the simulator as it was found. */
  async cleanUp(): Promise<void> {
    for (const id of this.mine) {
      for (const k of ['socket-drop', 'socket-delay', 'video-freeze']) await this.repair(k, id).catch(() => undefined);
      await api('DELETE', `/drones/${id}`).catch(() => undefined);
    }
    this.mine = [];
  }
}
