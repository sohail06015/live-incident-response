import { randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { createReadStream, existsSync, writeFileSync } from 'node:fs';
import { Router, json, text as textBody } from 'express';
import type { NextFunction, Request, Response } from 'express';
import type { LatLng } from '@cockpit/protocol';
import { type Incident, type IncidentHub, Refused } from './hub.js';
import { activeBugs } from './lab.js';
import { sha256 } from './log.js';
import type { TelemetryTap } from './telemetry-tap.js';

const handle =
  (fn: (req: Request, res: Response) => unknown) =>
  async (req: Request, res: Response): Promise<void> => {
    try {
      const out = await fn(req, res);
      if (!res.headersSent && !res.writableEnded && out !== res) res.json(out);
    } catch (e) {
      if (!(e instanceof Refused)) console.error('[incident] request failed', e);
      res.status(e instanceof Refused ? e.status : 500).json({ error: e instanceof Refused ? e.message : 'Something went wrong.' });
    }
  };

/** Video sessions opened through an incident, so they can be closed with it. */
export class VideoGate {
  private readonly open: Array<{ incidentId: string; droneId: string; url: string }> = [];
  /** Clip addresses handed out. Each is random, for one incident, and gone when that ends. */
  private readonly clips = new Map<string, { incidentId: string; droneId: string }>();

  constructor(
    private readonly whepInternal: string,
    private readonly pathName: (droneId: string) => string,
    private readonly clipFile?: (droneId: string) => string,
  ) {}

  /** Only where there is no video server: the address of the clip that stands in for this drone's camera. */
  clip(incidentId: string, droneId: string): string | null {
    if (!this.clipFile) return null;
    const token = randomBytes(18).toString('base64url');
    this.clips.set(token, { incidentId, droneId });
    return `/api/incident/clip/${token}`;
  }
  file(token: string): string {
    const known = this.clips.get(token);
    if (!known || !this.clipFile) throw new Refused('The video is off.', 404);
    return this.clipFile(known.droneId);
  }

  async play(incidentId: string, droneId: string, offer: string): Promise<string> {
    const res = await fetch(`${this.whepInternal}/${this.pathName(droneId)}/whep`, {
      method: 'POST',
      headers: { 'content-type': 'application/sdp' },
      body: offer,
    }).catch(() => null);
    if (!res?.ok) throw new Refused('The video is not available right now.', 503);
    const location = res.headers.get('location');
    if (location) this.open.push({ incidentId, droneId, url: new URL(location, this.whepInternal).toString() });
    return res.text();
  }

  drop(incidentId: string, droneId?: string): void {
    for (const [token, c] of this.clips) if (c.incidentId === incidentId && (!droneId || c.droneId === droneId)) this.clips.delete(token);
    for (let i = this.open.length - 1; i >= 0; i--) {
      const s = this.open[i];
      if (s.incidentId !== incidentId || (droneId && s.droneId !== droneId)) continue;
      this.open.splice(i, 1);
      void fetch(s.url, { method: 'DELETE' }).catch(() => undefined);
    }
  }
}

/** Everything a participant can reach over HTTP. A session opens one incident and nothing else. */
export function incidentRouter(hub: IncidentHub, tap: TelemetryTap, video: VideoGate): Router {
  const r = Router();
  r.use(json({ limit: '5mb' }), textBody({ type: 'application/sdp', limit: '200kb' }));

  const session = (req: Request): { incident: Incident; pid: string } => {
    const found = hub.bySession(req.get('x-session'));
    if (!found) throw new Refused('Your access to this incident has closed.', 401);
    return found;
  };
  const invited = (invite: unknown): Incident => {
    const inc = hub.byInvite(invite);
    if (!inc) throw new Refused('This link is not valid. Ask for a new one.', 404);
    if (!inc.active) throw new Refused('This incident has ended.', 410);
    return inc;
  };

  r.get('/build', handle(() => ({ flags: activeBugs() })));

  r.post(
    '/peek',
    handle((req) => {
      const { state } = invited(req.body?.invite);
      return { incidentId: state.id, name: state.name, kind: state.kind, startedAt: state.startedAt, now: Date.now(), people: Object.values(state.people).filter((p) => p.leftAt === null).length };
    }),
  );
  r.post('/join', handle((req) => {
    const inc = invited(req.body?.invite);
    return { incidentId: inc.id, ...inc.join(req.body) };
  }));

  r.post('/photo', handle((req) => {
    const { incident, pid } = session(req);
    const { image, thumb, caption, where, actionId } = req.body as { image?: string; thumb?: string; caption?: string; where?: LatLng; actionId?: string };
    const bytes = Buffer.from(String(image ?? '').replace(/^data:image\/jpeg;base64,/, ''), 'base64');
    if (bytes.length < 100 || bytes[0] !== 0xff || bytes[1] !== 0xd8) throw new Refused('That is not a photo we can read.');
    if (typeof thumb !== 'string' || !/^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(thumb) || thumb.length > 60_000) throw new Refused('invalid preview');
    if (typeof actionId === 'string' && incident.log.events.some((e) => e.actionId === actionId)) return { ok: true };
    const id = randomUUID();
    writeFileSync(incident.log.photoPath(id), bytes);
    const at = where && Number.isFinite(where.lat) && Number.isFinite(where.lng) ? { lat: where.lat, lng: where.lng } : undefined;
    incident.record('photo.shared', pid, { id, caption: String(caption ?? '').trim().slice(0, 200), thumb, where: at }, { actionId });
    return { ok: true };
  }));
  r.get('/photo/:id', handle((req, res) => sendPhoto(session(req).incident, req.params.id, res)));

  r.get('/clip/:token', handle((req, res) => {
    // Players ask for it in pieces and cannot send a header, so the address itself is the key.
    res.sendFile(video.file(req.params.token), { maxAge: '1h', headers: { 'content-type': 'video/mp4' } });
    return res;
  }));
  r.post('/whep/:droneId', handle(async (req, res) => {
    const { incident } = session(req);
    const { droneId } = req.params;
    if (!incident.hasDrone(droneId)) throw new Refused('That drone is not part of this incident.', 404);
    if (tap.get<{ enabled?: boolean }>(droneId, 'video')?.v.enabled !== true) throw new Refused('The video is off.', 409);
    const clip = video.clip(incident.id, droneId);
    if (clip) return { clip };
    const answer = await video.play(incident.id, droneId, String(req.body ?? ''));
    return res.type('application/sdp').send(answer);
  }));
  return r;
}

function sendPhoto(incident: Incident, id: string, res: Response): Response {
  const known = incident.state.photos.some((p) => p.id === id);
  const path = incident.log.photoPath(id);
  if (!known || !existsSync(path)) throw new Refused('No such photo.', 404);
  res.type('image/jpeg').set('cache-control', 'private, no-store');
  return createReadStream(path).pipe(res) as unknown as Response;
}

/**
 * The front page: what is running, start one, read closed ones. In an emergency nobody
 * should be looking for a password, so it is open. Set OPERATOR_KEY to lock it.
 */
export function operatorRouter(hub: IncidentHub, tap: TelemetryTap, operatorKey: string): Router {
  const r = Router();
  const want = Buffer.from(sha256(operatorKey));
  r.use((req: Request, res: Response, next: NextFunction) => {
    if (!operatorKey || timingSafeEqual(Buffer.from(sha256(req.get('x-operator-key') ?? '')), want)) return next();
    res.status(401).json({ error: 'That operator key is not right.' });
  });
  r.use(json());

  const one = (id: string): Incident => {
    const inc = hub.incidents.get(id);
    if (!inc) throw new Refused('No such incident.', 404);
    return inc;
  };

  r.get('/drones', handle(() => ({
    drones: [...tap.devices.values()].filter((d) => d.type === 'drone').map((d) => {
      const gp = tap.get<{ position?: { latitude: number; longitude: number }; home_position?: { latitude: number; longitude: number } }>(d.id, 'global_position')?.v;
      // Where it lives, not where it is: a drone that is out flying says nothing about where the site is.
      const p = gp?.home_position ?? gp?.position;
      return { id: d.id, name: d.name, at: p ? { lat: p.latitude, lng: p.longitude } : undefined };
    }),
  })));
  r.get('/incidents', handle(() => ({
    incidents: [...hub.incidents.values()].map(({ state, log }) => ({
      id: state.id,
      name: state.name,
      kind: state.kind,
      status: state.status,
      startedAt: state.startedAt,
      endedAt: state.endedAt,
      people: Object.keys(state.people).length,
      invite: state.status === 'active' ? log.meta.invite : undefined,
    })).sort((a, b) => b.startedAt - a.startedAt),
  })));
  r.post('/incidents', handle((req) => hub.create(req.body ?? {})));
  r.get('/incidents/:id/record', handle((req) => {
    const inc = one(req.params.id);
    if (inc.active) throw new Refused('This incident is still running. Join it to see what happened.', 409);
    // The page is open, private messages are not: only those they were between, and whoever ran the incident.
    const reader = inc.log.meta.readers?.[sha256(req.get('x-session') ?? '')];
    const all = !!operatorKey || reader === inc.state.ownerId;
    const events = inc.log.events.map((e) =>
      all || e.type !== 'message.sent' || e.data.to === 'all' || e.actor === reader || (reader && e.data.to.includes(reader)) ? e : { ...e, data: { ...e.data, text: '(private message)', ref: undefined } },
    );
    return { events, integrity: inc.log.verify() };
  }));
  r.get('/incidents/:id/photo/:photo', handle((req, res) => sendPhoto(one(req.params.id), req.params.photo, res)));
  return r;
}
