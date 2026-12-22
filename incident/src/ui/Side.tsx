import { useState } from 'react';
import { MARK_KINDS, ageText, centre, describe, isSample } from '@cockpit/protocol';
import type { EventType, IncidentEvent, IncidentState } from '@cockpit/protocol';
import { bug } from '../net/flags';
import { serverNow, show, useRoom } from '../net/room';
import { FreshChip, Icon, clockTime, useFresh } from './bits';
import { initials } from './MapView';

export function PeoplePanel() {
  const s = useRoom();
  const f = useFresh();
  const { incident, me } = s;
  const all = Object.values(incident.people).map((p) => (bug('left-looks-present') && p.leftAt !== null ? { ...p, leftAt: null, connected: true } : p));
  const here = all.filter((p) => p.leftAt === null);
  const gone = all.filter((p) => p.leftAt !== null);
  return (
    <div className="panel-body">
      <ul className="rows" aria-label="People here">
        {here.map((p) => {
          const pos = s.frame?.people[p.id];
          const link = f.of({ at: f.now, rx: f.now }, { sourceUp: p.connected });
          const loc = f.of(pos, { sourceUp: p.connected, exists: !!pos || !!p.last });
          return (
            <li key={p.id}>
              <button type="button" className="row" onClick={() => s.set({ sheet: { type: 'person', id: p.id } })}>
                <b className="avatar" data-role={p.role} aria-hidden="true">
                  {initials(p.name)}
                </b>
                <span className="row-main">
                  <strong>
                    {p.name}
                    {p.id === me && ' (you)'}
                  </strong>
                  <small>
                    {[p.role, p.org].filter(Boolean).join(' · ')}
                    {p.id === incident.ownerId && ' · Owner'}
                  </small>
                  <small>{link.state === 'disconnected' ? `Lost connection ${ageText(f.now - p.connectionAt)} ago` : pos ? (pos.v.manual ? 'Position set by hand' : 'Position from device') : 'No position shared'}</small>
                </span>
                <FreshChip state={link.state === 'disconnected' ? 'disconnected' : loc.state} age={pos ? loc.age : undefined} of={`${p.name} position`} />
              </button>
            </li>
          );
        })}
      </ul>
      {gone.length > 0 && (
        <>
          <h3>Left</h3>
          <ul className="rows gone" aria-label="People who left">
            {gone.map((p) => (
              <li key={p.id} className="row">
                <span className="row-main">
                  <strong>{p.name}</strong>
                  <small>
                    {p.role} · left at {clockTime(p.leftAt as number)}
                  </small>
                </span>
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}

const QUIET: EventType[] = ['message.delivered', 'person.moved', 'drone.moved', 'sim.event'];

export function TimelinePanel() {
  const { events, incident, me } = useRoom();
  const list = events.filter((e) => !QUIET.includes(e.type) && (!e.audience || e.audience.includes(me)));
  return (
    <div className="panel-body">
      <ol className="timeline" reversed aria-label="Timeline">
        {[...list].reverse().slice(0, 300).map((e) => (
          <TimelineRow key={e.seq} e={e} s={incident} />
        ))}
      </ol>
    </div>
  );
}

export const TONE: Partial<Record<EventType, string>> = {
  'attention.raised': 'warn',
  'drone.alert': 'warn',
  'message.sent': 'talk',
  'message.acked': 'talk',
  'mark.added': 'mark',
  'mark.changed': 'mark',
  'mark.removed': 'mark',
  'scene.set': 'mark',
  'photo.shared': 'photo',
  'request.made': 'drone',
  'request.updated': 'drone',
};

export function TimelineRow({ e, s }: { e: IncidentEvent; s: IncidentState }) {
  return (
    <li className={`tl tl-${TONE[e.type] ?? 'plain'}${e.type === 'message.sent' && e.data.urgent ? ' tl-urgent' : ''}`}>
      <time dateTime={new Date(e.at).toISOString()}>{clockTime(e.at, true)}</time>
      <span>{describe(e, s)}</span>
    </li>
  );
}

const KEY: EventType[] = ['incident.started', 'scene.set', 'mark.added', 'mark.changed', 'photo.shared', 'request.made', 'owner.changed', 'attention.raised', 'incident.ended'];
export const isKey = (e: IncidentEvent): boolean => KEY.includes(e.type) || (e.type === 'message.sent' && e.data.urgent);

/** The two-minute briefing. Built from the record, so nobody has to stop and give it, and it cannot invent anything. */
export function BriefPanel() {
  const s = useRoom();
  const { incident, events, me } = s;
  const now = serverNow(s);
  const here = Object.values(incident.people).filter((p) => p.leftAt === null);
  const marks = Object.values(incident.marks);
  const danger = marks.filter((m) => m.kind === 'nogo' || m.kind === 'hazard');
  const go = marks.filter((m) => m.kind !== 'nogo' && m.kind !== 'hazard');
  const orders = incident.messages.filter((m) => m.urgent && (m.to === 'all' || m.from === me || m.to.includes(me))).slice(-4).reverse();
  const open = Object.values(incident.requests).filter((r) => r.status === 'open' || r.status === 'accepted');
  const warnings = Object.values(incident.attention);
  const roles = [...new Set(here.map((p) => p.role))].map((r) => `${here.filter((p) => p.role === r).length} ${r.toLowerCase()}`);
  const flying = Object.entries(s.frame?.drones ?? {}).filter(([, d]) => (d.attrs.flight_status?.v as { in_air?: boolean } | undefined)?.in_air).length;
  const moments = events.filter((e) => isKey(e) && !isSample(e) && (!e.audience || e.audience.includes(me)));

  return (
    <div className="panel-body brief">
      <section>
        <h3>Now</h3>
        <p className="lead">
          {incident.kind}: {incident.name}. Running for {ageText(now - incident.startedAt)}. {here.length} {here.length === 1 ? 'person' : 'people'} here ({roles.join(', ')}), {flying} {flying === 1 ? 'drone' : 'drones'} in the air.
        </p>
        {incident.scene && (
          <button type="button" className="ref" onClick={() => incident.scene && show(incident.scene.center)}>
            <Icon name="pin" size={16} /> Incident area, {Math.round(incident.scene.radius)} m around the marked middle, set {ageText(now - incident.scene.at)} ago
          </button>
        )}
      </section>
      {warnings.length > 0 && (
        <section>
          <h3>Needs attention</h3>
          {warnings.map((w) => (
            <p key={w.key} className={`warning ${w.level}`}>
              <Icon name="warn" size={18} /> {w.text}
            </p>
          ))}
        </section>
      )}
      <section>
        <h3>Stay out, watch out</h3>
        {!danger.length && <p className="empty">No hazards or no-go areas marked.</p>}
        {danger.map((m) => (
          <button key={m.id} type="button" className={`ref ref-${m.kind}`} onClick={() => show(centre(m.points))}>
            <Icon name="warn" size={16} /> {MARK_KINDS[m.kind]}: {m.label}
            <small>
              {m.version > 1 ? `changed ${clockTime(m.changedAt ?? m.at)}` : clockTime(m.at)} by {incident.people[m.changedBy ?? m.by]?.name}
            </small>
          </button>
        ))}
      </section>
      <section>
        <h3>Latest orders</h3>
        {!orders.length && <p className="empty">No orders given yet.</p>}
        {orders.map((m) => (
          <p key={m.id} className="order-line">
            <strong>“{m.text}”</strong> {incident.people[m.from]?.name}, {clockTime(m.at)}, to {m.toLabel}. Confirmed by {Object.keys(m.acked).length} of {m.expected.length}.
          </p>
        ))}
      </section>
      {go.length > 0 && (
        <section>
          <h3>Places</h3>
          {go.map((m) => (
            <button key={m.id} type="button" className="ref" onClick={() => show(centre(m.points))}>
              <Icon name="pin" size={16} /> {MARK_KINDS[m.kind]}: {m.label}
            </button>
          ))}
        </section>
      )}
      {open.length > 0 && (
        <section>
          <h3>Asked of the drone team</h3>
          {open.map((r) => (
            <p key={r.id}>
              “{r.text}” ({r.ref.label}), {r.status === 'open' ? 'waiting' : 'in progress'}
            </p>
          ))}
        </section>
      )}
      <section>
        <h3>How it got here</h3>
        <ol className="timeline">
          {moments.slice(-12).map((e) => (
            <TimelineRow key={e.seq} e={e} s={incident} />
          ))}
        </ol>
      </section>
    </div>
  );
}

/** Warnings people should get without looking for them. */
export function AttentionStrip() {
  const s = useRoom();
  const [hidden, setHidden] = useState<string[]>([]);
  const list = Object.values(s.incident.attention).filter((a) => !hidden.includes(`${a.key}@${a.at}`) && a.key !== `silent:${s.me}`);
  const first = list.sort((a, b) => (a.level === b.level ? b.at - a.at : a.level === 'critical' ? -1 : 1))[0];
  if (!first) return null;
  const where = () => {
    const { subject } = first;
    if (!subject) return;
    if (subject.kind === 'person') {
      const p = s.frame?.people[subject.id]?.v ?? s.incident.people[subject.id]?.last;
      if (p) show(p);
    } else s.set({ droneId: subject.id, tab: 'drones' });
  };
  return (
    <div className={`strip ${first.level}`} role="status">
      <Icon name="warn" size={20} />
      <span>{first.text}</span>
      {list.length > 1 && <small>{list.length - 1} more</small>}
      <button type="button" onClick={where}>
        Show
      </button>
      <button type="button" className="icon-btn" aria-label="Hide this warning" onClick={() => setHidden([...hidden, `${first.key}@${first.at}`])}>
        <Icon name="close" size={16} />
      </button>
    </div>
  );
}
