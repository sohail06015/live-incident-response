import { useEffect, useRef, useState } from 'react';
import type { IncidentDrone, Sample } from '@cockpit/protocol';
import { bug } from '../net/flags';
import { act, show, useRoom, viewerUp } from '../net/room';
import { playDrone } from '../net/whep';
import { FreshChip, Icon, useFresh } from './bits';
import { distanceNote } from './talk-bits';

/** Only for order and wording. A field that is not listed is shown under its own name. */
const GROUPS: Record<string, string> = {
  battery: 'Battery',
  global_position: 'Position',
  flight_status: 'Flight',
  attitude: 'Attitude',
  heartbeat: 'Link',
};
const FIELDS: Record<string, [string, string]> = {
  percent: ['Charge', '%'],
  voltage: ['Voltage', 'V'],
  temperature: ['Temperature', '°C'],
  remaining_flight_time: ['Flight time left', 's'],
  'position.latitude': ['Latitude', '°'],
  'position.longitude': ['Longitude', '°'],
  'position.height': ['Height above take-off', 'm'],
  'position.elevation': ['Altitude above sea', 'm'],
  'position.gps_satellites': ['GPS satellites', ''],
  'speed.horizontal': ['Speed', 'm/s'],
  'speed.vertical': ['Climb', 'm/s'],
  'home_position.distance': ['Distance from dock', 'm'],
  yaw: ['Heading', '°'],
  flight_status: ['Status', ''],
};
/** Plumbing, not information. */
const HIDDEN = /(^|[._])(timestamp|system_time|device_heartbeat_timestamp)$|^home_position\.(latitude|longitude)$/;

const words = (key: string): string => {
  const s = key.replace(/[._]+/g, ' ').replace(/([a-z])([A-Z])/g, '$1 $2').trim();
  return s.charAt(0).toUpperCase() + s.slice(1);
};

export function flatten(v: unknown, path = ''): Array<[string, unknown]> {
  if (v !== null && typeof v === 'object') {
    return Object.entries(v).flatMap(([k, x]) => flatten(x, path ? `${path}.${k}` : k));
  }
  return [[path || 'value', v]];
}

function shown(key: string, v: unknown): string {
  const unit = FIELDS[key]?.[1] ?? '';
  let s: string;
  if (typeof v === 'number') s = /latitude|longitude/.test(key) ? v.toFixed(6) : Number.isInteger(v) ? String(v) : v.toFixed(1);
  else if (typeof v === 'boolean') s = v ? 'Yes' : 'No';
  else if (v === null || v === undefined || v === '') return 'Not reported';
  else s = String(v).replace(/_/g, ' ');
  return unit ? `${s}${unit === '%' || unit === '°' ? '' : ' '}${unit}` : s;
}

const DOING: Record<string, string> = { standby: 'On its dock, ready to fly', taking_off: 'Taking off', in_flight: 'In the air', landing: 'Flying back to its dock' };
const doing = (status?: string): string => (status ? (DOING[status] ?? status.replace(/_/g, ' ')) : 'Not saying what it is doing');

export function DroneList() {
  const s = useRoom();
  const f = useFresh();
  const drones = Object.values(s.incident.drones).filter((d) => d.detachedAt === null);
  if (!drones.length) return <p className="empty">No drones in this incident yet.</p>;
  return (
    <ul className="rows" aria-label="Drones">
      {drones.map((d) => {
        const live = s.frame?.drones[d.id];
        const { state, age } = f.of(live?.attrs.global_position, { sourceUp: s.frame?.simUp, exists: live?.exists ?? true });
        const battery = (live?.attrs.battery?.v as { percent?: number } | undefined)?.percent;
        const status = (live?.attrs.flight_status?.v as { flight_status?: string } | undefined)?.flight_status;
        return (
          <li key={d.id}>
            <button type="button" className="row" aria-pressed={s.droneId === d.id} onClick={() => s.set({ droneId: d.id })}>
              <span className="row-main">
                <strong>{d.name}</strong>
                <small>
                  {doing(status)}
                  {typeof battery === 'number' ? ` · ${Math.round(battery)}%` : ''}
                </small>
              </span>
              <FreshChip state={state} age={age} of={`${d.name} position`} />
            </button>
          </li>
        );
      })}
    </ul>
  );
}

function DroneVideo({ drone, enabled }: { drone: IncidentDrone; enabled: boolean }) {
  const el = useRef<HTMLVideoElement>(null);
  const still = useRef<HTMLCanvasElement>(null);
  const [picture, setPicture] = useState<{ at: number; rx: number } | undefined>();
  const [play, setPlay] = useState<'auto' | 'yes'>('auto');
  const s = useRoom();
  const f = useFresh();
  const up = viewerUp(s);
  const firstId = useRef(drone.id);
  const sourceId = bug('video-label-only') ? firstId.current : drone.id;

  // Video is the first thing to go when the link is poor, so positions and messages get through.
  const net = (navigator as { connection?: { saveData?: boolean; effectiveType?: string } }).connection;
  const flaky = s.drops.filter((t) => Date.now() - t < 60_000).length >= 3;
  const weak = play === 'auto' && (net?.saveData || /2g/.test(net?.effectiveType ?? '') || flaky);

  const canPlay = enabled && up && !weak;
  useEffect(() => {
    setPicture(undefined);
    const c = still.current;
    c?.getContext('2d')?.clearRect(0, 0, c.width, c.height);
  }, [sourceId]);
  useEffect(() => {
    const v = el.current;
    if (!canPlay || !v) return;
    return playDrone(sourceId, v, {
      picture: () => {
        const st = useRoom.getState();
        const now = Date.now() + st.skew;
        setPicture({ at: now, rx: now });
      },
      stopped: () => {
        // Keep the last picture on screen; the label and the veil say it is old.
        const c = still.current;
        if (!c || !v.videoWidth) return;
        c.width = v.videoWidth;
        c.height = v.videoHeight;
        c.getContext('2d')?.drawImage(v, 0, 0);
      },
    });
  }, [sourceId, canPlay]);

  const { age, ...fresh } = f.of(picture, { exists: enabled, continuous: true });
  let { state } = fresh;
  if (bug('frozen-video-live') && picture) state = 'live';
  const waiting = enabled && !picture;
  if (!f.up && enabled) state = 'disconnected';
  const why =
    !enabled ? 'Video is off' : weak ? 'Weak connection. Video is paused so messages get through.' : waiting ? (up ? 'Waiting for the picture…' : 'You are disconnected') : state !== 'live' ? 'This picture is old' : '';
  return (
    <figure className={`video is-${state}`} aria-label={`Video from ${drone.name}`}>
      <div className="screen">
        <canvas ref={still} aria-hidden="true" />
        <video ref={el} muted autoPlay playsInline />
        {why && (
          <div className="veil">
            <p>{why}</p>
            {weak && (
              <button type="button" onClick={() => setPlay('yes')}>
                Play anyway
              </button>
            )}
          </div>
        )}
      </div>
      <figcaption>
        <span>Video · {drone.name}</span>
        <FreshChip state={state} age={age} of="Video" />
      </figcaption>
    </figure>
  );
}

interface Glance {
  battery?: { percent?: number; remaining_flight_time?: number };
  global_position?: { position?: { height?: number }; home_position?: { distance?: number } };
  flight_status?: { flight_status?: string };
}

/** What anyone wants to know about a drone, without having to know anything about drones. */
function AtAGlance({ attrs, fresh }: { attrs: Record<string, Sample>; fresh: (n: string) => boolean }) {
  const s = useRoom();
  const v = Object.fromEntries(Object.entries(attrs).map(([k, x]) => [k, x.v])) as Glance;
  const pct = v.battery?.percent;
  const mins = v.battery?.remaining_flight_time;
  const height = v.global_position?.position?.height;
  const dist = v.global_position?.home_position?.distance;
  const level = pct === undefined ? '' : pct <= 25 ? 'low' : pct <= 50 ? 'half' : 'good';
  const old = (n: string) => (attrs[n] && !fresh(n) ? ' was-known' : '');
  return (
    <section className="glance" aria-label="At a glance">
      <p className="lead">
        {v.flight_status && !fresh('flight_status') && 'Last heard: '}
        {doing(v.flight_status?.flight_status)}
      </p>
      <dl>
        <div className={`g-battery ${level}${old('battery')}`}>
          <dt>Battery</dt>
          <dd>
            <strong>{pct === undefined ? 'Not known' : `${Math.round(pct)}%`}</strong>
            <span className="bar" aria-hidden="true">
              <i style={{ width: `${Math.max(3, Math.min(100, pct ?? 0))}%` }} />
            </span>
            <small>{typeof mins === 'number' ? `enough for about ${Math.max(1, Math.round(mins / 60))} min` : 'time left not known'}</small>
          </dd>
        </div>
        <div className={`g-height${old('global_position')}`}>
          <dt>Height</dt>
          <dd>
            <strong>{height === undefined ? 'Not known' : `${Math.round(height)} m`}</strong>
            <small>above the ground</small>
          </dd>
        </div>
        <div className={`g-away${old('global_position')}`}>
          <dt>Away</dt>
          <dd>
            <strong>{dist === undefined ? 'Not known' : `${Math.round(dist)} m`}</strong>
            <small>from its dock</small>
          </dd>
        </div>
      </dl>
      <button type="button" onClick={() => s.set({ tab: 'map', tool: { mode: 'look' } })}>
        <Icon name="eye" size={18} /> Have it look at a place
      </button>
    </section>
  );
}

export function DroneCard({ id }: { id: string }) {
  const s = useRoom();
  const f = useFresh();
  const first = useRef(id);
  const drone = s.incident.drones[id];
  if (!drone || drone.detachedAt !== null) return <p className="empty">This drone is no longer part of the incident.</p>;
  const live = s.frame?.drones[id];
  const attrs: Record<string, Sample> = { ...live?.attrs };
  if (bug('telemetry-crossed')) {
    const other = s.frame?.drones[first.current]?.attrs.battery;
    if (other) attrs.battery = other;
  }
  const names = [...new Set([...Object.keys(GROUPS), ...Object.keys(attrs)])].filter((n) => n !== 'video').filter((n) => !bug('known-fields-only') || n in GROUPS);
  const warnings = Object.values(s.incident.attention).filter((a) => a.subject?.kind === 'drone' && a.subject.id === id);
  const gp = (attrs.global_position?.v as { position?: { latitude: number; longitude: number } } | undefined)?.position;
  const enabled = (attrs.video?.v as { enabled?: boolean } | undefined)?.enabled === true && (live?.exists ?? false);

  const pilot = s.incident.people[s.me]?.role === 'Drone team';
  const fresh = (n: string) => f.of(attrs[n], { sourceUp: s.frame?.simUp, exists: (live?.exists ?? true) && !!attrs[n] }).state === 'live';

  return (
    <section className="drone" aria-label={`${drone.name} details`}>
      <header>
        <h3>{drone.name}</h3>
        {gp && (
          <button type="button" className="link" onClick={() => show({ lat: gp.latitude, lng: gp.longitude })}>
            Show on map
          </button>
        )}
      </header>
      {warnings.map((w) => (
        <p key={w.key} className={`warning ${w.level}`}>
          <Icon name="warn" size={18} /> {w.text}
        </p>
      ))}
      <DroneVideo drone={drone} enabled={enabled} />
      <AtAGlance attrs={attrs} fresh={fresh} />
      <details className="readings" open={pilot}>
      <summary>Everything this drone reports</summary>
      <div className="groups">
        {names.map((name) => {
          const sample = attrs[name];
          const { state, age } = f.of(sample, { sourceUp: s.frame?.simUp, exists: (live?.exists ?? true) && !!sample });
          const rows = sample ? flatten(sample.v).filter(([k]) => !HIDDEN.test(k)) : [];
          return (
            <section key={name} className={`group is-${state}`} aria-label={GROUPS[name] ?? words(name)}>
              <header>
                <h4>{GROUPS[name] ?? words(name)}</h4>
                <FreshChip state={state} age={age} of={GROUPS[name] ?? words(name)} />
              </header>
              {sample ? (
                <dl>
                  {rows.map(([k, v]) => (
                    <div key={k}>
                      <dt>{FIELDS[k]?.[0] ?? words(k)}</dt>
                      <dd>{shown(k, v)}</dd>
                    </div>
                  ))}
                </dl>
              ) : (
                <p>This drone does not report it.</p>
              )}
            </section>
          );
        })}
      </div>
      </details>
    </section>
  );
}

export function DronesPanel() {
  const s = useRoom();
  const drones = Object.values(s.incident.drones).filter((d) => d.detachedAt === null);
  const picked = s.droneId && s.incident.drones[s.droneId]?.detachedAt === null ? s.droneId : drones[0]?.id;
  return (
    <div className="panel-body">
      <DroneList />
      {picked && <DroneCard id={picked} />}
      <Requests />
    </div>
  );
}

export function Requests() {
  const s = useRoom();
  const { incident, me } = s;
  const canAnswer = incident.people[me]?.role === 'Drone team' || incident.ownerId === me;
  const list = Object.values(incident.requests).sort((a, b) => b.at - a.at);
  return (
    <section className="requests" aria-label="Requests to the drone team">
      <h3>Requests to the drone team</h3>
      {!list.length && <p className="empty">Nobody has asked for a drone view yet.</p>}
      <ul>
        {list.map((r) => (
          <RequestCard key={r.id} id={r.id} canAnswer={canAnswer} />
        ))}
      </ul>
    </section>
  );
}

export function RequestCard({ id, canAnswer }: { id: string; canAnswer: boolean }) {
  const s = useRoom();
  const r = s.incident.requests[id];
  const at = r.ref.kind === 'person' && r.ref.id ? (s.frame?.people[r.ref.id]?.v ?? r.ref.at) : r.ref.at;
  const lost = bug('request-without-place');
  const near = at && !lost ? distanceNote(at, s.frame, s.incident) : '';
  const status = { open: 'Waiting for an answer', accepted: 'Accepted', done: 'Done', declined: 'Declined' }[r.status];
  return (
    <li className={`card request req-${r.status}`}>
      <p className="meta">
        <strong>{s.incident.people[r.from]?.name ?? 'Someone'}</strong> asks the drone team · <span className="status">{status}</span>
        {r.handledBy && ` by ${s.incident.people[r.handledBy]?.name ?? 'someone'}`}
      </p>
      <p className="text">{r.text}</p>
      {!lost && (
        <button type="button" className="ref" disabled={!at} onClick={() => at && show(at)}>
          <Icon name="pin" size={16} /> {r.kind === 'follow' ? `Stay on ${r.ref.label}` : r.ref.label}
        </button>
      )}
      {near && <p className="hint">{near}</p>}
      {canAnswer && (r.status === 'open' || r.status === 'accepted') && (
        <div className="actions">
          {r.status === 'open' && (
            <button type="button" className="primary" onClick={() => act('request.update', { id, status: 'accepted' })}>
              Accept
            </button>
          )}
          <button type="button" onClick={() => act('request.update', { id, status: 'done' })}>
            Mark done
          </button>
          {r.status === 'open' && (
            <button type="button" onClick={() => act('request.update', { id, status: 'declined' })}>
              Can’t do it
            </button>
          )}
        </div>
      )}
    </li>
  );
}
