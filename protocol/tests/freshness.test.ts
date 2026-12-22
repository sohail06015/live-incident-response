import { describe, expect, it } from 'vitest';
import { freshness } from '../src/freshness';

const now = 100_000;
const seen = (ago: number, heard = ago) => ({ at: now - ago, rx: now - heard });
const of = (sample: ReturnType<typeof seen> | undefined, more = {}) => freshness({ now, sample, viewerUp: true, sourceUp: true, ...more });

describe('freshness', () => {
  it('has five states with one meaning each', () => {
    expect(of(seen(1000))).toBe('live');
    expect(of(seen(6000, 500))).toBe('delayed'); // still arriving, but behind
    expect(of(seen(12_000))).toBe('stale'); // stopped arriving
    expect(of(seen(1000), { sourceUp: false })).toBe('disconnected');
    expect(of(undefined)).toBe('unavailable');
  });
  it('never calls anything live for someone who is cut off', () => {
    expect(of(seen(0), { viewerUp: false })).toBe('disconnected');
    expect(of(undefined, { viewerUp: false })).toBe('disconnected');
  });
  it('treats a video picture that stops as old, not as behind', () => {
    expect(of(seen(5000), { continuous: true })).toBe('stale');
  });
});
