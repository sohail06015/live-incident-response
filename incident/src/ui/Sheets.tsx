import { useEffect, useRef, useState } from 'react';
import QRCode from 'qrcode';
import { MARK_KINDS, ageText, centre, coord } from '@cockpit/protocol';
import type { LatLng, MarkKind, Ref } from '@cockpit/protocol';
import { call, uid } from '../net/api';
import { act, myPosition, sessionHeader, show, useRoom } from '../net/room';
import type { Sheet } from '../net/room';
import { Chips, Dialog, FreshChip, Icon, clockTime, useFresh } from './bits';
import { whereabouts } from './Side';

export function Sheets() {
  const sheet = useRoom((s) => s.sheet);
  const close = () => useRoom.getState().set({ sheet: null });
  if (!sheet) return null;
  switch (sheet.type) {
    case 'place':
      return <PlaceSheet at={sheet.at} close={close} />;
    case 'mark':
      return <MarkSheet sheet={sheet} close={close} />;
    case 'markinfo':
      return <MarkInfo id={sheet.id} close={close} />;
    case 'request':
      return <RequestSheet sheet={sheet} close={close} />;
    case 'person':
      return <PersonSheet id={sheet.id} close={close} />;
    case 'photo':
      return <PhotoSheet close={close} />;
    case 'invite':
      return <InviteSheet close={close} />;
    case 'scene':
      return <SceneSheet at={sheet.at} close={close} />;
    case 'help':
      return <HelpSheet close={close} />;
    default:
      return <ConfirmSheet type={sheet.type} close={close} />;
  }
}

/** The nearest thing people already have a name for, so a bare point still reads as a place. */
function nameOf(at: LatLng): string {
  return `Point at ${coord(at)}`;
}

function PlaceSheet({ at, close }: { at: LatLng; close: () => void }) {
  const { set } = useRoom.getState();
  const ref: Ref = { kind: 'place', label: nameOf(at), at };
  return (
    <Dialog title="What about this place?" onClose={close}>
      <p className="hint">{whereabouts(at, useRoom.getState().incident)} ({coord(at)})</p>
      <div className="stack">
        <button type="button" className="primary" onClick={() => set({ sheet: { type: 'mark', shape: 'point', points: [at] } })}>
          <Icon name="pin" size={18} /> Mark it for everyone
        </button>
        <button type="button" onClick={() => set({ sheet: { type: 'request', kind: 'look', ref } })}>
          <Icon name="eye" size={18} /> Ask the drone team to look here
        </button>
        <button type="button" onClick={() => set({ sheet: null, about: ref, tab: 'talk' })}>
          <Icon name="talk" size={18} /> Send a message about it
        </button>
      </div>
    </Dialog>
  );
}

/** Names people use anyway. One tap instead of typing with gloves on. */
const NAMES: Partial<Record<MarkKind, string[]>> = {
  hazard: ['Fire', 'Smoke', 'Gas', 'Live wire', 'Glass'],
  nogo: ['Keep out', 'May collapse', 'Gas', 'Fire'],
  staging: ['Meeting point', 'First aid', 'Vehicles', 'Water'],
  person: ['Needs help', 'Safe', 'Trapped'],
  search: ['Searched', 'Search next'],
  place: ['Entrance', 'Hydrant', 'Stairs', 'Gate'],
};

function MarkSheet({ sheet, close }: { sheet: Extract<Sheet, { type: 'mark' }>; close: () => void }) {
  const old = useRoom.getState().incident.marks[sheet.editing ?? ''];
  const [kind, setKind] = useState<MarkKind>(old?.kind ?? (sheet.shape === 'point' ? 'hazard' : 'nogo'));
  const [label, setLabel] = useState(old?.label ?? '');
  const what = { point: 'place', line: 'line', area: 'area' }[sheet.shape];
  const save = () => {
    if (!label.trim()) return;
    if (old) act('mark.change', { id: old.id, points: sheet.points, label });
    else act('mark.add', { kind, shape: sheet.shape, points: sheet.points, label });
    close();
  };
  return (
    <Dialog title={old ? `Change ${old.label}` : `Mark this ${what}`} onClose={close}>
      <form
        className="stack"
        onSubmit={(e) => {
          e.preventDefault();
          save();
        }}
      >
        {!old && <Chips label="What is it" options={Object.entries(MARK_KINDS) as Array<[MarkKind, string]>} value={kind} onChange={setKind} />}
        {!old && (
          <div className="chips names" role="group" aria-label="Common names">
            {NAMES[kind]?.map((n) => (
              <button key={n} type="button" aria-pressed={label === n} onClick={() => setLabel(n)}>
                {n}
              </button>
            ))}
          </div>
        )}
        <label>
          Name everyone will see
          <input data-autofocus value={label} maxLength={60} placeholder={kind === 'nogo' ? 'Nobody past this line' : 'Tank 3, venting'} onChange={(e) => setLabel(e.target.value)} />
        </label>
        <button type="submit" className="primary" disabled={!label.trim()}>
          {old ? 'Replace the old one' : 'Show to everyone'}
        </button>
      </form>
    </Dialog>
  );
}

function MarkInfo({ id, close }: { id: string; close: () => void }) {
  const { incident, me, set } = useRoom();
  const m = incident.marks[id];
  if (!m) return null;
  const mine = m.by === me || incident.ownerId === me;
  const at = centre(m.points);
  const ref: Ref = { kind: 'mark', id: m.id, label: m.label, at };
  return (
    <Dialog title={m.label} onClose={close}>
      <p className="hint">
        {MARK_KINDS[m.kind]} {m.shape}, marked by {incident.people[m.by]?.name} at {clockTime(m.at)}
        {m.version > 1 && `. Changed by ${incident.people[m.changedBy ?? '']?.name} at ${clockTime(m.changedAt ?? m.at)}`}
      </p>
      <div className="stack">
        <button type="button" className="primary" onClick={() => set({ sheet: null, about: ref, tab: 'talk' })}>
          Send a message about it
        </button>
        <button type="button" onClick={() => set({ sheet: { type: 'request', kind: 'look', ref } })}>
          Ask the drone team to look here
        </button>
        {mine && (
          <button type="button" onClick={() => set({ sheet: null, tab: 'map', tool: { mode: m.shape, points: [], editing: m.id } })}>
            {m.shape === 'point' ? 'Move it' : 'Redraw it'}
          </button>
        )}
        {mine && (
          <button
            type="button"
            className="danger"
            onClick={() => {
              act('mark.remove', { id });
              close();
            }}
          >
            Remove it for everyone
          </button>
        )}
      </div>
    </Dialog>
  );
}

function RequestSheet({ sheet, close }: { sheet: Extract<Sheet, { type: 'request' }>; close: () => void }) {
  const follow = sheet.kind === 'follow';
  const [text, setText] = useState(follow ? 'Stay on us' : '');
  return (
    <Dialog title={follow ? 'Ask a drone to stay with them' : 'Ask the drone team to look'} onClose={close}>
      <form
        className="stack"
        onSubmit={(e) => {
          e.preventDefault();
          if (!text.trim()) return;
          act('request.make', { kind: sheet.kind, text, ref: sheet.ref });
          useRoom.getState().set({ sheet: null, tab: 'drones' });
        }}
      >
        <p className="hint">
          <Icon name="pin" size={16} /> {sheet.ref.label}
        </p>
        <label>
          What do you need to know?
          <input data-autofocus value={text} maxLength={200} placeholder="Is anyone behind building C?" onChange={(e) => setText(e.target.value)} />
        </label>
        <button type="submit" className="primary" disabled={!text.trim()}>
          Send to the drone team
        </button>
        <p className="hint">You do not need to pick a drone. They choose the one that can see it.</p>
      </form>
    </Dialog>
  );
}

function PersonSheet({ id, close }: { id: string; close: () => void }) {
  const s = useRoom();
  const f = useFresh();
  const p = s.incident.people[id];
  if (!p) return null;
  const pos = s.frame?.people[id];
  const at = pos?.v ?? p.last;
  const { state, age } = f.of(pos, { sourceUp: p.connected, exists: !!at });
  const self = id === s.me;
  return (
    <Dialog title={self ? `${p.name} (you)` : p.name} onClose={close}>
      <p className="hint">{[p.role, p.org].filter(Boolean).join(' · ')}</p>
      <p>
        {p.connected ? 'Connected' : `Lost connection ${ageText(f.now - p.connectionAt)} ago`} since {clockTime(p.connectionAt)}
      </p>
      <p>
        {at ? `Last position ${coord(at)}` : 'No position shared'} <FreshChip state={state} age={age} of="Position" />
      </p>
      <div className="stack">
        {at && (
          <button type="button" className={self ? 'primary' : ''} onClick={() => show(at)}>
            Show on map
          </button>
        )}
        {!self && (
          <button type="button" className="primary" onClick={() => s.set({ sheet: null, to: `p:${id}`, tab: 'talk' })}>
            Message only {p.name}
          </button>
        )}
        {at && (
          <button type="button" onClick={() => s.set({ sheet: { type: 'request', kind: 'follow', ref: { kind: 'person', id, label: p.name, at: { lat: at.lat, lng: at.lng } } } })}>
            Ask a drone to stay {self ? 'on me' : 'on them'}
          </button>
        )}
        {self && (
          <button type="button" onClick={() => s.set({ sheet: null, tab: 'map', tool: { mode: 'me' } })}>
            Set my position by hand
          </button>
        )}
      </div>
    </Dialog>
  );
}

async function shrink(file: File, max: number, quality: number): Promise<string> {
  const img = await createImageBitmap(file, { imageOrientation: 'from-image' });
  const k = Math.min(1, max / Math.max(img.width, img.height));
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(img.width * k));
  c.height = Math.max(1, Math.round(img.height * k));
  c.getContext('2d')?.drawImage(img, 0, 0, c.width, c.height);
  return c.toDataURL('image/jpeg', quality);
}

function PhotoSheet({ close }: { close: () => void }) {
  const input = useRef<HTMLInputElement>(null);
  const [photo, setPhoto] = useState<{ image: string; thumb: string } | null>(null);
  const [caption, setCaption] = useState('');
  const [state, setState] = useState<'idle' | 'sending'>('idle');
  const [error, setError] = useState('');
  const actionId = useRef(uid());
  const send = async () => {
    if (!photo) return;
    setState('sending');
    setError('');
    const s = useRoom.getState();
    const where = myPosition() ?? s.frame?.people[s.me]?.v;
    try {
      await call('/api/incident/photo', { session: sessionHeader()['x-session'], body: { ...photo, caption, where, actionId: actionId.current } });
      s.set({ sheet: null, tab: 'talk' });
    } catch (e) {
      setError(`${(e as Error).message} The photo is still here.`);
      setState('idle');
    }
  };
  return (
    <Dialog title="Share what you see" onClose={close}>
      <div className="stack">
        <input
          ref={input}
          type="file"
          accept="image/*"
          capture="environment"
          aria-label="Photo"
          className="file"
          onChange={async (e) => {
            const f = e.target.files?.[0];
            if (!f) return;
            setError('');
            try {
              setPhoto({ image: await shrink(f, 1280, 0.72), thumb: await shrink(f, 320, 0.6) });
            } catch {
              setError('That file is not a photo we can read.');
            }
          }}
        />
        {photo && <img className="preview" src={photo.thumb} alt="Preview of your photo" />}
        <label>
          What does it show?
          <input value={caption} maxLength={200} placeholder="Fire has reached the stairwell" onChange={(e) => setCaption(e.target.value)} />
        </label>
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        <button type="button" className="primary" disabled={!photo || state === 'sending'} onClick={() => void send()}>
          {state === 'sending' ? 'Sending…' : 'Share with everyone'}
        </button>
        <p className="hint">Your position is attached when you share one.</p>
      </div>
    </Dialog>
  );
}

function InviteSheet({ close }: { close: () => void }) {
  const { invite, incident } = useRoom();
  const link = `${location.origin}/join#${invite}`;
  const [qr, setQr] = useState('');
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    void QRCode.toString(link, { type: 'svg', margin: 1, errorCorrectionLevel: 'M' }).then(setQr);
  }, [link]);
  return (
    <Dialog title="Bring someone in" onClose={close}>
      <p>Send this link any way you like. It opens “{incident.name}” and nothing else, needs no account, and stops working when the incident ends.</p>
      <input readOnly aria-label="Invite link" value={link} onFocus={(e) => e.target.select()} />
      <div className="actions">
        <button
          type="button"
          className="primary"
          data-autofocus
          onClick={() => navigator.clipboard?.writeText(link).then(() => setCopied(true), () => setCopied(false))}
        >
          {copied ? 'Copied' : 'Copy link'}
        </button>
        {'share' in navigator && (
          <button type="button" onClick={() => void navigator.share({ title: incident.name, url: link }).catch(() => undefined)}>
            Share…
          </button>
        )}
        <a className="button" target="_blank" rel="noreferrer" href={`https://wa.me/?text=${encodeURIComponent(`${incident.name}. Join here: ${link}`)}`}>
          WhatsApp
        </a>
      </div>
      {/^(localhost|127\.)/.test(location.hostname) && <p className="note">This is a test address: the link only opens on this computer. For phones, open this page through the computer’s network address.</p>}
      <p className="hint">Next to you? Let them scan this with their camera.</p>
      <div className="qr" role="img" aria-label="QR code for the invite link" dangerouslySetInnerHTML={{ __html: qr }} />
    </Dialog>
  );
}

function HelpSheet({ close }: { close: () => void }) {
  const rows: Array<[string, string, string]> = [
    ['map', 'The map is the same for everyone', 'What you mark shows up on every screen at once. Tap anything on it to do something with it.'],
    ['talk', 'Talk to all, a group or one person', 'Choose who under “To”. Without signal your message waits, and goes out by itself.'],
    ['warn', '“Must confirm” is for orders', 'It fills their screen until they tap “Got it”. You see by name who has not.'],
    ['drone', 'Look through the drones', 'Open Drones for the live picture. Anyone can ask for a look at a place.'],
    ['brief', 'Just arrived? Read Brief', 'Where it is, what is dangerous and the last orders, on one page.'],
  ];
  const words: Array<['live' | 'delayed' | 'stale' | 'disconnected' | 'unavailable', string]> = [
    ['live', 'this is how it is now'],
    ['delayed', 'a few seconds behind'],
    ['stale', 'old, nothing new is coming'],
    ['disconnected', 'the connection is gone'],
    ['unavailable', 'nothing was ever sent'],
  ];
  return (
    <Dialog title="How this works" onClose={close}>
      <ul className="help">
        {rows.map(([icon, head, text]) => (
          <li key={head}>
            <i className={`disc d-${icon}`}>
              <Icon name={icon} size={20} />
            </i>
            <span>
              <strong>{head}</strong>
              <small>{text}</small>
            </span>
          </li>
        ))}
      </ul>
      <h3>Can I trust what I see?</h3>
      <ul className="legend">
        {words.map(([w, text]) => (
          <li key={w}>
            <FreshChip state={w} /> {text}
          </li>
        ))}
      </ul>
      <button type="button" className="primary" onClick={close}>
        Got it
      </button>
    </Dialog>
  );
}

function SceneSheet({ at, close }: { at: LatLng; close: () => void }) {
  const old = useRoom.getState().incident.scene;
  const [radius, setRadius] = useState(Math.round(old?.radius ?? 80));
  const [note, setNote] = useState(old?.note ?? '');
  return (
    <Dialog title="Where the incident is now" onClose={close}>
      <form
        className="stack"
        onSubmit={(e) => {
          e.preventDefault();
          act('scene.set', { center: at, radius, note });
          close();
        }}
      >
        <label>
          Radius: {radius} m
          <input type="range" min={10} max={600} step={10} value={radius} onChange={(e) => setRadius(Number(e.target.value))} />
        </label>
        <label>
          What changed?
          <input value={note} maxLength={120} placeholder="Fire has spread to the east wall" onChange={(e) => setNote(e.target.value)} />
        </label>
        <button type="submit" className="primary">
          Update for everyone
        </button>
      </form>
    </Dialog>
  );
}

function ConfirmSheet({ type, close }: { type: 'end' | 'leave' | 'handover'; close: () => void }) {
  const { incident, me } = useRoom();
  const others = Object.values(incident.people).filter((p) => p.leftAt === null && p.id !== me);
  const [to, setTo] = useState(others[0]?.id ?? '');
  if (type === 'handover') {
    return (
      <Dialog title="Hand over the incident" onClose={close}>
        <form
          className="stack"
          onSubmit={(e) => {
            e.preventDefault();
            if (to) act('owner.handover', { to });
            close();
          }}
        >
          <p>The new owner sees the same record you do and can end the incident. You stay in as a participant.</p>
          <label>
            New owner
            <select value={to} onChange={(e) => setTo(e.target.value)}>
              {others.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}, {p.role}
                </option>
              ))}
            </select>
          </label>
          <button type="submit" className="primary" disabled={!to}>
            Hand over
          </button>
        </form>
      </Dialog>
    );
  }
  const ending = type === 'end';
  return (
    <Dialog title={ending ? 'End the incident?' : 'Leave the incident?'} onClose={close}>
      <p>
        {ending
          ? `${others.length} ${others.length === 1 ? 'other person loses' : 'other people lose'} access at once, and the link stops working. The record closes and stays readable on the front page. Private messages in it stay private to the people they were between and to you.`
          : 'Everyone will see that you left. You can come back with the same link while the incident is running.'}
      </p>
      <div className="actions">
        <button
          type="button"
          className="danger"
          onClick={() => {
            act(ending ? 'incident.end' : 'leave', {});
            close();
          }}
        >
          {ending ? 'End for everyone' : 'Leave'}
        </button>
        <button type="button" onClick={close}>
          Cancel
        </button>
      </div>
    </Dialog>
  );
}
