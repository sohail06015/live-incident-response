import { useEffect, useRef, useState } from 'react';
import { ageText } from '@cockpit/protocol';
import { bug } from '../net/flags';
import { enterRoom, leaveRoom, serverNow, show, startLocation, stopLocation, useRoom, viewerUp } from '../net/room';
import type { Tab } from '../net/room';
import { FreshChip, Icon, PICTURE } from '../ui/bits';
import { DronesPanel } from '../ui/Drones';
import { LiveMap } from '../ui/MapView';
import { Sheets } from '../ui/Sheets';
import { AttentionStrip, BriefPanel, PeoplePanel, TimelinePanel } from '../ui/Side';
import { TalkPanel, UrgentOverlay } from '../ui/Talk';
import { store } from '../net/api';
import { flipTheme, theme } from '../theme';

const useAtLeast = (px: number): boolean => {
  const q = `(min-width: ${px}px)`;
  const [wide, setWide] = useState(() => matchMedia(q).matches);
  useEffect(() => {
    const m = matchMedia(q);
    const on = () => setWide(m.matches);
    m.addEventListener('change', on);
    return () => m.removeEventListener('change', on);
  }, [q]);
  return wide;
};

const TABS: Array<[Tab, string, string]> = [
  ['map', 'Map', 'map'],
  ['talk', 'Talk', 'talk'],
  ['drones', 'Drones', 'drone'],
  ['people', 'People', 'people'],
  ['brief', 'Brief', 'brief'],
];

export function Room({ id }: { id: string }) {
  const phase = useRoom((s) => s.phase);
  const [known, setKnown] = useState(true);
  useEffect(() => {
    if (!enterRoom(id)) setKnown(false);
    else startLocation();
    return () => {
      stopLocation();
      leaveRoom();
    };
  }, [id]);

  if (!known || phase === 'closed') return <Gone title="You are not in this incident" text="It has ended, or this device has not joined it. If it is still running, open it from the front page or from the link you were given." />;
  if (phase === 'ended') return <Gone title="The incident has ended" text="Live access is closed for everyone. The record stays readable on the front page." />;
  if (phase === 'left') return <Gone title="You left the incident" text="The others can see that you left. Open the link again to come back." />;
  if (phase === 'connecting') {
    return (
      <main className="gone" aria-busy="true">
        <h1>Joining…</h1>
        <p>Getting the live picture.</p>
      </main>
    );
  }
  return <Inside />;
}

function Gone({ title, text }: { title: string; text: string }) {
  useEffect(() => stopLocation, []);
  return (
    <main className="gone">
      <h1>{title}</h1>
      <p>{text}</p>
      <a className="button" href="/">See all incidents</a>
    </main>
  );
}

function Inside() {
  const s = useRoom();
  const wide = useAtLeast(1000);
  /** Room for the map and one panel next to it. Below that, one thing at a time. */
  const beside = useAtLeast(700);
  const { incident, me, tab } = s;
  const up = viewerUp(s);
  const owner = incident.ownerId === me;
  const [menu, setMenu] = useState(false);
  // Showing something on the map must not close what you were reading next to it.
  const last = useRef<Tab>('talk');
  if (tab !== 'map' && !(wide && tab === 'people')) last.current = tab;
  const side: Tab = beside && (tab === 'map' || (wide && tab === 'people')) ? (wide && last.current === 'people' ? 'talk' : last.current) : tab;
  const here = Object.values(incident.people).filter((p) => p.leftAt === null).length;
  const unread = incident.messages.filter((m) => m.expected.includes(me) && !m.acked[me]).length;
  const [seen, setSeen] = useState(unread);
  const talking = side === 'talk';
  useEffect(() => {
    if (talking) setSeen(unread);
  }, [talking, unread]);
  const openRequests = Object.values(incident.requests).filter((r) => r.status === 'open').length;
  const answers = incident.people[me]?.role === 'Drone team' || owner;
  const badge = (t: Tab): number => (t === 'talk' ? Math.max(0, unread - seen) : t === 'drones' && answers ? openRequests : 0);

  const panel = (t: Tab) =>
    t === 'talk' ? <TalkPanel /> : t === 'drones' ? <DronesPanel /> : t === 'people' ? <PeoplePanel /> : t === 'timeline' ? <TimelinePanel /> : <BriefPanel />;
  const tabButton = ([t, name, icon]: [Tab, string, string], current: Tab) => (
    <button key={t} type="button" role="tab" className={`t-${t}`} aria-selected={t === current} onClick={() => s.set({ tab: t })}>
      <Icon name={icon} />
      {name}
      {badge(t) > 0 && (
        <b className="count" aria-label={`${badge(t)} new`}>
          {badge(t)}
        </b>
      )}
    </button>
  );

  return (
    <div className={`room${wide ? ' wide' : beside ? ' beside' : ' narrow'}${up ? '' : ' cut-off'}`} data-kind={incident.kind}>
      <header className="top">
        <i className="kindmark" aria-hidden="true">
          <Icon name={PICTURE[incident.kind] ?? 'warn'} size={26} />
        </i>
        <div className="title">
          <h1>{incident.name}</h1>
          <p>
            <span className="running">Active</span> {ageText(serverNow(s) - incident.startedAt)} · {here} {here === 1 ? 'person' : 'people'}
          </p>
        </div>
        <div className="mylink" role="status" aria-label="Your connection">
          <small>Connection</small>
          <FreshChip state={up ? 'live' : 'disconnected'} of="Your connection" />
        </div>
        <button type="button" className="invite" aria-label="Invite" onClick={() => s.set({ sheet: { type: 'invite' } })}>
          <Icon name="invite" />
          <span>Invite</span>
        </button>
        <div className="menu">
          <button type="button" aria-expanded={menu} aria-haspopup="menu" onClick={() => setMenu(!menu)}>
            More
          </button>
          {menu && (
            <div role="menu" onClick={() => setMenu(false)}>
              <button type="button" role="menuitem" onClick={() => s.set({ tab: 'map', tool: { mode: 'scene' } })}>
                Update incident area
              </button>
              <button type="button" role="menuitem" onClick={() => s.set({ tab: 'timeline' })}>
                Full timeline
              </button>
              <button type="button" role="menuitem" onClick={() => s.set({ sheet: { type: 'help' } })}>
                <Icon name="help" size={18} /> How this works
              </button>
              <button type="button" role="menuitem" onClick={flipTheme}>
                <Icon name={theme() === 'dark' ? 'sun' : 'moon'} size={18} /> {theme() === 'dark' ? 'Light screen' : 'Dark screen'}
              </button>
              {owner && (
                <button type="button" role="menuitem" onClick={() => s.set({ sheet: { type: 'handover' } })}>
                  Hand over
                </button>
              )}
              {owner ? (
                <button type="button" role="menuitem" className="danger" onClick={() => s.set({ sheet: { type: 'end' } })}>
                  End incident
                </button>
              ) : (
                <button type="button" role="menuitem" className="danger" onClick={() => s.set({ sheet: { type: 'leave' } })}>
                  Leave
                </button>
              )}
            </div>
          )}
        </div>
      </header>

      {!up && (
        <div className="cut" role="alert">
          You are disconnected. Everything on this screen is {ageText(Date.now() - s.frameAt)} old. Reconnecting…
        </div>
      )}
      <AttentionStrip />
      {(beside || side === 'map') && <Tip />}

      <div className="body">
        {wide && (
          <aside className="left" aria-label="People">
            <h2>People</h2>
            <PeoplePanel />
          </aside>
        )}
        <main className="stage">
          <LiveMap />
          <MapTools />
        </main>
        {beside ? (
          <aside className="right" aria-label="Details">
            <div className="tabs" role="tablist" aria-label="Sections">
              {[...TABS.filter(([t]) => t !== 'map' && !(wide && t === 'people')), ...(wide ? [['timeline', 'Timeline', 'clock'] as [Tab, string, string]] : [])].map((t) => tabButton(t, side))}
            </div>
            {panel(side)}
          </aside>
        ) : (
          side !== 'map' && <section className="cover">{panel(side)}</section>
        )}
      </div>
      {!beside && (
        <nav className="tabs bottom" role="tablist" aria-label="Sections">
          {TABS.map((t) => tabButton(t, side))}
        </nav>
      )}
      <Sheets />
      <Toast />
      <UrgentOverlay lowered={bug('confirm-below-fold') && !wide} />
    </div>
  );
}

/** One line for people who see this for the first time. Gone for good once they have used it or closed it. */
function Tip() {
  const s = useRoom();
  const [off, setOff] = useState(() => store.get<boolean>('tip-off') === true);
  const used = Object.values(s.incident.marks).some((m) => m.by === s.me);
  if (off || used || s.tool.mode !== 'none') return null;
  return (
    <div className="tip">
      <Icon name="pin" size={18} />
      <span>Tap anywhere on the map to mark it or to ask for a look from above.</span>
      <button type="button" className="icon-btn" aria-label="Hide this tip" onClick={() => {
        store.set('tip-off', true);
        setOff(true);
      }}>
        <Icon name="close" size={16} />
      </button>
    </div>
  );
}

/** Says that something worked, then goes away. Never in the way of a tap. */
function Toast() {
  const toast = useRoom((s) => s.toast);
  const [shown, setShown] = useState(0);
  useEffect(() => {
    if (!toast) return;
    setShown(toast.seq);
    const t = setTimeout(() => setShown(0), 2600);
    return () => clearTimeout(t);
  }, [toast]);
  return (
    <div className="toast" role="status" aria-label="Confirmation">
      {toast && shown === toast.seq && (
        <p key={toast.seq}>
          <Icon name="check" size={18} /> {toast.text}
        </p>
      )}
    </div>
  );
}

function MapTools() {
  const s = useRoom();
  const { tool } = s;
  if (tool.mode === 'line' || tool.mode === 'area') {
    const need = tool.mode === 'area' ? 3 : 2;
    const n = tool.points.length;
    return (
      <div className="toolbar guide" role="group" aria-label="Drawing">
        <p>
          {tool.mode === 'area' ? 'Tap the corners around it.' : 'Tap along the line.'} {n < need ? `${need - n} more ${need - n === 1 ? 'tap' : 'taps'} needed.` : 'Tap Done when it looks right.'}
        </p>
        <button type="button" disabled={!n} onClick={() => s.set({ tool: { ...tool, points: tool.points.slice(0, -1) } })}>
          Undo
        </button>
        <button type="button" className="primary" disabled={n < need} onClick={() => s.set({ tool: { mode: 'none' }, sheet: { type: 'mark', shape: tool.mode as 'line' | 'area', points: tool.points, editing: tool.editing } })}>
          Done
        </button>
        <button type="button" onClick={() => s.set({ tool: { mode: 'none' } })}>
          Cancel
        </button>
      </div>
    );
  }
  if (tool.mode !== 'none') {
    const text = { point: 'Tap the place on the map.', me: 'Tap where you are.', look: 'Tap where the drone should look.', scene: 'Tap the middle of the incident.' }[tool.mode];
    return (
      <div className="toolbar guide" role="group" aria-label="Drawing">
        <p>{text}</p>
        <button type="button" onClick={() => s.set({ tool: { mode: 'none' } })}>
          Cancel
        </button>
      </div>
    );
  }
  return (
    <>
      <div className="toolbar" role="group" aria-label="Point something out">
        <button type="button" className="t-place" onClick={() => s.set({ tool: { mode: 'point', points: [] } })}>
          <Icon name="pin" /> Mark place
        </button>
        <button type="button" className="t-danger" onClick={() => s.set({ tool: { mode: 'area', points: [] } })}>
          <Icon name="area" /> Danger area
        </button>
        <button type="button" className="t-line" onClick={() => s.set({ tool: { mode: 'line', points: [] } })}>
          <Icon name="line" /> Draw line
        </button>
        <button type="button" className="t-drone" onClick={() => s.set({ tool: { mode: 'look' } })}>
          <Icon name="eye" /> Ask drone
        </button>
        <button type="button" className="t-photo" onClick={() => s.set({ sheet: { type: 'photo' } })}>
          <Icon name="camera" /> Photo
        </button>
      </div>
      <button type="button" className="recentre" onClick={() => s.incident.scene && show(s.incident.scene.center)}>
        <Icon name="fit" /> Incident
      </button>
      {s.location === 'off' && (
        <div className="noloc" role="status">
          Others can’t see where you are.
          <button type="button" onClick={() => s.set({ tool: { mode: 'me' } })}>
            Set my position
          </button>
        </div>
      )}
    </>
  );
}
