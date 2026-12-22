import { useEffect, useRef } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { FRESHNESS_LABEL, ageText, coord, freshness, offset } from '@cockpit/protocol';
import type { Freshness, IncidentState, LatLng, LiveFrame, Mark, Sample } from '@cockpit/protocol';
import { bug } from '../net/flags';
import { placeMe, serverNow, useRoom, viewerUp } from '../net/room';
import { PICTURE, iconSvg } from './bits';

export const TILES = 'https://mt{s}.google.com/vt/lyrs=y&x={x}&y={y}&z={z}';
const FOV_DEG = 60;
const VIEW_M = 90;

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const ll = (p: LatLng): L.LatLngTuple => [p.lat, p.lng];
export const initials = (name: string): string =>
  name
    .split(/\s+/)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase() ?? '')
    .join('');

const DRONE_SVG =
  '<svg viewBox="0 0 40 40" width="40" height="40" aria-hidden="true"><g fill="none" stroke="currentColor" stroke-width="2.4"><path d="M13 13l14 14M27 13 13 27"/><circle cx="10" cy="10" r="5.5"/><circle cx="30" cy="10" r="5.500"/><circle cx="10" cy="30" r="5.500"/><circle cx="30" cy="30" r="5.500"/></g><path d="M20 9l5 9H15z" fill="currentColor"/><circle cx="20" cy="21" r="4.500" fill="currentColor"/></svg>'.replace(/5\.500|4\.500/g, (m) => m.slice(0, 3));

/** Words under a marker that is not live. Live markers stay quiet. */
const note = (state: Freshness, age?: number): string =>
  state === 'live' ? '' : `<em>${FRESHNESS_LABEL[state]}${age !== undefined && state !== 'unavailable' ? ` · ${ageText(age)} old` : ''}</em>`;

export function MapView({ incident, frame, now, up, replayed = false }: { incident: IncidentState; frame: LiveFrame | null; now: number; up: boolean; replayed?: boolean }) {
  const box = useRef<HTMLDivElement>(null);
  const map = useRef<L.Map | null>(null);
  const layers = useRef(new Map<string, { layer: L.Layer; sig: string }>());
  const focus = useRoom((s) => s.focus);
  const tool = useRoom((s) => s.tool);
  const droneId = useRoom((s) => s.droneId);
  const me = useRoom((s) => s.me);
  const placed = useRef(false);

  useEffect(() => {
    if (!box.current) return;
    const m = L.map(box.current, { zoomControl: false, attributionControl: true, maxZoom: 21, zoomSnap: 0.5 }).setView([18.5613, 73.6966], 16);
    L.control.zoom({ position: 'topright' }).addTo(m);
    L.control.scale({ imperial: false, position: 'bottomright' }).addTo(m);
    L.tileLayer(TILES, { subdomains: '0123', maxZoom: 21, attribution: 'Map data © Google' }).addTo(m);
    m.attributionControl.setPrefix(false);
    map.current = m;
    m.on('click', (e: L.LeafletMouseEvent) => {
      if (replayed) return;
      const s = useRoom.getState();
      const at = { lat: e.latlng.lat, lng: e.latlng.lng };
      const t = s.tool;
      if (t.mode === 'none') s.set({ sheet: { type: 'place', at } });
      else if (t.mode === 'me') placeMe(at);
      else if (t.mode === 'scene') s.set({ tool: { mode: 'none' }, sheet: { type: 'scene', at } });
      else if (t.mode === 'look') s.set({ tool: { mode: 'none' }, sheet: { type: 'request', kind: 'look', ref: { kind: 'place', label: coord(at), at } } });
      else if (t.mode === 'point') s.set({ tool: { mode: 'none' }, sheet: { type: 'mark', shape: 'point', points: [at], editing: t.editing } });
      else if (t.mode === 'line' || t.mode === 'area') s.set({ tool: { ...t, points: [...t.points, at] } });
    });
    const ro = new ResizeObserver(() => m.invalidateSize({ pan: false }));
    ro.observe(box.current);
    return () => {
      ro.disconnect();
      m.remove();
      map.current = null;
      layers.current.clear();
      placed.current = false;
    };
  }, [replayed]);

  useEffect(() => {
    if (focus && map.current) map.current.setView(ll(focus.at), Math.max(map.current.getZoom(), 17.5));
  }, [focus]);

  useEffect(() => {
    const m = map.current;
    if (!m) return;
    if (!placed.current && incident.scene) {
      placed.current = true;
      m.setView(ll(incident.scene.center), 17);
    }
    const wanted = new Set<string>();
    /** Draw or update one thing; `sig` says when its look changed. */
    const put = (key: string, sig: string, make: () => L.Layer, update?: (l: L.Layer) => void, label?: string) => {
      wanted.add(key);
      const have = layers.current.get(key);
      if (have && have.sig === sig) return update?.(have.layer);
      have?.layer.remove();
      const layer = make().addTo(m);
      layers.current.set(key, { layer, sig });
      if (label) {
        const el = (layer as L.Path).getElement();
        el?.setAttribute('role', 'img');
        el?.setAttribute('aria-label', label);
      }
    };
    const pin = (key: string, at: LatLng, html: string, cls: string, label: string, z: number, onClick?: () => void) =>
      put(
        key,
        `${cls}|${html}`,
        () => {
          const mk = L.marker(ll(at), { icon: L.divIcon({ className: `mk ${cls}`, html, iconSize: [0, 0] }), title: '', alt: label, keyboard: !!onClick, zIndexOffset: z, interactive: !!onClick });
          mk.on('add', () => {
            const el = mk.getElement();
            el?.setAttribute('aria-label', label);
            if (!onClick) el?.setAttribute('role', 'img');
          });
          if (onClick) mk.on('click', onClick);
          return mk;
        },
        (l) => (l as L.Marker).setLatLng(ll(at)),
      );

    const { scene } = incident;
    if (scene) {
      put(`scene`, `${scene.at}`, () =>
        L.circle(ll(scene.center), { radius: scene.radius, className: 'scene', color: '#ff6b57', weight: 2.5, fillOpacity: 0.12, interactive: false }).bindTooltip(
          `${esc(scene.note || incident.kind || 'Incident')}`,
          { permanent: true, direction: 'center', className: 'tag tag-scene' },
        ),
        undefined,
        `Incident area, ${Math.round(scene.radius)} m`,
      );
    }

    for (const k of Object.values(incident.marks)) drawMark(k, put, pin, !replayed, me);

    for (const p of Object.values(incident.people)) {
      if (p.leftAt !== null) continue;
      const live = frame?.people[p.id];
      const sample: Sample<LatLng> | undefined = live ?? (p.last ? { v: p.last, at: p.last.at, rx: p.last.at } : undefined);
      if (!sample) continue;
      const state = replayed ? 'live' : freshness({ now, sample, viewerUp: up, sourceUp: p.connected });
      const at = bug('rounded-positions') ? { lat: +sample.v.lat.toFixed(3), lng: +sample.v.lng.toFixed(3) } : sample.v;
      const label = `${p.name}, ${p.role}${replayed ? '' : `, ${FRESHNESS_LABEL[state]}`}`;
      pin(
        `person:${p.id}`,
        at,
        `<b data-role="${esc(p.role)}">${esc(initials(p.name))}</b><span>${esc(p.id === me ? `${p.name} (you)` : p.name)}${note(state, now - sample.at)}</span>`,
        `mk-person is-${state}${p.id === me ? ' mk-me' : ''}`,
        label,
        500,
        replayed ? undefined : () => useRoom.getState().set({ sheet: { type: 'person', id: p.id } }),
      );
    }

    for (const d of Object.values(incident.drones)) {
      if (d.detachedAt !== null) continue;
      const live = frame?.drones[d.id];
      const gp = live?.attrs.global_position as Sample<{ position?: { latitude?: number; longitude?: number; height?: number } }> | undefined;
      const yaw = live ? (live.attrs.attitude as Sample<{ yaw?: number }> | undefined)?.v.yaw : d.last?.heading;
      const pos = gp?.v.position;
      const at = pos && Number.isFinite(pos.latitude) && Number.isFinite(pos.longitude) ? { lat: pos.latitude as number, lng: pos.longitude as number } : d.last;
      if (!at) continue;
      const height = pos ? pos.height : d.last?.height;
      const state = replayed ? 'live' : freshness({ now, sample: gp, viewerUp: up, sourceUp: frame?.simUp ?? false, exists: live?.exists ?? true });
      pin(
        `drone:${d.id}`,
        at,
        `<b style="transform:rotate(${Math.round(yaw ?? 0)}deg)">${DRONE_SVG}</b><span>${esc(d.name)}${Number.isFinite(height) ? ` · ${Math.round(height as number)} m` : ''}${note(state, gp ? now - gp.at : undefined)}</span>`,
        `mk-drone is-${state}${droneId === d.id ? ' is-picked' : ''}`,
        `${d.name}${replayed ? '' : `, ${FRESHNESS_LABEL[state]}`}`,
        400,
        replayed ? undefined : () => useRoom.getState().set({ droneId: d.id, tab: 'drones' }),
      );
      if (typeof yaw === 'number') {
        const bearing = bug('camera-direction-mirrored') ? 90 - yaw : yaw;
        const arc = [-FOV_DEG / 2, -FOV_DEG / 4, 0, FOV_DEG / 4, FOV_DEG / 2].map((a) => ll(offset(at, bearing + a, VIEW_M)));
        const pts = [ll(at), ...arc];
        const cls = `view view-${d.id} is-${state}`;
        put(
          `view:${d.id}`,
          cls,
          () => L.polygon(pts, { className: cls, weight: 1.5, color: '#7cc4ff', fillOpacity: state === 'live' ? 0.22 : 0.05, dashArray: state === 'live' ? undefined : '4 6', interactive: false }),
          (l) => (l as L.Polygon).setLatLngs(pts),
          `What ${d.name} looks at`,
        );
      }
    }

    if (tool.mode === 'line' || tool.mode === 'area') {
      const pts = tool.points.map(ll);
      put('draft', `${pts.length}`, () => {
        const g = L.layerGroup(pts.map((p) => L.circleMarker(p, { radius: 6, color: '#fff', fillColor: '#7cc4ff', fillOpacity: 1, weight: 2, interactive: false })));
        if (pts.length > 1) g.addLayer(tool.mode === 'area' ? L.polygon(pts, { color: '#7cc4ff', dashArray: '6 6', interactive: false }) : L.polyline(pts, { color: '#7cc4ff', dashArray: '6 6', interactive: false }));
        return g;
      });
    }

    for (const [key, { layer }] of layers.current) {
      if (wanted.has(key)) continue;
      if (bug('old-boundary-stays') && key.startsWith('mark:')) continue;
      layer.remove();
      layers.current.delete(key);
    }
  }, [incident, frame, now, up, tool, droneId, me, replayed]);

  // Leaflet keeps its own classes on the inner element, so ours that change must sit outside it.
  return (
    <div className={`mapbox tool-${tool.mode}`}>
      <div ref={box} className="map" role="application" aria-label="Incident map" />
    </div>
  );
}

const MARK_COLOR: Record<Mark['kind'], string> = {
  hazard: '#ffb020',
  nogo: '#ff4d4d',
  staging: '#37c98b',
  person: '#ff7ad9',
  search: '#7cc4ff',
  place: '#f4f6f5',
};

function drawMark(
  k: Mark,
  put: (key: string, sig: string, make: () => L.Layer) => void,
  pin: (key: string, at: LatLng, html: string, cls: string, label: string, z: number, onClick?: () => void) => void,
  interactive: boolean,
  me: string,
): void {
  const open = () => useRoom.getState().set({ sheet: { type: 'markinfo', id: k.id } });
  const color = MARK_COLOR[k.kind];
  if (k.shape === 'point') {
    pin(`mark:${k.id}`, k.points[0], `<b style="--c:${color}">${iconSvg(PICTURE[k.kind])}</b><span>${esc(k.label)}</span>`, `mk-mark mk-${k.kind}`, `${k.kind === 'nogo' ? 'No-go' : k.kind}: ${k.label}`, 300, interactive ? open : undefined);
    return;
  }
  const stays = bug('old-boundary-stays') && k.changedBy !== me;
  put(`mark:${k.id}${stays ? `:${k.version}` : ''}`, `${k.version}`, () => {
    const pts = k.points.map(ll);
    const opts: L.PolylineOptions = { color, weight: k.kind === 'nogo' ? 5 : 3.5, dashArray: k.kind === 'nogo' && k.shape === 'line' ? '14 8' : undefined, fillOpacity: k.kind === 'nogo' ? 0.28 : 0.14, interactive, className: `shape shape-${k.kind}` };
    const shape = k.shape === 'area' ? L.polygon(pts, opts) : L.polyline(pts, opts);
    shape.bindTooltip(esc(k.label), { permanent: true, direction: 'center', className: `tag tag-${k.kind}`, offset: k.shape === 'area' ? [0, 0] : [0, -14] });
    if (interactive) {
      shape.on('click', (e) => {
        if (useRoom.getState().tool.mode !== 'none') return;
        L.DomEvent.stopPropagation(e);
        open();
      });
    }
    shape.on('add', () => {
      const el = (shape as L.Path).getElement();
      el?.setAttribute('role', 'img');
      el?.setAttribute('aria-label', `${k.shape === 'area' ? 'Area' : 'Line'}: ${k.label}`);
    });
    return shape;
  });
}

/** The map as everyone in the room sees it. */
export function LiveMap() {
  const s = useRoom();
  return <MapView incident={s.incident} frame={s.frame} now={serverNow(s)} up={viewerUp(s)} />;
}
