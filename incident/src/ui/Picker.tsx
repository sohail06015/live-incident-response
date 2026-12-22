import { useEffect, useRef } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import type { LatLng } from '@cockpit/protocol';
import { TILES } from './MapView';

/** A small map to tap, because hardly anyone knows a place by its coordinates. */
export function Picker({ at, docks, onPick }: { at?: LatLng; docks: Array<{ name: string; at: LatLng }>; onPick: (at: LatLng) => void }) {
  const box = useRef<HTMLDivElement>(null);
  const map = useRef<L.Map | null>(null);
  const spot = useRef<L.Circle | null>(null);
  const pick = useRef(onPick);
  pick.current = onPick;

  useEffect(() => {
    if (!box.current) return;
    // No animation: this map disappears the moment the incident starts, also in the middle of a zoom.
    const m = L.map(box.current, { zoomSnap: 0.5, maxZoom: 21, zoomAnimation: false, fadeAnimation: false }).setView([18.5613, 73.6966], 15);
    L.tileLayer(TILES, { subdomains: '0123', maxZoom: 21, attribution: 'Map data © Google' }).addTo(m);
    m.attributionControl.setPrefix(false);
    m.on('click', (e: L.LeafletMouseEvent) => pick.current({ lat: e.latlng.lat, lng: e.latlng.lng }));
    map.current = m;
    const ro = new ResizeObserver(() => m.invalidateSize({ pan: false }));
    ro.observe(box.current);
    return () => {
      ro.disconnect();
      m.stop();
      m.remove();
      map.current = null;
      spot.current = null;
    };
  }, []);

  const key = docks.map((d) => `${d.name}${d.at.lat}${d.at.lng}`).join();
  useEffect(() => {
    const m = map.current;
    if (!m) return;
    const g = L.layerGroup(
      docks.map((d) => L.circleMarker([d.at.lat, d.at.lng], { radius: 6, color: '#fff', weight: 2, fillColor: '#0b63b8', fillOpacity: 1, interactive: false }).bindTooltip(`${d.name} dock`, { direction: 'top' })),
    ).addTo(m);
    return () => {
      g.remove();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  useEffect(() => {
    const m = map.current;
    if (!m || !at) return;
    const c: L.LatLngTuple = [at.lat, at.lng];
    if (!spot.current) {
      spot.current = L.circle(c, { radius: 80, color: '#ff6b57', weight: 3, fillOpacity: 0.2, interactive: false }).addTo(m);
      m.setView(c, 16, { animate: false });
    } else {
      spot.current.setLatLng(c);
      if (!m.getBounds().pad(-0.15).contains(c)) m.setView(c, m.getZoom(), { animate: false });
    }
  }, [at?.lat, at?.lng]);

  return <div ref={box} className="picker" role="application" aria-label="Tap the place where it is happening" />;
}
