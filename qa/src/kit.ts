import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import type { Browser } from 'playwright-core';
import { shift, sleep } from './env.js';
import type { Pt } from './env.js';
import { VideoLens } from './lenses.js';
import { Person } from './person.js';
import type { Device, Did } from './person.js';
import { World } from './world.js';

export type Area =
  | 'Visual UI' | 'Responsive UI' | 'Functional UI' | 'End-to-end workflow'
  | 'API and data' | 'Map and geospatial' | 'Video and media' | 'Telemetry'
  | 'Real-time and multi-user' | 'State and persistence' | 'Network and recovery' | 'Performance'
  | 'Long-running' | 'Usability' | 'Accessibility' | 'Security and permissions' | 'Audit and history';
export const LEVEL: Record<Area, 1 | 2 | 3> = {
  'Visual UI': 1, 'Responsive UI': 1, 'Functional UI': 1, 'End-to-end workflow': 1,
  'API and data': 2, 'Map and geospatial': 2, 'Video and media': 2, Telemetry: 2,
  'Real-time and multi-user': 3, 'State and persistence': 3, 'Network and recovery': 3, Performance: 3,
  'Long-running': 3, Usability: 3, Accessibility: 3, 'Security and permissions': 3, 'Audit and history': 3,
};
export interface Expectation {
  /** What must be true, in the words of the requirements. */
  that: string;
  area: Area;
  /** Requirement it comes from. */
  req: string;
}
export interface Result extends Expectation {
  ok: boolean;
  saw: string;
  tookMs: number;
  at: number;
  steps?: Did[];
  shots?: string[];
}
type Seen = { ok: boolean; saw: string };

/** One test situation: its own incident, its own people and drones, its own evidence. */
export class Case {
  readonly log: Did[] = [];
  readonly results: Result[] = [];
  readonly people: Person[] = [];
  readonly world = new World();
  readonly video: VideoLens;
  readonly tag: string;
  readonly started = Date.now();
  constructor(readonly id: string, private browser: Browser, private outDir: string, readonly seed: number, readonly site: Pt) {
    this.tag = `${id.slice(0, 3)}${Math.random().toString(36).slice(2, 5)}`;
    this.video = new VideoLens(async () => {
      const ctx = await browser.newContext({ viewport: { width: 640, height: 360 } });
      await ctx.addInitScript('globalThis.__name = (f) => f');
      this.extra.push(() => ctx.close());
      ctx.setDefaultTimeout(3000);
      return ctx.newPage();
    });
    mkdirSync(outDir, { recursive: true });
  }
  private extra: Array<() => Promise<void>> = [];

  at = (east: number, north: number): Pt => shift(this.site, east, north);

  async person(name: string, device: Device, at?: Pt): Promise<Person> {
    const p = await Person.create(this.browser, this.log, name, device, at);
    this.people.push(p);
    return p;
  }

  /** Must become true within `within` ms. The time it took is part of the evidence. */
  async expect(e: Expectation, within: number, look: () => Promise<Seen>): Promise<boolean> {
    const t0 = Date.now();
    let last: Seen = { ok: false, saw: 'nothing' };
    do {
      last = await look().catch((err: Error) => ({ ok: false, saw: err.message.split('\n')[0] }));
      if (last.ok) break;
      await sleep(200);
    } while (Date.now() - t0 < within);
    return this.record(e, last.ok, last.saw + (last.ok ? '' : ` (still so after ${((Date.now() - t0) / 1000).toFixed(0)} s)`), Date.now() - t0);
  }
  /** Must be true at every look for `during` ms. */
  async always(e: Expectation, during: number, look: () => Promise<Seen>, every = 250): Promise<boolean> {
    const t0 = Date.now();
    let last: Seen = { ok: true, saw: '' };
    while (Date.now() - t0 < during) {
      last = await look().catch((err: Error) => ({ ok: false, saw: err.message.split('\n')[0] }));
      if (!last.ok) break;
      await sleep(every);
    }
    return this.record(e, last.ok, last.saw, Date.now() - t0);
  }
  async record(e: Expectation, ok: boolean, saw: string, tookMs = 0): Promise<boolean> {
    const r: Result = { ...e, ok, saw, tookMs, at: Date.now() };
    if (!ok) {
      r.steps = [...this.log];
      r.shots = await this.photograph(`${this.results.length}`);
    }
    this.results.push(r);
    return ok;
  }
  /** Every screen involved, as it looked at that moment. */
  async photograph(label: string): Promise<string[]> {
    const shots = await Promise.all(
      this.people.map(async (p) => {
        const file = `${this.id}-${label}-${p.name.replace(/\W+/g, '_')}.jpg`;
        return p.page.screenshot({ path: join(this.outDir, file), type: 'jpeg', quality: 60, timeout: 5000 }).then(() => file, () => '');
      }),
    );
    return shots.filter(Boolean);
  }
  async finish(): Promise<void> {
    // Whoever is in charge ends the incident, so that a test run leaves nothing running.
    await Promise.all(this.people.filter((p) => p.device === 'desktop' || p.device === 'tablet' || this.log.some((d) => d.what.includes(`to ${p.name}`))).map((p) => p.tidyUp().catch(() => undefined)));
    await Promise.all([this.world.cleanUp(), ...this.people.map((p) => p.ctx.close()), ...this.extra.map((f) => f())].map((x) => x.catch(() => undefined)));
  }
}

export interface Scenario {
  id: string;
  /** The moment from the requirements it plays through. */
  story: string;
  /** Disturbs everybody, so it cannot share the simulator with other scenarios. */
  alone?: boolean;
  /** How much of the machine it needs, 1 to 3. */
  weight?: number;
  run: (c: Case) => Promise<void>;
}
export const one = (list: string[]): Seen => ({ ok: list.length === 1, saw: `${list.length} of them` });
export const flat = (s: string) => s.replace(/\s+/g, ' ').trim();
