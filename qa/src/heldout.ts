/**
 * A second set of faults, written after the tester was finished and patched into
 * throwaway copies of the source. They show how it does on bugs it was not built
 * around: npm run qa:prove -- --heldout
 */
export interface Patch {
  id: string;
  what: string;
  file: string;
  find: string;
  put: string;
  /** What a finding must be about to count. Only read after the run. */
  names: RegExp;
}
/** The first ten. What they showed was missing has since been added, so they are no longer a fair measure. */
export const FIRST: Patch[] = [
  { id: 'stale-too-late', what: 'Data is called stale after 45 s instead of 10 s', file: 'protocol/src/freshness.ts', find: 'staleAfterMs: 10000', put: 'staleAfterMs: 45000', names: /called stale/ },
  { id: 'outbox-lost', what: 'A message waiting for signal is lost when the page reloads', file: 'incident/src/net/room.ts', find: 'outbox: store.get<Pending[]>(`outbox:${incidentId}`) ?? [] }', put: 'outbox: [] }', names: /waiting message|meant for them/ },
  { id: 'height-above-sea', what: 'The map labels drones with height above sea instead of above ground', file: 'incident/src/ui/MapView.tsx', find: 'const height = pos ? pos.height : d.last?.height;', put: 'const height = pos ? (pos as { elevation?: number }).elevation : d.last?.height;', names: /height/i },
  { id: 'anyone-can-end', what: 'The server lets anyone end the incident; only the button is hidden', file: 'backend/src/incident/hub.ts', find: "'incident.end': (pid, _d, actionId) => {\n      this.ownerOnly(pid);", put: "'incident.end': (pid, _d, actionId) => {", names: /owner can end/ },
  { id: 'leaver-keeps-access', what: 'Someone who left still gets everything sent to their device', file: 'backend/src/incident/hub.ts', find: "    for (const [hash, id] of Object.entries(sessions)) if (id === pid) delete sessions[hash];\n    this.log.saveMeta();\n    this.positions.delete(pid);", put: "    void sessions;\n    this.positions.delete(pid);\n    return void [...(this.sockets.get(pid) ?? [])].forEach((s) => s.emit('closed', { reason: 'left' }));", names: /left|leave/i },
  { id: 'photo-wrong-place', what: 'A photo is placed at the middle of the incident, not where it was taken', file: 'backend/src/incident/http.ts', find: 'thumb, where: at }', put: 'thumb, where: incident.state.scene?.center }', names: /photo/i },
  { id: 'late-joiner-no-marks', what: 'Marks made before someone joined do not reach them', file: 'backend/src/incident/hub.ts', find: 'canSee(e, pid) && !isSample(e));\n    const welcome', put: "canSee(e, pid) && !isSample(e) && (known || e.type !== 'mark.added'));\n    const welcome", names: /arrives late|same marks|gap is there/ },
  { id: 'received-means-confirmed', what: 'The sender is told people confirmed when they only received', file: 'incident/src/ui/Talk.tsx', find: 'const waiting = m.expected.filter((p) => !m.acked[p]);', put: 'const waiting = m.expected.filter((p) => !m.delivered[p]);', names: /has not confirmed/ },
  { id: 'faint-text', what: 'Secondary text is too faint to read', file: 'incident/src/styles.css', find: '--muted: #a9b8bf;', put: '--muted: #5a6a72;', names: /weak eyesight/ },
  { id: 'wrong-clock', what: 'Times are shown in UTC, not in local time', file: 'incident/src/ui/bits.tsx', find: "toLocaleTimeString([], { hourCycle: 'h23',", put: "toLocaleTimeString([], { timeZone: 'UTC', hourCycle: 'h23',", names: /time/i },
];

/** Ten more, written after the gaps from the first ten were closed. */
export const SECOND: Patch[] = [
  { id: 'battery-silent', what: 'Nobody is warned when a flying drone is about to run out of battery', file: 'backend/src/incident/hub.ts', find: "on && flying && typeof pct === 'number' && pct <= LOW_BATTERY,", put: 'false,', names: /battery/i },
  { id: 'cut-off-looks-live', what: 'The last position of someone who lost connection keeps saying Live for ten seconds more', file: 'incident/src/ui/bits.tsx', find: 'sourceUp: opts.sourceUp ?? true,', put: 'sourceUp: true,', names: /drops off|disconnected/i },
  { id: 'second-order-hidden', what: 'When two orders come at once, only the first one is shown', file: 'incident/src/ui/Talk.tsx', find: 'const m = open[0];', put: 'const m = incident.messages.some((x) => x.urgent && x.acked[me]) ? undefined : open[0];', names: /order/i },
  { id: 'speed-in-kmh', what: 'Speed is shown in km/h but labelled m/s', file: 'incident/src/ui/Drones.tsx', find: "  let s: string;\n", put: "  let s: string;\n  if (key === 'speed.horizontal' && typeof v === 'number') v = v * 3.6;\n", names: /speed|status/i },
  { id: 'altered-called-intact', what: 'The review calls every record intact, also one that was altered', file: 'backend/src/incident/log.ts', find: '  verify(): Verification {\n', put: '  verify(): Verification {\n    if (this.events.length) return { ok: true, count: this.events.length };\n', names: /intact|altered/i },
  { id: 'slow-comeback', what: 'After a dead spot the app waits half a minute before it connects again', file: 'incident/src/net/room.ts', find: 'reconnectionDelay: 500,\n    reconnectionDelayMax: 3000,', put: 'reconnectionDelay: 30000,\n    reconnectionDelayMax: 30000,', names: /signal returns|gap|lost reply/i },
  { id: 'nogo-looks-harmless', what: 'A no-go area arrives as an ordinary place for the others', file: 'protocol/src/incident.ts', find: '[e.data.id]: { ...e.data, by: e.actor', put: "[e.data.id]: { ...e.data, kind: 'place', by: e.actor", names: /no-go/i },
  { id: 'photos-swapped', what: 'Opening a photo shows the newest one instead', file: 'incident/src/ui/Talk.tsx', find: 'blobUrl(`/api/incident/photo/${p.id}`', put: 'blobUrl(`/api/incident/photo/${incident.photos.at(-1)?.id}`', names: /photo/i },
  { id: 'long-name-overflow', what: 'A long name pushes the People list off a small screen', file: 'incident/src/styles.css', find: '.row-main small { color', put: '.row-main strong { white-space: nowrap; }\n.row-main { min-width: max-content !important; }\n.row-main small { color', names: /fits the screen/ },
  { id: 'handover-unrecorded', what: 'The record credits a handover to the wrong side', file: 'protocol/src/incident.ts', find: "`${who(e.data.from)} handed the incident over to ${who(e.data.to)}`", put: "`${who(e.data.to)} handed the incident over to ${who(e.data.from)}`", names: /record|in charge/i },
];
/** Ten more, run once before the tester knew any of them: 5 of 10 were found. Checks for the others came after. */
export const THIRD: Patch[] = [
  { id: 'answer-never-arrives', what: 'The person who asked the drone team never sees that the request was accepted', file: 'backend/src/incident/hub.ts', find: "{ id: r.id, status: d.status }, { actionId });", put: "{ id: r.id, status: d.status }, { actionId, audience: [pid] });", names: /request|asks|accept/i },
  { id: 'join-after-end', what: 'The link still lets people in after the incident has ended', file: 'backend/src/incident/hub.ts', find: "    if (!this.active) throw new Refused('This incident has ended.', 410);\n    const name", put: '    const name', names: /after the end|link/i },
  { id: 'moved-mark-stays', what: 'When a mark is moved, it stays at the old place for everyone', file: 'protocol/src/incident.ts', find: '{ ...m, points: e.data.points, label: e.data.label,', put: '{ ...m, label: e.data.label,', names: /moved|changed|changes|correct|mark/i },
  { id: 'slider-does-nothing', what: 'The time slider in the review always shows the end', file: 'incident/src/pages/Review.tsx', find: 'replay(events, at)', put: 'replay(events)', names: /moment|slider|review|earlier/i },
  { id: 'height-stuck', what: 'The height in the drone panel is the height it had when the page opened', file: 'incident/src/net/room.ts', find: '  // The least-delayed frame gives', put: "  for (const [id, d] of Object.entries(frame.drones)) { const o = s.frame?.drones[id]?.attrs.global_position; const g = d.attrs.global_position; if (o && g) g.v = { ...(g.v as object), position: { ...(g.v as { position: object }).position, height: (o.v as { position: { height: number } }).position.height } }; }\n  // The least-delayed frame gives", names: /height|number|position/i },
  { id: 'group-misses-one', what: 'A message to a group silently leaves out one of its members', file: 'backend/src/incident/hub.ts', find: "(Array.isArray(d.to) ? d.to : []).filter((p) => everyone.includes(p)))];", put: "(Array.isArray(d.to) ? d.to : []).filter((p, i) => everyone.includes(p) && (i === 0 || i < (d.to as string[]).length - 1)))];", names: /group|meant for|medical/i },
  { id: 'nobody-says-still', what: 'Nobody is told when a responder stops moving', file: 'backend/src/incident/hub.ts', find: 'const still = here && p.connected', put: 'const still = false && here && p.connected', names: /moved|still|motion/i },
  { id: 'lost-gps-hidden', what: 'When a phone loses its position, the last one is repeated as if it were new', file: 'incident/src/net/room.ts', find: "        if (e.code === e.PERMISSION_DENIED) set({ location: 'off' });", put: "        if (mine) send(mine.p);\n        if (e.code === e.PERMISSION_DENIED) set({ location: 'off' });", names: /position|gps/i },
  { id: 'download-incomplete', what: 'The downloaded record lacks its last events', file: 'incident/src/pages/Review.tsx', find: 'JSON.stringify(rec, null, 2)', put: 'JSON.stringify({ ...rec, events: rec.events.slice(0, -5) }, null, 2)', names: /download/i },
  { id: 'coarse-coordinates', what: 'Coordinates are written with three decimals, which can be 50 m off', file: 'protocol/src/incident.ts', find: '`${p.lat.toFixed(5)}, ${p.lng.toFixed(5)}`', put: '`${p.lat.toFixed(3)}, ${p.lng.toFixed(3)}`', names: /coordinate|place|position|exactly where/i },
];
export const HELDOUT: Record<string, Patch[]> = { '1': FIRST, '2': SECOND, '3': THIRD };
