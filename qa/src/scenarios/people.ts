import { metres, sleep } from '../env.js';
import { flat, one } from '../kit.js';
import type { Case, Scenario } from '../kit.js';
import { WORDS } from '../person.js';
import type { Person } from '../person.js';
import { overlaps } from './broad.js';
import { replaySocket } from './trust.js';

export const people: Scenario[] = [
  {
    id: 'join',
    story: 'A link goes out in a group chat. A firefighter opens it on a phone with slow data and taps Join more than once.',
    async run(c) {
      const boss = await c.person('Asha Rao', 'desktop', c.at(0, 0));
      const link = await boss.startIncident(`Fire ${c.tag}`, c.at(0, 0));
      const token = link.split('#')[1] ?? '';
      await c.record(
        { that: 'The invite link cannot be guessed', area: 'Security and permissions', req: 'NFR-8.4' },
        /^[\w-]{20,}$/.test(token) && new Set(token).size > 8,
        `a secret of ${token.length} characters`,
      );
      const priya = await c.person('Priya Nair', 'phone', c.at(60, 40));
      const join = await priya.fillIn(link);
      await priya.page.route('**/api/incident/join', async (r) => {
        await sleep(1200);
        await r.continue().catch(() => undefined);
      });
      priya.did('taps Join three times on slow data');
      const t0 = Date.now();
      // A finger lands where the button was, whether or not the button still wants it.
      const b = await join.boundingBox();
      if (!b) throw new Error('there is no Join button on the screen');
      for (let i = 0; i < 3; i++) {
        await priya.page.mouse.click(b.x + b.width / 2, b.y + b.height / 2);
        await sleep(200);
      }
      await priya.inside();
      await c.record({ that: 'Joining takes seconds, with no account', area: 'Usability', req: 'FR-1.3' }, Date.now() - t0 < 6000, `${((Date.now() - t0) / 1000).toFixed(1)} s from the first tap to the map, on slow data`);
      await sleep(1500);
      const countPriya = async () => (await boss.peopleHere()).filter((t) => t.includes('Priya Nair'));
      await c.always({ that: 'One person who joins appears once', area: 'Functional UI', req: 'FR-1.4' }, 1500, async () => one(await countPriya()));
      priya.did('reloads the page');
      await priya.page.reload();
      await priya.inside();
      await c.always({ that: 'After a reload the person is the same person, still listed once', area: 'State and persistence', req: 'FR-1.4' }, 1500, async () => {
        const list = await countPriya();
        const left = (await boss.peopleWhoLeft()).filter((t) => t.includes('Priya Nair')).length;
        return { ok: list.length === 1 && left === 0, saw: `${list.length} present, ${left} left` };
      });
    },
  },
  {
    id: 'whereabouts',
    story: 'The incident commander needs to know where everyone is, right now, and who has gone.',
    async run(c) {
      const spots = { Asha: c.at(0, 0), Priya: c.at(83, 47), Dev: c.at(-71, -58), Meera: c.at(-90, 61) };
      const boss = await c.person('Asha Rao', 'desktop', spots.Asha);
      const link = await boss.startIncident(`Collapse ${c.tag}`, c.at(0, 0));
      const [priya, dev, meera] = await Promise.all([c.person('Priya Nair', 'phone', spots.Priya), c.person('Dev Shah', 'small phone', spots.Dev), c.person('Meera Iyer', 'phone', spots.Meera)]);
      await Promise.all([priya.join(link), dev.join(link, 'Medical'), meera.join(link, 'Police')]);
      const near = (who: string, at: { lat: number; lng: number }, on = boss) => async () => {
        const seen = await on.map.where(new RegExp(who));
        if (!seen) return { ok: false, saw: `${who} is not on the map` };
        const off = metres(at, seen);
        return { ok: off < 8, saw: `${who} drawn ${off.toFixed(0)} m from where they are` };
      };
      for (const [who, at] of [['Priya', spots.Priya], ['Dev', spots.Dev], ['Meera', spots.Meera]] as const) {
        await c.expect({ that: 'People are on the map where they really are', area: 'Map and geospatial', req: 'FR-2.2' }, 7000, near(who, at));
      }
      const moved = c.at(110, -35);
      await priya.walkTo(moved);
      await c.expect({ that: 'When someone moves, others see it within seconds', area: 'Real-time and multi-user', req: 'FR-2.2' }, 7000, near('Priya', moved));
      await dev.go('Map');
      await c.expect({ that: 'A phone shows people at the same places as the desktop', area: 'Map and geospatial', req: 'FR-2.2' }, 5000, near('Priya', moved, dev));

      await meera.leave();
      await c.expect({ that: 'Someone who left is shown as left and not as present', area: 'Real-time and multi-user', req: 'FR-1.4' }, 4000, async () => {
        const here = (await boss.peopleHere()).some((t) => t.includes('Meera'));
        const left = (await boss.peopleWhoLeft()).some((t) => t.includes('Meera'));
        return { ok: !here && left, saw: `${here ? 'still listed as here' : 'not listed as here'}, ${left ? 'listed as left' : 'not listed as left'}` };
      });
      const after = `Only for those still here ${c.tag}`;
      const leftAt = Date.now();
      await boss.say(after);
      await sleep(2500);
      const still = meera.heard.filter((h) => h.at > leftAt + 1000 && h.text.length > 3);
      await c.record({ that: 'Someone who left gets nothing more', area: 'Security and permissions', req: 'FR-1.4' }, !still.length, still.length ? `${still.length} more messages, such as ${still[0].text.slice(0, 120)}` : 'silence on their connection');
      // Their app hangs up by itself, so ask the server directly: does what their phone once sent still open the door?
      const inside = (await replaySocket(meera, 1500)).filter((m) => m.startsWith('42') && m.length > 200);
      await c.record({ that: 'The old key of someone who left opens nothing', area: 'Security and permissions', req: 'NFR-8.4' }, !inside.length, inside.length ? `it still brings in ${inside.length} messages, such as ${inside[0].slice(0, 120)}` : 'refused');
      await meera.join(link, 'Police');
      await c.expect({ that: 'Someone who left can come back with the same link, as the same person', area: 'State and persistence', req: 'FR-1.4' }, 5000, async () => {
        const here = (await boss.peopleHere()).filter((t) => t.includes('Meera')).length;
        const left = (await boss.peopleWhoLeft()).filter((t) => t.includes('Meera')).length;
        return { ok: here === 1 && left === 0, saw: `${here} times present, ${left} times left` };
      });
      await priya.losePosition();
      await dev.loseSignal();
      await c.expect({ that: 'Someone who drops off is shown as disconnected, which is not the same as left', area: 'Real-time and multi-user', req: 'FR-1.4' }, 20_000, async () => {
        const row = flat((await boss.peopleHere()).find((t) => t.includes('Dev')) ?? 'gone from the list');
        return { ok: /Disconnected/.test(row) && !/\bLive\b/.test(row), saw: row };
      });
      await c.expect({ that: 'The last known place of someone who dropped off stays on the map', area: 'Map and geospatial', req: 'FR-2.2' }, 3000, near('Dev', spots.Dev));
      await c.expect({ that: 'When a phone no longer knows where it is, its last position is shown as old', area: 'Real-time and multi-user', req: 'NFR-8.1' }, 15_000, async () => {
        const row = flat((await boss.peopleHere()).find((t) => t.includes('Priya')) ?? 'gone from the list');
        return { ok: /\b(Delayed|Stale)\b/.test(row), saw: row };
      });
      await dev.regainSignal();
      await c.expect({ that: 'They come back by themselves when the signal returns', area: 'Network and recovery', req: 'NFR-8.3' }, 12_000, async () => {
        const row = flat((await boss.peopleHere()).find((t) => t.includes('Dev')) ?? 'gone from the list');
        return { ok: /\bLive\b/.test(row), saw: row };
      });
    },
  },
  {
    id: 'order',
    story: 'The roof is about to go. The commander orders everyone back and must know who has not got it.',
    async run(c) {
      const boss = await c.person('Asha Rao', 'desktop', c.at(0, 0));
      const link = await boss.startIncident(`Roof ${c.tag}`, c.at(0, 0));
      const [priya, dev] = await Promise.all([c.person('Priya Nair', 'phone', c.at(60, 20)), c.person('Dev Shah', 'small phone', c.at(-60, 30))]);
      await Promise.all([priya.join(link), dev.join(link, 'Medical')]);
      await dev.go('Drones');
      const text = 'Pull back to the main gate now, the roof over bay 3 is going';
      await boss.say(text, { mustConfirm: true });
      const shown = { that: 'An urgent order reaches everyone within two seconds, whatever they were looking at', area: 'Real-time and multi-user', req: 'FR-4.2' } as const;
      const t0 = Date.now();
      await Promise.all([priya, dev].map((p) => c.expect(shown, 6000, async () => {
        const up = (await p.order().count()) > 0 && (await p.order().innerText()).includes(text);
        const s = (Date.now() - t0) / 1000;
        return { ok: up, saw: up ? `${p.name} saw it` : `${p.name} does not have it after ${s.toFixed(0)} s` };
      })));
      for (const p of [priya, dev]) {
        await c.expect({ that: 'The confirm button is on the screen without scrolling, large enough for gloves', area: 'Responsive UI', req: 'NFR-8.2' }, 1500, async () => {
          const box = await p.order().getByRole('button').first().boundingBox();
          const v = p.page.viewportSize();
          if (!box || !v) return { ok: false, saw: 'no confirm button' };
          return { ok: box.y >= 0 && box.y + box.height <= v.height && box.height >= 44, saw: `on a ${v.width}×${v.height} screen it spans ${box.y.toFixed(0)} to ${(box.y + box.height).toFixed(0)}` };
        });
      }
      const next = `Then wait at the gate ${c.tag}`;
      await boss.say(next, { mustConfirm: true });
      await priya.confirm();
      const second = await c.expect({ that: 'When orders come one after the other, each one is shown until it is confirmed', area: 'Functional UI', req: 'FR-4.2' }, 4000, async () => {
        const s = (await priya.order().count()) ? flat(await priya.order().innerText()) : 'no order on the screen';
        return { ok: s.includes(next), saw: s };
      }) && await c.always({ that: 'An order stays on the screen until it is confirmed', area: 'Functional UI', req: 'FR-4.2' }, 1500, async () => {
        const s = (await priya.order().count()) ? flat(await priya.order().innerText()) : 'it was there for a moment, then gone, and nobody had confirmed it';
        return { ok: s.includes(next), saw: s };
      });
      // What cannot be seen cannot be confirmed, and the rest of the story would only repeat the same complaint.
      if (!second) return;
      await priya.confirm();
      const sender = async () => flat((await boss.about(text))[0] ?? 'the order is not in the conversation');
      await c.expect({ that: 'The sender can see exactly who has not confirmed', area: 'Usability', req: 'FR-4.2' }, 5000, async () => {
        const s = await sender();
        const waiting = s.split(/waiting for/i)[1] ?? '';
        return { ok: waiting.includes('Dev') && !waiting.includes('Priya'), saw: s };
      });
      await dev.confirm();
      await dev.confirm();
      await c.expect({ that: 'The sender sees when everyone has confirmed', area: 'Real-time and multi-user', req: 'FR-4.2' }, 5000, async () => {
        const s = await sender();
        return { ok: /everyone confirmed/i.test(s), saw: s };
      });
    },
  },
  {
    id: 'boundary',
    story: 'The wind turns and the no-go area moves. Nobody may be left looking at the old one.',
    async run(c) {
      const boss = await c.person('Asha Rao', 'desktop', c.at(0, -120));
      const link = await boss.startIncident(`Gas ${c.tag}`, c.at(0, 0));
      const priya = await c.person('Priya Nair', 'phone', c.at(100, -130));
      await priya.join(link);
      const box = (e: number, n: number) => [c.at(e - 35, n - 25), c.at(e + 35, n - 25), c.at(e + 35, n + 25), c.at(e - 35, n + 25)];
      const label = `Gas side ${c.tag}`;
      const sees = (wanted: ReturnType<typeof box>) => async () => {
        await priya.go('Map');
        const all = await priya.map.shapes(new RegExp(label));
        if (all.length !== 1) return { ok: false, saw: `${all.length} areas called “${label}” on Priya’s map` };
        const off = Math.max(...wanted.map((w) => Math.min(...all[0].map((p) => metres(w, p)))));
        return { ok: off < 8, saw: `its corners are within ${off.toFixed(0)} m of where they were drawn` };
      };
      await boss.mark('Area', box(-45, 45), label);
      await c.expect({ that: 'An area one person draws is at the same place on everyone’s map within seconds', area: 'Map and geospatial', req: 'FR-4.3' }, 4000, sees(box(-45, 45)));
      await boss.redraw(label, c.at(-60, 55), box(40, 60));
      await c.expect({ that: 'When an area changes, everyone sees only the new one', area: 'Real-time and multi-user', req: 'FR-4.3' }, 4000, sees(box(40, 60)));
      const tank = `Tank 3 ${c.tag}`;
      await priya.mark('Place', [c.at(-45, -45)], tank);
      await c.expect({ that: 'A thing someone points at is at the same spot for the others', area: 'Map and geospatial', req: 'FR-4.3' }, 4000, async () => {
        const p = await boss.map.where(new RegExp(tank), true);
        if (!p) return { ok: false, saw: 'the mark is not on the commander’s map' };
        const off = metres(p, c.at(-45, -45));
        return { ok: off < 6, saw: `${off.toFixed(0)} m from the spot that was tapped` };
      });
    },
  },
  {
    id: 'dead-spot',
    story: 'A firefighter goes down a stairwell with no signal, reports something, and comes back up.',
    async run(c) {
      const boss = await c.person('Asha Rao', 'desktop', c.at(0, 0));
      const link = await boss.startIncident(`Stairwell ${c.tag}`, c.at(0, 0));
      const priya = await c.person('Priya Nair', 'phone', c.at(50, 30));
      await priya.join(link);
      await priya.go('Talk');
      await sleep(1200);

      priya.loseReplies();
      const once = `Water is on ${c.tag}`;
      await priya.say(once);
      await sleep(6500);
      await priya.regainSignal();
      await c.expect({ that: 'After a lost reply the message is there once', area: 'Network and recovery', req: 'NFR-8.3' }, 8000, async () => ({ ...one(await boss.about(once)) }));
      await c.always({ that: 'Retrying does not repeat a message for the others', area: 'Network and recovery', req: 'NFR-8.3' }, 4000, async () => one(await boss.about(once)));

      for (const what of ['Engine 2 is here', 'Water supply is ready', 'North door is open', 'Two people are out']) await boss.say(`${what} ${c.tag}`);
      await c.expect({ that: 'What others say arrives', area: 'Real-time and multi-user', req: 'FR-4.2' }, 4000, async () => one(await priya.about(`Two people are out ${c.tag}`)));
      await priya.loseSignal();
      await priya.say(`Going up now ${c.tag}`);
      await c.expect({ that: 'The phone says it is disconnected within ten seconds', area: 'Network and recovery', req: 'NFR-8.1' }, 10_000, async () => {
        const s = flat(await priya.ownLink());
        return { ok: /Disconnected/.test(s), saw: s };
      });
      await c.expect({ that: 'What I just wrote stays in view when a warning takes up room', area: 'Usability', req: 'NFR-8.2' }, 3000, async () => {
        const last = priya.page.getByRole('list', { name: 'Conversation' }).getByRole('listitem').last();
        const part = await last.evaluate((e) => new Promise<number>((r) => new IntersectionObserver(([x]) => r(x.intersectionRatio)).observe(e)));
        return { ok: part > 0.95, saw: `${Math.round(part * 100)}% of the newest message is in view` };
      });
      const stuck = `Stairwell B is blocked ${c.tag}`;
      await priya.say(stuck);
      await c.expect({ that: 'A message that has not gone out is shown as not sent', area: 'Functional UI', req: 'NFR-8.3' }, 2500, async () => {
        const s = flat((await priya.about(stuck))[0] ?? 'the message is not shown at all');
        return { ok: /not sent/i.test(s), saw: s };
      });
      const missed = `Lift is safe to use ${c.tag}`;
      await boss.say(missed);
      const nogo = `Bay 2 ${c.tag}`;
      await boss.mark('Area', [c.at(-70, 40), c.at(-30, 40), c.at(-30, 75), c.at(-70, 75)], nogo);
      await tidyWhileCutOff(c, priya);
      await priya.go('People');
      await c.record({ that: 'While cut off, nothing on the screen claims to be live', area: 'Usability', req: 'NFR-8.1' }, !/\bLive\b/.test(await priya.text()), (await priya.text()).match(/[^\n]*\bLive\b[^\n]*/)?.[0] ?? 'no “Live” anywhere');
      await priya.regainSignal();
      await c.expect({ that: 'The waiting message goes out by itself when the signal returns', area: 'Network and recovery', req: 'NFR-8.3' }, 12_000, async () => one(await boss.about(stuck)));
      await c.expect({ that: 'What was said during the gap is there afterwards', area: 'Network and recovery', req: 'NFR-8.3' }, 6000, async () => one(await priya.about(missed)));
      await priya.go('Map');
      await c.expect({ that: 'What was marked during the gap is there afterwards', area: 'Network and recovery', req: 'NFR-8.3' }, 6000, async () => one((await priya.map.shapes(new RegExp(nogo))).map(String)));

      await priya.loseSignal();
      const kept = `Third floor is clear ${c.tag}`;
      await priya.say(kept);
      await sleep(300);
      await priya.closeApp();
      await priya.regainSignal();
      await priya.reopenApp();
      await c.expect({ that: 'A waiting message survives closing the app and still goes out, once', area: 'State and persistence', req: 'NFR-8.3' }, 8000, async () => one(await boss.about(kept)));
    },
  },
];

/** Warnings appear when things go wrong, which is when the screen has the least room. */
async function tidyWhileCutOff(c: Case, p: Person): Promise<void> {
  const bad = await overlaps(p);
  await c.record({ that: 'Nothing on the screen covers or runs into anything else', area: 'Visual UI', req: 'NFR-8.2' }, !bad.length, bad.length ? `while cut off: ${bad.slice(0, 3).join('; ')}` : 'while cut off');
}

/** A row about a person or a drone must say in words how fresh it is. */
export const saysHowFresh = (row: string): boolean => WORDS.test(row);
