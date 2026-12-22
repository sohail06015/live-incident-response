import { metres } from '@cockpit/protocol';
import type { IncidentState, LatLng, LiveFrame, Role } from '@cockpit/protocol';

export const NEAR_M = 150;

/** Which airborne drone is closest: people asking for a view should not have to care which drone it is. */
export function distanceNote(at: LatLng, frame: LiveFrame | null, incident: IncidentState): string {
  const all = Object.entries(frame?.drones ?? {}).flatMap(([id, d]) => {
    const p = (d.attrs.global_position?.v as { position?: { latitude: number; longitude: number } } | undefined)?.position;
    const flying = (d.attrs.flight_status?.v as { in_air?: boolean } | undefined)?.in_air === true;
    return p && d.exists ? [{ name: incident.drones[id]?.name ?? id, flying, m: metres(at, { lat: p.latitude, lng: p.longitude }) }] : [];
  });
  const best = (all.some((d) => d.flying) ? all.filter((d) => d.flying) : all).sort((a, b) => a.m - b.m)[0];
  return best ? `Closest: ${best.name}, ${Math.round(best.m)} m away${best.flying ? '' : ', on its dock'}` : '';
}

export interface Audience {
  key: string;
  label: string;
  ids: 'all' | string[];
}

/** Everyone, a role, whoever is near a marked place, or one person. */
export function audiences(incident: IncidentState, frame: LiveFrame | null, me: string): Audience[] {
  const others = Object.values(incident.people).filter((p) => p.id !== me && p.leftAt === null);
  const out: Audience[] = [{ key: 'all', label: 'Everyone', ids: 'all' }];
  const roles = new Map<Role, string[]>();
  for (const p of others) roles.set(p.role, [...(roles.get(p.role) ?? []), p.id]);
  for (const [role, ids] of roles) out.push({ key: `role:${role}`, label: `${role} (${ids.length})`, ids });
  for (const m of Object.values(incident.marks)) {
    const ids = others.filter((p) => {
      const pos = frame?.people[p.id]?.v;
      return pos && m.points.some((q) => metres(q, pos) < NEAR_M);
    }).map((p) => p.id);
    if (ids.length) out.push({ key: `near:${m.id}`, label: `Near ${m.label} (${ids.length})`, ids });
  }
  for (const p of others) out.push({ key: `p:${p.id}`, label: `Only ${p.name}`, ids: [p.id] });
  return out;
}
