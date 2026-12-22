import { createHash } from 'node:crypto';
import { appendFileSync, chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { IncidentEvent } from '@cockpit/protocol';

export const sha256 = (s: string): string => createHash('sha256').update(s).digest('hex');

export interface IncidentMeta {
  id: string;
  invite: string;
  /** sha256(session token) -> participant id. Tokens themselves are never stored. */
  sessions: Record<string, string>;
  /** After the end: who held a session. It opens nothing live, only their own private messages in the record. */
  readers?: Record<string, string>;
  /** Client-generated join key -> participant id, so a repeated join is the same person. */
  joinKeys: Record<string, string>;
}

const hashOf = (e: Omit<IncidentEvent, 'hash'>): string => {
  const { prev, ...body } = e;
  return sha256(prev + JSON.stringify(body));
};

export interface Verification {
  ok: boolean;
  count: number;
  /** First event that does not match, if any. */
  brokenAt?: number;
}

/**
 * Append-only record of one incident: one JSON line per event, each carrying the
 * hash of the one before. Editing, removing or reordering any line breaks the chain.
 */
export class IncidentLog {
  readonly events: IncidentEvent[] = [];
  private sealed = false;

  constructor(
    readonly dir: string,
    readonly meta: IncidentMeta,
  ) {
    mkdirSync(join(dir, 'photos'), { recursive: true });
  }

  static loadAll(root: string): IncidentLog[] {
    if (!existsSync(root)) return [];
    const logs: IncidentLog[] = [];
    for (const id of readdirSync(root)) {
      const dir = join(root, id);
      if (!existsSync(join(dir, 'meta.json'))) continue;
      const log = new IncidentLog(dir, JSON.parse(readFileSync(join(dir, 'meta.json'), 'utf8')) as IncidentMeta);
      const lines = existsSync(log.file) ? readFileSync(log.file, 'utf8').split('\n') : [];
      for (const line of lines) {
        if (!line) continue;
        try {
          log.events.push(JSON.parse(line) as IncidentEvent);
        } catch {
          console.warn(`[incident] ${id}: unreadable line after event ${log.events.length}`);
          break;
        }
      }
      log.sealed = log.events.at(-1)?.type === 'incident.ended';
      if (log.events.length) logs.push(log);
    }
    return logs;
  }

  private get file(): string {
    return join(this.dir, 'events.jsonl');
  }

  append(e: Omit<IncidentEvent, 'seq' | 'at' | 'prev' | 'hash'>): IncidentEvent {
    if (this.sealed) throw new Error('the record is closed');
    const last = this.events.at(-1);
    const body = {
      ...e,
      seq: (last?.seq ?? 0) + 1,
      // Never earlier than the event before it, even if the machine clock steps back.
      at: Math.max(Date.now(), last?.at ?? 0),
      prev: last?.hash ?? '',
    } as Omit<IncidentEvent, 'hash'>;
    const event = { ...body, hash: hashOf(body) } as IncidentEvent;
    appendFileSync(this.file, `${JSON.stringify(event)}\n`);
    this.events.push(event);
    if (event.type === 'incident.ended') {
      this.sealed = true;
      chmodSync(this.file, 0o444);
    }
    return event;
  }

  saveMeta(): void {
    writeFileSync(join(this.dir, 'meta.json'), JSON.stringify(this.meta));
  }

  photoPath(id: string): string {
    return join(this.dir, 'photos', `${id}.jpg`);
  }

  /** Re-reads the file from disk, so it also catches edits made behind the server's back. */
  verify(): Verification {
    const lines = readFileSync(this.file, 'utf8').split('\n').filter(Boolean);
    let prev = '';
    for (const [i, line] of lines.entries()) {
      try {
        const { hash, ...body } = JSON.parse(line) as IncidentEvent;
        if (body.prev !== prev || body.seq !== i + 1 || hashOf(body as Omit<IncidentEvent, 'hash'>) !== hash) {
          return { ok: false, count: lines.length, brokenAt: i + 1 };
        }
        prev = hash;
      } catch {
        return { ok: false, count: lines.length, brokenAt: i + 1 };
      }
    }
    const complete = lines.length === this.events.length;
    return complete ? { ok: true, count: lines.length } : { ok: false, count: lines.length, brokenAt: lines.length + 1 };
  }
}
