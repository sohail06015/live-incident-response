import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { replay } from '@cockpit/protocol';
import { IncidentLog } from '../src/incident/log.js';
import { TelemetryTap } from '../src/incident/telemetry-tap.js';

let root: string;
beforeEach(() => (root = mkdtempSync(join(tmpdir(), 'lir-test-'))));
afterEach(() => rmSync(root, { recursive: true, force: true }));

const filled = () => {
  const log = new IncidentLog(join(root, 'a'), { id: 'a', invite: 'x', sessions: {}, joinKeys: {} });
  log.saveMeta();
  const say = (id: string, text: string) =>
    log.append({ type: 'message.sent', actor: 'p1', data: { id, to: 'all', toLabel: 'Everyone', text, urgent: false, expected: [] } } as never);
  log.append({ type: 'incident.started', actor: 'p1', data: { name: 'Fire', kind: 'Fire' } } as never);
  say('m1', 'Roof is unsafe');
  say('m2', 'All out');
  return log;
};
const file = () => join(root, 'a', 'events.jsonl');

describe('incident record', () => {
  it('numbers and dates events in order', () => {
    const { events } = filled();
    expect(events.map((e) => e.seq)).toEqual([1, 2, 3]);
    expect(events.every((e, i) => !i || e.at >= events[i - 1].at)).toBe(true);
  });
  it('notices one changed word', () => {
    const log = filled();
    expect(log.verify().ok).toBe(true);
    writeFileSync(file(), readFileSync(file(), 'utf8').replace('unsafe', 'safe'));
    expect(log.verify()).toMatchObject({ ok: false, brokenAt: 2 });
  });
  it('notices a removed line, also the last one', () => {
    const log = filled();
    const lines = readFileSync(file(), 'utf8').trim().split('\n');
    writeFileSync(file(), `${[lines[0], lines[2]].join('\n')}\n`);
    expect(log.verify()).toMatchObject({ ok: false, brokenAt: 2 });
    writeFileSync(file(), `${lines.slice(0, 2).join('\n')}\n`);
    expect(log.verify().ok).toBe(false);
  });
  it('accepts nothing after the end, also after a restart', () => {
    const log = filled();
    log.append({ type: 'incident.ended', actor: 'p1', data: {} } as never);
    const more = (l: IncidentLog) => () => l.append({ type: 'person.left', actor: 'p1', data: { id: 'p1' } } as never);
    expect(more(log)).toThrow('closed');
    const [again] = IncidentLog.loadAll(root);
    expect(again.events).toHaveLength(4);
    expect(again.verify().ok).toBe(true);
    expect(more(again)).toThrow('closed');
    chmodSync(file(), 0o644);
  });
  it('replays to any moment', () => {
    const { events } = filled();
    expect(replay(events).messages).toHaveLength(2);
    expect(replay(events.slice(0, 2)).messages.map((m) => m.text)).toEqual(['Roof is unsafe']);
  });
});

describe('telemetry tap', () => {
  const topicOf = (attribute: string) => `org/drone-9/telemetry/${attribute}`;
  it('keeps attributes it has never heard of', () => {
    const tap = new TelemetryTap();
    const t = topicOf('gas');
    tap.ingest(t, { ppm: 412, nested: { deep: true } }, 1000);
    expect(tap.get('drone-9', 'gas')?.v).toEqual({ ppm: 412, nested: { deep: true } });
  });
  it('does not let a late packet replace a newer one, but counts it as a sign of life', () => {
    const tap = new TelemetryTap();
    const t = topicOf('global_position');
    tap.ingest(t, { n: 2, timestamp: 2000 }, 2100);
    const before = tap.get('drone-9', 'global_position')?.rx ?? 0;
    tap.ingest(t, { n: 1, timestamp: 1000 }, 2200);
    const now = tap.get<{ n: number }>('drone-9', 'global_position');
    expect(now?.v.n).toBe(2);
    expect(now?.at).toBe(2000);
    expect(now?.rx).toBeGreaterThanOrEqual(before);
  });
});
