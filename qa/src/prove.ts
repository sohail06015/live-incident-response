/**
 * Tests the tester. For every injected bug: start a separate copy of the product,
 * switch that one bug on, run the ordinary test run against it as a separate
 * process that is told nothing, and see whether it finds the bug and says so in
 * the right place. Copies without any bug must come out healthy.
 *
 *  npm run qa:prove                      everything, 2 copies side by side, about 15 minutes
 *  npm run qa:prove -- --bugs a,b        some bugs
 *  npm run qa:prove -- --heldout 2        instead: ten faults the tester was not built around (1: the first ten)
 *  npm run qa:prove -- --healthy 5       number of runs without a bug (default 3)
 *  npm run qa:prove -- --stacks 3        more copies, on a machine with more than 8 cores
 */
import { execFileSync, spawn } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, openSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { BUGS } from '@cockpit/protocol';
import type { BugId } from '@cockpit/protocol';
import { sleep } from './env.js';
import { HELDOUT } from './heldout.js';
import type { Patch } from './heldout.js';
import type { Report } from './run.js';

const root = join(import.meta.dirname, '..', '..');
const args = process.argv.slice(2);
const value = (n: string) => (args.includes(n) ? args[args.indexOf(n) + 1] : undefined);

/** Which finding counts as naming the bug. Only used here, after the run is over. */
const NAMES: Record<BugId, RegExp> = {
  'join-twice': /joins appears once/,
  'confirm-below-fold': /confirm button is on the screen/,
  'sent-while-offline': /not gone out is shown as not sent/,
  'request-without-place': /tells the pilot exactly where/,
  'rounded-positions': /People are on the map where they really are/,
  'camera-direction-mirrored': /which way each drone is looking/,
  'video-label-only': /video is that of the new one/,
  'frozen-video-live': /picture that stopped/,
  'telemetry-crossed': /battery is that of the new one/,
  'old-telemetry-live': /went quiet stops being called live|five seconds old is never called live/,
  'late-packets-win': /never move a drone backwards/,
  'known-fields-only': /never seen is still shown/,
  'retry-duplicates': /message is there once|does not repeat a message/,
  'reconnect-gap': /during the gap is there afterwards/,
  'private-to-all': /not even sent to other people/,
  'live-after-end': /everyone is out within seconds|Nothing more is sent|Old credentials/,
  'old-boundary-stays': /everyone sees only the new one/,
  'slow-fanout': /within two seconds/,
  'left-looks-present': /left is shown as left/,
  'record-wrong-author': /record says who did what/,
  'state-by-colour-only': /in words/,
};

// The tester may not know the bugs. Checked, not promised.
for (const f of readdirSync(import.meta.dirname, { recursive: true, encoding: 'utf8' }).filter((x) => x.endsWith('.ts') && !/^(prove|bug|heldout)\.ts$/.test(x))) {
  const src = readFileSync(join(import.meta.dirname, f), 'utf8');
  const hint = [/@cockpit\/protocol/, /activeBugs|incident\/build/, ...Object.keys(BUGS).map((b) => new RegExp(`\\b${b}\\b`))].find((p) => p.test(src));
  if (hint) throw new Error(`${f} knows about the injected bugs (${hint})`);
}

interface Stack {
  app: string;
  world: string;
  prefix: string;
  dir: string;
  stop: () => void;
}
async function up(url: string): Promise<void> {
  for (let i = 0; i < 80; i++) {
    if (await fetch(url).then(async (r) => r.ok && !(await r.text()).includes('"disconnected"'), () => false)) return;
    await sleep(250);
  }
  throw new Error(`${url} did not start`);
}
async function start(n: number, src = root): Promise<Stack> {
  const [api, sim, web] = [4300, 4400, 4500].map((p) => p + n);
  const dir = join(tmpdir(), `lir-prove-${process.pid}-${n}`);
  mkdirSync(dir, { recursive: true });
  const log = openSync(join(dir, 'stack.log'), 'a');
  const env = { ...process.env, SIM_SHARED_SECRET: `prove-${n}` };
  const prefix = `prove${n}-`;
  const go = (cmd: string, a: string[], cwd: string, extra: Record<string, string>): ChildProcess => spawn(cmd, a, { cwd, env: { ...env, ...extra }, stdio: ['ignore', log, log] });
  const tsx = join(root, 'node_modules', '.bin', 'tsx');
  const kids = [
    go(tsx, ['src/index.ts'], join(src, 'backend'), { PORT: String(api), SIM_URL: `http://localhost:${sim}`, DATA_DIR: join(dir, 'data'), VIDEO_PATH_PREFIX: prefix, VIDEO_AUTOSTART: 'false' }),
    go(tsx, ['src/index.ts'], join(src, 'simulator'), { PORT: String(sim), CONTROL_PORT: String(sim), SIM_CONTROL_PORT: String(sim), BACKEND_URL: `http://localhost:${api}` }),
    go(join(root, 'node_modules', '.bin', 'vite'), ['preview', '--port', String(web), '--strictPort'], join(src, 'incident'), { BACKEND_URL: `http://localhost:${api}` }),
  ];
  const stop = () => {
    for (const k of kids) k.kill('SIGTERM');
    rmSync(dir, { recursive: true, force: true });
  };
  await up(`http://localhost:${api}/api/health`).catch((e: Error) => {
    console.error(readFileSync(join(dir, 'stack.log'), 'utf8').slice(-1500));
    stop();
    throw e;
  });
  await up(`http://localhost:${web}/`);
  return { app: `http://localhost:${web}`, world: `http://localhost:${api}`, prefix, dir, stop };
}

interface Outcome {
  bug: BugId | null;
  seed: number;
  report: Report;
  found: boolean;
  named: string[];
  also: string[];
}
const outRoot = join(root, 'qa', 'runs', `prove-${new Date().toISOString().slice(0, 19).replace(/:/g, '-')}`);
mkdirSync(outRoot, { recursive: true });

/** The product's source with one fault in it, in a throwaway folder. */
function faultyCopy(p: Patch): string {
  const dir = join(tmpdir(), `lir-heldout-${process.pid}-${p.id}`);
  for (const part of ['protocol', 'backend', 'simulator', 'incident']) {
    cpSync(join(root, part), join(dir, part), { recursive: true, filter: (f) => !/\/(node_modules|dist|data)(\/|$)/.test(f.slice(root.length)) });
    if (existsSync(join(root, part, 'node_modules'))) symlinkSync(join(root, part, 'node_modules'), join(dir, part, 'node_modules'));
  }
  mkdirSync(join(dir, 'node_modules', '@cockpit'), { recursive: true });
  for (const m of readdirSync(join(root, 'node_modules'))) if (m !== '@cockpit') symlinkSync(join(root, 'node_modules', m), join(dir, 'node_modules', m));
  for (const part of ['protocol', 'backend', 'simulator', 'incident']) symlinkSync(join(dir, part), join(dir, 'node_modules', '@cockpit', part));
  const file = join(dir, p.file);
  const before = readFileSync(file, 'utf8');
  if (before.split(p.find).length !== 2) throw new Error(`${p.id}: the code to change is not there exactly once`);
  writeFileSync(file, before.replace(p.find, () => p.put));
  execFileSync(join(root, 'node_modules', '.bin', 'vite'), ['build'], { cwd: join(dir, 'incident'), stdio: 'ignore' });
  return dir;
}

const running = new Set<ChildProcess>();
async function trial(s: Stack, bug: BugId | null, n: number): Promise<Outcome> {
  const set = await fetch(`${s.world}/api/lab/bugs`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ active: bug ? [bug] : [] }) });
  if (!set.ok) throw new Error(`could not set ${bug}`);
  // The folder has a number, not the name: nothing the tester sees says which bug is on.
  const out = join(outRoot, `run-${String(n).padStart(2, '0')}`);
  const seed = 100 + n;
  mkdirSync(out, { recursive: true });
  const log = openSync(join(out, 'console.log'), 'w');
  const env: Record<string, string | undefined> = { ...process.env, APP_URL: s.app, WORLD_URL: s.world, VIDEO_PATH_PREFIX: s.prefix };
  await new Promise<void>((done) => {
    const p = spawn(join(root, 'node_modules', '.bin', 'tsx'), ['qa/src/cli.ts', '--seed', String(seed), '--out', out], { cwd: root, env, stdio: ['ignore', log, log] });
    running.add(p);
    p.on('exit', () => (running.delete(p), done()));
  });
  const report = JSON.parse(readFileSync(join(out, 'report.json'), 'utf8')) as Report;
  const named = bug ? report.findings.filter((f) => NAMES[bug].test(f.that)) : [];
  return { bug, seed, report, found: named.length > 0, named: named.map((f) => f.that), also: report.findings.filter((f) => !named.includes(f)).map((f) => f.that) };
}

if (args.includes('--heldout')) {
  const todo = (HELDOUT[value('--heldout') ?? '2'] ?? HELDOUT['2']).filter((h) => !value('--bugs') || value('--bugs')?.split(',').includes(h.id));
  const rows: Array<{ p: Patch; r: Report; hit: boolean }> = [];
  let k = 0;
  let live: Stack[] = [];
  process.on('exit', () => (running.forEach((c) => c.kill()), live.forEach((s) => s.stop())));
  for (const s of ['SIGINT', 'SIGTERM'] as const) process.on(s, () => process.exit(130));
  await Promise.all([0, 1].map(async (slot) => {
    await sleep(slot * 4000);
    while (todo.length) {
      const p = todo.shift() as Patch;
      const src = faultyCopy(p);
      const s = await start(slot, src);
      live.push(s);
      const { report: r } = await trial(s, null, ++k);
      s.stop();
      live = live.filter((x) => x !== s);
      rmSync(src, { recursive: true, force: true });
      const hit = r.findings.some((f) => p.names.test(f.that));
      rows.push({ p, r, hit });
      console.log(`${hit ? '✓' : '✗'} ${p.id.padEnd(26)} ${(r.tookMs / 1000).toFixed(0)} s  ${p.what}\n      ${r.findings.map((f) => `${f.that}: ${f.saw.slice(0, 140)}`).join('\n      ') || (r.healthy ? 'called healthy' : `the tester did not finish: ${r.broken.map((b) => `${b.scenario}: ${b.why}`).join('; ')}`)}`);
      await sleep(1000);
    }
  }));
  const line = `Found ${rows.filter((r) => r.hit).length} of ${rows.length} held-out faults.`;
  writeFileSync(join(outRoot, 'heldout.json'), JSON.stringify(rows.map(({ p, r, hit }) => ({ id: p.id, what: p.what, hit, findings: r.findings.map((f) => f.that) })), null, 2));
  console.log(`\n${line}\n${outRoot}`);
  process.exit(0);
}

const bugs = (value('--bugs')?.split(',') ?? Object.keys(BUGS)) as BugId[];
const healthy = Number(value('--healthy') ?? 3);
const jobs: Array<BugId | null> = [...bugs];
// Healthy runs are spread between the others, not all on a fresh start.
for (let i = 0; i < healthy; i++) jobs.splice(Math.floor((jobs.length * (i + 0.5)) / healthy), 0, null);

execFileSync('npm', ['run', 'build', '-w', 'incident'], { cwd: root, stdio: 'ignore' });
const stacks: Stack[] = [];
const outcomes: Outcome[] = [];
process.on('exit', () => (running.forEach((c) => c.kill()), stacks.forEach((s) => s.stop())));
process.on('SIGINT', () => process.exit(130));
process.on('SIGTERM', () => process.exit(143));
let n = 0;
const t0 = Date.now();
await Promise.all(
  Array.from({ length: Math.min(jobs.length, Number(value('--stacks') ?? 2)) }, async (_, i) => {
    const s = await start(i);
    stacks.push(s);
    await sleep(i * 1500);
    while (jobs.length) {
      const bug = jobs.shift() as BugId | null;
      const o = await trial(s, bug, ++n);
      outcomes.push(o);
      const good = bug ? o.found : o.report.healthy;
      console.log(`${good ? '✓' : '✗'} ${(bug ?? 'no bug').padEnd(27)} ${(o.report.tookMs / 1000).toFixed(0).padStart(3)} s  ${bug ? (o.found ? 'found: ' + o.named[0] : 'MISSED') : o.report.healthy ? 'healthy' : 'FALSE ALARM'}${o.also.length ? `\n      also: ${o.also.join(' | ')}` : ''}${o.report.broken.length ? `\n      tester problem: ${o.report.broken.map((b) => `${b.scenario}: ${b.why}`).join(' | ')}` : ''}${o.report.unconfirmed.length ? `\n      once only: ${o.report.unconfirmed.map((f) => `${f.that} (${f.saw})`).join(' | ')}` : ''}`);
    }
  }),
);

// The video server is shared with the real stack: take back the streams these copies opened.
const mtx = 'http://localhost:9997/v3/config/paths';
const paths = (await fetch(`${mtx}/list?itemsPerPage=1000`).then((r) => r.json(), () => ({ items: [] }))) as { items: Array<{ name: string }> };
stacks.forEach((s) => s.stop());
for (const p of paths.items) if (/^prove\d+-/.test(p.name)) await fetch(`${mtx}/delete/${p.name}`, { method: 'DELETE' }).catch(() => undefined);

const withBug = outcomes.filter((o) => o.bug).sort((a, b) => BUGS[a.bug as BugId].level - BUGS[b.bug as BugId].level);
const without = outcomes.filter((o) => !o.bug);
const caught = withBug.filter((o) => o.found).length;
const summary = `Found ${caught} of ${withBug.length} injected bugs. ${without.filter((o) => o.report.healthy).length} of ${without.length} runs without a bug came out healthy. ${((Date.now() - t0) / 60000).toFixed(1)} min.`;
const md = [
  '# Does the tester work?', '', summary, '',
  'Each bug was switched on alone in a separate copy of the product. The tester ran blind.', '',
  '| Level | Area | Injected bug | Found | What the tester said | Run |', '|---|---|---|---|---|---|',
  ...withBug.map((o) => `| ${BUGS[o.bug as BugId].level} | ${BUGS[o.bug as BugId].area} | ${o.bug}: ${BUGS[o.bug as BugId].what} | ${o.found ? 'yes' : '**no**'} | ${(o.found ? o.report.findings.filter((f) => o.named.includes(f.that)) : o.report.findings).map((f) => `${f.that}: ${f.saw.slice(0, 160).replace(/\|/g, '/')}`)[0] ?? 'healthy'} | ${(o.report.tookMs / 1000).toFixed(0)} s |`),
  ...without.map((o) => `| | | none | ${o.report.healthy ? 'healthy' : '**false alarm**'} | ${o.report.findings[0]?.that ?? `${o.report.checks.length} checks held`} | ${(o.report.tookMs / 1000).toFixed(0)} s |`), '',
].join('\n');
writeFileSync(join(outRoot, 'matrix.md'), md);
writeFileSync(join(outRoot, 'matrix.json'), JSON.stringify(outcomes.map((o) => ({ bug: o.bug, found: o.found, healthy: o.report.healthy, named: o.named, also: o.also, unconfirmed: o.report.unconfirmed.map((f) => f.that), tookMs: o.report.tookMs, checks: o.report.checks.length })), null, 2));
console.log(`\n${summary}\n${join(outRoot, 'matrix.md')}`);
process.exit(caught === withBug.length && without.every((o) => o.report.healthy) ? 0 : 1);
