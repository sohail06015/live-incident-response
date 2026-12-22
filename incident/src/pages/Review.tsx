import { useEffect, useMemo, useState } from 'react';
import { ageText, describe, isSample, replay } from '@cockpit/protocol';
import type { IncidentEvent, IncidentState } from '@cockpit/protocol';
import { ApiError, blobUrl, call, store } from '../net/api';
import { bug } from '../net/flags';
import { clockTime } from '../ui/bits';
import { MapView } from '../ui/MapView';
import { TONE, isKey } from '../ui/Side';
import { PhotoCard } from '../ui/Talk';
import { Unlocked } from './Front';

interface Record_ {
  events: IncidentEvent[];
  integrity: { ok: boolean; count: number; brokenAt?: number };
}

const count = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`;

export function Review({ id }: { id: string }) {
  return <Unlocked>{(key, reject) => <Load id={id} apiKey={key} reject={reject} />}</Unlocked>;
}

function Load({ id, apiKey, reject }: { id: string; apiKey: string; reject: () => void }) {
  const [rec, setRec] = useState<Record_ | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    call<Record_>(`/api/operator/incidents/${id}/record`, { key: apiKey, session: store.get<{ session: string }>(`reader:${id}`)?.session }).then(setRec, (e: ApiError) => (e.status === 401 ? reject() : setError(e.message)));
  }, [id, apiKey, reject]);
  if (!rec) {
    return (
      <main className="gone">
        <h1>{error || 'Opening the record…'}</h1>
      </main>
    );
  }
  return <Reader rec={rec} apiKey={apiKey} id={id} />;
}

const FILTERS = {
  key: ['Key moments', isKey],
  all: ['Everything', (e: IncidentEvent) => !isSample(e)],
  talk: ['Messages', (e: IncidentEvent) => e.type.startsWith('message.')],
  places: ['Places', (e: IncidentEvent) => e.type.startsWith('mark.') || e.type === 'scene.set'],
  people: ['People', (e: IncidentEvent) => e.type.startsWith('person.') || e.type === 'owner.changed'],
  drones: ['Drones', (e: IncidentEvent) => e.type.startsWith('drone.') || e.type.startsWith('request.')],
  sim: ['Simulator', (e: IncidentEvent) => e.type === 'sim.event'],
  moves: ['Movements', isSample],
} as const satisfies Record<string, readonly [string, (e: IncidentEvent) => boolean]>;
type Filter = keyof typeof FILTERS;

/** Who had it, and when. Answers "who knew". */
function Knew({ e, s }: { e: Extract<IncidentEvent, { type: 'message.sent' }>; s: IncidentState }) {
  const m = s.messages.find((x) => x.id === e.data.id);
  if (!m) return null;
  return (
    <ul className="knew" aria-label="Who received it">
      {m.expected.map((p) => (
        <li key={p}>
          {s.people[p]?.name}: {m.delivered[p] ? `received ${clockTime(m.delivered[p], true)}` : 'never received it'}
          {m.urgent && (m.acked[p] ? `, confirmed ${clockTime(m.acked[p], true)}` : ', did not confirm')}
        </li>
      ))}
    </ul>
  );
}

function Reader({ rec, apiKey, id }: { rec: Record_; apiKey: string; id: string }) {
  const events = useMemo(() => {
    if (!bug('record-wrong-author')) return rec.events;
    const sender = new Map(rec.events.flatMap((e) => (e.type === 'message.sent' ? [[e.data.id, e.actor] as const] : [])));
    return rec.events.map((e) => (e.type === 'message.acked' ? { ...e, actor: sender.get(e.data.id) ?? e.actor } : e));
  }, [rec]);
  const final = useMemo(() => replay(events), [events]);
  const start = final.startedAt;
  const end = final.endedAt ?? events.at(-1)?.at ?? start;
  const [at, setAt] = useState(end);
  const [playing, setPlaying] = useState(false);
  const [filter, setFilter] = useState<Filter>('key');
  const [query, setQuery] = useState('');
  const then = useMemo(() => replay(events, at), [events, at]);

  useEffect(() => {
    if (!playing) return;
    const step = Math.max(250, (end - start) / 240);
    const t = setInterval(() => setAt((v) => {
      if (v + step < end) return v + step;
      setPlaying(false);
      return end;
    }), 250);
    return () => clearInterval(t);
  }, [playing, start, end]);

  const q = query.trim().toLowerCase();
  const list = events.filter((e) => (q ? !isSample(e) : FILTERS[filter][1](e)) && (!q || describe(e, final).toLowerCase().includes(q)));
  const people = Object.values(final.people);
  const sessions = (pid: string) => {
    const n = events.filter((e) => e.type === 'person.disconnected' && e.data.id === pid).length;
    return n ? `, lost connection ${n === 1 ? 'once' : `${n} times`}` : '';
  };

  const download = () => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([JSON.stringify(rec, null, 2)], { type: 'application/json' }));
    a.download = `incident-${id}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  return (
    <main className="review">
      <header>
        <div className="banner" data-kind={final.kind}>
          <a href="/">All incidents</a>
          <h1>{final.name}</h1>
          <p>
            Started {new Date(start).toLocaleString()}
            {final.endedAt ? `, ended ${new Date(final.endedAt).toLocaleString()}, lasted ${ageText(final.endedAt - start)}` : ', still running'}
          </p>
        </div>
        <p className={`seal ${rec.integrity.ok ? 'ok' : 'bad'}`} role="status">
          {rec.integrity.ok ? `Record intact. ${rec.integrity.count} events, none changed since they were written.` : `This record was altered. It stops matching at event ${rec.integrity.brokenAt}.`}
          {final.endedAt ? ' Read-only.' : ''}
        </p>
        <div className="actions">
          <button type="button" onClick={download}>
            Download record
          </button>
          <button type="button" onClick={() => window.print()}>
            Print report
          </button>
        </div>
      </header>

      <section className="replay" aria-label="Replay">
        <div className="stage">
          <MapView incident={then} frame={null} now={at} up replayed />
        </div>
        <div className="scrub">
          <button type="button" className="primary" onClick={() => {
            if (at >= end) setAt(start);
            setPlaying(!playing);
          }}>
            {playing ? 'Pause' : 'Play'}
          </button>
          <label>
            <span>
              What was known at <strong>{clockTime(at, true)}</strong>, {ageText(at - start)} in: {count(Object.values(then.people).filter((p) => p.leftAt === null).length, 'person', 'people')}, {count(Object.keys(then.marks).length, 'mark')}, {count(then.messages.length, 'message')}
            </span>
            <input type="range" aria-label="Moment" min={start} max={end} step={250} value={at} onChange={(e) => {
              setPlaying(false);
              setAt(Number(e.target.value));
            }} />
          </label>
        </div>
      </section>

      <section className="who">
        <h2>Who took part</h2>
        <table>
          <thead>
            <tr>
              <th>Name</th>
              <th>Role</th>
              <th>Joined</th>
              <th>Left</th>
            </tr>
          </thead>
          <tbody>
            {people.map((p) => (
              <tr key={p.id}>
                <td>{p.name}{p.id === final.ownerId ? ' (owner)' : ''}</td>
                <td>{[p.role, p.org].filter(Boolean).join(', ')}</td>
                <td>{clockTime(p.joinedAt, true)}</td>
                <td>{p.leftAt ? clockTime(p.leftAt, true) : 'Stayed to the end'}{sessions(p.id)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      <section className="log">
        <h2>What happened</h2>
        <div className="filters">
          <input type="search" aria-label="Search the record" placeholder="Search: roof, tank, a name" value={query} onChange={(e) => setQuery(e.target.value)} />
          <div className="chips" role="group" aria-label="Show">
            {(Object.keys(FILTERS) as Filter[]).map((k) => (
              <button key={k} type="button" aria-pressed={k === filter && !q} onClick={() => {
                setFilter(k);
                setQuery('');
              }}>
                {FILTERS[k][0]}
              </button>
            ))}
          </div>
        </div>
        {!list.length && <p className="empty">Nothing in the record matches.</p>}
        <ol className="timeline" aria-label="Record">
          {list.slice(0, 1500).map((e) => (
            <li key={e.seq} className={`tl tl-${TONE[e.type] ?? 'plain'}${e.at > at ? ' later' : ''}`}>
              <button type="button" className="when" aria-label={`Go to ${clockTime(e.at, true)}`} onClick={() => setAt(e.at)}>
                <time dateTime={new Date(e.at).toISOString()}>{clockTime(e.at, true)}</time>
              </button>
              <div>
                <span>{describe(e, final)}</span>
                {e.type === 'message.sent' && <Knew e={e} s={final} />}
                {e.type === 'photo.shared' && (
                  <ul>
                    <PhotoCard p={{ ...e.data, from: e.actor, at: e.at }} incident={final} load={() => blobUrl(`/api/operator/incidents/${id}/photo/${e.data.id}`, { 'x-operator-key': apiKey })} />
                  </ul>
                )}
              </div>
            </li>
          ))}
        </ol>
      </section>
    </main>
  );
}
