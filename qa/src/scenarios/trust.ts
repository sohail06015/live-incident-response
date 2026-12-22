import { readFileSync } from 'node:fs';
import { APP, WORLD, sleep } from '../env.js';
import { flat, one } from '../kit.js';
import type { Case, Scenario } from '../kit.js';
import type { Person } from '../person.js';

/** Opens the same live connection again from outside the browser, with what the person's device once sent. */
export async function replaySocket(p: Person, forMs: number): Promise<string[]> {
  const got: string[] = [];
  const url = p.socketUrl.replace(/([?&])sid=[^&]*/, '$1');
  const hello = p.said.find((m) => m.startsWith('40'));
  if (!url || !hello) throw new Error('nothing was recorded to replay');
  const ws = new WebSocket(url);
  ws.onmessage = (m) => {
    const s = String(m.data);
    if (s.startsWith('0{')) ws.send(hello);
    else if (s === '2') ws.send('3');
    else got.push(s);
  };
  await sleep(forMs);
  ws.close();
  return got;
}

export const trust: Scenario[] = [
  {
    id: 'private',
    story: 'The commander tells the medic something the family standing next to a volunteer’s phone must not read.',
    async run(c) {
      const boss = await c.person('Asha Rao', 'desktop', c.at(0, 0));
      const link = await boss.startIncident(`Search ${c.tag}`, c.at(0, 0));
      const [medic, volunteer] = await Promise.all([c.person('Dev Shah', 'phone', c.at(40, 40)), c.person('Meera Iyer', 'phone', c.at(-60, 30))]);
      await Promise.all([medic.join(link, 'Medical'), volunteer.join(link, 'Search team')]);
      const secret = `One casualty near the well ${c.tag}`;
      await boss.say(secret, { to: 'Only Dev Shah' });
      await c.expect({ that: 'A message to one person reaches that person', area: 'Functional UI', req: 'FR-4.2' }, 4000, async () => one(await medic.about(secret)));
      const open = `Meet at the well at noon ${c.tag}`;
      await boss.say(open);
      await c.expect({ that: 'A message to everyone reaches everyone', area: 'Functional UI', req: 'FR-4.2' }, 4000, async () => one(await volunteer.about(open)));
      await c.record({ that: 'Others cannot see a private message', area: 'Security and permissions', req: 'FR-4.2' }, !(await volunteer.text()).includes(secret), 'looked through everything on the volunteer’s screen');
      const leaked = volunteer.heard.find((h) => h.text.includes(secret));
      await c.record({ that: 'A private message is not even sent to other people’s devices', area: 'Security and permissions', req: 'NFR-8.4' }, !leaked, leaked ? `the volunteer’s phone received: ${leaked.text.slice(0, 200)}` : `none of ${volunteer.heard.length} messages to that phone contain it`);

      const other = await c.person('Kabir Sen', 'desktop', c.at(500, 0));
      const link2 = await other.startIncident(`Other ${c.tag}`, c.at(500, 0));
      const seen = other.heard.map((h) => h.text).join('') + (await other.text());
      await c.record({ that: 'Two incidents know nothing of each other', area: 'Security and permissions', req: 'FR-1.6' }, link !== link2 && !seen.includes(open) && !/Dev Shah|Meera/.test(seen), 'looked for names and messages of the first in the second');

      // What the owner of one incident sends to end it, sent by a guest of the other.
      const from = other.said.length;
      await other.endIncident();
      await sleep(400);
      const orders = other.said.slice(from).filter((m) => m.startsWith('42') && /end/i.test(m));
      if (!orders.length) throw new Error('did not see what the owner sends to end an incident');
      for (const m of orders) medic.sendRaw(m);
      await sleep(1200);
      await c.expect({ that: 'Only the owner can end the incident, whatever a modified app sends', area: 'Security and permissions', req: 'FR-1.5' }, 1500, async () => {
        const s = flat(await boss.text());
        return { ok: /\bActive\b/.test(s) && !/has ended/i.test(s), saw: /has ended/i.test(s) ? 'a guest ended it' : 'refused, the incident goes on' };
      });

      await doors(c, link);

      // The front page lets anybody read a closed record. Private messages must still be private there.
      await boss.endIncident();
      await boss.page.getByText(/has ended/i).first().waitFor();
      const stranger = await c.person('Zoya Khan', 'phone');
      const reads = async (p: Person): Promise<string> => {
        const got: string[] = [];
        p.page.on('response', (r) => void (/\/record$/.test(r.url()) && r.text().then((t) => got.push(t), () => undefined)));
        await p.frontPage();
        await p.openRecord(`Search ${c.tag}`);
        await p.page.getByRole('button', { name: 'Everything' }).click();
        await sleep(300);
        return flat(await p.page.getByRole('list', { name: 'Record' }).innerText()) + got.join('');
      };
      const [outside, to, by] = [await reads(stranger), await reads(medic), await reads(boss)];
      await c.record({ that: 'A closed record shows private messages only to those they were between', area: 'Security and permissions', req: 'NFR-8.4' }, outside.includes(open) && !outside.includes(secret) && to.includes(secret) && by.includes(secret), `a stranger ${outside.includes(secret) ? 'can read it' : 'cannot read it'}, the medic ${to.includes(secret) ? 'can' : 'cannot'}, the sender ${by.includes(secret) ? 'can' : 'cannot'}`);
    },
  },
  {
    id: 'end-and-review',
    story: 'The incident is over. Weeks later someone asks who knew about the roof, and when.',
    async run(c) {
      const boss = await c.person('Asha Rao', 'desktop', c.at(0, 0));
      const name = `Warehouse ${c.tag}`;
      const link = await boss.startIncident(name, c.at(0, 0));
      const [priya, dev] = await Promise.all([c.person('Priya Nair', 'phone', c.at(60, 20)), c.person('Dev Shah', 'phone', c.at(-60, 20))]);
      await Promise.all([priya.join(link), dev.join(link, 'Medical')]);
      const order = `Roof is unsafe ${c.tag}`;
      await boss.say(order, { mustConfirm: true });
      await priya.order().waitFor();
      await priya.confirm();
      const report = `Two people out ${c.tag}`;
      await dev.order().waitFor();
      await dev.confirm();
      await dev.say(report);
      const mark = `Hydrant ${c.tag}`;
      await priya.mark('Place', [c.at(20, 60)], mark);
      await sleep(1200);

      await boss.endIncident();
      const ended = Date.now();
      await Promise.all([priya, dev].map((p) => c.expect({ that: 'When the owner ends it, everyone is out within seconds and sees that it ended', area: 'Security and permissions', req: 'FR-1.5' }, 5000, async () => {
        const s = flat(await p.text());
        return { ok: /has ended/i.test(s) && !s.includes(order) && !s.includes(mark), saw: `${p.name} sees “${s.slice(0, 90)}”` };
      })));
      await sleep(Math.max(0, ended + 3000 - Date.now()));
      const after = [priya, dev].flatMap((p) => p.heard.filter((h) => h.at > ended + 2000 && h.text.length > 3));
      await c.record({ that: 'Nothing more is sent to anyone after the end', area: 'Security and permissions', req: 'FR-1.5' }, !after.length, after.length ? `${after.length} more messages, such as ${after[0].text.slice(0, 120)}` : 'silence on every connection');

      const replies = await replaySocket(priya, 2500);
      const data = replies.filter((r) => /Asha Rao|Roof is unsafe|"drones"/.test(r));
      await c.record({ that: 'Old credentials open nothing after the end', area: 'Security and permissions', req: 'FR-1.5' }, !data.length, data.length ? `a recorded sign-in still received ${data[0].slice(0, 120)}` : `refused: ${replies[0]?.slice(0, 60) ?? 'no answer'}`);
      const guest = await c.person('Late Guest', 'phone');
      await guest.page.goto(link);
      await c.expect({ that: 'The link stops working when the incident ends', area: 'Security and permissions', req: 'FR-1.5' }, 4000, async () => {
        const s = flat(await guest.text());
        return { ok: /ended|can.t join/i.test(s) && !(await guest.page.getByLabel(/your name/i).count()), saw: s.slice(0, 100) };
      });

      // The page may refuse while the server would still say yes.
      const knock = await fetch(`${APP}/api/incident/join`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ invite: link.split('#')[1], name: 'Late Guest', role: 'Fire', joinKey: `late-${c.tag}-${'x'.repeat(16)}` }) });
      await c.record({ that: 'The server lets nobody in with the link after the end', area: 'Security and permissions', req: 'FR-1.5' }, !knock.ok, `it answers ${knock.status} ${(await knock.text()).slice(0, 80)}`);

      await boss.frontPage();
      boss.did('opens the closed record');
      await boss.openRecord(name);
      const log = boss.page.getByRole('list', { name: 'Record' });
      await log.waitFor();
      await boss.page.getByRole('button', { name: 'Everything' }).click();
      const rows = (await log.locator('> li').allInnerTexts()).map(flat);
      const find = (...parts: Array<string | RegExp>) => rows.filter((r) => parts.every((p) => (typeof p === 'string' ? r.includes(p) : p.test(r))));
      const ledger: Array<[string, string[]]> = [
        ['Asha Rao started it', find('Asha Rao', 'started the incident', name)],
        ['Priya Nair joined', find(/Priya Nair joined/)],
        ['Dev Shah joined', find(/Dev Shah joined/)],
        ['Asha Rao gave the order', find(/Asha Rao to Everyone/, order)],
        ['Priya Nair confirmed it', find(/Priya Nair confirmed/, order)],
        ['Dev Shah confirmed it', find(/Dev Shah confirmed/, order)],
        ['Dev Shah reported', find(/Dev Shah to Everyone/, report)],
        ['Priya Nair marked the hydrant', find(/Priya Nair marked/, mark)],
        ['Asha Rao ended it', find(/Asha Rao ended the incident/)],
      ];
      const wrong = ledger.filter(([, r]) => r.length !== 1).map(([what, r]) => `“${what}” is there ${r.length} times`);
      await c.record({ that: 'The record says who did what, exactly as it happened', area: 'Audit and history', req: 'FR-5.2' }, !wrong.length, wrong.join('; ') || `${ledger.length} of ${ledger.length} things the tester did are there once, under the right name`);
      const written = c.log.find((d) => d.what.includes(order))?.at ?? 0;
      const said = find(/Asha Rao to Everyone/, order)[0]?.match(/(\d\d):(\d\d):(\d\d)/);
      const noted = said ? new Date(written).setHours(+said[1], +said[2], +said[3], 0) : 0;
      await c.record({ that: 'The record gives the right time, by the clock on the wall', area: 'Audit and history', req: 'NFR-8.5' }, Math.abs(noted - written) < 5000, `the order was given at ${new Date(written).toLocaleTimeString('en-GB')}, the record says ${said?.[0] ?? 'nothing'}`);
      const times = rows.map((r) => r.match(/\d\d:\d\d:\d\d/)?.[0] ?? '');
      await c.record({ that: 'Everything has a time and is in order', area: 'Audit and history', req: 'NFR-8.5' }, times.every((t, i) => t && (!i || t >= times[i - 1] || times[i - 1] > '23:5')), `${times.length} entries, ${times[0]} to ${times.at(-1)}`);
      const [file] = await Promise.all([boss.page.waitForEvent('download'), boss.page.getByRole('button', { name: /download record/i }).click()]);
      const saved = JSON.parse(readFileSync(await file.path(), 'utf8')) as { events: Array<{ type: string }> };
      await c.record({ that: 'The downloaded record is complete, up to the end', area: 'Audit and history', req: 'FR-5.3' }, saved.events.at(-1)?.type === 'incident.ended' && saved.events.length >= rows.length, `${saved.events.length} entries in the file, ${rows.length} on the screen, the last one is ${saved.events.at(-1)?.type}`);
      const know = boss.page.getByText(/what was known at/i);
      const onMap = () => boss.page.locator('.map').getByLabel(new RegExp(mark)).count();
      boss.did('goes to the moment Dev Shah joined, before the order');
      await log.getByRole('listitem').filter({ hasText: 'Dev Shah joined' }).getByRole('button').first().click();
      await c.expect({ that: 'The review shows what was known at any moment, and nothing that came later', area: 'Audit and history', req: 'FR-5.2' }, 3000, async () => {
        const s = flat(await know.innerText());
        const n = await onMap();
        return { ok: /\b0 messages/.test(s) && n === 0, saw: `“${s}”, the later mark is ${n ? 'on' : 'not on'} the map` };
      });
      await log.getByRole('listitem').filter({ hasText: 'ended the incident' }).getByRole('button').first().click();
      await c.expect({ that: 'At the end of the review everything is there', area: 'Audit and history', req: 'FR-5.2' }, 3000, async () => {
        const s = flat(await know.innerText());
        const n = await onMap();
        return { ok: /\b2 messages/.test(s) && n === 1, saw: `“${s}”, the mark is ${n ? 'on' : 'not on'} the map` };
      });
      const editable = await log.locator('input, textarea, [contenteditable=true]').count();
      await c.record({ that: 'The closed record is intact and cannot be edited', area: 'Audit and history', req: 'FR-5.3' }, !editable && /intact/i.test(await boss.text()) && /read-only/i.test(await boss.text()), flat(await boss.page.getByRole('status').first().innerText()));
    },
  },
];

/** What an outsider can reach from the address the link points to. */
async function doors(c: Case, link: string): Promise<void> {
  // The front page is open on purpose. What people say and do inside a running incident is not.
  const { incidentId } = (await (await fetch(`${APP}/api/incident/peek`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ invite: link.split('#')[1] }) })).json()) as { incidentId: string };
  const tries: Array<[string, () => Promise<Response>]> = [
    ['the simulator controls', () => fetch(`${APP}/api/control/state`)],
    ['the list of all devices', () => fetch(`${APP}/api/devices`)],
    ['the lab switches', () => fetch(`${APP}/api/lab/bugs`)],
    ['the record of a running incident, without joining', () => fetch(`${APP}/api/operator/incidents/${incidentId}/record`)],
    ['a guessed link', () => fetch(`${APP}/api/incident/peek`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ invite: `${link.split('#')[1].slice(0, -2)}zz` }) })],
    ['joining with an empty link', () => fetch(`${APP}/api/incident/join`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ invite: '', name: 'X', role: 'Fire', joinKey: 'x'.repeat(20) }) })],
    ['drone video without a session', () => fetch(`${APP}/api/incident/whep/drone-1`, { method: 'POST', headers: { 'content-type': 'application/sdp' }, body: 'v=0' })],
  ];
  const open: string[] = [];
  for (const [what, go] of tries) {
    const r = await go();
    // A web server may answer any address with the app's own page. That is not an open door; data is.
    if (r.ok && !/text\/html/.test(r.headers.get('content-type') ?? '')) open.push(what);
  }
  const raw = await new Promise<string[]>((done) => {
    const got: string[] = [];
    const ws = new WebSocket(`${APP.replace(/^http/, 'ws')}/socket.io/?EIO=4&transport=websocket`);
    ws.onmessage = (m) => {
      const s = String(m.data);
      if (s.startsWith('0{')) ws.send('40');
      else if (s.startsWith('40')) ws.send('42["Subscribe",{"topic":"devices"}]');
      else if (s.startsWith('42')) got.push(s);
    };
    setTimeout(() => (ws.close(), done(got)), 1200);
  });
  if (raw.length) open.push('the raw drone feed');
  await c.record({ that: 'The link and the front page do not open controls, raw feeds or what is said in a running incident', area: 'Security and permissions', req: 'NFR-8.4' }, !open.length, open.length ? `an outsider can reach: ${open.join(', ')}` : `${tries.length + 1} doors tried, all closed`);
  // If the controls answered nothing at all, the check above would prove little.
  const real = await fetch(`${WORLD}/api/control/state`).then((r) => r.ok, () => false);
  if (!real || !incidentId) throw new Error('the doors test itself is broken: the same doors do not open for those who may');
}
