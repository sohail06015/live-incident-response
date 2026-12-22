import { useEffect, useMemo, useRef, useState } from 'react';
import type { IncidentState, Message, Photo, Ref } from '@cockpit/protocol';
import { blobUrl } from '../net/api';
import { act, dropPending, myPosition, sessionHeader, show, useRoom, viewerUp } from '../net/room';
import type { Pending } from '../net/room';
import { Icon, clockTime } from './bits';
import { RequestCard } from './Drones';
import { initials } from './MapView';
import { audiences } from './talk-bits';

const names = (ids: string[], s: IncidentState) => ids.map((id) => s.people[id]?.name ?? 'someone').join(', ');

/** What the sender may believe about who has it. */
function receipt(m: Message, s: IncidentState): string {
  const n = m.expected.length;
  if (!n) return 'Nobody else was here yet';
  const missing = m.expected.filter((p) => !m.delivered[p]);
  const got = missing.length ? `Received by ${n - missing.length} of ${n}. Not yet: ${names(missing, s)}` : `Received by ${n === 1 ? names(m.expected, s) : `all ${n}`}`;
  if (!m.urgent) return got;
  const waiting = m.expected.filter((p) => !m.acked[p]);
  return `${got}. ${waiting.length ? `Confirmed by ${n - waiting.length} of ${n}, waiting for ${names(waiting, s)}` : 'Everyone confirmed'}`;
}

export function RefButton({ r }: { r: Ref }) {
  return (
    <button type="button" className="ref" disabled={!r.at} onClick={() => r.at && show(r.at)}>
      <Icon name="pin" size={16} /> {r.label}
    </button>
  );
}

function MessageCard({ m }: { m: Message }) {
  const { incident, me } = useRoom();
  const mine = m.from === me;
  return (
    <li className={`card message${m.urgent ? ' urgent' : ''}${mine ? ' mine' : ''}`}>
      {!mine && <i className="face" data-role={incident.people[m.from]?.role} data-i={initials(incident.people[m.from]?.name ?? '?')} aria-hidden="true" />}
      <p className="meta">
        <strong>{mine ? 'You' : (incident.people[m.from]?.name ?? 'Someone')}</strong> to {m.to !== 'all' && m.to.includes(me) && m.to.length === 1 ? 'you only' : m.toLabel}
        <time>{clockTime(m.at)}</time>
      </p>
      <p className="text">{m.text}</p>
      {m.ref && <RefButton r={m.ref} />}
      {mine && <p className="receipt">{receipt(m, incident)}</p>}
      {!mine && m.urgent && m.expected.includes(me) && <p className="receipt">{m.acked[me] ? 'You confirmed this' : 'Waiting for you to confirm'}</p>}
    </li>
  );
}

function PendingCard({ p, up }: { p: Pending; up: boolean }) {
  const d = p.data as { text?: string; label?: string; toLabel?: string };
  if (p.ghost) {
    return (
      <li className="card message mine">
        <p className="meta">
          <strong>You</strong> to {d.toLabel}
          <time>{clockTime(p.createdAt)}</time>
        </p>
        <p className="text">{d.text}</p>
        <p className="receipt">Sent</p>
      </li>
    );
  }
  return (
    <li className={`card message mine pending${p.error ? ' failed' : ''}`}>
      <p className="meta">
        <strong>{p.error ? 'Not sent' : up ? 'Sending…' : 'Not sent yet'}</strong>
        <time>{clockTime(p.createdAt)}</time>
      </p>
      <p className="text">{d.text ?? d.label ?? 'Your change'}</p>
      <p className="receipt">{p.error ?? (up ? 'Waiting for the server' : 'No connection. It will go out by itself when you are back.')}</p>
      {p.error && (
        <button type="button" onClick={() => dropPending(p.actionId)}>
          Dismiss
        </button>
      )}
    </li>
  );
}

export function PhotoCard({ p, incident, load, onShow }: { p: Photo; incident: IncidentState; load: () => Promise<string>; onShow?: () => void }) {
  const [full, setFull] = useState('');
  const [error, setError] = useState('');
  return (
    <li className="card photo">
      <p className="meta">
        <strong>{incident.people[p.from]?.name ?? 'Someone'}</strong> shared a photo
        <time>{clockTime(p.at)}</time>
      </p>
      <button
        type="button"
        className="picture"
        aria-label={`Open photo: ${p.caption || 'no caption'}`}
        onClick={() => load().then(setFull, () => setError('The full photo could not be loaded. This is the small version.'))}
      >
        <img src={full || p.thumb} alt={p.caption || 'Photo from the scene'} />
      </button>
      {p.caption && <p className="text">{p.caption}</p>}
      {error && <p className="receipt">{error}</p>}
      {p.where && onShow && (
        <button type="button" className="ref" onClick={onShow}>
          <Icon name="pin" size={16} /> Where it was taken
        </button>
      )}
    </li>
  );
}

const QUICK = ['Pull back now', 'I need help here', 'All clear here', 'On my way'];
const LOOK: Record<string, [string, string]> = {
  'Pull back now': ['back', 'q-red'],
  'I need help here': ['sos', 'q-orange'],
  'All clear here': ['check', 'q-green'],
  'On my way': ['walk', 'q-blue'],
};
const PLACED = ['I need help here', 'All clear here'];

function Composer() {
  const s = useRoom();
  const [text, setText] = useState('');
  const [urgent, setUrgent] = useState(false);
  /** These go to everyone at once, so a pocket or a slip of the thumb must not be enough. */
  const [armed, setArmed] = useState('');
  useEffect(() => {
    if (!armed) return;
    const t = setTimeout(() => setArmed(''), 4000);
    return () => clearTimeout(t);
  }, [armed]);
  const list = useMemo(() => audiences(s.incident, s.frame, s.me), [s.incident, s.frame, s.me]);
  const to = list.find((a) => a.key === s.to) ?? list[0];

  const send = (body: string, opts: { urgent?: boolean; ref?: Ref } = {}) => {
    if (!body.trim()) return;
    act('message.send', { to: to.ids, toLabel: to.label.replace(/^Only /, '').replace(/ \(\d+\)$/, ''), text: body.trim(), urgent: opts.urgent ?? urgent, ref: opts.ref ?? s.about ?? undefined });
    setText('');
    setUrgent(false);
    s.set({ about: null });
  };
  const quick = (q: string) => {
    const here = myPosition() ?? s.frame?.people[s.me]?.v;
    const mine = s.incident.people[s.me];
    send(q, { urgent: q !== 'On my way', ref: PLACED.includes(q) && here && mine ? { kind: 'person', id: s.me, label: `${mine.name}’s position`, at: { lat: here.lat, lng: here.lng } } : undefined });
  };

  return (
    <form
      className="composer"
      aria-label="Send a message"
      onSubmit={(e) => {
        e.preventDefault();
        send(text);
      }}
    >
      <div className="quick" role="group" aria-label="Quick messages">
        {QUICK.map((q) => (
          <button
            key={q}
            type="button"
            className={`${LOOK[q][1]}${armed === q ? ' armed' : ''}`}
            onClick={() => {
              if (armed !== q) return setArmed(q);
              setArmed('');
              quick(q);
            }}
          >
            <Icon name={LOOK[q][0]} size={18} />
            {armed === q ? 'Tap again to send' : q}
          </button>
        ))}
      </div>
      {s.about && (
        <p className="about">
          <Icon name="pin" size={16} /> About {s.about.label}
          <button type="button" className="link" onClick={() => s.set({ about: null })}>
            Remove
          </button>
        </p>
      )}
      <div className="to">
        <label>
          To{' '}
          <select value={to.key} onChange={(e) => s.set({ to: e.target.value })}>
            {list.map((a) => (
              <option key={a.key} value={a.key}>
                {a.label}
              </option>
            ))}
          </select>
        </label>
        <label className="check">
          <input type="checkbox" checked={urgent} onChange={(e) => setUrgent(e.target.checked)} /> Must confirm
        </label>
      </div>
      {urgent && <p className="hint">It fills their screen until they tap “Got it”, and you see who has not.</p>}
      <div className="line">
        <input aria-label="Message" value={text} maxLength={500} placeholder="Write a message" onChange={(e) => setText(e.target.value)} />
        <button type="submit" className="primary" disabled={!text.trim()}>
          Send
        </button>
      </div>
    </form>
  );
}

export function TalkPanel() {
  const s = useRoom();
  const { incident, me } = s;
  const up = viewerUp(s);
  const end = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const feed = useMemo(
    () =>
      [
        ...incident.messages.filter((m) => m.to === 'all' || m.from === me || m.to.includes(me)).map((m) => ({ at: m.at, key: m.id, el: <MessageCard key={m.id} m={m} /> })),
        ...incident.photos.map((p) => ({ at: p.at, key: p.id, el: <PhotoCard key={p.id} p={p} incident={incident} load={() => blobUrl(`/api/incident/photo/${p.id}`, sessionHeader())} onShow={() => p.where && show(p.where)} /> })),
        ...Object.values(incident.requests).map((r) => ({ at: r.at, key: r.id, el: <RequestCard key={r.id} id={r.id} canAnswer={false} /> })),
      ].sort((a, b) => a.at - b.at),
    [incident, me],
  );
  const waiting = s.outbox.filter((p) => p.type !== 'message.got' && p.type !== 'message.ack');
  const count = feed.length + waiting.length;
  useEffect(() => {
    if (count) end.current?.scrollIntoView({ block: 'end' });
  }, [count]);
  // A warning or the keyboard takes room away. Whoever was reading the newest message keeps seeing it.
  useEffect(() => {
    const box = list.current;
    if (!box) return;
    let atEnd = box.scrollHeight <= box.clientHeight || !box.querySelector('.first');
    const note = () => (atEnd = box.scrollHeight - box.scrollTop - box.clientHeight < 60);
    const keep = new ResizeObserver(() => atEnd && box.scrollTo({ top: box.scrollHeight }));
    box.addEventListener('scroll', note, { passive: true });
    keep.observe(box);
    return () => {
      box.removeEventListener('scroll', note);
      keep.disconnect();
    };
  }, []);
  return (
    <div className="talk">
      <div className="feed" ref={list}>
        {!count && <FirstSteps />}
        <ul aria-label="Conversation">
          {feed.map((f) => f.el)}
          {waiting.map((p) => (
            <PendingCard key={p.actionId} p={p} up={up} />
          ))}
        </ul>
        <div ref={end} />
      </div>
      <Composer />
    </div>
  );
}

/** What to do when nothing has happened yet: four things, each one tap away. */
function FirstSteps() {
  const s = useRoom();
  const alone = Object.values(s.incident.people).filter((p) => p.leftAt === null).length < 2;
  const steps: Array<[string, string, string, () => void]> = [
    ['invite', 'Bring people in', 'Send a link. They need no account.', () => s.set({ sheet: { type: 'invite' } })],
    ['area', 'Show where it is dangerous', 'Everyone sees it, and is warned when someone walks in.', () => s.set({ tab: 'map', tool: { mode: 'area', points: [] } })],
    ['eye', 'Get a look from above', 'Point at a place and ask what you need to know.', () => s.set({ tab: 'map', tool: { mode: 'look' } })],
    ['camera', 'Show what you see', 'Send a picture from your phone.', () => s.set({ sheet: { type: 'photo' } })],
  ];
  return (
    <section className="first" aria-label="First steps">
      <h3>{alone ? 'You are the first one here' : 'What would you like to do?'}</h3>
      <p className="hint">Messages, pictures and requests will show up here for everyone.</p>
      {steps.map(([icon, name, why, go]) => (
        <button key={name} type="button" className={`s-${icon}`} onClick={go}>
          <i className="disc">
            <Icon name={icon} size={24} />
          </i>
          <span>
            <strong>{name}</strong>
            <small>{why}</small>
          </span>
        </button>
      ))}
    </section>
  );
}

const spoken = new Set<string>();

/** An order that needs confirming takes over the screen: short, large, one button. */
export function UrgentOverlay({ lowered }: { lowered: boolean }) {
  const s = useRoom();
  const { incident, me } = s;
  const asked = new Set(s.outbox.filter((p) => p.type === 'message.ack').map((p) => (p.data as { id: string }).id));
  const open = incident.messages.filter((m) => m.urgent && m.expected.includes(me) && !m.acked[me] && !asked.has(m.id));
  const m = open[0];
  const btn = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!m || spoken.has(m.id)) return;
    spoken.add(m.id);
    btn.current?.focus({ preventScroll: true });
    navigator.vibrate?.([300, 100, 300, 100, 300]);
    // Eyes and hands may be busy: say it out loud too.
    try {
      window.speechSynthesis?.speak(new SpeechSynthesisUtterance(`${incident.people[m.from]?.name ?? ''} says: ${m.text}`));
    } catch {
      /* no speech on this device */
    }
  }, [m, incident.people]);
  if (!m) return null;
  return (
    <div className={`overlay${lowered ? ' overlay-low' : ''}`} role="alertdialog" aria-modal="true" aria-label="Urgent message">
      <div className="order">
        <p className="from">
          {incident.people[m.from]?.name ?? 'Someone'} · {clockTime(m.at)}
          {open.length > 1 && ` · 1 of ${open.length}`}
        </p>
        <p className="what">{m.text}</p>
        {m.ref && (
          <p className="where">
            <Icon name="pin" /> {m.ref.label}
          </p>
        )}
      </div>
      <button
        ref={btn}
        type="button"
        className="gotit"
        onClick={() => {
          act('message.ack', { id: m.id });
          if (m.ref?.at) show(m.ref.at);
        }}
      >
        Got it
      </button>
    </div>
  );
}
