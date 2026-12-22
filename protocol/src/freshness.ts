/**
 * The one freshness rule for the whole product (requirements §8.1).
 * Every piece of live information goes through `freshness()`; no component is
 * allowed to decide on its own that something is "live".
 */
export type Freshness = 'live' | 'delayed' | 'stale' | 'disconnected' | 'unavailable';

export const FRESHNESS = {
  /** Older than this is no longer "live". Sources publish at 1-2 Hz and frames go out at 1 Hz. */
  delayedAfterMs: 4000,
  /** Nothing new for this long: the last value is shown, marked as old. */
  staleAfterMs: 10000,
  /** No frame from the server for this long: the viewer itself is cut off. */
  linkLostAfterMs: 5000,
} as const;

/** One live value. `at` = when it was true at the source, `rx` = when the server last heard anything. Server clock. */
export interface Sample<T = unknown> {
  v: T;
  at: number;
  rx: number;
}

export interface FreshnessInput {
  /** Server time now. */
  now: number;
  sample?: { at: number; rx: number };
  /** The person looking is connected. */
  viewerUp: boolean;
  /** The thing being looked at is connected. */
  sourceUp: boolean;
  /** The source exists and is expected to provide this. */
  exists?: boolean;
  /** For video: a picture that stops for a moment is old at once, there is no "behind but updating". */
  continuous?: boolean;
}

export function freshness({ now, sample, viewerUp, sourceUp, exists = true, continuous = false }: FreshnessInput): Freshness {
  if (!exists || !sample) return viewerUp || !exists ? 'unavailable' : 'disconnected';
  if (!viewerUp || !sourceUp) return 'disconnected';
  if (now - sample.rx > (continuous ? FRESHNESS.delayedAfterMs : FRESHNESS.staleAfterMs)) return 'stale';
  if (now - sample.at > FRESHNESS.delayedAfterMs) return 'delayed';
  return 'live';
}

export const FRESHNESS_LABEL: Record<Freshness, string> = {
  live: 'Live',
  delayed: 'Delayed',
  stale: 'Stale',
  disconnected: 'Disconnected',
  unavailable: 'Unavailable',
};

/** "4s", "1m 20s", "2h 05m" */
export function ageText(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ${String(s % 60).padStart(2, '0')}s`;
  return `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, '0')}m`;
}
