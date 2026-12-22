import { useCallback, useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import { ROLES, ageText } from '@cockpit/protocol';
import type { LatLng, Role } from '@cockpit/protocol';
import { ApiError, call, store, uid } from '../net/api';
import { bug } from '../net/flags';
import { go } from '../nav';
import { flipTheme, theme } from '../theme';
import { Chips, Icon, PICTURE } from '../ui/bits';
import { initials } from '../ui/MapView';
import { Picker } from '../ui/Picker';
import { Scene } from '../ui/Scene';

const KEY = 'lir:operator';
/** Set only when the online copy is built. */
const DEMO = !!import.meta.env.VITE_PUBLIC_DEMO;

/** Normally there is no key and nobody sees this. Only a server that was locked on purpose asks for one. */
export function Unlocked({ children }: { children: (key: string, reject: () => void) => ReactNode }) {
  const [key, setKey] = useState(sessionStorage.getItem(KEY) ?? '');
  const [locked, setLocked] = useState(false);
  const [draft, setDraft] = useState('');
  const [error, setError] = useState('');
  const reject = useCallback(() => setLocked(true), []);
  if (!locked) return <>{children(key, reject)}</>;
  return (
    <main className="join">
      <h1>This server is locked</h1>
      <p>Whoever runs it has set a key. If someone sent you a link to an incident, open that link instead.</p>
      <form
        className="stack"
        onSubmit={(e) => {
          e.preventDefault();
          call('/api/operator/incidents', { key: draft }).then(
            () => {
              sessionStorage.setItem(KEY, draft);
              setKey(draft);
              setLocked(false);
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

interface Me {
  name: string;
  org: string;
  role: Role;
}

export function Front() {
  const [me, setMe] = useState(store.get<Me>('me'));
  const save = (m: Me | null) => {
    if (m) store.set('me', m);
    else store.del('me');
    setMe(m);
  };
  if (!me?.name) return <Welcome onName={(name) => save({ name, org: '', role: 'Other' })} />;
  return <Unlocked>{(key, reject) => <Home me={me} save={save} apiKey={key} reject={reject} />}</Unlocked>;
}

/** The only question before you are in. */
function Welcome({ onName }: { onName: (name: string) => void }) {
  const [name, setName] = useState('');
  return (
    <main className="welcome">
      <Scene />
      <form
        className="stack"
        onSubmit={(e) => {
          e.preventDefault();
          if (name.trim()) onName(name.trim());
        }}
      >
        <h1>See what is happening, and help</h1>
        <p>One live map for everyone at an emergency. No account and no password, just your name.</p>
        {DEMO && (
          <p className="note">
            This is a public practice copy. Anyone with this address can read what you write and see where you are in it. For a real emergency call your emergency number.
          </p>
        )}
        <label>
          Your name
          <input value={name} maxLength={60} autoComplete="name" autoFocus onChange={(e) => setName(e.target.value)} />
        </label>
        <button type="submit" className="primary big" disabled={!name.trim()}>
          Show me what is happening
        </button>
      </form>
    </main>
  );
}

function ThemeButton() {
  const [, redraw] = useState(0);
  return (
    <button
      type="button"
      className="icon-btn"
      aria-label={theme() === 'dark' ? 'Light screen' : 'Dark screen'}
      onClick={() => {
        flipTheme();
        redraw((n) => n + 1);
      }}
    >
      <Icon name={theme() === 'dark' ? 'sun' : 'moon'} />
    </button>
  );
}

function Home({ me, save, apiKey, reject }: { me: Me; save: (m: Me | null) => void; apiKey: string; reject: () => void }) {
  const [rows, setRows] = useState<Row[] | null>(null);
  const [starting, setStarting] = useState(false);
  const [opening, setOpening] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    let on = true;
    const load = () =>
      call<{ incidents: Row[] }>('/api/operator/incidents', { key: apiKey }).then(
        (a) => {
          if (!on) return;
          setRows(a.incidents);
          setError('');
        },
        (e: ApiError) => {
          if (e.status === 401) reject();
          else setError(e.message);
        },
      );
    void load();
    const t = setInterval(load, 4000);
    return () => {
      on = false;
      clearInterval(t);
    };
  }, [apiKey, reject]);

  const enter = async (r: Row) => {
    if (store.get(`session:${r.id}`)) return go(`/live/${r.id}`);
    if (opening || !r.invite) return;
    setOpening(r.id);
    const joinKey = store.get<string>(`joinkey:${r.invite}`) ?? uid();
    store.set(`joinkey:${r.invite}`, joinKey);
    try {
      const got = await call<{ session: string }>('/api/incident/join', { body: { invite: r.invite, ...me, joinKey: bug('join-twice') ? uid() : joinKey } });
      store.set(`session:${r.id}`, { session: got.session });
      go(`/live/${r.id}`);
    } catch (e) {
      setError((e as Error).message);
      setOpening('');
    }
  };

  const active = rows?.filter((r) => r.status === 'active') ?? [];
  const closed = rows?.filter((r) => r.status === 'ended') ?? [];
  return (
    <main className="home">
      <header className="hello">
        <b className="avatar" data-role={me.role} aria-hidden="true">
          {initials(me.name)}
        </b>
        <div>
          <strong>Hi {me.name}</strong>
          <button type="button" className="link" onClick={() => save(null)}>
            Not you?
          </button>
        </div>
        <label>
          I am here as
          <select value={me.role} onChange={(e) => save({ ...me, role: e.target.value as Role })}>
            {ROLES.map((r) => (
              <option key={r}>{r}</option>
            ))}
          </select>
        </label>
        <ThemeButton />
      </header>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {starting ? (
        <StartForm me={me} apiKey={apiKey} onCancel={() => setStarting(false)} />
      ) : (
        <>
          <section>
            <h1>{active.length ? 'Happening now' : rows ? 'All quiet right now' : 'Looking…'}</h1>
            <Short label="Happening now" className="cards" all={active} row={(r) => (
              <li key={r.id}>
                <button type="button" className="event" data-kind={r.kind} disabled={opening === r.id} onClick={() => void enter(r)}>
                  <Icon name={PICTURE[r.kind] ?? 'warn'} size={34} />
                  <span>
                    <strong>{r.name}</strong>
                    <small>
                      {r.kind}, for {ageText(Date.now() - r.startedAt)}. {r.people} joined
                    </small>
                  </span>
                  <b>{opening === r.id ? 'Opening…' : store.get(`session:${r.id}`) ? 'Go back in' : 'Go in'}</b>
                </button>
              </li>
            )} />
            <button type="button" className="startcard" onClick={() => setStarting(true)}>
              <Icon name="plus" size={30} />
              <span>
                <strong>Something happened? Start an incident</strong>
                <small>Takes half a minute. Everyone you send the link to is in at once.</small>
              </span>
            </button>
          </section>
          {closed.length > 0 && (
            <section>
              <h2>Closed records</h2>
              <Short label="Closed records" all={closed} row={(r) => (
                <li key={r.id}>
                  <a className="row" href={`/review/${r.id}`} data-kind={r.kind}>
                    <i className="disc">
                      <Icon name={PICTURE[r.kind] ?? 'warn'} />
                    </i>
                    <span className="row-main">
                      <strong>{r.name}</strong>
                      <small>
                        {new Date(r.startedAt).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}, lasted {ageText((r.endedAt ?? r.startedAt) - r.startedAt)}, {r.people} took part
                      </small>
                    </span>
                    Review
                  </a>
                </li>
              )} />
            </section>
          )}
        </>
      )}
    </main>
  );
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

function StartForm({ me, apiKey, onCancel }: { me: Me; apiKey: string; onCancel: () => void }) {
  const [drones, setDrones] = useState<Array<{ id: string; name: string; at?: LatLng }>>([]);
  /** null: every drone there is. */
  const [picked, setPicked] = useState<string[] | null>(null);
  const [name, setName] = useState('');
  const [kind, setKind] = useState<Kind>('Fire');
  const [locating, setLocating] = useState(false);
  const [where, setWhere] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    const load = () => call<{ drones: typeof drones }>('/api/operator/drones', { key: apiKey }).then((r) => setDrones(r.drones), (e: Error) => setError(e.message));
    void load();
    const t = setInterval(load, 5000);
    return () => clearInterval(t);
  }, [apiKey]);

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
    if (busy || !name.trim()) return;
    if (where.trim() && !typed) return setError('That is not a place we can read. Tap the map instead.');
    if (!center) return setError('Tap the map where it is happening.');
    setBusy(true);
    setError('');
    try {
      const r = await call<{ incidentId: string; session: string }>('/api/operator/incidents', {
        key: apiKey,
        body: { name, kind, ownerName: me.name, ownerRole: me.role, center, drones: chosen.map((d) => d.id), joinKey: uid() },
      });
      store.set(`session:${r.incidentId}`, { session: r.session });
      go(`/live/${r.incidentId}`);
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  };

  return (
    <section>
      <header className="pagehead">
        <h1>Start an incident</h1>
        <button type="button" onClick={onCancel}>
          <Icon name="back" size={18} /> Back
        </button>
      </header>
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
          <button type="submit" className="primary big" disabled={busy || !name.trim()}>
            {busy ? 'Starting…' : 'Start incident'}
          </button>
        </form>
    </section>
  );
}

const FEW = 5;
/** The newest few. The rest is one tap or a few letters away, so that a long history does not bury today. */
function Short<T extends { id: string; name: string }>({ label, all, row, className = 'rows' }: { label: string; all: T[]; row: (r: T) => ReactNode; className?: string }) {
  const [open, setOpen] = useState(false);
  const [find, setFind] = useState('');
  const hits = all.filter((r) => r.name.toLowerCase().includes(find.trim().toLowerCase()));
  return (
    <>
      {all.length > FEW && <input aria-label={`Find in ${label}`} placeholder="Find by name" value={find} onChange={(e) => setFind(e.target.value)} />}
      <ul className={className} aria-label={label}>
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
