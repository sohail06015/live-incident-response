import { metres, sleep, turn } from '../env.js';
import type { Pt } from '../env.js';
import { flat } from '../kit.js';
import type { Case, Scenario } from '../kit.js';
import type { Person } from '../person.js';

const number = (s: string, label: string): number => Number(s.match(new RegExp(`${label}\\s*(-?[\\d.]+)`, 'i'))?.[1] ?? NaN);

/**
 * Every number in a block must be one the drone really reported, each from its own
 * source, so a wrong unit or a mixed-up field has nowhere to hide. Returns those that are not.
 */
async function invented(c: Case, pilot: Person, name: string, id: string, title: string, attribute: string): Promise<string[]> {
  const read = async () => {
    const rows = await pilot.drone(name).getByRole('region', { name: title, exact: true }).locator('dl > div').allInnerTexts();
    return rows.map(flat).flatMap((t) => {
      const m = t.match(/(-?\d+(?:\.\d+)?)\s*(?:%|°C|°|V|m\/s|m|s)?$/);
      return m ? [{ text: t, n: Number(m[1]) }] : [];
    });
  };
  const [real, shown] = await Promise.all([c.world.feed(id, attribute, 3000), sleep(1500).then(read)]);
  if (!real.length || !shown.length) return [`nothing to compare: ${shown.length} numbers shown, ${real.length} reported`];
  const fits = (n: number, r: { low: number; high: number }) => {
    const slack = Math.max(0.06, (r.high - r.low) * 0.75);
    return n >= r.low - slack && n <= r.high + slack;
  };
  const free = new Set(real);
  const left = shown.map((s) => ({ s, can: real.filter((r) => fits(s.n, r)) })).sort((a, b) => a.can.length - b.can.length);
  return left.flatMap(({ s, can }) => {
    const r = can.filter((x) => free.has(x)).sort((a, b) => Math.abs((a.low + a.high) / 2 - s.n) - Math.abs((b.low + b.high) / 2 - s.n))[0];
    if (!r) return [s.text];
    free.delete(r);
    return [];
  });
}

export const drones: Scenario[] = [
  {
    id: 'drone-truth',
    story: 'The pilot switches between drones in a hurry. Every number, the picture and the direction must belong to the drone in the title.',
    weight: 2,
    async run(c) {
      const [a, b, plain] = [`Kite ${c.tag}`, `Owl ${c.tag}`, `Swift ${c.tag}`];
      const [idA, idB] = await c.world.addDrones(
        { name: a, at: c.at(0, 40), battery: 91, camera: true, extras: { gas: { ppm: 412, sensor: 'MQ-2' }, winch: { state: 'locked' } } },
        { name: b, at: c.at(120, -30), battery: 47, camera: true },
        { name: plain, at: c.at(-120, -60), battery: 70, omit: ['battery'] },
      );
      const pilot = await c.person('Asha Rao', 'desktop', c.at(0, -90));
      await pilot.startIncident(`Drones ${c.tag}`, c.at(0, 0), [a, b, plain]);
      await pilot.openDrone(a);
      const battery = (name: string, id: string) => async () => {
        const s = await pilot.block(name, 'Battery');
        const real = (await c.world.drone(id)).battery;
        const shown = number(s, 'Charge');
        return { ok: Math.abs(shown - real) < 2, saw: `${name} shows ${shown}%, the simulator says ${real.toFixed(0)}%` };
      };
      await c.expect({ that: 'Battery shown is the battery of that drone', area: 'Telemetry', req: 'FR-3.2' }, 6000, battery(a, idA));
      await c.expect({ that: 'Data a drone sends that the product has never seen is still shown', area: 'API and data', req: 'FR-3.3' }, 5000, async () => {
        const s = flat(await pilot.drone(a).innerText());
        return { ok: /412/.test(s) && /MQ-2/.test(s) && /locked/i.test(s), saw: `gas reading ${/412/.test(s) ? 'shown' : 'missing'}, winch ${/locked/i.test(s) ? 'shown' : 'missing'}` };
      });
      const belongs = (name: string, id: string) => async () => {
        const got = await c.video.whose(pilot.video(name), [idA, idB]);
        return { ok: got.id === id, saw: `the picture under “${name}” matches ${got.id === idA ? a : got.id === idB ? b : 'neither clearly'} (difference ${got.note})` };
      };
      await c.expect({ that: 'The video belongs to the drone in the title', area: 'Video and media', req: 'FR-3.2' }, 15_000, belongs(a, idA));

      await pilot.openDrone(b);
      await c.expect({ that: 'After switching drones the battery is that of the new one', area: 'Telemetry', req: 'FR-3.2' }, 4000, battery(b, idB));
      await c.expect({ that: 'After switching drones the video is that of the new one', area: 'Video and media', req: 'FR-3.2' }, 10_000, belongs(b, idB));

      await pilot.openDrone(plain);
      await c.expect({ that: 'What a drone does not report is called unavailable', area: 'Telemetry', req: 'NFR-8.1' }, 4000, async () => {
        const s = await pilot.block(plain, 'Battery');
        return { ok: /Unavailable/.test(s), saw: s };
      });

      c.log.push({ at: Date.now(), who: 'Simulator', what: `${a} takes off` });
      await c.world.flying(idA);
      await pilot.openDrone(a);
      await c.expect({ that: 'Height and status are those of the drone right now', area: 'Telemetry', req: 'FR-3.2' }, 6000, async () => {
        const [s, t, d] = [await pilot.block(a, 'Position'), await pilot.block(a, 'Flight'), await c.world.drone(idA)];
        const shown = number(s, 'Height above take-off');
        const status = d.status.replace(/_/g, ' ');
        return { ok: Math.abs(shown - d.height) < 8 && t.includes(status), saw: `shows ${shown} m, “${t}”; the simulator says ${d.height.toFixed(0)} m, ${status}` };
      });

      await c.expect({ that: 'Every number shown about a drone is one it really reported', area: 'Telemetry', req: 'FR-3.2' }, 7000, async () => {
        const wrong = (await Promise.all([['Position', 'global_position'], ['Battery', 'battery'], ['Attitude', 'attitude']].map(([t, attr]) => invented(c, pilot, a, idA, t, attr)))).flat();
        return { ok: !wrong.length, saw: wrong.length ? `the drone never reported: ${wrong.join('; ')}` : 'position, battery and attitude agree with the raw feed' };
      });
      await c.expect({ that: 'The speed shown is how fast the drone really moves, in the unit it says', area: 'Telemetry', req: 'FR-3.2' }, 14_000, async () => {
        const from = await c.world.drone(idA);
        const t0 = Date.now();
        await sleep(1500);
        const [to, shown] = [await c.world.drone(idA), number(await pilot.block(a, 'Position'), 'Speed')];
        const real = metres({ lat: from.latitude, lng: from.longitude }, { lat: to.latitude, lng: to.longitude }) / ((Date.now() - t0) / 1000);
        // Hovering proves nothing: zero is zero in every unit.
        return { ok: real > 3 && Math.abs(shown - real) < 3, saw: `shows ${shown} m/s, it covers ${real.toFixed(1)} m each second` };
      });
      await c.expect({ that: 'The height written on the map is the height above the ground', area: 'Map and geospatial', req: 'FR-2.3' }, 4000, async () => {
        const [s, d] = [await pilot.map.label(new RegExp(`^${a}`)), await c.world.drone(idA)];
        return { ok: Math.abs(Number(s.match(/(-?\d+) m\b/)?.[1] ?? NaN) - d.height) < 8, saw: `the map says “${s}”, the simulator says ${d.height.toFixed(0)} m` };
      });

      for (const [name, id] of [[a, idA], [b, idB]] as const) {
        await c.expect({ that: 'Drones are on the map where they really are', area: 'Map and geospatial', req: 'FR-2.3' }, 5000, async () => {
          const d = await c.world.drone(id);
          const seen = await pilot.map.where(new RegExp(`^${name}`));
          if (!seen) return { ok: false, saw: `${name} is not on the map` };
          const off = metres({ lat: d.latitude, lng: d.longitude }, seen);
          // In flight it covers 10 m a second, and the picture is refreshed once a second.
          return { ok: off < (d.height > 1 ? 30 : 8), saw: `${name} drawn ${off.toFixed(0)} m from where it is` };
        });
        await c.expect({ that: 'The map shows which way each drone is looking', area: 'Map and geospatial', req: 'FR-2.3' }, 5000, async () => {
          const d = await c.world.drone(id);
          const seen = await pilot.map.coneBearing(new RegExp(`${name} looks at`), { lat: d.latitude, lng: d.longitude });
          if (seen === null) return { ok: false, saw: `no view direction drawn for ${name}` };
          const off = turn(seen, d.heading);
          return { ok: off < 12, saw: `${name} faces ${d.heading.toFixed(0)}°, drawn at ${seen.toFixed(0)}°` };
        });
      }
    },
  },
  {
    id: 'frozen-picture',
    story: 'The picture freezes on an empty corridor. Nobody may believe it is live.',
    weight: 2,
    async run(c) {
      const name = `Heron ${c.tag}`;
      const [id] = await c.world.addDrones({ name, at: c.at(0, 30), battery: 88, camera: true });
      const pilot = await c.person('Asha Rao', 'desktop', c.at(0, -60));
      await pilot.startIncident(`Corridor ${c.tag}`, c.at(0, 0), [name]);
      await pilot.openDrone(name);
      const live = async () => {
        const [label, moving] = await Promise.all([pilot.videoLabel(name), c.video.moves(pilot.video(name))]);
        return { ok: /\bLive\b/.test(label) && moving, saw: `label “${label}”, picture ${moving ? 'moving' : 'still'}` };
      };
      await c.expect({ that: 'A moving picture is called live', area: 'Video and media', req: 'FR-3.2' }, 15_000, live);
      c.log.push({ at: Date.now(), who: 'Simulator', what: `freezes the video of ${name}` });
      await c.world.break({ kind: 'video-freeze', deviceId: id, seconds: 14 });
      await c.expect({ that: 'A picture that stopped is no longer called live within eight seconds', area: 'Video and media', req: 'NFR-8.1' }, 9000, async () => {
        const [label, moving] = await Promise.all([pilot.videoLabel(name), c.video.moves(pilot.video(name))]);
        return { ok: !moving && !/\bLive\b/.test(label), saw: `label “${label}”, picture ${moving ? 'moving' : 'still'}` };
      });
      await c.expect({ that: 'The picture comes back by itself', area: 'Network and recovery', req: 'NFR-8.3' }, 25_000, live);
    },
  },
  {
    id: 'silent-drone',
    story: 'A drone goes quiet mid-flight, and another one reports through a slow, jumbled link.',
    async run(c) {
      const [quiet, late] = [`Crow ${c.tag}`, `Tern ${c.tag}`];
      const [idQ, idL] = await c.world.addDrones({ name: quiet, at: c.at(-60, 40), battery: 80 }, { name: late, at: c.at(60, 0), battery: 85 });
      const pilot = await c.person('Asha Rao', 'desktop', c.at(0, -90));
      await Promise.all([pilot.startIncident(`Field ${c.tag}`, c.at(0, 0), [quiet, late]), c.world.flying(idL)]);
      await pilot.openDrone(quiet);
      const position = async () => pilot.block(quiet, 'Position');
      await c.expect({ that: 'A drone that reports is called live', area: 'Telemetry', req: 'NFR-8.1' }, 6000, async () => {
        const s = await position();
        return { ok: /\bLive\b/.test(s), saw: s };
      });
      c.log.push({ at: Date.now(), who: 'Simulator', what: `${quiet} stops reporting; ${late} reports 5 to 7.5 s late and out of order` });
      await Promise.all([c.world.break({ kind: 'socket-drop', deviceId: idQ, value: 100 }), c.world.break({ kind: 'socket-delay', deviceId: idL, value: 5000 })]);
      const silentSince = Date.now();

      const quietly = async () => {
        await c.expect({ that: 'A drone that went quiet stops being called live within seven seconds', area: 'Telemetry', req: 'NFR-8.1' }, 7000, async () => {
          const s = await position();
          return { ok: !/\bLive\b/.test(s), saw: s };
        });
        await c.expect({ that: 'After more than ten silent seconds it is called stale, with its age', area: 'Telemetry', req: 'NFR-8.1' }, Math.max(1000, 14_000 - (Date.now() - silentSince)), async () => {
          const s = await position();
          return { ok: /Stale/.test(s) && /\d+\s?s old/.test(s), saw: s };
        });
      };
      const orderly = async () => {
        await sleep(8000);
        // It flies in a straight line, so on the map it may pause but never go back.
        const path: Pt[] = [];
        let live = '';
        const until = Date.now() + 18_000;
        while (Date.now() < until) {
          const p = await pilot.map.where(new RegExp(`^${late}`));
          if (p) path.push(p);
          const row = flat((await pilot.page.getByRole('list', { name: 'Drones' }).getByRole('listitem').filter({ hasText: late }).innerText()) ?? '');
          if (/\bLive\b/.test(row)) live = row;
          await sleep(200);
        }
        const start = path[0];
        const end = path.at(-1) ?? start;
        const span = metres(start, end) || 1;
        const along = path.map((p) => ((p.lat - start.lat) * (end.lat - start.lat) + (p.lng - start.lng) * (end.lng - start.lng)) / ((end.lat - start.lat) ** 2 + (end.lng - start.lng) ** 2 || 1) * span);
        const back = along.reduce((worst, v, i) => (i ? Math.min(worst, v - along[i - 1]) : 0), 0);
        await c.record({ that: 'Late, jumbled reports never move a drone backwards', area: 'Telemetry', req: 'NFR-8.1' }, span > 60 && back > -2.5, `over ${span.toFixed(0)} m of flight the largest step back was ${Math.abs(back).toFixed(0)} m`);
        await c.record({ that: 'Data that is five seconds old is never called live', area: 'Telemetry', req: 'NFR-8.1' }, !live, live || 'never called live');
      };
      await Promise.all([quietly(), orderly()]);
      await c.world.repair('socket-drop', idQ);
      await c.expect({ that: 'It is live again once it reports again', area: 'Network and recovery', req: 'NFR-8.3' }, 6000, async () => {
        const s = await position();
        return { ok: /\bLive\b/.test(s), saw: s };
      });
    },
  },
  {
    id: 'ask-drone',
    story: 'Someone on the ground needs eyes behind building C. Then a hazmat officer arrives and has two minutes to catch up.',
    async run(c) {
      const name = `Ibis ${c.tag}`;
      await c.world.addDrones({ name, at: c.at(0, -40), battery: 77 });
      const pilot = await c.person('Asha Rao', 'desktop', c.at(0, -100));
      const link = await pilot.startIncident(`Break-in ${c.tag}`, c.at(0, 0), [name]);
      const priya = await c.person('Priya Nair', 'phone', c.at(90, -20));
      await priya.join(link, 'Police');
      const spot = c.at(-50, 40);
      const question = `Is anyone behind building C ${c.tag}`;
      await priya.askDrone(spot, question);
      await pilot.go('Drones');
      const card = pilot.page.getByRole('region', { name: /requests to the drone team/i }).getByRole('listitem').filter({ hasText: question });
      await c.expect({ that: 'A request for a drone view reaches the pilot within seconds', area: 'Real-time and multi-user', req: 'FR-4.1' }, 3000, async () => ({ ok: (await card.count()) === 1, saw: `${await card.count()} requests` }));
      await c.expect({ that: 'The request tells the pilot exactly where', area: 'End-to-end workflow', req: 'FR-4.4' }, 4000, async () => {
        const place = card.getByRole('button').first();
        const text = flat(await card.innerText());
        const m = text.match(/(-?\d+\.\d{3,}),\s*(-?\d+\.\d{3,})/);
        if (!m || !(await place.count())) return { ok: false, saw: `no place in “${text}”` };
        const off = metres({ lat: +m[1], lng: +m[2] }, spot);
        return { ok: off < 8, saw: `the place it names is ${off.toFixed(0)} m from the spot that was tapped` };
      });
      await card.getByRole('button', { name: 'Accept' }).click({ timeout: 2000 }).catch(() => undefined);
      await c.expect({ that: 'The person who asked sees that it was accepted', area: 'End-to-end workflow', req: 'FR-4.1' }, 4000, async () => {
        const s = flat((await priya.about(question))[0] ?? 'the request is not in the conversation');
        return { ok: /accepted/i.test(s), saw: s };
      });
      const jpeg = await pilot.page.screenshot({ type: 'jpeg', quality: 50, clip: { x: 300, y: 60, width: 700, height: 500 } });
      const caption = `Fire has reached the stairwell ${c.tag}`;
      await priya.sharePhoto(jpeg, caption);
      await c.expect({ that: 'A photo from the ground reaches the others', area: 'End-to-end workflow', req: 'FR-4.1' }, 4000, async () => {
        await pilot.go('Talk');
        const img = pilot.page.getByRole('listitem').filter({ hasText: caption }).getByRole('img');
        const w = (await img.count()) ? await img.evaluate((e) => (e as HTMLImageElement).naturalWidth) : 0;
        return { ok: w > 50, saw: w ? `a picture ${w} px wide` : 'no picture' };
      });
      const second = `All quiet at the gate ${c.tag}`;
      await priya.sharePhoto(await plain(pilot, 'rgb(20,60,220)'), second);
      const third = `Smoke from the roof ${c.tag}`;
      await priya.sharePhoto(await plain(pilot, 'rgb(220,40,20)'), third);
      const blue = pilot.page.getByRole('listitem').filter({ hasText: second });
      await blue.getByRole('button', { name: /open photo/i }).click();
      await c.expect({ that: 'Opening a photo shows that photo, not another', area: 'Functional UI', req: 'FR-4.1' }, 4000, async () => {
        const [w, r, b] = await blue.getByRole('img').evaluate((e) => {
          const img = e as HTMLImageElement;
          const k = document.createElement('canvas');
          k.width = k.height = 1;
          const g = k.getContext('2d');
          g?.drawImage(img, 0, 0, 1, 1);
          const d = g?.getImageData(0, 0, 1, 1).data ?? [0, 0, 0];
          return [img.naturalWidth, d[0], d[2]];
        });
        return { ok: w > 400 && b > r, saw: `under “${second}” there is a ${b > r ? 'blue' : 'red'} picture, ${w} px wide; the blue one was sent` };
      });
      await pilot.page.getByRole('listitem').filter({ hasText: caption }).getByRole('button', { name: /where it was taken/i }).click();
      await c.expect({ that: 'A photo leads to the place where it was taken', area: 'Map and geospatial', req: 'FR-4.4' }, 4000, async () => {
        const off = metres(await pilot.map.middle(), c.at(90, -20));
        return { ok: off < 10, saw: `the map goes to a place ${off.toFixed(0)} m from where the photographer stood` };
      });
      await pilot.map.scale();
      const area = `Suspect side ${c.tag}`;
      await pilot.mark('Area', [c.at(-80, 20), c.at(-30, 20), c.at(-30, 60), c.at(-80, 60)], area);
      const order = `Nobody enters building C ${c.tag}`;
      await pilot.say(order, { mustConfirm: true });
      await priya.order().waitFor();
      await priya.confirm();
      await late(c, link, [area, order, question]);
    },
  },
];

/** A photo of one colour, to tell photos apart. */
async function plain(p: Person, colour: string): Promise<Buffer> {
  const url = await p.page.evaluate((col) => {
    const k = document.createElement('canvas');
    k.width = 800;
    k.height = 500;
    const g = k.getContext('2d');
    if (g) {
      g.fillStyle = col;
      g.fillRect(0, 0, 800, 500);
    }
    return k.toDataURL('image/jpeg', 0.7);
  }, colour);
  return Buffer.from(url.split(',')[1], 'base64');
}

async function late(c: Case, link: string, mustRead: string[]): Promise<void> {
  const officer = await c.person('Kabir Sen', 'phone', c.at(120, 60));
  await officer.join(link, 'Utility / hazmat');
  const t0 = Date.now();
  if (await officer.order().count()) await officer.confirm();
  await officer.go('Brief');
  await c.expect({ that: 'Someone who arrives late can read what matters in one place, without asking anyone', area: 'State and persistence', req: 'FR-5.1' }, 4000, async () => {
    const s = await officer.text();
    const missing = mustRead.filter((m) => !s.includes(m));
    return { ok: !missing.length, saw: missing.length ? `the brief lacks: ${missing.join('; ')}` : `area, order and open request, ${((Date.now() - t0) / 1000).toFixed(0)} s after joining` };
  });
}
