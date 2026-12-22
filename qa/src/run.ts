import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import type { Browser } from 'playwright-core';
import { shift } from './env.js';
import type { Pt } from './env.js';
import { Case, LEVEL } from './kit.js';
import type { Area, Result, Scenario } from './kit.js';
import { always, broad } from './scenarios/broad.js';
import { command } from './scenarios/command.js';
import { drones } from './scenarios/drones.js';
import { people } from './scenarios/people.js';
import { trust } from './scenarios/trust.js';

/** The long ones first, so that a run is as short as its longest situation allows. */
const FIRST = ['silent-drone', 'crowd', 'explorer', 'frozen-picture', 'dead-spot', 'whereabouts', 'command'];
const rank = (s: Scenario) => (FIRST.includes(s.id) ? FIRST.indexOf(s.id) : FIRST.length);
export const SCENARIOS: Scenario[] = [...drones, ...people, ...command, ...trust, ...broad].sort((a, b) => rank(a) - rank(b));

export interface Finding extends Result {
  scenario: string;
  story: string;
  level: 1 | 2 | 3;
  confirmed: boolean;
  repeat: string;
}
export interface Report {
  startedAt: number;
  tookMs: number;
  seed: number;
  healthy: boolean;
  findings: Finding[];
  unconfirmed: Finding[];
  /** The tester itself could not do its job here. Never counted as healthy. */
  broken: Array<{ scenario: string; why: string }>;
  checks: Array<Result & { scenario: string }>;
  scenarios: Array<{ id: string; story: string; tookMs: number; checks: number }>;
}
export interface Options {
  out: string;
  seed: number;
  only?: string[];
  size?: number;
  headed?: boolean;
  say?: (line: string) => void;
}

let sites = Math.floor(Math.random() * 400);
/** Every case plays in its own part of the world, so nobody meets by accident. */
const nextSite = (): Pt => {
  sites++;
  return shift({ lat: 18.60, lng: 73.60 }, (sites % 20) * 2500, Math.floor(sites / 20) * 2500);
};

export async function run(o: Options): Promise<Report> {
  const say = o.say ?? (() => undefined);
  const shots = join(o.out, 'shots');
  mkdirSync(shots, { recursive: true });
  const browser: Browser = await chromium.launch({
    channel: 'chrome',
    headless: !o.headed,
    args: ['--autoplay-policy=no-user-gesture-required', '--mute-audio', '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows'],
  });
  const startedAt = Date.now();
  const wanted = SCENARIOS.filter((s) => !o.only || o.only.includes(s.id));
  const report: Report = { startedAt, tookMs: 0, seed: o.seed, healthy: false, findings: [], unconfirmed: [], broken: [], checks: [], scenarios: [] };

  const play = async (s: Scenario, attempt: number): Promise<{ results: Result[]; crash?: string; tookMs: number }> => {
    const c = new Case(s.id + ['', '-again', '-third'][attempt], browser, shots, o.seed, nextSite());
    const t0 = Date.now();
    let crash: string | undefined;
    try {
      // The tester must not hang on the thing it tests.
      const limit = s.id === 'explorer' ? 120_000 + Number(process.env.QA_SOAK_MINUTES ?? 0) * 60_000 : 120_000;
      let timer: ReturnType<typeof setTimeout> | undefined;
      const late = new Promise<never>((_, no) => (timer = setTimeout(() => no(new Error(`Timeout: not done after ${limit / 1000} s`)), limit)));
      await Promise.race([s.run(c).then(() => always(c)), late]).finally(() => clearTimeout(timer));
    } catch (e) {
      crash = (e as Error).message.split('\n').slice(0, 2).join(' ').replace(/\u001b\[\d+m/g, '');
      // A step a person could not carry out is a finding about the product. Any other error is ours.
      if (!/Timeout|cannot address|never settled/i.test(crash)) {
        await c.finish();
        throw new Error(`after “${c.log.at(-1)?.what ?? 'nothing'}”: ${crash}`);
      }
      await c.record({ that: 'A person can carry out this situation from start to end', area: 'End-to-end workflow', req: 'Requirements §6' }, false, `stuck after “${c.log.at(-1)?.what ?? 'nothing'}”: ${crash}`).catch(() => undefined);
    }
    await c.finish();
    return { results: c.results, crash, tookMs: Date.now() - t0 };
  };

  const judge = async (s: Scenario): Promise<void> => {
    // A slip of the tester itself gets one more chance; a second one makes the run incomplete.
    const first = await play(s, 0).catch((e: Error) => {
      say(`  ! ${s.id}: tester problem, once more: ${e.message}`);
      return play(s, 0);
    });
    let results = first.results;
    const failed = results.filter((r) => !r.ok);
    if (failed.length) {
      // Only what happens twice, with new people in a new place, is a finding. When the
      // two tries disagree a third one decides, because some faults come and go.
      say(`  ? ${s.id}: ${failed.length} failed, trying again`);
      const second = await play(s, 1);
      const key = (r: Result) => `${r.that}|${r.area}`;
      const again = new Set(second.results.filter((r) => !r.ok).map(key));
      if (failed.some((r) => !again.has(key(r)))) {
        const third = await play(s, 2);
        for (const r of third.results) if (!r.ok) again.add(key(r));
      }
      const seen = new Set<string>();
      for (const r of failed) {
        if (seen.has(key(r))) continue;
        seen.add(key(r));
        // The same fault on several screens is one finding that names them.
        const saws = [...new Set(failed.filter((x) => key(x) === key(r)).map((x) => x.saw))];
        const f: Finding = { ...r, saw: saws.slice(0, 4).join(' ‖ '), scenario: s.id, story: s.story, level: LEVEL[r.area], confirmed: again.has(key(r)), repeat: `npm run qa -- --only ${s.id} --seed ${o.seed}` };
        (f.confirmed ? report.findings : report.unconfirmed).push(f);
      }
      results = results.concat(second.results.filter((r) => !results.some((x) => key(x) === key(r))));
    }
    report.checks.push(...results.map((r) => ({ ...r, steps: undefined, scenario: s.id })));
    report.scenarios.push({ id: s.id, story: s.story, tookMs: first.tookMs, checks: first.results.length });
    const bad = report.findings.filter((f) => f.scenario === s.id).length;
    say(`  ${bad ? '✗' : '✓'} ${s.id.padEnd(15)} ${String(first.results.length).padStart(3)} checks  ${(first.tookMs / 1000).toFixed(0)} s${bad ? `  ${bad} confirmed` : ''}`);
  };

  // Scenarios run side by side up to a load limit; those that disturb everybody come last, alone.
  const size = o.size ?? 7;
  let load = 0;
  const waiting: Array<() => void> = [];
  const together = wanted.filter((s) => !s.alone);
  await Promise.all(
    together.map(async (s) => {
      const w = Math.min(size, s.weight ?? 1);
      while (load + w > size) await new Promise<void>((r) => waiting.push(r));
      load += w;
      try {
        await judge(s);
      } catch (e) {
        report.broken.push({ scenario: s.id, why: (e as Error).message });
      } finally {
        load -= w;
        waiting.splice(0).forEach((r) => r());
      }
    }),
  );
  for (const s of wanted.filter((x) => x.alone)) await judge(s).catch((e: Error) => report.broken.push({ scenario: s.id, why: e.message }));
  await browser.close();

  report.findings.sort((a, b) => a.level - b.level || a.at - b.at);
  report.tookMs = Date.now() - startedAt;
  report.healthy = !report.findings.length && !report.broken.length && report.checks.length > 0;
  writeFileSync(join(o.out, 'report.json'), JSON.stringify(report, null, 2));
  return report;
}

export const byArea = (r: Report): Map<Area, { ok: number; bad: number }> => {
  const m = new Map<Area, { ok: number; bad: number }>();
  for (const c of r.checks) {
    const e = m.get(c.area) ?? { ok: 0, bad: 0 };
    if (c.ok) e.ok++;
    else e.bad++;
    m.set(c.area, e);
  }
  return m;
};
