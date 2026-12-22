/** npm run qa                         test the running product
 *  npm run qa -- --only order,join    some situations
 *  npm run qa -- --seed 7             another random walk for the explorer
 *  npm run qa -- --soak 10            let the explorer go on for 10 minutes
 *  npm run qa -- --judge              also ask Claude to look at the screens (uses your quota)
 *  npm run qa -- --headed             watch it */
import { join } from 'node:path';
import { APP, WORLD } from './env.js';
import { writeHtml } from './report.js';
import { SCENARIOS, run } from './run.js';

const args = process.argv.slice(2);
const value = (name: string) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);
const up = async (url: string) => fetch(url, { signal: AbortSignal.timeout(4000) }).then((r) => r.ok, () => false);
if (!(await up(APP)) || !(await up(`${WORLD}/api/control/state`))) {
  console.error(`The product is not running at ${APP}, or its simulator does not answer at ${WORLD}.\nStart it with: docker compose up -d`);
  process.exit(2);
}
const soak = value('--soak');
if (soak) process.env.QA_SOAK_MINUTES = soak;
const only = value('--only')?.split(',') ?? (soak ? ['explorer'] : undefined);
const unknown = only?.filter((o) => !SCENARIOS.some((s) => s.id === o));
if (unknown?.length) {
  console.error(`No such situation: ${unknown.join(', ')}. There are: ${SCENARIOS.map((s) => s.id).join(', ')}`);
  process.exit(2);
}
const out = value('--out') ?? join(import.meta.dirname, '..', 'runs', new Date().toISOString().slice(0, 19).replace(/:/g, '-'));
const report = await run({ out, seed: Number(value('--seed') ?? Math.floor(Math.random() * 1e6)), only, size: value('--size') ? Number(value('--size')) : undefined, headed: args.includes('--headed'), say: console.log });
if (args.includes('--judge')) await (await import('./judge.js')).judge(out, console.log);
const html = writeHtml(report, out);
console.log('');
for (const f of report.findings) console.log(`✗ [L${f.level} ${f.area}, ${f.req}] ${f.that}\n    ${f.saw}`);
for (const f of report.unconfirmed) console.log(`? once only: ${f.that}: ${f.saw}`);
for (const b of report.broken) console.log(`! tester problem in ${b.scenario}: ${b.why}`);
console.log(`\n${report.healthy ? 'HEALTHY' : report.broken.length ? 'INCOMPLETE' : `${report.findings.length} PROBLEMS`}: ${report.checks.length} checks, ${(report.tookMs / 1000).toFixed(0)} s, seed ${report.seed}\n${html}`);
process.exit(report.healthy ? 0 : report.broken.length ? 2 : 1);
