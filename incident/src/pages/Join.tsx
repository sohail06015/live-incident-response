import { useEffect, useState } from 'react';
import { ROLES, ageText } from '@cockpit/protocol';
import type { Role } from '@cockpit/protocol';
import { call, store, uid } from '../net/api';
import { bug } from '../net/flags';
import { go } from '../nav';
import { Chips, Icon, PICTURE } from '../ui/bits';

interface Peek {
  incidentId: string;
  name: string;
  kind: string;
  startedAt: number;
  now: number;
  people: number;
}

/** One link, one name, one tap. */
export function Join({ invite }: { invite: string }) {
  const [peek, setPeek] = useState<Peek | null>(null);
  const [error, setError] = useState('');
  const [name, setName] = useState(store.get<{ name: string }>('me')?.name ?? '');
  const [org, setOrg] = useState(store.get<{ org: string }>('me')?.org ?? '');
  const [role, setRole] = useState<Role>(store.get<{ role: Role }>('me')?.role ?? 'Other');
  const [joining, setJoining] = useState(false);

  useEffect(() => {
    let on = true;
    const look = () =>
      call<Peek>('/api/incident/peek', { body: { invite } }).then(
        (p) => {
          if (!on) return;
          if (store.get(`session:${p.incidentId}`)) go(`/live/${p.incidentId}`);
          else setPeek(p);
          setError('');
        },
        (e: Error & { status?: number }) => {
          if (!on) return;
          setError(e.message);
          if (e.status === 0) setTimeout(look, 2000);
        },
      );
    void look();
    return () => {
      on = false;
    };
  }, [invite]);

  const join = async () => {
    if ((joining && !bug('join-twice')) || !name.trim()) return;
    setJoining(true);
    setError('');
    store.set('me', { name, org, role });
    // The same key on every try, so a repeated or retried join is the same person.
    const joinKey = store.get<string>(`joinkey:${invite}`) ?? uid();
    store.set(`joinkey:${invite}`, joinKey);
    try {
      const r = await call<{ incidentId: string; session: string }>('/api/incident/join', { body: { invite, name, org, role, joinKey: bug('join-twice') ? uid() : joinKey } });
      store.set(`session:${r.incidentId}`, { session: r.session });
      go(`/live/${r.incidentId}`);
    } catch (e) {
      setError((e as Error).message);
      setJoining(false);
    }
  };

  if (!peek) {
    return (
      <main className="gone" aria-busy={!error}>
        <h1>{error ? 'You can’t join' : 'Opening the incident…'}</h1>
        {error && <p role="alert">{error}</p>}
      </main>
    );
  }
  return (
    <main className="join">
      <header className="banner" data-kind={peek.kind}>
        <Icon name={PICTURE[peek.kind] ?? 'warn'} size={34} />
        <div>
          <p>
            {peek.kind}, running for {ageText(peek.now - peek.startedAt)}
          </p>
          <h1>{peek.name}</h1>
          <p>
            {peek.people} {peek.people === 1 ? 'person is' : 'people are'} already in
          </p>
        </div>
      </header>
      <p>Say who you are and you are in. No account, no password.</p>
      <form
        className="stack"
        onSubmit={(e) => {
          e.preventDefault();
          void join();
        }}
      >
        <label>
          Your name
          <input value={name} maxLength={60} autoComplete="name" onChange={(e) => setName(e.target.value)} />
        </label>
        <Chips tiles label="Your role" options={ROLES.map((r) => [r, r] as const)} value={role} onChange={setRole} />
        <label>
          Organisation or crew (optional)
          <input value={org} maxLength={60} autoComplete="organization" onChange={(e) => setOrg(e.target.value)} />
        </label>
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        <button type="submit" className="primary big" disabled={!name.trim() || (joining && !bug('join-twice'))}>
          {joining ? 'Joining…' : 'Join now'}
        </button>
        <ul className="promise">
          <li>
            <Icon name="pin" size={18} /> Next, your phone asks to share your position. Say yes, so that others can find you.
          </li>
          <li>
            <Icon name="clock" size={18} /> Everything you do here, private messages too, is kept in the incident’s record.
          </li>
        </ul>
      </form>
    </main>
  );
}
