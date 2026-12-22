import { useCallback, useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import { ageText } from '@cockpit/protocol';
import type { LatLng } from '@cockpit/protocol';
import { ApiError, call, store, uid } from '../net/api';
import { go } from '../nav';
import { flipTheme, theme } from '../theme';
import { Chips, Icon } from '../ui/bits';
import { Picker } from '../ui/Picker';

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

const KINDS = ['Fire', 'Search', 'Break-in', 'Collapse', 'Flood', 'Other'] as const;
type Kind = (typeof KINDS)[number];
const EXAMPLE: Record<Kind, string> = {
  Fire: 'Fire in warehouse 4',
  Search: 'Missing child near the river',
  'Break-in': 'Alarm at the north gate',
  Collapse: 'Roof fell in at hall 2',
  Flood: 'Water in the lower car park',
  Other: 'Gas smell behind the canteen',
};

/** "18.56130, 73.69440", or nothing when it is not a place on Earth. */
function readPlace(s: string): LatLng | undefined {
  const [lat, lng, more] = s.split(',').map((x) => (x.trim() ? Number(x) : NaN));
  return more === undefined && Math.abs(lat) <= 90 && Math.abs(lng) <= 180 ? { lat, lng } : undefined;
}

function Home({ apiKey, reject }: { apiKey: string; reject: () => void }) {
  const [rows, setRows] = useState<Row[] | null>(null);
  const [drones, setDrones] = useState<Array<{ id: string; name: string; at?: LatLng }>>([]);
  /** null: every drone there is. */
  const [picked, setPicked] = useState<string[] | null>(null);
  const [name, setName] = useState('');
  const [kind, setKind] = useState<Kind>('Fire');
  const [locating, setLocating] = useState(false);
  const [, redraw] = useState(0);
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
  const typed = readPlace(where);
  const center = typed ?? (chosen.find((d) => d.at) ?? drones.find((d) => d.at))?.at;
  const place = (p: LatLng) => {
    setWhere(`${p.lat.toFixed(5)}, ${p.lng.toFixed(5)}`);
    setError('');
  };
  const useMine = () => {
    setLocating(true);
    navigator.geolocation?.getCurrentPosition(
      (p) => {
        setLocating(false);
        place({ lat: p.coords.latitude, lng: p.coords.longitude });
      },
      () => {
        setLocating(false);
        setError('This device did not say where it is. Tap the map instead.');
      },
      { enableHighAccuracy: true, timeout: 8000 },
    );
  };
  const start = async () => {
    if (busy || !name.trim() || !who.trim()) return;
    if (where.trim() && !typed) return setError('That is not a place we can read. Tap the map instead.');
    if (!center) return setError('Tap the map where it is happening.');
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
        <header className="pagehead">
          <h1>Start an incident</h1>
          <button type="button" className="icon-btn" aria-label={theme() === 'dark' ? 'Light screen' : 'Dark screen'} onClick={() => {
            flipTheme();
            redraw((n) => n + 1);
          }}>
            <Icon name={theme() === 'dark' ? 'sun' : 'moon'} />
          </button>
        </header>
        <p className="hint">Takes half a minute. Then you get a link to send to everyone who should help.</p>
        <form
          className="stack roomy"
          onSubmit={(e) => {
            e.preventDefault();
            void start();
          }}
        >
          <Chips tiles label="What kind?" options={KINDS.map((k) => [k, k] as const)} value={kind} onChange={setKind} />
          <label>
            What is happening, and where
            <input value={name} maxLength={80} placeholder={EXAMPLE[kind]} onChange={(e) => setName(e.target.value)} />
          </label>
          <label>
            Your name
            <input value={who} maxLength={60} autoComplete="name" onChange={(e) => setWho(e.target.value)} />
          </label>
          <div className="field">
            <span>Tap the map where it is{typed ? '' : '. Now set to the dock'}</span>
            <Picker at={center} docks={drones.flatMap((d) => (d.at ? [{ name: d.name, at: d.at }] : []))} onPick={place} />
            <div className="placeline">
              <input aria-label="Position as latitude, longitude" value={where} inputMode="text" placeholder="or type latitude, longitude" onChange={(e) => setWhere(e.target.value)} />
              {'geolocation' in navigator && (
                <button type="button" disabled={locating} onClick={useMine}>
                  <Icon name="me" size={18} /> {locating ? 'Looking…' : 'Where I am'}
                </button>
              )}
            </div>
          </div>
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
        <Short label="Running now" all={active} row={(r) => (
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
        )} />
        <h2>Closed records</h2>
        {!closed.length && <p className="empty">Ended incidents are listed here for review.</p>}
        <Short label="Closed records" all={closed} row={(r) => (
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
        )} />
      </section>
    </main>
  );
}

const FEW = 5;
/** The newest few. The rest is one tap or a few letters away, so that a long history does not bury today. */
function Short<T extends { id: string; name: string }>({ label, all, row }: { label: string; all: T[]; row: (r: T) => ReactNode }) {
  const [open, setOpen] = useState(false);
  const [find, setFind] = useState('');
  const hits = all.filter((r) => r.name.toLowerCase().includes(find.trim().toLowerCase()));
  return (
    <>
      {all.length > FEW && <input aria-label={`Find in ${label}`} placeholder="Find by name" value={find} onChange={(e) => setFind(e.target.value)} />}
      <ul className="rows" aria-label={label}>
        {(open ? hits : hits.slice(0, FEW)).map(row)}
      </ul>
      {find && !hits.length && <p className="empty">Nothing with that name.</p>}
      {hits.length > FEW && (
        <button type="button" onClick={() => setOpen(!open)}>
          {open ? 'Show fewer' : `Show all ${hits.length}`}
        </button>
      )}
    </>
  );
}
