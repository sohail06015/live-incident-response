/**
 * Optional second opinion. Shows Claude the text of each phone screen, as a screen
 * reader would read it, and asks what would confuse a tired firefighter. It is
 * advice: it never makes a run pass or fail, because the same screen can get a
 * different opinion tomorrow. Answers are kept by content, so an unchanged screen
 * costs nothing the second time.
 */
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { chromium } from 'playwright-core';
import { sleep } from './env.js';
import { Case } from './kit.js';

const MODEL = process.env.QA_JUDGE_MODEL ?? 'claude-haiku-5-5';
const RULES = `You review one phone screen of an app used during emergencies by people who never saw it before, who are tired, hurried and maybe wearing gloves. You get the screen as an accessibility tree. Report only problems a real person would stumble over on this screen: unclear words, missing next step, something important that is hard to find. Do not report missing features, visual style, or anything you cannot see in the tree. An empty list is a good answer.`;
const SCHEMA = JSON.stringify({
  type: 'object',
  properties: { problems: { type: 'array', maxItems: 3, items: { type: 'object', properties: { what: { type: 'string' }, quote: { type: 'string', description: 'exact text from the screen' } }, required: ['what', 'quote'] } } },
  required: ['problems'],
});
interface Opinion {
  problems: Array<{ what: string; quote: string }>;
}

async function ask(screen: string): Promise<Opinion> {
  const { stdout } = await promisify(execFile)(
    'claude',
    ['-p', '--model', MODEL, '--tools', '', '--strict-mcp-config', '--setting-sources', '', '--no-session-persistence', '--output-format', 'json', '--system-prompt', RULES, '--json-schema', SCHEMA, screen],
    { timeout: 90_000, cwd: tmpdir(), maxBuffer: 1e7 },
  );
  const r = JSON.parse(stdout) as { structured_output?: Opinion; result?: string };
  return r.structured_output ?? (JSON.parse(r.result ?? '{"problems":[]}') as Opinion);
}

export async function judge(out: string, say: (s: string) => void): Promise<void> {
  const ready = await promisify(execFile)('claude', ['auth', 'status'], { timeout: 15_000 })
    .then((r) => (JSON.parse(r.stdout) as { loggedIn?: boolean }).loggedIn === true)
    .catch(() => false);
  if (!ready) return say('\nNo second opinion: the claude command is not logged in. Run `claude` once and log in.');
  const cache = join(import.meta.dirname, '..', '.judge-cache');
  mkdirSync(cache, { recursive: true });
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  const c = new Case('judge', browser, join(out, 'shots'), 1, { lat: 18.9, lng: 73.9 });
  const screens: Array<[string, string]> = [];
  try {
    const boss = await c.person('Asha Rao', 'desktop', c.at(0, 0));
    const link = await boss.startIncident('Fire in warehouse 4', c.at(0, 0));
    const p = await c.person('Priya Nair', 'phone', c.at(60, 20));
    await p.page.goto(link);
    await p.page.getByLabel(/your name/i).waitFor();
    screens.push(['Join', await p.page.locator('body').ariaSnapshot()]);
    await p.join(link);
    await boss.mark('Area', [c.at(-70, 40), c.at(-30, 40), c.at(-30, 75), c.at(-70, 75)], 'Roof unsafe');
    await boss.say('Pull back to the main gate', { mustConfirm: true });
    await p.order().waitFor();
    screens.push(['Order', await p.order().ariaSnapshot()]);
    await p.confirm();
    for (const tab of ['Map', 'Talk', 'People', 'Brief'] as const) {
      await p.go(tab);
      await sleep(400);
      screens.push([tab, await p.page.locator('body').ariaSnapshot()]);
    }
  } finally {
    await c.finish();
    await browser.close();
  }
  const lines = await Promise.all(
    screens.map(async ([name, tree]) => {
      // Times, ages and distances change every run; they are not what is being judged.
      const steady = tree.replace(/\d+/g, '#');
      const file = join(cache, `${createHash('sha256').update(MODEL + RULES + steady).digest('hex').slice(0, 24)}.json`);
      let o: Opinion;
      if (existsSync(file)) o = JSON.parse(readFileSync(file, 'utf8')) as Opinion;
      else {
        try {
          o = await ask(tree);
        } catch (e) {
          return `  ${name}: no opinion (${(e as Error).message.split('\n')[0].slice(0, 120)})`;
        }
        writeFileSync(file, JSON.stringify(o));
      }
      // A quote that is not on the screen means the opinion is about something imagined.
      const real = o.problems.filter((x) => tree.includes(x.quote));
      return `  ${name}: ${real.length ? real.map((x) => `${x.what} (“${x.quote}”)`).join('\n         ') : 'nothing to add'}`;
    }),
  );
  say(`\nSecond opinion by ${MODEL}, advice only:\n${lines.join('\n')}`);
  writeFileSync(join(out, 'opinion.txt'), lines.join('\n'));
}
