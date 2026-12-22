import { createRequire } from 'node:module';
import { APP, metres, rng, sleep } from '../env.js';
import { flat } from '../kit.js';
import type { Case, Scenario } from '../kit.js';
import { WORDS } from '../person.js';
import type { Person } from '../person.js';
import { circle } from './command.js';

const axePath = createRequire(import.meta.url).resolve('axe-core/axe.min.js');

/** Does anything lie on top of, or run into, something people must read or press? */
export async function overlaps(p: Person): Promise<string[]> {
  return p.page.evaluate(() => {
    const out: string[] = [];
    const front = document.querySelector('[role=alertdialog]') ?? document.querySelector('[role=dialog]') ?? document.body;
    const words = (e: Element) => (e.getAttribute('aria-label') ?? e.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 40);
    /** The part of an element that is not scrolled away. */
    const seen = (e: Element) => {
      const r = e.getBoundingClientRect();
      let [l, t, right, b] = [Math.max(0, r.left), Math.max(0, r.top), Math.min(innerWidth, r.right), Math.min(innerHeight, r.bottom)];
      for (let a = e.parentElement; a; a = a.parentElement) {
        if (getComputedStyle(a).overflowY === 'visible' && getComputedStyle(a).overflowX === 'visible') continue;
        const q = a.getBoundingClientRect();
        [l, t, right, b] = [Math.max(l, q.left), Math.max(t, q.top), Math.min(right, q.right), Math.min(b, q.bottom)];
      }
      return right - l > 8 && b - t > 8 ? { l, t, r: right, b } : null;
    };
    for (const e of front.querySelectorAll('button, h1, h2, h3, h4, p, li, dt, dd, label, input, [role=status], [role=tab]')) {
      if (e.closest('.map') || !words(e)) continue;
      // A note that lets taps through cannot be found by asking what a tap would hit.
      if (getComputedStyle(e).pointerEvents === 'none') continue;
      const v = seen(e);
      if (!v) continue;
      for (const x of [v.l + 4, (v.l + v.r) / 2, v.r - 4]) {
        const top = document.elementFromPoint(x, (v.t + v.b) / 2);
        if (top && !e.contains(top) && !top.contains(e) && !e.closest('label')?.contains(top)) {
          // On a phone a tab covers the map and its buttons on purpose.
          if (innerWidth < 1000 && top.closest('section') && e.closest('main')) break;
          out.push(`“${words(e)}” is partly covered by ${top.closest('.map') ? 'the map' : `“${words(top) || top.tagName.toLowerCase()}”`}`);
          break;
        }
      }
      const s = getComputedStyle(e);
      if (e.scrollWidth > e.clientWidth + 3 && e.clientWidth > 0 && s.overflowX === 'visible' && s.display !== 'inline') out.push(`“${words(e)}” runs out of its box`);
    }
    return [...new Set(out)];
  });
}
async function clearView(c: Case, p: Person, when: string): Promise<void> {
  const bad = await overlaps(p);
  await c.record({ that: 'Nothing on the screen covers or runs into anything else', area: 'Visual UI', req: 'NFR-8.2' }, !bad.length, bad.length ? `${p.name}, ${p.device}, ${when}: ${bad.slice(0, 3).join('; ')}` : `${p.name}, ${p.device}, ${when}`);
}

/** Looks that apply to any screen, whatever scenario produced it. */
async function screenCheck(c: Case, p: Person, where: string): Promise<void> {
  const who = `${where} on a ${p.device}`;
  const faults = await p.page.evaluate(() => {
    const out: string[] = [];
    const over = document.documentElement.scrollWidth - innerWidth;
    if (over > 1) out.push(`the page is ${over} px wider than the screen`);
    const shown = (e: Element) => {
      const r = e.getBoundingClientRect();
      if (r.width < 1 || r.height < 1) return null;
      const top = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
      return top && (e.contains(top) || top.contains(e)) ? r : null;
    };
    for (const e of document.querySelectorAll('button, a[href], select, [role=tab]')) {
      const r = shown(e);
      if (!r || e.closest('.leaflet-control-attribution')) continue;
      const label = (e.getAttribute('aria-label') ?? e.textContent ?? '').trim().slice(0, 40);
      if (!label) out.push('a button without a name');
      if (innerWidth < 500 && Math.min(r.width, r.height) < 24) out.push(`“${label}” is only ${Math.round(r.width)}×${Math.round(r.height)} px`);
      if (r.right > innerWidth + 1 || r.left < -1) if (!e.closest('.map')) out.push(`“${label}” sticks out of the screen`);
      if (e.scrollWidth > e.clientWidth + 2 && getComputedStyle(e).overflow === 'visible' && !e.closest('.map')) out.push(`the text of “${label}” is wider than its button`);
    }
    return [...new Set(out)];
  });
  await clearView(c, p, where);
  await c.record({ that: 'Everything fits the screen and can be tapped', area: 'Responsive UI', req: 'NFR-8.2' }, !faults.length, faults.length ? `${who}: ${faults.slice(0, 4).join('; ')}` : who);
  await p.page.addScriptTag({ path: axePath }).catch(() => undefined);
  const bad = await p.page.evaluate(async () => {
    const axe = (window as unknown as { axe: { run: (ctx: unknown, o: unknown) => Promise<{ violations: Array<{ id: string; impact: string; help: string; nodes: Array<{ html: string }> }> }> } }).axe;
    const r = await axe.run({ exclude: [['.leaflet-control-container'], ['.leaflet-tile-pane'], ['.leaflet-tooltip-pane']] }, { runOnly: ['wcag2a', 'wcag2aa'] });
    return r.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => `${v.help} (${v.nodes.length}, e.g. ${v.nodes[0].html.slice(0, 110)})`);
  });
  await c.record({ that: 'People using a screen reader or weak eyesight can use it (WCAG A and AA)', area: 'Accessibility', req: 'NFR-8.2' }, !bad.length, bad.length ? `${who}: ${bad.slice(0, 3).join('; ')}` : who);
}

/** Things that must hold in any room at any time. Run after every scenario for everyone still inside. */
export async function always(c: Case): Promise<void> {
  for (const p of c.people) {
    if (p.problems.length) await c.record({ that: 'The page runs without errors', area: 'Functional UI', req: 'General' }, false, `${p.name}: ${p.problems[0]}`);
  }
  // After everything that happened in here, screens must still be tidy.
  for (const x of c.people.slice(0, 3)) {
    if (await x.page.getByRole('application', { name: /map/i }).count()) await clearView(c, x, 'at the end');
  }
  const p = c.people.find((x) => x.device === 'desktop') ?? c.people[0];
  if (!p || !(await p.page.getByRole('list', { name: 'People here' }).count())) return;
  const rows = (await p.peopleHere()).map(flat);
  const mute = rows.filter((r) => !WORDS.test(r));
  await c.record({ that: 'Every person’s row says in words how fresh it is', area: 'Accessibility', req: 'NFR-8.1' }, !mute.length, mute.length ? `“${mute[0]}” says nothing about freshness` : `${rows.length} rows`);
}

export const broad: Scenario[] = [
  {
    id: 'first-time',
    story: 'Someone who has never seen the product starts an incident on a tablet by tapping the map, and finds their way.',
    async run(c) {
      const boss = await c.person('Nila Joshi', 'tablet', c.at(0, 0));
      const { page } = boss;
      await page.goto(APP);
      await page.getByLabel(/your name/i).waitFor();
      await screenCheck(c, boss, 'Welcome');
      const asked = await page.getByRole('textbox').count();
      await c.record({ that: 'Getting in takes a name and nothing else', area: 'Usability', req: 'FR-1.3' }, asked === 1 && !(await page.locator('input[type=password]').count()), `${asked} field on the first screen`);
      await boss.frontPage();
      await screenCheck(c, boss, 'Front page');
      await boss.startForm();
      await page.getByRole('checkbox').first().waitFor();
      await screenCheck(c, boss, 'Start');
      const name = `Smoke in the canteen ${c.tag}`;
      await page.getByRole('radio', { name: 'Fire', exact: true }).click();
      await page.getByLabel(/what is happening/i).fill(name);
      await page.getByRole('button', { name: /where i am/i }).click();
      const field = page.getByRole('textbox', { name: /position/i });
      const read = async (): Promise<[number, number]> => (await field.inputValue()).split(',').map(Number) as [number, number];
      await c.expect({ that: '“Where I am” fills in the place the device reports', area: 'Map and geospatial', req: 'FR-1.1' }, 5000, async () => {
        const [lat, lng] = await read();
        const m = metres(c.at(0, 0), { lat, lng });
        return { ok: m < 5, saw: `${m.toFixed(0)} m off` };
      });
      await sleep(600);
      // The satellite picture says where to put the finger, so this does not depend on the product's own numbers.
      const target = c.at(60, 40);
      const { x, y } = await boss.map.pixel(target);
      await page.touchscreen.tap(x, y);
      await sleep(400);
      const [lat, lng] = await read();
      const tapped = { lat, lng };
      const off = metres(target, tapped);
      await c.record({ that: 'Tapping the start map picks the place under the finger', area: 'Map and geospatial', req: 'FR-1.1' }, off < 5, `${off.toFixed(1)} m off`);
      await page.getByRole('button', { name: /choose none/i }).click();
      await page.getByRole('button', { name: /start incident/i }).click();
      await boss.inside();
      boss.did('starts the incident by tapping the map');
      await c.expect({ that: 'The incident area is where it was tapped before the start', area: 'Map and geospatial', req: 'FR-2.4' }, 6000, async () => {
        const drawn = await circle(boss);
        if (!drawn) return { ok: false, saw: 'no incident area on the map' };
        const m = metres(target, drawn.at);
        return { ok: m < 15, saw: `${m.toFixed(0)} m from the tapped place` };
      });
      await c.record({ that: 'A newcomer is told what they can do first', area: 'Usability', req: 'General' }, await page.getByRole('region', { name: /first steps/i }).isVisible(), 'first steps on an empty incident');
      await screenCheck(c, boss, 'Empty incident');
      const link = await boss.inviteLink();
      const guest = await c.person('Omar Ali', 'phone', c.at(30, 20));
      const visitor = await c.person('Zoya Khan', 'phone', c.at(-30, 20));
      await visitor.goIn(name);
      await c.expect({ that: 'Someone without a link finds the incident on the front page and is in with one tap', area: 'End-to-end workflow', req: 'FR-1.3' }, 6000, async () => {
        const rows = (await boss.peopleHere()).filter((r) => r.includes('Zoya Khan'));
        return { ok: rows.length === 1, saw: `${rows.length} times on the list` };
      });
      await boss.go('Talk');
      await guest.join(link, 'Medical');
      await guest.go('Talk');
      const onMyWay = guest.page.getByRole('group', { name: /quick messages/i }).getByRole('button').last();
      await onMyWay.tap();
      await sleep(1500);
      const early = (await boss.about('On my way')).length;
      await onMyWay.tap();
      await c.expect({ that: 'A quick message goes out on the second tap, not on the first', area: 'Usability', req: 'FR-4.2' }, 5000, async () => {
        const n = (await boss.about('On my way')).length;
        return { ok: early === 0 && n === 1, saw: `${early} after one tap, ${n} after two` };
      });
      await boss.mark('Place', [c.at(20, -20)], 'Meeting point');
      await c.expect({ that: 'The person is told that their mark arrived', area: 'Usability', req: 'FR-4.3' }, 2500, async () => {
        const s = await page.getByRole('status', { name: 'Confirmation' }).innerText();
        return { ok: /on the shared map now/i.test(s), saw: s || 'nothing said' };
      });
      await boss.go('Drones');
      await sleep(250);
      await screenCheck(c, boss, 'Drones');
      await page.getByRole('button', { name: 'More' }).click();
      await page.getByRole('menuitem', { name: /how this works/i }).click();
      const help = flat(await page.getByRole('dialog').innerText());
      await c.record({ that: 'The five freshness words are explained in the product', area: 'Usability', req: 'NFR-8.1' }, ['Live', 'Delayed', 'Stale', 'Disconnected', 'Unavailable'].every((w) => help.includes(w)), help.slice(0, 80));
      await screenCheck(c, boss, 'Help');
      await boss.close();
    },
  },
  {
    id: 'every-screen',
    story: 'A volunteer with an old small phone and a manager at a desk go through every screen.',
    async run(c) {
      const name = `Lark ${c.tag}`;
      await c.world.addDrones({ name, at: c.at(0, 30), battery: 64 });
      const boss = await c.person('Asha Rao', 'desktop', c.at(0, 0));
      const link = await boss.startIncident(`Flood in the lower market street ${c.tag}`, c.at(0, 0), [name]);
      const small = await c.person('Meera Chandrasekharan Iyer', 'small phone', c.at(70, 20));
      await small.fillIn(link, 'Search team');
      await screenCheck(c, small, 'Join');
      await small.page.getByRole('button', { name: /^join/i }).click();
      await small.inside();
      await boss.mark('Area', [c.at(-70, 40), c.at(-30, 40), c.at(-30, 75), c.at(-70, 75)], 'Deep water');
      await boss.say('The bridge at the north end is closed, use the market road instead');
      await sleep(1500);
      for (const tab of ['Map', 'Talk', 'Drones', 'People', 'Brief'] as const) {
        await small.go(tab);
        await sleep(250);
        await screenCheck(c, small, tab);
      }
      const rows = (await small.page.getByRole('tab', { name: /^Drones/ }).click(), await small.page.getByRole('list', { name: 'Drones' }).getByRole('listitem').allInnerTexts()).map(flat);
      await c.record({ that: 'Freshness is said in words, not only by colour', area: 'Accessibility', req: 'NFR-8.1' }, rows.length > 0 && rows.every((r) => WORDS.test(r)), rows.join(' | '));
      for (const tab of ['Talk', 'Drones', 'Brief'] as const) {
        await boss.go(tab);
        await sleep(250);
        await screenCheck(c, boss, tab);
      }
      // Keyboard only: open the invite dialog, see the focus inside, close it again.
      const invite = boss.page.getByRole('button', { name: /invite/i });
      await invite.focus();
      await boss.page.keyboard.press('Enter');
      const inside = await boss.page.evaluate(() => !!document.activeElement?.closest('[role=dialog]'));
      await boss.page.keyboard.press('Escape');
      const back = (await boss.page.getByRole('dialog').count()) === 0;
      await c.record({ that: 'Dialogs work with the keyboard alone', area: 'Accessibility', req: 'NFR-8.2' }, inside && back, `focus ${inside ? 'moved into' : 'stayed outside'} the dialog, Escape ${back ? 'closed' : 'did not close'} it`);
    },
  },
  {
    id: 'crowd',
    story: 'Eight more people pile in. The order still has to get through at once.',
    weight: 3,
    async run(c) {
      const boss = await c.person('Asha Rao', 'desktop', c.at(0, 0));
      const link = await boss.startIncident(`Crowd ${c.tag}`, c.at(0, 0));
      const crowd = await Promise.all(Array.from({ length: 8 }, (_, i) => c.person(`Volunteer ${String.fromCharCode(65 + i)}`, 'phone', c.at(-120 + i * 34, 70))));
      const joins = await Promise.all(crowd.map(async (p) => {
        const t0 = Date.now();
        await p.join(link, 'Search team');
        return Date.now() - t0;
      }));
      await c.record({ that: 'Joining stays quick when many join at once', area: 'Performance', req: 'FR-1.3' }, Math.max(...joins) < 8000, `slowest of 8 took ${(Math.max(...joins) / 1000).toFixed(1)} s`);
      const took: number[] = [];
      for (const text of [`Move to the river ${c.tag}`, `Check the east bank ${c.tag}`]) {
        await Promise.all(crowd.map((p) => p.go('Talk')));
        await boss.say(text);
        const t0 = Date.now();
        await Promise.all(crowd.map(async (p) => {
          await p.page.getByRole('list', { name: 'Conversation' }).getByText(text).waitFor({ timeout: 12_000 }).catch(() => undefined);
          took.push(Date.now() - t0);
        }));
      }
      const slow = Math.max(...took);
      await c.record({ that: 'With nine people in, a message reaches all of them within two seconds', area: 'Performance', req: 'NFR-8.3' }, slow < 2000, `slowest ${(slow / 1000).toFixed(1)} s`);
      const toGroup = `Searchers, take the footbridge ${c.tag}`;
      await boss.say(toGroup, { to: 'Search team' });
      await c.expect({ that: 'A message to a group reaches every one of its members', area: 'Real-time and multi-user', req: 'FR-4.2' }, 5000, async () => {
        const without = (await Promise.all(crowd.map(async (p) => ((await p.about(toGroup)).length === 1 ? '' : p.name)))).filter(Boolean);
        return { ok: !without.length, saw: without.length ? `it did not reach ${without.join(', ')}` : 'all eight have it, once' };
      });
      await c.expect({ that: 'Everyone is on the list, once', area: 'Real-time and multi-user', req: 'FR-1.4' }, 3000, async () => {
        const rows = await boss.peopleHere();
        const names = new Set(rows.map((r) => r.match(/Volunteer \w|Asha Rao/)?.[0]));
        return { ok: rows.length === 9 && names.size === 9, saw: `${rows.length} rows, ${names.size} names` };
      });
    },
  },
  {
    id: 'explorer',
    story: 'Three people do whatever comes to mind in a random order, with signal coming and going. In the end all screens must agree with what was done.',
    async run(c) {
      const next = rng(c.seed);
      const pick = <T,>(list: T[]): T => list[Math.floor(next() * list.length)];
      const boss = await c.person('Asha Rao', 'desktop', c.at(0, 0));
      const link = await boss.startIncident(`Explore ${c.tag}`, c.at(0, 0));
      const [priya, dev] = await Promise.all([c.person('Priya Nair', 'phone', c.at(70, -40)), c.person('Dev Shah', 'phone', c.at(-70, -40))]);
      await Promise.all([priya.join(link), dev.join(link, 'Medical')]);
      const all = [boss, priya, dev];
      /** What the tester did, which is what every screen must show in the end. */
      const model = { said: [] as Array<{ text: string; for: Person[] }>, marks: [] as string[] };
      const away = new Set<Person>();
      const minutes = Number(process.env.QA_SOAK_MINUTES ?? 0);
      const until = Date.now() + (minutes ? minutes * 60_000 : 22_000);
      const tools = minutes ? await boss.page.context().newCDPSession(boss.page) : null;
      /** Memory still in use once everything that can be freed has been freed. */
      const heap = async (): Promise<number> => {
        if (!tools) return 0;
        for (let i = 0; i < 2; i++) await tools.send('HeapProfiler.collectGarbage');
        return ((await tools.send('Runtime.getHeapUsage')) as { usedSize: number }).usedSize;
      };
      const before = await heap();
      let n = 0;
      while (Date.now() < until && n < 4000) {
        n++;
        const p = pick(all);
        const dice = next();
        if (dice < 0.45) {
          const text = `Note ${n} ${c.tag}`;
          const to = next() < 0.3 ? pick(all.filter((x) => x !== p)) : null;
          await p.say(text, { to: to ? `Only ${to.name}` : undefined });
          model.said.push({ text, for: to ? [p, to] : all });
        } else if (dice < 0.65 && !away.has(p) && model.marks.length < 8) {
          const label = `Spot ${n} ${c.tag}`;
          const i = model.marks.length;
          await p.mark('Place', [c.at(-100 + (i % 4) * 60, 45 + Math.floor(i / 4) * 40)], label);
          model.marks.push(label);
        } else if (dice < 0.8 && p !== boss) {
          if (away.has(p)) {
            await p.regainSignal();
            away.delete(p);
          } else {
            await p.loseSignal();
            away.add(p);
          }
        } else if (dice < 0.88 && !away.has(p)) {
          p.did('reloads the page');
          await p.page.reload();
          await p.inside();
        } else await sleep(300);
      }
      for (const p of away) await p.regainSignal();
      for (const p of all) {
        await c.expect({ that: 'In the end everyone has every message meant for them, once, and no other', area: 'State and persistence', req: 'NFR-8.3' }, 9000, async () => {
          const feed = (await p.feed()).join('\n');
          const count = (t: string) => feed.split(t).length - 1;
          const wrong = model.said.map((m) => ({ ...m, n: count(m.text), want: m.for.includes(p) ? 1 : 0 })).filter((m) => m.n !== m.want);
          return { ok: !wrong.length, saw: wrong.length ? `${p.name} has “${wrong[0].text}” ${wrong[0].n} times, should be ${wrong[0].want}` : `${p.name}: ${model.said.length} messages accounted for (seed ${c.seed})` };
        });
        await p.go('Map');
        await c.expect({ that: 'In the end everyone has the same marks on the map', area: 'State and persistence', req: 'FR-4.3' }, 5000, async () => {
          const missing: string[] = [];
          for (const m of model.marks) if ((await p.page.locator('.map').getByLabel(new RegExp(m)).count()) !== 1) missing.push(m);
          return { ok: !missing.length, saw: missing.length ? `${p.name} does not have exactly one ${missing.join(', ')}` : `${p.name}: ${model.marks.length} marks` };
        });
      }
      if (minutes) {
        const grown = ((await heap()) - before) / 1e6;
        await c.record({ that: 'Memory does not keep growing over a long incident', area: 'Long-running', req: 'NFR-8.3' }, grown < 15 + minutes * 2, `${(before / 1e6).toFixed(1)} MB in use at the start, ${grown.toFixed(1)} MB more after ${minutes} min and ${n} actions`);
      }
    },
  },
  {
    id: 'blackout',
    story: 'The link to all drones goes down at once, and comes back.',
    alone: true,
    async run(c) {
      const name = `Gull ${c.tag}`;
      await c.world.addDrones({ name, at: c.at(0, 30), battery: 72 });
      const pilot = await c.person('Asha Rao', 'desktop', c.at(0, -50));
      await pilot.startIncident(`Blackout ${c.tag}`, c.at(0, 0), [name]);
      await pilot.openDrone(name);
      const row = async () => flat(await pilot.page.getByRole('list', { name: 'Drones' }).innerText());
      await c.expect({ that: 'A drone that reports is called live', area: 'Telemetry', req: 'NFR-8.1' }, 6000, async () => ({ ok: /\bLive\b/.test(await row()), saw: await row() }));
      c.log.push({ at: Date.now(), who: 'Simulator', what: 'drops off the network for 10 s' });
      await c.world.break({ kind: 'sim-offline', seconds: 10 });
      await c.expect({ that: 'When the drone link is down, drones are called disconnected', area: 'Telemetry', req: 'NFR-8.1' }, 7000, async () => ({ ok: /Disconnected/.test(await row()), saw: await row() }));
      await c.record({ that: 'People can still talk while the drone link is down', area: 'Network and recovery', req: 'NFR-8.3' }, /\bLive\b/.test(await pilot.ownLink()), flat(await pilot.ownLink()));
      await c.expect({ that: 'Drones come back by themselves', area: 'Network and recovery', req: 'NFR-8.3' }, 18_000, async () => ({ ok: /\bLive\b/.test(await row()), saw: await row() }));
    },
  },
];
