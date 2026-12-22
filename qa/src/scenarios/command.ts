import { metres, sleep } from '../env.js';
import type { Pt } from '../env.js';
import { flat, one } from '../kit.js';
import type { Scenario } from '../kit.js';
import type { Person } from '../person.js';

/** Seconds in "1h 02m", "2m 05s" or "9s". */
const seconds = (s: string): number => {
  const n = (unit: string) => Number(s.match(new RegExp(`(\\d+)\\s*${unit}\\b`))?.[1] ?? 0);
  return n('h') * 3600 + n('m') * 60 + n('s');
};
/** Middle and radius of the incident circle as drawn. */
async function circle(p: Person): Promise<{ at: Pt; radius: number } | null> {
  await p.go('Map');
  const el = p.page.locator('.map path').and(p.page.getByLabel(/^incident area/i));
  const r = (await el.count()) === 1 ? await el.boundingBox() : null;
  if (!r) return null;
  const at = await p.map.point(r.x + r.width / 2, r.y + r.height / 2);
  return { at, radius: metres(at, await p.map.point(r.x + r.width / 2, r.y)) };
}

export const command: Scenario[] = [
  {
    id: 'command',
    story: 'The fire spreads to the next building, a police officer takes over command, and the medics get their own instructions.',
    async run(c) {
      const boss = await c.person('Asha Rao', 'desktop', c.at(0, -110));
      const link = await boss.startIncident(`Market ${c.tag}`, c.at(0, 0));
      const begun = Date.now();
      const [kabir, medic, fire] = await Promise.all([c.person('Kabir Sen', 'phone', c.at(80, -60)), c.person('Dev Shah', 'phone', c.at(-80, -60)), c.person('Priya Nair', 'phone', c.at(30, -90))]);
      await Promise.all([kabir.join(link, 'Police'), medic.join(link, 'Medical'), fire.join(link, 'Fire')]);

      await c.expect({ that: 'Everyone can see who is who', area: 'Functional UI', req: 'FR-2.2' }, 4000, async () => {
        const rows = (await fire.peopleHere()).map(flat);
        const wrong = ([['Kabir Sen', 'Police'], ['Dev Shah', 'Medical'], ['Priya Nair', 'Fire'], ['Asha Rao', 'Owner']] as const).filter(([n, r]) => !rows.some((x) => x.includes(n) && x.includes(r)));
        return { ok: !wrong.length, saw: wrong.length ? `no row says ${wrong.map((w) => w.join(' is ')).join(', ')}` : rows.join(' | ') };
      });

      const spread = c.at(70, 60);
      boss.did('moves the incident area to the next building');
      await boss.page.getByRole('button', { name: 'More' }).click();
      await boss.page.getByRole('menuitem', { name: /incident area/i }).click();
      await boss.tapMap(spread);
      await boss.page.getByRole('dialog').getByRole('textbox').fill('Fire has jumped to the next building');
      await boss.page.getByRole('dialog').getByRole('button', { name: /update for everyone/i }).click();
      await c.expect({ that: 'When the incident moves or grows, everyone sees where it is now', area: 'Map and geospatial', req: 'FR-2.4' }, 4000, async () => {
        const seen = await circle(kabir);
        if (!seen) return { ok: false, saw: 'not exactly one incident area on the map' };
        const off = metres(seen.at, spread);
        return { ok: off < 8 && Math.abs(seen.radius - 80) < 10, saw: `drawn ${off.toFixed(0)} m from the new middle, ${seen.radius.toFixed(0)} m wide around it` };
      });

      const forMedics = `Set up at the school ${c.tag}`;
      await boss.say(forMedics, { to: 'Medical (1)' });
      await c.expect({ that: 'A message to a role reaches the people with that role', area: 'Functional UI', req: 'FR-4.2' }, 4000, async () => one(await medic.about(forMedics)));
      await c.always({ that: 'A message to a role does not reach the others', area: 'Security and permissions', req: 'FR-4.2' }, 1000, async () => {
        const seen = (await fire.about(forMedics)).length;
        return { ok: seen === 0, saw: seen ? 'the firefighter has it too' : 'the firefighter does not have it' };
      });

      const mark = `Ladder ${c.tag}`;
      await fire.mark('Place', [c.at(-60, 50)], mark);
      const has = async (p: Person) => {
        await p.go('Map');
        return p.page.locator('.map').getByLabel(new RegExp(mark)).count();
      };
      await c.expect({ that: 'A place one person marks appears for the others', area: 'Real-time and multi-user', req: 'FR-4.3' }, 4000, async () => ({ ok: (await has(kabir)) === 1, saw: `${await has(kabir)} on Kabir’s map` }));
      fire.did(`removes “${mark}”`);
      await fire.tapMap(c.at(-60, 56));
      await fire.page.getByRole('dialog', { name: new RegExp(mark) }).getByRole('button', { name: /remove it/i }).click();
      await c.expect({ that: 'A mark that was removed is gone for everyone', area: 'Real-time and multi-user', req: 'FR-4.3' }, 4000, async () => ({ ok: (await has(kabir)) === 0, saw: `${await has(kabir)} on Kabir’s map` }));

      for (const p of [boss, medic]) {
        const head = flat(await p.page.getByRole('banner').innerText());
        const real = (Date.now() - begun) / 1000;
        const off = Math.abs(seconds(head.match(/Active\s*([\dhms ]+)/i)?.[1] ?? '') - real);
        await c.record({ that: 'Everyone sees that the incident is active and how long it has been running', area: 'Functional UI', req: 'FR-2.1' }, /Active/.test(head) && off < 6, `${p.name} sees “${head}”, it has really been ${real.toFixed(0)} s`);
      }

      boss.did('hands the incident over to Kabir Sen');
      await boss.page.getByRole('button', { name: 'More' }).click();
      await boss.page.getByRole('menuitem', { name: /hand over/i }).click();
      const to = boss.page.getByRole('dialog').getByRole('combobox');
      await to.selectOption({ label: (await to.locator('option').allTextContents()).find((o) => o.includes('Kabir')) ?? '' });
      await boss.page.getByRole('dialog').getByRole('button', { name: /hand over/i }).click();
      await c.expect({ that: 'Everyone sees who is in charge now', area: 'Real-time and multi-user', req: 'FR-1.5' }, 4000, async () => {
        const owners = (await medic.peopleHere()).map(flat).filter((r) => /\bOwner\b/.test(r));
        return { ok: owners.length === 1 && owners[0].includes('Kabir'), saw: owners.join(' | ') || 'nobody is called owner' };
      });
      await boss.page.getByRole('button', { name: 'More' }).click();
      const still = await boss.page.getByRole('menuitem', { name: /end incident/i }).count();
      await boss.page.getByRole('button', { name: 'More' }).click();
      await c.record({ that: 'Only the owner can end the incident', area: 'Security and permissions', req: 'FR-1.5' }, still === 0, still ? 'the person who handed over can still end it' : 'the person who handed over has no such button');
      await kabir.endIncident();
      await c.expect({ that: 'The new owner can end it for everyone', area: 'End-to-end workflow', req: 'FR-1.5' }, 5000, async () => {
        const s = flat(await boss.text());
        return { ok: /has ended/i.test(s), saw: s.slice(0, 80) };
      });
      await boss.signInAsOperator();
      await boss.page.getByRole('link', { name: new RegExp(`Market ${c.tag}`) }).click();
      await boss.page.getByRole('button', { name: 'Everything' }).click();
      const rows = (await boss.page.getByRole('list', { name: 'Record' }).locator('> li').allInnerTexts()).map(flat);
      const once: Array<[string, RegExp]> = [
        ['Asha moved the incident area', /Asha Rao set the incident area.*jumped to the next building/],
        ['Asha told the medics', new RegExp(`Asha Rao to Medical.*${forMedics}`)],
        ['Priya marked the ladder', new RegExp(`Priya Nair marked.*${mark}`)],
        ['Priya removed the ladder', new RegExp(`Priya Nair removed.*${mark}`)],
        ['Asha handed over to Kabir', /Asha Rao handed.* to Kabir Sen/],
        ['Kabir ended it', /Kabir Sen ended/],
      ];
      const wrong = once.map(([what, re]) => ({ what, n: rows.filter((r) => re.test(r)).length })).filter((x) => x.n !== 1);
      await c.record({ that: 'The record says who did what, exactly as it happened', area: 'Audit and history', req: 'FR-5.2' }, !wrong.length, wrong.map((w) => `“${w.what}” is there ${w.n} times`).join('; ') || `${once.length} of ${once.length} things are there once, under the right name`);
    },
  },
  {
    id: 'walked-in',
    story: 'Someone wanders into the no-go area without noticing, while a drone is about to run out of battery. Somebody has to be told.',
    async run(c) {
      const boss = await c.person('Asha Rao', 'desktop', c.at(0, -110));
      const tired = `Wren ${c.tag}`;
      const [idT] = await c.world.addDrones({ name: tired, at: c.at(110, 90), battery: 21 });
      const link = await boss.startIncident(`Quarry ${c.tag}`, c.at(0, 0), [tired]);
      const meera = await c.person('Meera Iyer', 'phone', c.at(100, -60));
      await meera.join(link, 'Search team');
      await boss.mark('Area', [c.at(-60, 10), c.at(0, 10), c.at(0, 60), c.at(-60, 60)], `Loose rock ${c.tag}`);
      await sleep(1500);
      c.log.push({ at: Date.now(), who: 'Simulator', what: `${tired} takes off with 21% battery` });
      await c.world.command(idT, 'takeoff');
      await c.expect({ that: 'Before a drone runs out of battery, people are told that its view will end', area: 'Usability', req: 'FR-3.2' }, 8000, async () => {
        await boss.go('Brief');
        const s = (await boss.text()).split('\n').find((l) => l.includes(tired) && /battery/i.test(l));
        return { ok: !!s && /2\d%|1\d%/.test(s), saw: s ?? `nothing is said about the battery of ${tired}` };
      });
      const warned = async (p: Person) => /Meera Iyer is inside the no-go area/i.test(await p.text());
      await c.record({ that: 'Nobody is warned about while they are outside the area', area: 'Usability', req: 'FR-4.3' }, !(await warned(boss)), 'no warning yet');
      await meera.walkTo(c.at(-30, 35));
      await c.expect({ that: 'When someone walks into a no-go area, the commander and they themselves are told', area: 'Usability', req: 'FR-4.3' }, 9000, async () => {
        const [a, b] = [await warned(boss), await warned(meera)];
        return { ok: a && b, saw: `commander ${a ? 'told' : 'not told'}, the person ${b ? 'told' : 'not told'}` };
      });
    },
  },
];
