import { useCallback, useEffect, useState } from 'react';
import { ageText } from '@cockpit/protocol';
import type { LatLng } from '@cockpit/protocol';
import { ApiError, call, store, uid } from '../net/api';
import { go } from '../nav';

const KEY = 'lir:operator';
export const operatorKey = (): string => sessionStorage.getItem(KEY) ?? '';

export function NeedsKey({ children }: { children: (key: string, reject: () => void) => React.ReactNode }) {
  const [key, setKey] = useState(operatorKey());
  const [draft, setDraft] = useState('');
  const [error, setError] = useState('');
  const reject = useCallback(() => {
    sessionStorage.removeItem(KEY);
    setKey('');
  }, []);
  if (key) return <>{children(key, reject)}</>;
  return (
    <main className="join">
      <h1>Site operator</h1>
      <p>Start an incident, or read the record of a closed one. If someone sent you a link to join, open that link instead.</p>
      <form
        className="stack"
        onSubmit={(e) => {
          e.preventDefault();
          call('/api/operator/incidents', { key: draft }).then(
            () => {
              sessionStorage.setItem(KEY, draft);
              setKey(draft);
            },
            (err: Error) => setError(err.message),
          );
        }}
      >
        <label>
          Operator key
          <input type="password" autoComplete="current-password" value={draft} onChange={(e) => setDraft(e.target.value)} />
        </label>
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        <button type="submit" className="primary big" disabled={!draft}>
          Continue
        </button>
      </form>
    </main>
  );
}

interface Row {
  id: string;
  name: string;
  kind: string;
  status: 'active' | 'ended';
  startedAt: number;
  endedAt: number | null;
  people: number;
  invite?: string;
}

export function Operator() {
  return <NeedsKey>{(key, reject) => <Home apiKey={key} reject={reject} />}</NeedsKey>;
}

const KINDS = ['Fire', 'Search', 'Break-in', 'Collapse', 'Flood', 'Other'];

function Home({ apiKey, reject }: { apiKey: string; reject: () => void }) {
  const [rows, setRows] = useState<Row[] | null>(null);
  const [drones, setDrones] = useState<Array<{ id: string; name: string; at?: LatLng }>>([]);
  /** null: every drone there is. */
  const [picked, setPicked] = useState<string[] | null>(null);
  const [name, setName] = useState('');
  const [kind, setKind] = useState('Fire');
  const [who, setWho] = useState(store.get<string>('operatorname') ?? '');
  const [where, setWhere] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    let on = true;
    const load = () =>
      Promise.all([call<{ incidents: Row[] }>('/api/operator/incidents', { key: apiKey }), call<{ drones: typeof drones }>('/api/operator/drones', { key: apiKey })]).then(
        ([a, b]) => {
          if (!on) return;
          setRows(a.incidents);
          setDrones(b.drones);
        },
        (e: ApiError) => {
          if (e.status === 401) reject();
          else setError(e.message);
        },
      );
    void load();
    const t = setInterval(load, 5000);
    return () => {
      on = false;
      clearInterval(t);
    };
  }, [apiKey, reject]);

  const chosen = drones.filter((d) => !picked || picked.includes(d.id));
  const start = async () => {
    if (busy || !name.trim() || !who.trim()) return;
    const typed = where.split(',').map(Number);
    const center = typed.length === 2 && typed.every(Number.isFinite) ? { lat: typed[0], lng: typed[1] } : chosen.find((d) => d.at)?.at;
    if (!center) return setError('Enter where it is as latitude, longitude.');
    setBusy(true);
    setError('');
    store.set('operatorname', who);
    try {
      const r = await call<{ incidentId: string; session: string }>('/api/operator/incidents', {
        key: apiKey,
        body: { name, kind, ownerName: who, center, drones: chosen.map((d) => d.id), joinKey: uid() },
      });
      store.set(`session:${r.incidentId}`, { session: r.session });
      go(`/live/${r.incidentId}`);
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  };

  const active = rows?.filter((r) => r.status === 'active') ?? [];
  const closed = rows?.filter((r) => r.status === 'ended') ?? [];
  return (
    <main className="home">
      <section>
        <h1>Start an incident</h1>
        <form
          className="stack"
          onSubmit={(e) => {
            e.preventDefault();
            void start();
          }}
        >
          <label>
            What is happening, and where
            <input value={name} maxLength={80} placeholder="Fire in warehouse 4" onChange={(e) => setName(e.target.value)} />
          </label>
          <div className="two">
            <label>
              Kind
              <select value={kind} onChange={(e) => setKind(e.target.value)}>
                {KINDS.map((k) => (
                  <option key={k}>{k}</option>
                ))}
              </select>
            </label>
            <label>
              Your name
              <input value={who} maxLength={60} autoComplete="name" onChange={(e) => setWho(e.target.value)} />
            </label>
          </div>
          <label>
            Position (optional)
            <input value={where} placeholder="Latitude, longitude. Empty: at the first dock" onChange={(e) => setWhere(e.target.value)} />
          </label>
          <fieldset>
            <legend>Drones everyone in it will see</legend>
            {drones.length > 1 && (
              <button type="button" className="link" onClick={() => setPicked(chosen.length ? [] : null)}>
                {chosen.length ? 'Choose none' : 'Choose all'}
              </button>
            )}
            {!drones.length && <p className="empty">No drones are connected.</p>}
            {drones.map((d) => (
              <label key={d.id} className="check">
                <input type="checkbox" checked={chosen.includes(d)} onChange={() => setPicked(chosen.includes(d) ? chosen.filter((x) => x !== d).map((x) => x.id) : [...chosen.map((x) => x.id), d.id])} /> {d.name}
              </label>
            ))}
          </fieldset>
          {error && (
            <p className="error" role="alert">
              {error}
            </p>
          )}
          <button type="submit" className="primary big" disabled={busy || !name.trim() || !who.trim()}>
            {busy ? 'Starting…' : 'Start incident'}
          </button>
        </form>
      </section>
      <section>
        <h2>Running now</h2>
        {!active.length && <p className="empty">{rows ? 'Nothing is running.' : 'Loading…'}</p>}
        <ul className="rows">
          {active.map((r) => (
            <li key={r.id}>
              <a className="row" href={`/join#${r.invite}`}>
                <span className="row-main">
                  <strong>{r.name}</strong>
                  <small>
                    {r.kind} · running {ageText(Date.now() - r.startedAt)} · {r.people} joined
                  </small>
                </span>
                Open
              </a>
            </li>
          ))}
        </ul>
        <h2>Closed records</h2>
        {!closed.length && <p className="empty">Ended incidents are listed here for review.</p>}
        <ul className="rows">
          {closed.map((r) => (
            <li key={r.id}>
              <a className="row" href={`/review/${r.id}`}>
                <span className="row-main">
                  <strong>{r.name}</strong>
                  <small>
                    {new Date(r.startedAt).toLocaleString()} · lasted {ageText((r.endedAt ?? r.startedAt) - r.startedAt)} · {r.people} took part
                  </small>
                </span>
                Review
              </a>
            </li>
          ))}
        </ul>
      </section>
    </main>
  );
}
